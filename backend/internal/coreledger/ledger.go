package coreledger

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"
)

// CurrencyPrecision defines integer minor-unit decimal places per currency.
var CurrencyPrecision = map[string]int{
	"PKR": 2,
	"AED": 2,
	"SAR": 2,
	"GBP": 2,
	"KWD": 3,
	"BHD": 3,
}

// MinorUnitDecimals returns 3 for KWD/BHD and 2 for PKR/AED/SAR/GBP.
func MinorUnitDecimals(currencyCode string) int {
	if dec, ok := CurrencyPrecision[strings.ToUpper(strings.TrimSpace(currencyCode))]; ok {
		return dec
	}
	return 2
}

// JournalLine represents a single integer-minor-unit debit or credit posting.
type JournalLine struct {
	AccountCode string `json:"account_code"`
	AccountName string `json:"account_name"`
	DebitPaisa  int64  `json:"debit_paisa"`
	CreditPaisa int64  `json:"credit_paisa"`
}

// PostedJournal is returned once persisted via CoreLedger.
type PostedJournal struct {
	ID             string        `json:"id"`
	TenantID       string        `json:"tenant_id"`
	SourceModule   string        `json:"source_module"`
	IdempotencyKey string        `json:"idempotency_key"`
	Description    string        `json:"description"`
	Lines          []JournalLine `json:"lines"`
	PostedAt       time.Time     `json:"posted_at"`
}

// CoreLedger enforces that v3.1 modules (M-04, M-07, M-10, M-12, E-02..05)
// never write raw SQL to journal tables directly.
type CoreLedger interface {
	PostModuleJournal(
		ctx context.Context,
		sourceModule string,
		idempotencyKey string,
		description string,
		lines []JournalLine,
	) (*PostedJournal, error)
}

var (
	ErrEmptyJournalLines = errors.New("journal entry requires at least two lines")
	ErrUnbalancedJournal = errors.New("journal invariant violated: SUM(debit) != SUM(credit)")
	ErrNegativeAmount    = errors.New("journal line amounts must be non-negative integer minor units")
)

// ValidateBalancedLines verifies strict double-entry integer equality.
func ValidateBalancedLines(lines []JournalLine) (int64, error) {
	if len(lines) < 2 {
		return 0, ErrEmptyJournalLines
	}
	var sumDebit, sumCredit int64
	for _, l := range lines {
		if l.DebitPaisa < 0 || l.CreditPaisa < 0 {
			return 0, ErrNegativeAmount
		}
		if strings.TrimSpace(l.AccountCode) == "" {
			return 0, errors.New("account_code is required on every journal line")
		}
		sumDebit += l.DebitPaisa
		sumCredit += l.CreditPaisa
	}
	if sumDebit != sumCredit {
		return 0, fmt.Errorf("%w: debit=%d credit=%d", ErrUnbalancedJournal, sumDebit, sumCredit)
	}
	return sumDebit, nil
}

// FawazCurrencyCache caches exchange rates from cdn.jsdelivr.net/npm/@fawazahmed0/currency-api.
type FawazCurrencyCache struct {
	mu      sync.RWMutex
	ttl     time.Duration
	client  *http.Client
	entries map[string]cachedRateEntry
}

type cachedRateEntry struct {
	rates     map[string]float64
	expiresAt time.Time
}

func NewFawazCurrencyCache(ttl time.Duration) *FawazCurrencyCache {
	if ttl <= 0 {
		ttl = 6 * time.Hour
	}
	return &FawazCurrencyCache{
		ttl:     ttl,
		client:  &http.Client{Timeout: 2500 * time.Millisecond},
		entries: make(map[string]cachedRateEntry),
	}
}

// GetRates fetches rates for baseCurrency (e.g. "pkr", "aed", "sar", "kwd", "bhd").
func (c *FawazCurrencyCache) GetRates(ctx context.Context, baseCurrency string) (map[string]float64, error) {
	base := strings.ToLower(strings.TrimSpace(baseCurrency))
	if base == "" {
		base = "pkr"
	}

	c.mu.RLock()
	if hit, ok := c.entries[base]; ok && time.Now().Before(hit.expiresAt) {
		c.mu.RUnlock()
		return hit.rates, nil
	}
	c.mu.RUnlock()

	endpoint := fmt.Sprintf("https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/%s.json", base)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	resp, err := c.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("fawaz currency api status %d", resp.StatusCode)
	}
	var raw map[string]any
	if err := json.NewDecoder(resp.Body).Decode(&raw); err != nil {
		return nil, err
	}
	sub, ok := raw[base].(map[string]any)
	if !ok {
		return nil, errors.New("missing currency map in fawaz response")
	}
	rates := make(map[string]float64, len(sub))
	for k, v := range sub {
		if f, ok := v.(float64); ok {
			rates[strings.ToUpper(k)] = f
		}
	}

	c.mu.Lock()
	c.entries[base] = cachedRateEntry{rates: rates, expiresAt: time.Now().Add(c.ttl)}
	c.mu.Unlock()
	return rates, nil
}
