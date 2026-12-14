package catalog

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"time"
)

var (
	ErrInvalidEAN    = errors.New("barcode must be 4 to 18 numeric digits")
	ErrProductMissed = errors.New("product not found in Open Food Facts")
	eanRegex         = regexp.MustCompile(`^[0-9]{4,18}$`)
)

// BarcodeLookupResult is cached for 30 days in `barcode_lookup_cache`.
type BarcodeLookupResult struct {
	EAN          string    `json:"ean"`
	Found        bool      `json:"found"`
	ProductName  string    `json:"product_name"`
	Brand        string    `json:"brand"`
	ThumbnailURL string    `json:"thumbnail_url,omitempty"`
	Allergens    []string  `json:"allergens"`
	FromCache    bool      `json:"from_cache"`
	FetchedAt    time.Time `json:"fetched_at"`
}

// BarcodeCacheStore abstracts local PostgreSQL `barcode_lookup_cache` (30-day TTL).
type BarcodeCacheStore interface {
	GetValid(ctx context.Context, ean string, now time.Time) (*BarcodeLookupResult, error)
	Upsert(ctx context.Context, res BarcodeLookupResult, expiresAt time.Time) error
}

// OpenFoodFactsClient enforces a strict 2s timeout and never blocks manual catalog entry.
type OpenFoodFactsClient struct {
	Cache  BarcodeCacheStore
	Client *http.Client
}

func NewOpenFoodFactsClient(cache BarcodeCacheStore) *OpenFoodFactsClient {
	return &OpenFoodFactsClient{
		Cache:  cache,
		Client: &http.Client{Timeout: 2 * time.Second},
	}
}

// NormalizeStandardAllergens maps Open Food Facts tags to Rektrs canonical Allergen chips.
func NormalizeStandardAllergens(tags []string, ingredients string) []string {
	joined := strings.ToLower(strings.Join(tags, " ") + " " + ingredients)
	ordered := []struct {
		Label    string
		Keywords []string
	}{
		{"Gluten", []string{"gluten", "wheat", "barley"}},
		{"Dairy", []string{"milk", "dairy", "cheese", "whey", "butter"}},
		{"Nuts", []string{"nut", "peanut", "almond", "hazelnut", "cashew", "pistachio"}},
		{"Soy", []string{"soy", "soya"}},
		{"Eggs", []string{"egg"}},
	}
	out := make([]string, 0, len(ordered))
	for _, spec := range ordered {
		for _, kw := range spec.Keywords {
			if strings.Contains(joined, kw) {
				out = append(out, spec.Label)
				break
			}
		}
	}
	return out
}

// Lookup checks the 30-day PostgreSQL cache before calling world.openfoodfacts.org (2s timeout).
func (c *OpenFoodFactsClient) Lookup(ctx context.Context, rawEAN string) (*BarcodeLookupResult, error) {
	ean := strings.TrimSpace(rawEAN)
	if !eanRegex.MatchString(ean) {
		return nil, ErrInvalidEAN
	}

	now := time.Now().UTC()
	if c.Cache != nil {
		if cached, err := c.Cache.GetValid(ctx, ean, now); err == nil && cached != nil {
			cached.FromCache = true
			if !cached.Found {
				return nil, ErrProductMissed
			}
			return cached, nil
		}
	}

	reqCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()

	url := fmt.Sprintf("https://world.openfoodfacts.org/api/v2/product/%s.json?fields=product_name,brands,allergens_tags,ingredients_text,image_front_small_url", ean)
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, url, nil)
	if err != nil {
		return nil, ErrProductMissed
	}
	req.Header.Set("User-Agent", "RektrsPOS/3.1 (catalog-barcode-lookup)")

	resp, err := c.Client.Do(req)
	if err != nil {
		return nil, ErrProductMissed
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, ErrProductMissed
	}

	var payload struct {
		Status  int `json:"status"`
		Product struct {
			ProductName        string   `json:"product_name"`
			Brands             string   `json:"brands"`
			AllergensTags      []string `json:"allergens_tags"`
			IngredientsText    string   `json:"ingredients_text"`
			ImageFrontSmallURL string   `json:"image_front_small_url"`
		} `json:"product"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil || payload.Status != 1 || strings.TrimSpace(payload.Product.ProductName) == "" {
		return nil, ErrProductMissed
	}

	thumb := ""
	if strings.HasPrefix(payload.Product.ImageFrontSmallURL, "https://images.openfoodfacts.org/") {
		thumb = payload.Product.ImageFrontSmallURL
	}
	brand := strings.TrimSpace(strings.Split(payload.Product.Brands, ",")[0])
	res := BarcodeLookupResult{
		EAN:          ean,
		Found:        true,
		ProductName:  strings.TrimSpace(payload.Product.ProductName),
		Brand:        brand,
		ThumbnailURL: thumb,
		Allergens:    NormalizeStandardAllergens(payload.Product.AllergensTags, payload.Product.IngredientsText),
		FromCache:    false,
		FetchedAt:    now,
	}

	if c.Cache != nil {
		_ = c.Cache.Upsert(ctx, res, now.Add(30*24*time.Hour))
	}
	return &res, nil
}

// Item86Event is broadcast asynchronously to M-10 (Aggregator Hub), M-11 (Webstore), and M-13 (Menu Board TV).
type Item86Event struct {
	TenantID  string    `json:"tenant_id"`
	ItemID    string    `json:"item_id"`
	ItemName  string    `json:"item_name"`
	SoldOut86 bool      `json:"sold_out_86"`
	Surfaces  []string  `json:"surfaces"`
	EmittedAt time.Time `json:"emitted_at"`
}

// Item86Subscriber receives async 86 fan-out notifications.
type Item86Subscriber func(ctx context.Context, evt Item86Event)

// FanOut86Publisher dispatches 86 state changes asynchronously without slowing the core 86 toggle API.
type FanOut86Publisher struct {
	Subscribers []Item86Subscriber
}

func (p *FanOut86Publisher) PublishAsync(evt Item86Event) {
	if len(evt.Surfaces) == 0 {
		evt.Surfaces = []string{"TILL", "QR_MENU", "M-10_AGGREGATORS", "M-11_WEBSTORE", "M-13_MENU_TV"}
	}
	for _, sub := range p.Subscribers {
		fn := sub
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			fn(ctx, evt)
		}()
	}
}
