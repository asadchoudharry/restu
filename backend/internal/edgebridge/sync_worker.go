package edgebridge

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"
)

var (
	ErrOnlineTenderBlockedOffline = errors.New("ONLINE_TENDER_OFFLINE_BLOCKED")
	ErrOfflineCreditBufferCap     = errors.New("OFFLINE_CREDIT_BUFFER_CAP_EXCEEDED")
	ErrConflictNotFound           = errors.New("OFFLINE_CONFLICT_NOT_FOUND")
)

// SortMutationsCausally orders queued LAN outbox entries strictly by:
// SHIFT_OPEN -> ORDER_CREATE -> PAYMENT_CAPTURE -> STOCK_DEPLETION -> CLOSE_Z,
// breaking ties deterministically by QueuedAt ascending and IdempotencyKey.
func SortMutationsCausally(items []OutboxMutation) []OutboxMutation {
	out := make([]OutboxMutation, len(items))
	copy(out, items)
	sort.SliceStable(out, func(i, j int) bool {
		ri, rj := out[i].Stage.CausalRank(), out[j].Stage.CausalRank()
		if ri != rj {
			return ri < rj
		}
		if !out[i].QueuedAt.Equal(out[j].QueuedAt) {
			return out[i].QueuedAt.Before(out[j].QueuedAt)
		}
		return out[i].IdempotencyKey < out[j].IdempotencyKey
	})
	return out
}

// ValidateOfflineTenderGuardrail enforces fail-closed on online-only tenders while offline
// unless explicitly logged as a manual external-slip fallback with a non-empty reference ID.
func ValidateOfflineTenderGuardrail(t OfflineTenderInput, cfg OfflineGuardrailConfig) error {
	method := strings.ToUpper(strings.TrimSpace(t.Method))
	onlineOnly := method == "CARD" || method == "JAZZCASH" || method == "EASYPAISA" || method == "RAAST"
	if !onlineOnly {
		return nil
	}
	if !cfg.RequireManualSlipRef {
		return nil
	}
	if !t.ManualExternalSlip || strings.TrimSpace(t.ExternalSlipRef) == "" {
		return fmt.Errorf("%w: %s requires manual external-slip fallback with reference ID while LAN offline", ErrOnlineTenderBlockedOffline, method)
	}
	return nil
}

// ValidateOfflineUdhaarBuffer enforces the configurable per-customer Offline Credit Buffer Cap
// (e.g. max Rs 5,000 = 500000 paisa) against the last-synced customer credit snapshot.
func ValidateOfflineUdhaarBuffer(snap CustomerCreditSnapshot, newUdhaarPaisa int64, cfg OfflineGuardrailConfig) error {
	if newUdhaarPaisa <= 0 {
		return nil
	}
	offlineExposure := snap.QueuedOfflineUdhaarPaisa + newUdhaarPaisa
	if cfg.OfflineCreditBufferCapPaisa > 0 && offlineExposure > cfg.OfflineCreditBufferCapPaisa {
		return fmt.Errorf(
			"%w: %s offline Udhaar exposure (%d paisa) exceeds offline buffer cap (%d paisa)",
			ErrOfflineCreditBufferCap,
			snap.CustomerName,
			offlineExposure,
			cfg.OfflineCreditBufferCapPaisa,
		)
	}
	return nil
}

// MutationExecutor replays a single causal stage mutation against Cloud PostgreSQL
// reusing existing idempotency keys and CoreLedger double-entry invariants.
type MutationExecutor func(ctx context.Context, m OutboxMutation) (conflicts []OfflineSyncConflict, err error)

type ReplayReport struct {
	TotalQueued     int                   `json:"total_queued"`
	ReplayedCount   int                   `json:"replayed_count"`
	FailedCount     int                   `json:"failed_count"`
	StageBreakdown  map[CausalStage]int   `json:"stage_breakdown"`
	FlaggedConflicts []OfflineSyncConflict `json:"flagged_conflicts"`
	CompletedAt     time.Time             `json:"completed_at"`
}

// ConflictStore reuses the existing Go 1.24 *sql.DB pool with PostgreSQL 16 RLS (app.current_tenant_id).
type ConflictStore struct {
	db *sql.DB
}

func NewConflictStore(db *sql.DB) *ConflictStore {
	return &ConflictStore{db: db}
}

func (s *ConflictStore) RecordConflict(ctx context.Context, c OfflineSyncConflict) error {
	if s.db == nil {
		return nil
	}
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO offline_sync_conflicts (
			tenant_id, idempotency_key, causal_stage, conflict_code, severity,
			order_id, order_number, entity_type, entity_ref, entity_name,
			delta_numeric, delta_paisa, threshold_paisa, detail, status, queued_at
		) VALUES (
			$1::uuid, $2, $3::edge_causal_stage_enum, $4::offline_conflict_code_enum, $5,
			$6, $7, $8, $9, $10,
			$11, $12, $13, $14, 'OPEN', $15
		)
		ON CONFLICT (tenant_id, idempotency_key, conflict_code, entity_ref) DO NOTHING
	`,
		c.TenantID, c.IdempotencyKey, string(c.CausalStage), string(c.ConflictCode), c.Severity,
		c.OrderID, c.OrderNumber, c.EntityType, c.EntityRef, c.EntityName,
		c.DeltaNumeric, c.DeltaPaisa, c.ThresholdPaisa, c.Detail, c.QueuedAt,
	)
	return err
}

func (s *ConflictStore) ManagerSignOff(ctx context.Context, tenantID, conflictID, managerID, managerName, note string) error {
	if s.db == nil {
		return nil
	}
	res, err := s.db.ExecContext(ctx, `
		UPDATE offline_sync_conflicts
		SET status = 'MANAGER_SIGNED_OFF',
		    signed_off_by = NULLIF($3, '')::uuid,
		    signed_off_by_name = $4,
		    signed_off_note = $5,
		    signed_off_at = NOW()
		WHERE id = $1::uuid AND tenant_id = $2::uuid
	`, conflictID, tenantID, managerID, managerName, note)
	if err != nil {
		return err
	}
	rows, _ := res.RowsAffected()
	if rows == 0 {
		return ErrConflictNotFound
	}
	return nil
}

// ReplayWorker flushes local LAN outbox mutations strictly in causal order and persists
// non-blocking STOCK_NEGATIVE_SYNC / CREDIT_LIMIT_EXCEEDED conflicts without rejecting historical food orders.
func ReplayWorker(
	ctx context.Context,
	store *ConflictStore,
	mutations []OutboxMutation,
	exec MutationExecutor,
) ReplayReport {
	ordered := SortMutationsCausally(mutations)
	report := ReplayReport{
		TotalQueued:      len(ordered),
		StageBreakdown:   make(map[CausalStage]int),
		FlaggedConflicts: make([]OfflineSyncConflict, 0),
	}

	for _, m := range ordered {
		conflicts, err := exec(ctx, m)
		if err != nil {
			report.FailedCount++
			continue
		}
		report.ReplayedCount++
		report.StageBreakdown[m.Stage]++
		for _, c := range conflicts {
			if store != nil {
				_ = store.RecordConflict(ctx, c)
			}
			report.FlaggedConflicts = append(report.FlaggedConflicts, c)
		}
	}

	report.CompletedAt = time.Now().UTC()
	return report
}
