package payments

import "testing"

func TestCalculateProportionalDualTax_CashDigitalMixedAndRemainder(t *testing.T) {
	cfg := TaxConfig{CashTaxBps: 1600, DigitalTaxBps: 800, DualTaxEnabled: true}

	// 100% Cash -> 16%
	cashRes, err := CalculateProportionalDualTax(100000, []TenderInput{
		{TenderLineID: "t1", Method: "CASH", AmountPaisa: 116000},
	}, cfg)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if cashRes.CashTaxPaisa != 16000 || cashRes.DigitalTaxPaisa != 0 || cashRes.SavingsVsCashPaisa != 0 {
		t.Fatalf("cash tax mismatch: %+v", cashRes)
	}

	// 100% Digital -> 8%, saves Rs 80 (8000 paisa)
	digRes, err := CalculateProportionalDualTax(100000, []TenderInput{
		{TenderLineID: "t1", Method: "RAAST", AmountPaisa: 108000},
	}, cfg)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if digRes.DigitalTaxPaisa != 8000 || digRes.CashTaxPaisa != 0 || digRes.SavingsVsCashPaisa != 8000 {
		t.Fatalf("digital tax mismatch: %+v", digRes)
	}

	// Mixed tender with deterministic 1-paisa remainder assigned to first tender line
	mixedRes, err := CalculateProportionalDualTax(100001, []TenderInput{
		{TenderLineID: "t1", Method: "CASH", AmountPaisa: 50000},
		{TenderLineID: "t2", Method: "CARD", AmountPaisa: 50000},
	}, cfg)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if mixedRes.Allocations[0].TaxableBasePaisa != 50001 || mixedRes.Allocations[1].TaxableBasePaisa != 50000 {
		t.Fatalf("remainder must go to first tender line: %+v", mixedRes.Allocations)
	}
	if mixedRes.CashTaxPaisa != 8000 || mixedRes.DigitalTaxPaisa != 4000 || mixedRes.TotalTaxPaisa != 12000 {
		t.Fatalf("mixed tax mismatch: %+v", mixedRes)
	}

	// Partial 50% refund reverses tax at exact original per-tender rates
	cashRev, digRev, totalRev := RefundTaxReversal(mixedRes.Allocations, 50000)
	if cashRev != 4000 || digRev != 2000 || totalRev != 6000 {
		t.Fatalf("partial refund tax reversal mismatch: cash=%d dig=%d total=%d", cashRev, digRev, totalRev)
	}
}
