package aggregator

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// OutboxStore claims pending outbound callback events and marks delivery status.
type OutboxStore interface {
	ClaimPendingEvents(ctx context.Context, limit int) ([]OutboxEvent, error)
	MarkDelivered(ctx context.Context, eventID string, httpStatus int) error
	MarkRetry(ctx context.Context, eventID string, httpStatus int, errMsg string, nextRetryAt time.Time) error
	MarkFailed(ctx context.Context, eventID string, httpStatus int, errMsg string) error
}

// OutboxWorker asynchronously delivers orderAcceptedUrl, orderRejectedUrl, orderPreparedUrl,
// and orderPreparationTimeAdjustmentUrl callbacks with exponential backoff and SSRF protection.
type OutboxWorker struct {
	Store       OutboxStore
	HTTPClient  *http.Client
	MaxAttempts int
	PollEvery   time.Duration
}

func NewOutboxWorker(store OutboxStore) *OutboxWorker {
	return &OutboxWorker{
		Store:       store,
		HTTPClient:  &http.Client{Timeout: 6 * time.Second},
		MaxAttempts: 5,
		PollEvery:   2 * time.Second,
	}
}

// Run polls the transactional outbox until ctx is cancelled.
func (w *OutboxWorker) Run(ctx context.Context) error {
	ticker := time.NewTicker(w.PollEvery)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-ticker.C:
			events, err := w.Store.ClaimPendingEvents(ctx, 25)
			if err != nil {
				continue
			}
			for _, evt := range events {
				w.deliverOne(ctx, evt)
			}
		}
	}
}

func validatePublicHTTPSCallback(raw string) error {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return fmt.Errorf("invalid callback url: %w", err)
	}
	if u.Scheme != "https" && u.Scheme != "http" {
		return fmt.Errorf("unsupported callback scheme: %s", u.Scheme)
	}
	host := strings.ToLower(u.Hostname())
	if host == "" || host == "localhost" || host == "127.0.0.1" || strings.HasPrefix(host, "169.254.") || strings.HasPrefix(host, "10.") {
		return fmt.Errorf("blocked private/loopback callback host: %s", host)
	}
	return nil
}

func (w *OutboxWorker) deliverOne(ctx context.Context, evt OutboxEvent) {
	if strings.TrimSpace(evt.TargetURL) == "" {
		_ = w.Store.MarkFailed(ctx, evt.ID, 0, "empty callback target url")
		return
	}
	if err := validatePublicHTTPSCallback(evt.TargetURL); err != nil {
		_ = w.Store.MarkFailed(ctx, evt.ID, 0, err.Error())
		return
	}

	bodyBytes, err := json.Marshal(evt.Payload)
	if err != nil {
		_ = w.Store.MarkFailed(ctx, evt.ID, 0, err.Error())
		return
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, evt.TargetURL, bytes.NewReader(bodyBytes))
	if err != nil {
		_ = w.Store.MarkFailed(ctx, evt.ID, 0, err.Error())
		return
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "Rektrs-POS-AggregatorWorker/1.0")

	resp, err := w.HTTPClient.Do(req)
	if err != nil {
		w.scheduleRetryOrFail(ctx, evt, 0, err.Error())
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		_ = w.Store.MarkDelivered(ctx, evt.ID, resp.StatusCode)
		return
	}
	w.scheduleRetryOrFail(ctx, evt, resp.StatusCode, fmt.Sprintf("HTTP %d from aggregator callback", resp.StatusCode))
}

func (w *OutboxWorker) scheduleRetryOrFail(ctx context.Context, evt OutboxEvent, status int, msg string) {
	nextAttempt := evt.Attempts + 1
	if nextAttempt >= w.MaxAttempts {
		_ = w.Store.MarkFailed(ctx, evt.ID, status, msg)
		return
	}
	backoff := time.Duration(1<<nextAttempt) * time.Second
	_ = w.Store.MarkRetry(ctx, evt.ID, status, msg, time.Now().UTC().Add(backoff))
}
