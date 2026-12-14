package payments

import (
	"errors"
	"math"
	"strings"

	"rektrs/backend/internal/coreledger"
)

// TaxConfig holds tenant/branch-scoped tax rates in basis points (never hardcoded).
type TaxConfig struct {
	CashTaxBps     int64 // e.g. 1600 (16.00%)
	DigitalTaxBps  int64 // e.g. 800  (8.00%)
	DualTaxEnabled bool
	TaxExempt      bool
}

// TenderInput describes a single payment tender submitted during checkout.
type TenderInput struct {
	TenderLineID string `json:"tender_line_id"`
	Method       string `json:"method"`
	AmountPaisa  int64  `json:"amount_paisa"`
}

// TenderTaxAllocation records exact integer-paisa base & tax for each tender line.
type TenderTaxAllocation struct {
	TenderLineID        string `json:"tender_line_id"`
	Method              string `json:"method"`
	TenderAmountPaisa   int64  `json:"tender_amount_paisa"`
	TaxableBasePaisa    int64  `json:"taxable_base_paisa"`
	TaxRateBps          int64  `json:"tax_rate_bps"`
	TaxPaisa            int64  `json:"tax_paisa"`
	TaxLiabilityAccount string `json:"tax_liability_account"`
}

// DualTaxResult holds complete mixed-tender tax calculation & savings vs all-cash.
type DualTaxResult struct {
	NetTaxableBasePaisa int64                 `json:"net_taxable_base_paisa"`
	CashTaxPaisa        int64                 `json:"cash_tax_paisa"`
	DigitalTaxPaisa     int64                 `json:"digital_tax_paisa"`
	TotalTaxPaisa       int64                 `json:"total_tax_paisa"`
	SavingsVsCashPaisa  int64                 `json:"savings_vs_cash_paisa"`
	Allocations         []TenderTaxAllocation `json:"allocations"`
}

// IsDigitalTender returns true for PRA 8% eligible electronic payment methods.
func IsDigitalTender(method string) bool {
	switch strings.ToUpper(strings.TrimSpace(method)) {
	case "CARD", "RAAST", "JAZZCASH", "EASYPAISA":
		return true
	default:
		return false
	}
}

func roundHalfUp(numerator, denominator int64) int64 {
	if denominator <= 0 || numerator <= 0 {
		return 0
	}
	return int64(math.Round(float64(numerator) / float64(denominator)))
}

// CalculateProportionalDualTax proportionally allocates netTaxableBasePaisa across
// tender lines in integer paisa, assigning any 1-paisa remainder deterministically
// to the first tender line, and separates 2210-CASH vs 2210-DIGITAL liabilities.
func CalculateProportionalDualTax(netTaxableBasePaisa int64, tenders []TenderInput, cfg TaxConfig) (DualTaxResult, error) {
	if netTaxableBasePaisa < 0 {
		return DualTaxResult{}, errors.New("net taxable base cannot be negative")
	}
	res := DualTaxResult{NetTaxableBasePaisa: netTaxableBasePaisa}
	if netTaxableBasePaisa == 0 || cfg.TaxExempt {
		return res, nil
	}

	allCashTax := roundHalfUp(netTaxableBasePaisa*cfg.CashTaxBps, 10000)

	// Filter positive tender lines
	active := make([]TenderInput, 0, len(tenders))
	var tenderSum int64
	for _, t := range tenders {
		if t.AmountPaisa > 0 {
			active = append(active, t)
			tenderSum += t.AmountPaisa
		}
	}
	if len(active) == 0 || tenderSum == 0 {
		res.CashTaxPaisa = allCashTax
		res.TotalTaxPaisa = allCashTax
		return res, nil
	}

	allocs := make([]TenderTaxAllocation, len(active))
	var allocatedBase int64
	for i, t := range active {
		baseShare := (netTaxableBasePaisa * t.AmountPaisa) / tenderSum
		allocatedBase += baseShare
		rateBps := cfg.CashTaxBps
		acct := "2210-CASH"
		if cfg.DualTaxEnabled && IsDigitalTender(t.Method) {
			rateBps = cfg.DigitalTaxBps
			acct = "2210-DIGITAL"
		}
		allocs[i] = TenderTaxAllocation{
			TenderLineID:        t.TenderLineID,
			Method:              strings.ToUpper(strings.TrimSpace(t.Method)),
			TenderAmountPaisa:   t.AmountPaisa,
			TaxableBasePaisa:    baseShare,
			TaxRateBps:          rateBps,
			TaxLiabilityAccount: acct,
		}
	}

	// Assign any integer division remainder deterministically to the first tender line
	remainder := netTaxableBasePaisa - allocatedBase
	if remainder != 0 && len(allocs) > 0 {
		allocs[0].TaxableBasePaisa += remainder
	}

	for i := range allocs {
		tax := roundHalfUp(allocs[i].TaxableBasePaisa*allocs[i].TaxRateBps, 10000)
		allocs[i].TaxPaisa = tax
		if allocs[i].TaxLiabilityAccount == "2210-DIGITAL" {
			res.DigitalTaxPaisa += tax
		} else {
			res.CashTaxPaisa += tax
		}
	}

	res.TotalTaxPaisa = res.CashTaxPaisa + res.DigitalTaxPaisa
	if allCashTax > res.TotalTaxPaisa {
		res.SavingsVsCashPaisa = allCashTax - res.TotalTaxPaisa
	}
	res.Allocations = allocs
	return res, nil
}

// BuildDualTaxLedgerCreditLines emits separate 2210-CASH and 2210-DIGITAL credit lines.
func BuildDualTaxLedgerCreditLines(res DualTaxResult) []coreledger.JournalLine {
	lines := make([]coreledger.JournalLine, 0, 2)
	if res.CashTaxPaisa > 0 {
		lines = append(lines, coreledger.JournalLine{
			AccountCode: "2210-CASH",
			AccountName: "Output Tax Payable (16% Cash)",
			CreditPaisa: res.CashTaxPaisa,
		})
	}
	if res.DigitalTaxPaisa > 0 {
		lines = append(lines, coreledger.JournalLine{
			AccountCode: "2210-DIGITAL",
			AccountName: "Output Tax Payable (8% Digital)",
			CreditPaisa: res.DigitalTaxPaisa,
		})
	}
	return lines
}

// RefundTaxReversal computes exact tax reversal for a full or partial refund using
// the exact original tax_rate_bps recorded on each tender allocation.
func RefundTaxReversal(originalAllocs []TenderTaxAllocation, refundBasePaisa int64) (cashTaxRev int64, digitalTaxRev int64, totalTaxRev int64) {
	if refundBasePaisa <= 0 || len(originalAllocs) == 0 {
		return 0, 0, 0
	}
	var origBaseTotal int64
	for _, a := range originalAllocs {
		origBaseTotal += a.TaxableBasePaisa
	}
	if origBaseTotal <= 0 {
		return 0, 0, 0
	}
	if refundBasePaisa >= origBaseTotal {
		for _, a := range originalAllocs {
			if a.TaxLiabilityAccount == "2210-DIGITAL" {
				digitalTaxRev += a.TaxPaisa
			} else {
				cashTaxRev += a.TaxPaisa
			}
		}
		return cashTaxRev, digitalTaxRev, cashTaxRev + digitalTaxRev
	}

	// Proportional partial refund preserving exact original per-tender tax_rate_bps
	var assigned int64
	shares := make([]int64, len(originalAllocs))
	for i, a := range originalAllocs {
		shares[i] = (refundBasePaisa * a.TaxableBasePaisa) / origBaseTotal
		assigned += shares[i]
	}
	if rem := refundBasePaisa - assigned; rem != 0 {
		shares[0] += rem
	}
	for i, a := range originalAllocs {
		tRev := roundHalfUp(shares[i]*a.TaxRateBps, 10000)
		if a.TaxLiabilityAccount == "2210-DIGITAL" {
			digitalTaxRev += tRev
		} else {
			cashTaxRev += tRev
		}
	}
	return cashTaxRev, digitalTaxRev, cashTaxRev + digitalTaxRev
}

// VoidProofRequest captures live Owner-Session OIDC proof or Manager PIN override.
type VoidProofRequest struct {
	OrderID               string `json:"order_id"`
	ReasonCode            string `json:"reason_code"`
	ActorRole             string `json:"actor_role"`
	OwnerSessionConfirmed bool   `json:"owner_session_confirmed"`
	ManagerPINVerified    bool   `json:"manager_pin_verified"`
}

var ValidVoidReasonCodes = map[string]bool{
	"CUSTOMER_CHANGED_MIND": true,
	"DUPLICATE_ORDER":       true,
	"KITCHEN_OUT_OF_STOCK":  true,
	"WAIT_TIME_TOO_LONG":    true,
	"WRONG_ITEM_PUNCHED":    true,
}

// VerifyVoidProof enforces live Owner/Manager OIDC session confirmation or Manager PIN override.
func VerifyVoidProof(req VoidProofRequest) (authMode string, err error) {
	if !ValidVoidReasonCodes[strings.ToUpper(strings.TrimSpace(req.ReasonCode))] {
		return "", errors.New("mandatory structured void reason_code is required")
	}
	role := strings.ToUpper(strings.TrimSpace(req.ActorRole))
	if req.OwnerSessionConfirmed && (role == "OWNER" || role == "MANAGER" || role == "PLATFORM_ADMIN") {
		return "OWNER_SESSION_OIDC", nil
	}
	if req.ManagerPINVerified {
		return "MANAGER_PIN_OVERRIDE", nil
	}
	return "", errors.New("void requires live Owner/Manager session confirmation or Manager PIN override")
}
