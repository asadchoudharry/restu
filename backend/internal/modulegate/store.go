package modulegate

import (
	"context"
	"time"
)

// Store abstracts PostgreSQL 16 RLS-isolated persistence for tenant_active_modules,
// module_dependencies, and tenant_plugin_credentials.
// Implementations reuse the existing Rektrs pgxpool with `SET LOCAL app.current_tenant_id`.
type Store interface {
	// ListTenantModules returns the full module catalog merged with tenant_active_modules + BYOC status.
	ListTenantModules(ctx context.Context, tenantID string) ([]TenantModuleState, error)

	// GetActiveModuleIDs returns all CORE-01..06 plus ACTIVE or non-expired TRIAL module IDs.
	GetActiveModuleIDs(ctx context.Context, tenantID string) ([]string, error)

	// IsModuleActive returns true iff moduleID is core or ACTIVE / non-expired TRIAL for tenantID.
	IsModuleActive(ctx context.Context, tenantID string, moduleID string) (bool, error)

	// ListDependenciesForModule returns HARD and ANY_OF_GROUP rules for moduleID.
	ListDependenciesForModule(ctx context.Context, moduleID string) ([]DependencyRule, error)

	// UpsertTenantModulesTx atomically updates one or more module rows inside a single RLS transaction
	// and appends an immutable audit_log entry.
	UpsertTenantModulesTx(
		ctx context.Context,
		tenantID string,
		actorUserID string,
		updates []ModuleActivationUpdate,
	) error

	// SavePluginCredentialTx encrypts (AES-256-GCM) and upserts BYOC plugin credentials and activates the plugin.
	SavePluginCredentialTx(
		ctx context.Context,
		tenantID string,
		actorUserID string,
		req BYOCWizardRequest,
		encryptedEnvelopeJSON []byte,
		secretPreview string,
		testOK bool,
		testDetail string,
	) error
}

// ModuleActivationUpdate describes a single row change inside UpsertTenantModulesTx.
type ModuleActivationUpdate struct {
	ModuleID    string
	Status      ModuleStatus
	TrialEndsAt *time.Time
	BillingTier string
}

// Canonical PostgreSQL 16 RLS SQL statements (parameterized; run inside tx after SET LOCAL app.current_tenant_id).
const (
	SQLSelectActiveModuleIDs = `
SELECT c.module_id
FROM module_catalog c
LEFT JOIN tenant_active_modules t
       ON t.module_id = c.module_id
      AND t.tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
WHERE c.is_core = TRUE
   OR t.status = 'ACTIVE'
   OR (t.status = 'TRIAL' AND t.trial_ends_at > NOW())
ORDER BY c.module_id ASC;`

	SQLSelectTenantModuleCatalog = `
SELECT
    c.module_id,
    c.name,
    c.short_name,
    c.layer::text,
    COALESCE(t.billing_tier, c.billing_tier) AS billing_tier,
    c.monthly_price_pkr,
    c.is_core,
    c.requires_byoc,
    CASE
        WHEN c.is_core THEN 'ACTIVE'
        WHEN t.status = 'TRIAL' AND t.trial_ends_at <= NOW() THEN 'DISABLED'
        ELSE COALESCE(t.status::text, 'DISABLED')
    END AS effective_status,
    t.trial_ends_at,
    COALESCE(p.last_test_ok, FALSE) AS wizard_configured,
    COALESCE(p.secret_preview, '') AS secret_preview
FROM module_catalog c
LEFT JOIN tenant_active_modules t
       ON t.module_id = c.module_id
      AND t.tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
LEFT JOIN tenant_plugin_credentials p
       ON p.module_id = c.module_id
      AND p.tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid
ORDER BY c.is_core DESC, c.module_id ASC;`

	SQLUpsertTenantModule = `
INSERT INTO tenant_active_modules (
    tenant_id, module_id, status, trial_ends_at, billing_tier, activated_by, activated_at, disabled_at, updated_at
)
VALUES (
    $1::uuid,
    $2,
    $3::tenant_module_status_enum,
    $4,
    $5,
    NULLIF($6, '')::uuid,
    CASE WHEN $3 IN ('ACTIVE', 'TRIAL') THEN NOW() ELSE NULL END,
    CASE WHEN $3 = 'DISABLED' THEN NOW() ELSE NULL END,
    NOW()
)
ON CONFLICT (tenant_id, module_id)
DO UPDATE SET
    status        = EXCLUDED.status,
    trial_ends_at = EXCLUDED.trial_ends_at,
    billing_tier  = EXCLUDED.billing_tier,
    activated_by  = COALESCE(EXCLUDED.activated_by, tenant_active_modules.activated_by),
    activated_at  = COALESCE(EXCLUDED.activated_at, tenant_active_modules.activated_at),
    disabled_at   = EXCLUDED.disabled_at,
    updated_at    = NOW();`
)
