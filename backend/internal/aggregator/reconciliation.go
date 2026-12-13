package aggregator

import (
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"math"
	"strings"
)

// PayoutCSVRow represents a single normalized row parsed from a weekly payout statement.
type PayoutCSVRow struct {
	AggregatorOrderID  string
	GrossPaisa         int64
	CommissionPaisa    int64
	PromoDiscountPaisa int64
	WHTPaisa           int64
	NetPayoutPaisa     int64
}

// ReconciledPayoutLine captures order-level matching and audit discrepancy flags.
type ReconciledPayoutLine struct {
	AggregatorOrderID       string `json:"aggregatorOrderId"`
	POSOrderID              string `json:"posOrderId,omitempty"`
	CSVGrossPaisa           int64  `json:"csvGrossPaisa"`
	POSGrossPaisa           int64  `json:"posGrossPaisa"`
	CommissionPaisa         int64  `json:"commissionPaisa"`
	ExpectedCommissionPaisa int64  `json:"expectedCommissionPaisa"`
	PromoDiscountPaisa      int64  `json:"promoDiscountPaisa"`
	WHTPaisa                int64  `json:"whtPaisa"`
	NetPayoutPaisa          int64  `json:"netPayoutPaisa"`
	CompensationClaimPaisa  int64  `json:"compensationClaimPaisa"`
	DiscrepancyCode         string `json:"discrepancyCode"` // MATCHED | MISSING_IN_POS | MISSING_PAYOUT | COMMISSION_OVERCHARGE | LATE_CANCEL_CLAIM_UNPAID | AMOUNT_MISMATCH
	DiscrepancyPaisa        int64  `json:"discrepancyPaisa"`
	DiscrepancyNote         string `json:"discrepancyNote"`
}

// PayoutReconciliationResult holds KPI totals, discrepancies, and the strictly balanced payout journal.
type PayoutReconciliationResult struct {
	Platform              Platform               `json:"platform"`
	StatementReference    string                 `json:"statementReference"`
	GrossSalesPaisa       int64                  `json:"grossSalesPaisa"`
	CommissionPaisa       int64                  `json:"commissionPaisa"`
	PromoDiscountPaisa    int64                  `json:"promoDiscountPaisa"`
	WHTPaisa              int64                  `json:"whtPaisa"`
	NetBankPayoutPaisa    int64                  `json:"netBankPayoutPaisa"`
	DiscrepancyCount      int                    `json:"discrepancyCount"`
	DiscrepancyTotalPaisa int64                  `json:"discrepancyTotalPaisa"`
	Lines                 []ReconciledPayoutLine `json:"lines"`
	JournalLines          []JournalLine          `json:"journalLines"`
}

// ParsePayoutCSV parses a weekly Foodpanda / Yango Food / Krave Mart payout CSV stream.
func ParsePayoutCSV(r io.Reader) ([]PayoutCSVRow, error) {
	cr := csv.NewReader(r)
	cr.TrimLeadingSpace = true

	headers, err := cr.Read()
	if err != nil {
		return nil, fmt.Errorf("reading csv header: %w", err)
	}
	colIdx := make(map[string]int, len(headers))
	for i, h := range headers {
		key := strings.Trim(strings.ToLower(strings.TrimSpace(h)), "\ufeff")
		colIdx[key] = i
	}

	findCol := func(names ...string) int {
		for _, n := range names {
			if idx, ok := colIdx[n]; ok {
				return idx
			}
		}
		return -1
	}

	orderCol := findCol("aggregator_order_id", "order_id", "order_code")
	grossCol := findCol("gross_pkr", "gross_amount", "gross_sales")
	commCol := findCol("commission_pkr", "commission", "commission_fee")
	promoCol := findCol("promo_discount_pkr", "promo_discount", "marketing_discount")
	whtCol := findCol("wht_pkr", "wht", "advance_tax")
	netCol := findCol("net_payout_pkr", "net_payout", "net_bank_transfer")
	if orderCol < 0 {
		return nil, errors.New("csv missing aggregator_order_id column")
	}

	var rows []PayoutCSVRow
	for {
		rec, err := cr.Read()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, fmt.Errorf("reading csv row: %w", err)
		}
		getCell := func(i int) string {
			if i >= 0 && i < len(rec) {
				return strings.TrimSpace(rec[i])
			}
			return ""
		}
		orderID := getCell(orderCol)
		if orderID == "" {
			continue
		}
		gross := parsePKRToPaisa(getCell(grossCol))
		comm := int64(math.Abs(float64(parsePKRToPaisa(getCell(commCol)))))
		promo := int64(math.Abs(float64(parsePKRToPaisa(getCell(promoCol)))))
		wht := int64(math.Abs(float64(parsePKRToPaisa(getCell(whtCol)))))
		net := parsePKRToPaisa(getCell(netCol))
		if netCol < 0 {
			net = max(int64(0), gross-comm-promo-wht)
		}
		rows = append(rows, PayoutCSVRow{
			AggregatorOrderID:  orderID,
			GrossPaisa:         gross,
			CommissionPaisa:    comm,
			PromoDiscountPaisa: promo,
			WHTPaisa:           wht,
			NetPayoutPaisa:     net,
		})
	}
	return rows, nil
}

// ReconcilePayout matches statement rows against POS aggregator orders and builds the
// single balanced double-entry payout journal:
//   Dr 1010 Bank Account (Net payout received)
//   Dr 5201 Aggregator Commission Expense
//   Dr 5205 Marketing / Promo Discount Expense
//   Dr 1402 Advance Tax / WHT Receivable
//   Cr 1205 Aggregator Receivable Clearing
func ReconcilePayout(
	platform Platform,
	statementRef string,
	commissionBps int,
	csvRows []PayoutCSVRow,
	posOrders []AggregatorOrder,
) (*PayoutReconciliationResult, error) {
	if len(csvRows) == 0 {
		return nil, errors.New("empty payout statement")
	}

	posByID := make(map[string]AggregatorOrder, len(posOrders))
	for _, o := range posOrders {
		if o.Platform == platform && o.State != StateCancelledPreCook && o.State != StateRejected {
			posByID[o.AggregatorOrderID] = o
		}
	}

	matched := make(map[string]bool, len(csvRows))
	lines := make([]ReconciledPayoutLine, 0, len(csvRows))

	var totalNet, totalComm, totalPromo, totalWHT int64
	var discrepancyCount int
	var discrepancyTotal int64

	for _, row := range csvRows {
		matched[row.AggregatorOrderID] = true
		posOrd, exists := posByID[row.AggregatorOrderID]

		expectedComm := (row.GrossPaisa * int64(commissionBps)) / 10000
		if exists {
			expectedComm = posOrd.ExpectedCommissionPaisa
		}

		line := ReconciledPayoutLine{
			AggregatorOrderID:       row.AggregatorOrderID,
			POSOrderID:              posOrd.POSOrderID,
			CSVGrossPaisa:           row.GrossPaisa,
			POSGrossPaisa:           posOrd.AggregatorGrossPaisa,
			CommissionPaisa:         row.CommissionPaisa,
			ExpectedCommissionPaisa: expectedComm,
			PromoDiscountPaisa:      row.PromoDiscountPaisa,
			WHTPaisa:                row.WHTPaisa,
			NetPayoutPaisa:          row.NetPayoutPaisa,
			CompensationClaimPaisa:  posOrd.CompensationClaimPaisa,
			DiscrepancyCode:         "MATCHED",
			DiscrepancyNote:         "Matched against POS Account 1205 ledger.",
		}

		switch {
		case !exists:
			line.DiscrepancyCode = "MISSING_IN_POS"
			line.DiscrepancyPaisa = row.GrossPaisa
			line.DiscrepancyNote = "Order on aggregator payout CSV not found in POS."
		case posOrd.State == StatePartnerCompensationClaim && row.NetPayoutPaisa < posOrd.CompensationClaimPaisa-100:
			line.DiscrepancyCode = "LATE_CANCEL_CLAIM_UNPAID"
			line.DiscrepancyPaisa = posOrd.CompensationClaimPaisa - row.NetPayoutPaisa
			line.DiscrepancyNote = "Post-cook cancellation compensation claim underpaid."
		case row.CommissionPaisa > expectedComm+100:
			line.DiscrepancyCode = "COMMISSION_OVERCHARGE"
			line.DiscrepancyPaisa = row.CommissionPaisa - expectedComm
			line.DiscrepancyNote = "Commission exceeds contracted platform rate."
		case int64(math.Abs(float64(row.GrossPaisa-posOrd.AggregatorGrossPaisa))) > 100:
			line.DiscrepancyCode = "AMOUNT_MISMATCH"
			line.DiscrepancyPaisa = row.GrossPaisa - posOrd.AggregatorGrossPaisa
			line.DiscrepancyNote = "Statement gross differs from POS aggregator gross."
		}

		if line.DiscrepancyCode != "MATCHED" {
			discrepancyCount++
			discrepancyTotal += int64(math.Abs(float64(line.DiscrepancyPaisa)))
		}

		totalNet += row.NetPayoutPaisa
		totalComm += row.CommissionPaisa
		totalPromo += row.PromoDiscountPaisa
		totalWHT += row.WHTPaisa
		lines = append(lines, line)
	}

	// Detect POS orders missing from the aggregator payout statement
	for _, posOrd := range posByID {
		if matched[posOrd.AggregatorOrderID] {
			continue
		}
		code := "MISSING_PAYOUT"
		expected := posOrd.AggregatorGrossPaisa
		note := "POS order missing from aggregator payout statement."
		if posOrd.State == StatePartnerCompensationClaim {
			code = "LATE_CANCEL_CLAIM_UNPAID"
			expected = posOrd.CompensationClaimPaisa
			note = "Post-cook cancellation claim missing from payout statement."
		}
		discrepancyCount++
		discrepancyTotal += expected
		lines = append(lines, ReconciledPayoutLine{
			AggregatorOrderID:       posOrd.AggregatorOrderID,
			POSOrderID:              posOrd.POSOrderID,
			POSGrossPaisa:           posOrd.AggregatorGrossPaisa,
			ExpectedCommissionPaisa: posOrd.ExpectedCommissionPaisa,
			CompensationClaimPaisa:  posOrd.CompensationClaimPaisa,
			DiscrepancyCode:         code,
			DiscrepancyPaisa:        expected,
			DiscrepancyNote:         note,
		})
	}

	grossCredit1205 := totalNet + totalComm + totalPromo + totalWHT
	journal := make([]JournalLine, 0, 5)
	if totalNet > 0 {
		journal = append(journal, JournalLine{AccountCode: AccountBankAccount, AccountName: "Bank Account", DebitPaisa: totalNet})
	}
	if totalComm > 0 {
		journal = append(journal, JournalLine{AccountCode: AccountCommissionExpense, AccountName: "Aggregator Commission Expense", DebitPaisa: totalComm})
	}
	if totalPromo > 0 {
		journal = append(journal, JournalLine{AccountCode: AccountPromoDiscountExpense, AccountName: "Marketing / Promo Discount Expense", DebitPaisa: totalPromo})
	}
	if totalWHT > 0 {
		journal = append(journal, JournalLine{AccountCode: AccountAdvanceTaxWHT, AccountName: "Advance Tax / WHT Receivable", DebitPaisa: totalWHT})
	}
	if grossCredit1205 > 0 {
		journal = append(journal, JournalLine{AccountCode: AccountAggregatorReceivable, AccountName: "Aggregator Receivable Clearing", CreditPaisa: grossCredit1205})
	}

	return &PayoutReconciliationResult{
		Platform:              platform,
		StatementReference:    statementRef,
		GrossSalesPaisa:       grossCredit1205,
		CommissionPaisa:       totalComm,
		PromoDiscountPaisa:    totalPromo,
		WHTPaisa:              totalWHT,
		NetBankPayoutPaisa:    totalNet,
		DiscrepancyCount:      discrepancyCount,
		DiscrepancyTotalPaisa: discrepancyTotal,
		Lines:                 lines,
		JournalLines:          journal,
	}, nil
}
