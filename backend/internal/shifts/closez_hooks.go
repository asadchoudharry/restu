package shifts

import (
	"context"
	"errors"
	"fmt"
	"time"
)

// PreCloseBlocker represents an actionable condition preventing Blind Close-Z.
type PreCloseBlocker struct {
	Code       string `json:"code"`
	ModuleID   string `json:"module_id"`
	EntityID   string `json:"entity_id"`
	EntityName string `json:"entity_name"`
	Amount     int64  `json:"amount_paisa"`
	ActionPath string `json:"action_path"`
	Message    string `json:"message"`
}

// PreCloseCheck is an extensible hook run inside Close-Z without modifying Z-journal math.
type PreCloseCheck interface {
	Name() string
	Check(ctx context.Context, tenantID, shiftID string) ([]PreCloseBlocker, error)
}

// InHouseRiderExposure reflects unsettled cash held by an M-06 in-house delivery rider.
// Third-party aggregator orders (Foodpanda/Yango/Krave Mart) are excluded and never block Close-Z.
type InHouseRiderExposure struct {
	RiderID           string
	RiderName         string
	OpeningFloatPaisa int64
	CODCollectedPaisa int64
	ActiveOrderCount  int
}

// RiderExposureProvider fetches unsettled M-06 riders scoped by tenant RLS.
type RiderExposureProvider interface {
	IsModuleActive(ctx context.Context, tenantID, moduleID string) (bool, error)
	ListUnsettledInHouseRiders(ctx context.Context, tenantID string) ([]InHouseRiderExposure, error)
}

// M06RiderFloatPreCloseCheck blocks Close-Z with 409 UNSETTLED_RIDER_FLOAT when M-06 is active.
type M06RiderFloatPreCloseCheck struct {
	Provider RiderExposureProvider
}

func (c *M06RiderFloatPreCloseCheck) Name() string { return "m06_unsettled_rider_float" }

func (c *M06RiderFloatPreCloseCheck) Check(ctx context.Context, tenantID, _ string) ([]PreCloseBlocker, error) {
	active, err := c.Provider.IsModuleActive(ctx, tenantID, "M-06")
	if err != nil || !active {
		return nil, err
	}
	riders, err := c.Provider.ListUnsettledInHouseRiders(ctx, tenantID)
	if err != nil {
		return nil, err
	}
	blockers := make([]PreCloseBlocker, 0, len(riders))
	for _, r := range riders {
		totalExposure := r.OpeningFloatPaisa + r.CODCollectedPaisa
		if totalExposure <= 0 && r.ActiveOrderCount <= 0 {
			continue
		}
		blockers = append(blockers, PreCloseBlocker{
			Code:       "UNSETTLED_RIDER_FLOAT",
			ModuleID:   "M-06",
			EntityID:   r.RiderID,
			EntityName: r.RiderName,
			Amount:     totalExposure,
			ActionPath: "/delivery-dispatch",
			Message:    fmt.Sprintf("Rider %s has Rs %d unsettled float/COD (%d active in-house orders).", r.RiderName, totalExposure/100, r.ActiveOrderCount),
		})
	}
	return blockers, nil
}

// RunPreCloseChecks executes all registered PreCloseCheck hooks in order.
func RunPreCloseChecks(ctx context.Context, tenantID, shiftID string, checks []PreCloseCheck) ([]PreCloseBlocker, error) {
	var all []PreCloseBlocker
	for _, chk := range checks {
		items, err := chk.Check(ctx, tenantID, shiftID)
		if err != nil {
			return nil, err
		}
		all = append(all, items...)
	}
	return all, nil
}

// CashEventType enumerates structured drawer cash events.
type CashEventType string

const (
	CashEventPayIn    CashEventType = "PAY_IN"
	CashEventPayOut   CashEventType = "PAY_OUT"
	CashEventNoSale   CashEventType = "NO_SALE"
	CashEventMandiBuy CashEventType = "MANDI_BUY"
)

// StructuredCashReasonCodes prevents free-text-only cash drawer manipulation.
var StructuredCashReasonCodes = map[CashEventType][]string{
	CashEventPayIn:    {"FLOAT_TOPUP", "CHANGE_REPLENISHMENT", "OWNER_DEPOSIT", "RIDER_FLOAT_RETURN"},
	CashEventPayOut:   {"MANDI_QUICK_BUY", "ICE_AND_GAS", "UTILITY_PETTY", "CLEANING_SUPPLIES", "SAFE_DROP"},
	CashEventNoSale:   {"MAKE_CHANGE", "PRINTER_PAPER_CHECK", "MANAGER_SPOT_AUDIT", "CUSTOMER_DISPUTE_VERIFY"},
	CashEventMandiBuy: {"MANDI_QUICK_BUY"},
}

type CashEventRequest struct {
	TenantID         string        `json:"tenant_id"`
	ShiftID          string        `json:"shift_id"`
	Type             CashEventType `json:"type"`
	AmountPaisa      int64         `json:"amount_paisa"`
	ReasonCode       string        `json:"reason_code"`
	ReasonNote       string        `json:"reason_note,omitempty"`
	ManagerPIN       string        `json:"manager_pin,omitempty"`
	MandiPurchaseRef string        `json:"mandi_purchase_ref,omitempty"`
	ActorID          string        `json:"actor_id"`
	ActorRole        string        `json:"actor_role"`
}

// CCTVBookmarkEvent is emitted on `drawer.opened_no_sale` for M-08 NVR/CCTV bookmarks.
type CCTVBookmarkEvent struct {
	EventType  string    `json:"event_type"`
	TenantID   string    `json:"tenant_id"`
	ShiftID    string    `json:"shift_id"`
	BookmarkID string    `json:"bookmark_id"`
	ReasonCode string    `json:"reason_code"`
	ActorID    string    `json:"actor_id"`
	OccurredAt time.Time `json:"occurred_at"`
}

// ValidateCashEventRequest enforces structured reason codes and Manager PIN override rules.
func ValidateCashEventRequest(req CashEventRequest, requiresManagerOverride bool, managerVerified bool) error {
	allowed, ok := StructuredCashReasonCodes[req.Type]
	if !ok {
		return fmt.Errorf("unsupported cash event type: %s", req.Type)
	}
	validCode := false
	for _, code := range allowed {
		if code == req.ReasonCode {
			validCode = true
			break
		}
	}
	if !validCode {
		return fmt.Errorf("reason_code %q is not valid for %s", req.ReasonCode, req.Type)
	}
	if req.Type != CashEventNoSale && req.AmountPaisa <= 0 {
		return errors.New("amount_paisa must be greater than zero for PAY_IN / PAY_OUT / MANDI_BUY")
	}
	if requiresManagerOverride && !managerVerified {
		return errors.New("manager PIN override required for this drawer action")
	}
	return nil
}

// BuildNoSaleBookmarkEvent produces the canonical M-08 `drawer.opened_no_sale` payload.
func BuildNoSaleBookmarkEvent(req CashEventRequest, now time.Time) CCTVBookmarkEvent {
	return CCTVBookmarkEvent{
		EventType:  "drawer.opened_no_sale",
		TenantID:   req.TenantID,
		ShiftID:    req.ShiftID,
		BookmarkID: fmt.Sprintf("CAM-01-%s", now.UTC().Format("15:04:05")),
		ReasonCode: req.ReasonCode,
		ActorID:    req.ActorID,
		OccurredAt: now.UTC(),
	}
}
