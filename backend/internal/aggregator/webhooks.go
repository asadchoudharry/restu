package aggregator

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// Store abstracts transactional PostgreSQL 16 + RLS persistence for the aggregator hub.
type Store interface {
	GetConnectionSecret(ctx context.Context, tenantID string, platform Platform) (webhookSecret string, storePaused bool, commissionBps int, err error)
	FindOrderByExternalID(ctx context.Context, tenantID string, platform Platform, aggOrderID string) (*AggregatorOrder, error)
	ResolveItemMapping(ctx context.Context, tenantID string, platform Platform, externalSKU string) (internalItemID string, aggPricePaisa int64, posBasePaisa int64, available bool, err error)
	InsertOrderTx(ctx context.Context, ord *AggregatorOrder, journalLines []JournalLine, outbox *OutboxEvent) error
	UpdateOrderStatusTx(ctx context.Context, tenantID string, ord *AggregatorOrder, reversalJournal []JournalLine, restoreStock bool, issueCreditNote bool) error
	EnqueueOutbox(ctx context.Context, evt *OutboxEvent) error
}

// KDSBroadcaster pushes real-time WebSocket/SSE alerts to KDS & Expo screens.
type KDSBroadcaster interface {
	BroadcastRiderAlert(tenantID string, platform Platform, shortCode string, event string, urgent bool)
	FireKDSTicket(tenantID string, ord *AggregatorOrder)
}

// FiscalSubmitter submits non-blocking PRA/FBR fiscal invoices and credit notes.
type FiscalSubmitter interface {
	EnqueueFiscalInvoice(ctx context.Context, tenantID string, posOrderID string, totalPaisa int64)
	EnqueueFiscalCreditNote(ctx context.Context, tenantID string, posOrderID string, totalPaisa int64)
}

// Handler serves Foodpanda / Yango Food / Krave Mart webhooks and KDS bump hooks.
type Handler struct {
	Store       Store
	Broadcaster KDSBroadcaster
	Fiscal      FiscalSubmitter
}

// RegisterRoutes mounts the Go 1.24 ServeMux routes.
func (h *Handler) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/v1/webhooks/aggregators/{platform}/dispatch", h.HandleDispatchWebhook)
	mux.HandleFunc("PUT /api/v1/webhooks/aggregators/{platform}/status", h.HandleStatusWebhook)
}

func normalizePlatform(raw string) (Platform, error) {
	switch strings.ToUpper(strings.ReplaceAll(strings.TrimSpace(raw), "-", "_")) {
	case "FOODPANDA", "FP":
		return PlatformFoodpanda, nil
	case "YANGO", "YANGO_FOOD":
		return PlatformYangoFood, nil
	case "KRAVE", "KRAVE_MART":
		return PlatformKraveMart, nil
	default:
		return "", fmt.Errorf("unsupported platform: %s", raw)
	}
}

func verifyHMACSHA256(body []byte, headerSig string, secret string) bool {
	if secret == "" {
		return true
	}
	sig := strings.TrimPrefix(strings.TrimSpace(headerSig), "sha256=")
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(body)
	expected := hex.EncodeToString(mac.Sum(nil))
	return hmac.Equal([]byte(strings.ToLower(sig)), []byte(strings.ToLower(expected)))
}

func parsePKRToPaisa(raw string) int64 {
	v, err := strconv.ParseFloat(strings.TrimSpace(raw), 64)
	if err != nil || math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	return int64(math.Round(v * 100))
}

// HandleDispatchWebhook processes POST /api/v1/webhooks/aggregators/{platform}/dispatch.
// Enforces HMAC verification, idempotency on (tenant_id, platform, aggregator_order_id),
// external rider bypass, Rs 0 cash auto-settlement to Account 1205, recipe+packaging depletion,
// non-blocking PRA/FBR fiscal submission, and transactional outbox callback to orderAcceptedUrl.
func (h *Handler) HandleDispatchWebhook(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	platform, err := normalizePlatform(r.PathValue("platform"))
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	tenantID := strings.TrimSpace(r.Header.Get("X-Tenant-ID"))
	if tenantID == "" {
		http.Error(w, "missing X-Tenant-ID header", http.StatusBadRequest)
		return
	}

	rawBody, err := io.ReadAll(io.LimitReader(r.Body, 2<<20))
	if err != nil {
		http.Error(w, "failed reading webhook body", http.StatusBadRequest)
		return
	}

	webhookSecret, storePaused, commissionBps, err := h.Store.GetConnectionSecret(ctx, tenantID, platform)
	if err != nil {
		http.Error(w, "aggregator connection not found", http.StatusNotFound)
		return
	}

	sigHeader := r.Header.Get("X-Signature-256")
	if sigHeader == "" {
		sigHeader = r.Header.Get("X-Foodpanda-Signature")
	}
	if !verifyHMACSHA256(rawBody, sigHeader, webhookSecret) {
		http.Error(w, "invalid webhook HMAC signature", http.StatusUnauthorized)
		return
	}

	var payload DispatchWebhookPayload
	if err := json.Unmarshal(rawBody, &payload); err != nil {
		http.Error(w, "malformed dispatch payload", http.StatusBadRequest)
		return
	}

	aggOrderID := strings.TrimSpace(payload.Code)
	if aggOrderID == "" {
		aggOrderID = strings.TrimSpace(payload.Token)
	}
	if aggOrderID == "" {
		http.Error(w, "missing aggregator order code", http.StatusBadRequest)
		return
	}

	// Idempotency on (tenant_id, platform, aggregator_order_id)
	if existing, err := h.Store.FindOrderByExternalID(ctx, tenantID, platform, aggOrderID); err == nil && existing != nil {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"ok":                true,
			"duplicate":         true,
			"orderId":           existing.POSOrderID,
			"aggregatorOrderId": existing.AggregatorOrderID,
		})
		return
	}

	// Auto-reject via orderRejectedUrl if store is paused
	if storePaused {
		_ = h.Store.EnqueueOutbox(ctx, &OutboxEvent{
			ID:                fmt.Sprintf("obx-rej-%d", time.Now().UnixNano()),
			TenantID:          tenantID,
			AggregatorOrderID: aggOrderID,
			EventType:         "ORDER_REJECTED",
			TargetURL:         payload.CallbackURLs.OrderRejectedURL,
			Payload: map[string]any{
				"status":     "order_rejected",
				"reason":     "VENDOR_CLOSED",
				"rejectedAt": time.Now().UTC().Format(time.RFC3339),
			},
		})
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "accepted": false, "rejectReason": "VENDOR_CLOSED"})
		return
	}

	// Map external SKUs + separate Aggregator Gross Price from POS Dine-In base price
	var aggGrossPaisa int64
	var posBaseGrossPaisa int64
	for _, prod := range payload.Products {
		_, aggUnit, posUnit, available, mapErr := h.Store.ResolveItemMapping(ctx, tenantID, platform, prod.RemoteCode)
		if mapErr != nil || !available {
			_ = h.Store.EnqueueOutbox(ctx, &OutboxEvent{
				ID:                fmt.Sprintf("obx-86-%d", time.Now().UnixNano()),
				TenantID:          tenantID,
				AggregatorOrderID: aggOrderID,
				EventType:         "ORDER_REJECTED",
				TargetURL:         payload.CallbackURLs.OrderRejectedURL,
				Payload: map[string]any{
					"status":     "order_rejected",
					"reason":     "ITEMS_UNAVAILABLE",
					"remoteCode": prod.RemoteCode,
					"rejectedAt": time.Now().UTC().Format(time.RFC3339),
				},
			})
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{"ok": true, "accepted": false, "rejectReason": "ITEMS_UNAVAILABLE"})
			return
		}
		qty := int64(max(1, prod.Quantity))
		if explicit := parsePKRToPaisa(prod.UnitPrice); explicit > 0 {
			aggUnit = explicit
		}
		aggGrossPaisa += aggUnit * qty
		posBaseGrossPaisa += posUnit * qty
	}

	if explicitGrand := parsePKRToPaisa(payload.Price.GrandTotal); explicitGrand > 0 {
		aggGrossPaisa = explicitGrand
	}

	now := time.Now().UTC()
	var pickupTime *time.Time
	if payload.Delivery != nil && payload.Delivery.RiderPickupTime != nil {
		if parsed, parseErr := time.Parse(time.RFC3339, *payload.Delivery.RiderPickupTime); parseErr == nil {
			pickupTime = &parsed
		}
	}

	shortCode := strings.TrimSpace(payload.ShortCode)
	if shortCode == "" {
		shortCode = "#" + aggOrderID[max(0, len(aggOrderID)-4):]
	}

	posOrderID := fmt.Sprintf("ord-%d", now.UnixNano())
	ord := &AggregatorOrder{
		ID:                      fmt.Sprintf("agg-%d", now.UnixNano()),
		TenantID:                tenantID,
		Platform:                platform,
		AggregatorOrderID:       aggOrderID,
		ShortPickupCode:         shortCode,
		POSOrderID:              posOrderID,
		ExpeditionType:          payload.ExpeditionType,
		ExternalRiderOnly:       payload.IsExternalRiderOnly(), // Rule 1: Bypass In-House Rider Dispatch
		RiderPickupTime:         pickupTime,
		State:                   StateAccepted,
		RiderState:              RiderArriving,
		SettlementStatus:        "SETTLED_EXTERNAL", // Rule 2: Zero Till Cash Impact, never blocks Blind Close-Z
		LedgerAccountCode:       AccountAggregatorReceivable,
		AggregatorGrossPaisa:    aggGrossPaisa,
		POSBaseGrossPaisa:       posBaseGrossPaisa,
		ExpectedCommissionPaisa: (aggGrossPaisa * int64(commissionBps)) / 10000,
		PrepMinutes:             20,
		CallbackURLs:            payload.CallbackURLs,
		CreatedAt:               now,
	}

	// Auto-settlement journal posting to Ledger Account 1205 (Rs 0 cash enters till drawer)
	taxPaisa := (aggGrossPaisa * 5) / 105 // 5% digital tax component
	revenuePaisa := aggGrossPaisa - taxPaisa
	journalLines := []JournalLine{
		{AccountCode: AccountAggregatorReceivable, AccountName: "Aggregator Receivable Clearing", DebitPaisa: aggGrossPaisa},
		{AccountCode: AccountRevenueFB, AccountName: "Food & Beverage Revenue", CreditPaisa: revenuePaisa},
	}
	if taxPaisa > 0 {
		journalLines = append(journalLines, JournalLine{
			AccountCode: AccountOutputTaxPayable,
			AccountName: "PRA / FBR Output Tax Payable",
			CreditPaisa: taxPaisa,
		})
	}

	// Transactional outbox event: auto-call orderAcceptedUrl with ISO-8601 acceptanceTime
	outbox := &OutboxEvent{
		ID:                fmt.Sprintf("obx-acc-%d", now.UnixNano()),
		TenantID:          tenantID,
		AggregatorOrderID: ord.ID,
		EventType:         "ORDER_ACCEPTED",
		TargetURL:         payload.CallbackURLs.OrderAcceptedURL,
		Payload: map[string]any{
			"status":         "order_accepted",
			"remoteOrderId":  posOrderID,
			"acceptanceTime": now.Format(time.RFC3339),
		},
	}

	if err := h.Store.InsertOrderTx(ctx, ord, journalLines, outbox); err != nil {
		http.Error(w, "failed persisting aggregator order", http.StatusInternalServerError)
		return
	}

	// Non-blocking PRA/FBR fiscal submission + KDS ticket dispatch
	if h.Fiscal != nil {
		h.Fiscal.EnqueueFiscalInvoice(ctx, tenantID, posOrderID, aggGrossPaisa)
	}
	if h.Broadcaster != nil {
		h.Broadcaster.FireKDSTicket(tenantID, ord)
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"ok":                true,
		"accepted":          true,
		"orderId":           posOrderID,
		"shortPickupCode":   shortCode,
		"externalRiderOnly": ord.ExternalRiderOnly,
		"ledgerAccountCode": AccountAggregatorReceivable,
		"settlementStatus":  "SETTLED_EXTERNAL",
	})
}

// HandleStatusWebhook processes PUT /api/v1/webhooks/aggregators/{platform}/status.
// Handles COURIER_ARRIVED_AT_VENDOR, SHOW_RIDER_WAITING_WARNING, ORDER_PICKED_UP,
// and Pre-Cook vs Post-Cook (CANCELED_AFTER_COOK -> PARTNER_COMPENSATION_CLAIM) cancellations.
func (h *Handler) HandleStatusWebhook(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	platform, err := normalizePlatform(r.PathValue("platform"))
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	tenantID := strings.TrimSpace(r.Header.Get("X-Tenant-ID"))
	if tenantID == "" {
		http.Error(w, "missing X-Tenant-ID header", http.StatusBadRequest)
		return
	}

	var payload StatusWebhookPayload
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&payload); err != nil {
		http.Error(w, "invalid status payload", http.StatusBadRequest)
		return
	}
	aggOrderID := strings.TrimSpace(payload.AggregatorOrderID)
	if aggOrderID == "" {
		aggOrderID = strings.TrimSpace(payload.Code)
	}

	ord, err := h.Store.FindOrderByExternalID(ctx, tenantID, platform, aggOrderID)
	if err != nil || ord == nil {
		http.Error(w, "aggregator order not found", http.StatusNotFound)
		return
	}

	now := time.Now().UTC()
	var reversalLines []JournalLine
	var restoreStock bool
	var issueCreditNote bool

	switch strings.ToUpper(strings.TrimSpace(payload.Status)) {
	case "COURIER_ARRIVED_AT_VENDOR":
		ord.RiderState = RiderAtVendor
		if h.Broadcaster != nil {
			h.Broadcaster.BroadcastRiderAlert(tenantID, platform, ord.ShortPickupCode, "COURIER_ARRIVED_AT_VENDOR", false)
		}
	case "SHOW_RIDER_WAITING_WARNING":
		ord.RiderState = RiderWaitingWarning
		if h.Broadcaster != nil {
			h.Broadcaster.BroadcastRiderAlert(tenantID, platform, ord.ShortPickupCode, "SHOW_RIDER_WAITING_WARNING", true)
		}
	case "ORDER_PICKED_UP":
		ord.RiderState = RiderPickedUp
		ord.State = StateHandedToPartner
		ord.PickedUpAt = &now
	case "ORDER_CANCELLED", "CANCELED_AFTER_COOK":
		ord.CancelledAt = &now
		cookingStarted := strings.ToUpper(payload.Status) == "CANCELED_AFTER_COOK" ||
			ord.CookingStartedAt != nil ||
			ord.State == StatePreparing ||
			ord.State == StateReadyForPickup

		if !cookingStarted {
			// Pre-Cook Cancellation: void order, restore stock, reverse Account 1205, issue fiscal credit note
			ord.State = StateCancelledPreCook
			ord.SettlementStatus = "REVERSED"
			ord.CompensationClaimPaisa = 0
			restoreStock = true
			issueCreditNote = true
			taxPaisa := (ord.AggregatorGrossPaisa * 5) / 105
			revPaisa := ord.AggregatorGrossPaisa - taxPaisa
			reversalLines = []JournalLine{
				{AccountCode: AccountRevenueFB, AccountName: "Food & Beverage Revenue", DebitPaisa: revPaisa},
				{AccountCode: AccountOutputTaxPayable, AccountName: "PRA / FBR Output Tax Payable", DebitPaisa: taxPaisa},
				{AccountCode: AccountAggregatorReceivable, AccountName: "Aggregator Receivable Clearing", CreditPaisa: ord.AggregatorGrossPaisa},
			}
		} else {
			// Post-Cook Cancellation: keep stock depleted, track PARTNER_COMPENSATION_CLAIM for payout audit
			ord.State = StatePartnerCompensationClaim
			ord.SettlementStatus = "CLAIM_PENDING"
			ord.CompensationClaimPaisa = ord.AggregatorGrossPaisa
			restoreStock = false
		}
	default:
		http.Error(w, "unsupported status transition", http.StatusBadRequest)
		return
	}

	if err := h.Store.UpdateOrderStatusTx(ctx, tenantID, ord, reversalLines, restoreStock, issueCreditNote); err != nil {
		http.Error(w, "failed updating aggregator status", http.StatusInternalServerError)
		return
	}
	if issueCreditNote && h.Fiscal != nil {
		h.Fiscal.EnqueueFiscalCreditNote(ctx, tenantID, ord.POSOrderID, ord.AggregatorGrossPaisa)
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"ok":                     true,
		"state":                  ord.State,
		"riderState":             ord.RiderState,
		"compensationClaimPaisa": ord.CompensationClaimPaisa,
	})
}

// OnKDSOrderReady is invoked the moment Expo/KDS bumps an aggregator ticket as Ready.
// Enqueues orderPreparedUrl (READY_FOR_PICKUP) on the transactional outbox so the rider is notified immediately.
func (h *Handler) OnKDSOrderReady(ctx context.Context, ord *AggregatorOrder) error {
	if ord == nil {
		return errors.New("nil aggregator order")
	}
	now := time.Now().UTC()
	ord.State = StateReadyForPickup
	ord.PreparedAt = &now
	return h.Store.EnqueueOutbox(ctx, &OutboxEvent{
		ID:                fmt.Sprintf("obx-prep-%d", now.UnixNano()),
		TenantID:          ord.TenantID,
		AggregatorOrderID: ord.ID,
		EventType:         "ORDER_PREPARED",
		TargetURL:         ord.CallbackURLs.OrderPreparedURL,
		Payload: map[string]any{
			"status":            "READY_FOR_PICKUP",
			"remoteOrderId":     ord.POSOrderID,
			"aggregatorOrderId": ord.AggregatorOrderID,
			"shortPickupCode":   ord.ShortPickupCode,
			"preparedAt":        now.Format(time.RFC3339),
		},
	})
}
