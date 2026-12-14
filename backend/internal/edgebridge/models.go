package edgebridge

import "time"

// CausalStage defines the strict deterministic replay order when the LAN Edge Bridge reconnects to Cloud PostgreSQL.
type CausalStage string

const (
	StageShiftOpen      CausalStage = "SHIFT_OPEN"
	StageOrderCreate    CausalStage = "ORDER_CREATE"
	StagePaymentCapture CausalStage = "PAYMENT_CAPTURE"
	StageStockDepletion CausalStage = "STOCK_DEPLETION"
	StageCloseZ         CausalStage = "CLOSE_Z"
)

// CausalRank returns the mandatory topological execution order (1..5).
func (s CausalStage) CausalRank() int {
	switch s {
	case StageShiftOpen:
		return 1
	case StageOrderCreate:
		return 2
	case StagePaymentCapture:
		return 3
	case StageStockDepletion:
		return 4
	case StageCloseZ:
		return 5
	default:
		return 99
	}
}

type ConflictCode string

const (
	ConflictStockNegativeSync     ConflictCode = "STOCK_NEGATIVE_SYNC"
	ConflictCreditLimitExceeded   ConflictCode = "CREDIT_LIMIT_EXCEEDED"
	ConflictCorporateLimitExceed  ConflictCode = "CORPORATE_LIMIT_EXCEEDED"
	ConflictOfflineManualSlip     ConflictCode = "OFFLINE_TENDER_MANUAL_SLIP"
	ConflictGiftCardOverdrawn     ConflictCode = "GIFT_CARD_OVERDRAWN"
	ConflictLoyaltyMismatch       ConflictCode = "LOYALTY_MISMATCH"
)

type ConflictStatus string

const (
	ConflictOpen            ConflictStatus = "OPEN"
	ConflictManagerSignedOff ConflictStatus = "MANAGER_SIGNED_OFF"
)

// OfflineGuardrailConfig maps to the RLS-enforced edge_offline_guardrails table.
type OfflineGuardrailConfig struct {
	TenantID                    string `json:"tenant_id"`
	OfflineCreditBufferCapPaisa int64  `json:"offline_credit_buffer_cap_paisa"` // Default 500000 (Rs 5,000)
	RequireManualSlipRef        bool   `json:"require_manual_slip_ref"`
	AllowNegativeStockSync      bool   `json:"allow_negative_stock_sync"`
	CausalBatchSize             int    `json:"causal_batch_size"`
	FootPedalEnabled            bool   `json:"foot_pedal_enabled"`
	BTScaleEnabled              bool   `json:"bt_scale_enabled"`
	CallerIDEnabled             bool   `json:"caller_id_enabled"`
	CallerIDSerialPort          string `json:"caller_id_serial_port"`
}

// DefaultGuardrailConfig returns safe production defaults (Rs 5,000 offline Udhaar cap, fail-closed digital tenders).
func DefaultGuardrailConfig(tenantID string) OfflineGuardrailConfig {
	return OfflineGuardrailConfig{
		TenantID:                    tenantID,
		OfflineCreditBufferCapPaisa: 500000,
		RequireManualSlipRef:        true,
		AllowNegativeStockSync:      true,
		CausalBatchSize:             50,
		FootPedalEnabled:            true,
		BTScaleEnabled:              false,
		CallerIDEnabled:             false,
		CallerIDSerialPort:          "/dev/ttyUSB0",
	}
}

// OutboxMutation represents a single queued local LAN mutation awaiting Cloud SQL replay.
type OutboxMutation struct {
	ID              string         `json:"id"`
	TenantID        string         `json:"tenant_id"`
	IdempotencyKey  string         `json:"idempotency_key"`
	Stage           CausalStage    `json:"stage"`
	QueuedAt        time.Time      `json:"queued_at"`
	Payload         map[string]any `json:"payload"`
	AttemptCount    int            `json:"attempt_count"`
	LastError       string         `json:"last_error,omitempty"`
}

// OfflineTenderInput captures payment tender lines validated before queueing offline.
type OfflineTenderInput struct {
	Method               string `json:"method"`
	AmountPaisa          int64  `json:"amount_paisa"`
	ManualExternalSlip   bool   `json:"manual_external_slip"`
	ExternalSlipRef      string `json:"external_slip_ref"`
}

// CustomerCreditSnapshot is the last-synced Udhaar snapshot held locally on the LAN Edge Bridge.
type CustomerCreditSnapshot struct {
	CustomerID              string `json:"customer_id"`
	CustomerName            string `json:"customer_name"`
	CreditLimitPaisa        int64  `json:"credit_limit_paisa"`
	SyncedDuePaisa          int64  `json:"synced_due_paisa"`
	QueuedOfflineUdhaarPaisa int64 `json:"queued_offline_udhaar_paisa"`
}

// OfflineSyncConflict maps directly to the offline_sync_conflicts table.
type OfflineSyncConflict struct {
	ID              string         `json:"id"`
	TenantID        string         `json:"tenant_id"`
	IdempotencyKey  string         `json:"idempotency_key"`
	CausalStage     CausalStage    `json:"causal_stage"`
	ConflictCode    ConflictCode   `json:"conflict_code"`
	Severity        string         `json:"severity"`
	OrderID         string         `json:"order_id,omitempty"`
	OrderNumber     string         `json:"order_number,omitempty"`
	EntityType      string         `json:"entity_type"`
	EntityRef       string         `json:"entity_ref"`
	EntityName      string         `json:"entity_name"`
	DeltaNumeric    float64        `json:"delta_numeric"`
	DeltaPaisa      int64          `json:"delta_paisa"`
	ThresholdPaisa  int64          `json:"threshold_paisa"`
	Detail          string         `json:"detail"`
	Status          ConflictStatus `json:"status"`
	SignedOffBy     string         `json:"signed_off_by,omitempty"`
	SignedOffByName string         `json:"signed_off_by_name,omitempty"`
	SignedOffNote   string         `json:"signed_off_note,omitempty"`
	SignedOffAt     *time.Time     `json:"signed_off_at,omitempty"`
	QueuedAt        *time.Time     `json:"queued_at,omitempty"`
	SyncedAt        time.Time      `json:"synced_at"`
}
