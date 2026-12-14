package customers

import (
	"errors"
	"fmt"
	"time"
)

// CreditOverrideDecision captures Manager PIN approval for one-time over-limit Udhaar checkout.
type CreditOverrideDecision struct {
	Allowed             bool   `json:"allowed"`
	AuditAction         string `json:"audit_action,omitempty"`
	AuditDetail         string `json:"audit_detail,omitempty"`
	OfflineBufferUsed   bool   `json:"offline_buffer_used"`
	HeadroomAfterPaisa  int64  `json:"headroom_after_paisa"`
}

// EvaluateUdhaarCheckout enforces standard credit limit, EDGE-01 offline credit buffer cap,
// and Manager PIN one-time override (`UDHAAR_LIMIT_OVERRIDE`).
func EvaluateUdhaarCheckout(
	customerName string,
	currentDuePaisa int64,
	creditLimitPaisa int64,
	newDuePaisa int64,
	isOffline bool,
	offlineBufferCapPaisa int64,
	managerPINVerified bool,
	managerName string,
) (CreditOverrideDecision, error) {
	if newDuePaisa <= 0 {
		return CreditOverrideDecision{Allowed: true, HeadroomAfterPaisa: creditLimitPaisa - currentDuePaisa}, nil
	}

	projected := currentDuePaisa + newDuePaisa
	if isOffline {
		if offlineBufferCapPaisa <= 0 {
			offlineBufferCapPaisa = 500000 // Rs 5,000 default
		}
		if newDuePaisa > offlineBufferCapPaisa && !managerPINVerified {
			return CreditOverrideDecision{}, fmt.Errorf("offline Udhaar exceeds Rs %d buffer cap", offlineBufferCapPaisa/100)
		}
		return CreditOverrideDecision{
			Allowed:            true,
			OfflineBufferUsed:  true,
			HeadroomAfterPaisa: creditLimitPaisa - projected,
		}, nil
	}

	if projected <= creditLimitPaisa {
		return CreditOverrideDecision{
			Allowed:            true,
			HeadroomAfterPaisa: creditLimitPaisa - projected,
		}, nil
	}

	if !managerPINVerified {
		return CreditOverrideDecision{}, errors.New("CREDIT_LIMIT_EXCEEDED: Manager PIN required for one-time Khata limit override")
	}

	return CreditOverrideDecision{
		Allowed:            true,
		AuditAction:        "UDHAAR_LIMIT_OVERRIDE",
		AuditDetail:        fmt.Sprintf("Manager %s approved one-time Khata limit override for %s (Due Rs %d > Limit Rs %d).", managerName, customerName, projected/100, creditLimitPaisa/100),
		HeadroomAfterPaisa: creditLimitPaisa - projected,
	}, nil
}

// KhataStatementRow represents a single chronological debit or credit entry in a customer statement.
type KhataStatementRow struct {
	Timestamp           time.Time `json:"timestamp"`
	Reference           string    `json:"reference"`
	Description         string    `json:"description"`
	DebitPaisa          int64     `json:"debit_paisa"`
	CreditPaisa         int64     `json:"credit_paisa"`
	RunningBalancePaisa int64     `json:"running_balance_paisa"`
}

// KhataStatementPayload is returned by GET /api/v1/customers/{id}/khata-statement.
type KhataStatementPayload struct {
	CustomerID       string              `json:"customer_id"`
	CustomerName     string              `json:"customer_name"`
	Phone            string              `json:"phone"`
	CreditLimitPaisa int64               `json:"credit_limit_paisa"`
	CurrentDuePaisa  int64               `json:"current_due_paisa"`
	AvailablePaisa   int64               `json:"available_paisa"`
	GeneratedAt      time.Time           `json:"generated_at"`
	Rows             []KhataStatementRow `json:"rows"`
}

// BuildSendqonReminderBody formats the WhatsApp Khata reminder message.
func BuildSendqonReminderBody(branchName string, stmt KhataStatementPayload) string {
	return fmt.Sprintf(
		"Assalam-o-Alaikum %s, your current Khata statement at %s shows an outstanding balance of Rs %d (Credit Limit: Rs %d). Reply or pay via Raast/Cash at counter to settle.",
		stmt.CustomerName,
		branchName,
		stmt.CurrentDuePaisa/100,
		stmt.CreditLimitPaisa/100,
	)
}
