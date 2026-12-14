package modulegate

import "time"

// ModuleStatus maps directly to PostgreSQL enum tenant_module_status_enum.
type ModuleStatus string

const (
	StatusActive   ModuleStatus = "ACTIVE"
	StatusTrial    ModuleStatus = "TRIAL"
	StatusDisabled ModuleStatus = "DISABLED"
)

// DependencyKind maps directly to module_dependency_kind_enum.
type DependencyKind string

const (
	DependencyHard       DependencyKind = "HARD"
	DependencyAnyOfGroup DependencyKind = "ANY_OF_GROUP"
)

// CoreModuleIDs are always enabled for every tenant at Rs 0/mo (Thin Core).
var CoreModuleIDs = []string{
	"CORE-01",
	"CORE-02",
	"CORE-03",
	"CORE-04",
	"CORE-05",
	"CORE-06",
}

// TenantModuleState represents a tenant's effective activation state for one module.
type TenantModuleState struct {
	TenantID         string       `json:"tenant_id"`
	ModuleID         string       `json:"module_id"`
	Name             string       `json:"name"`
	ShortName        string       `json:"short_name"`
	Layer            string       `json:"layer"`
	BillingTier      string       `json:"billing_tier"`
	MonthlyPricePKR  int          `json:"monthly_price_pkr"`
	IsCore           bool         `json:"is_core"`
	RequiresBYOC     bool         `json:"requires_byoc"`
	Status           ModuleStatus `json:"status"`
	TrialEndsAt      *time.Time   `json:"trial_ends_at,omitempty"`
	WizardConfigured bool         `json:"wizard_configured"`
	SecretPreview    string       `json:"secret_preview,omitempty"`
}

// IsEffectivelyActive enforces fail-closed trial expiration checks.
func (m TenantModuleState) IsEffectivelyActive(now time.Time) bool {
	if m.IsCore {
		return true
	}
	switch m.Status {
	case StatusActive:
		return true
	case StatusTrial:
		return m.TrialEndsAt != nil && m.TrialEndsAt.After(now)
	default:
		return false
	}
}

// DependencyRule models an edge from module_dependencies.
type DependencyRule struct {
	ModuleID          string         `json:"module_id"`
	DependsOnModuleID string         `json:"depends_on_module_id"`
	Kind              DependencyKind `json:"dependency_kind"`
	RequirementGroup  string         `json:"requirement_group"`
	Prompt            string         `json:"auto_bundle_prompt"`
}

// AnyOfGroupRequirement represents a choice group (e.g. PAYMENT_GATEWAY: P-04 | P-05 | P-06).
type AnyOfGroupRequirement struct {
	Group   string   `json:"group"`
	Options []string `json:"options"`
	Prompt  string   `json:"prompt"`
}

// DependencyResolution captures unsatisfied hard dependencies and choice groups.
type DependencyResolution struct {
	Satisfied               bool                    `json:"satisfied"`
	MissingHardDependencies []string                `json:"missing_hard_dependencies"`
	MissingAnyOfGroups      []AnyOfGroupRequirement `json:"missing_any_of_groups"`
}

// ActivateModuleRequest is submitted by the Operqon App Store UI.
type ActivateModuleRequest struct {
	ModuleID               string   `json:"module_id"`
	Status                 string   `json:"status"` // ACTIVE | TRIAL | DISABLED
	BillingTier            string   `json:"billing_tier,omitempty"`
	ActivateDependencies   bool     `json:"activate_dependencies"`
	SelectedGroupModuleIDs []string `json:"selected_group_module_ids,omitempty"`
}

// BYOCWizardRequest is submitted by the 3-step Guided Plugin Wizard.
type BYOCWizardRequest struct {
	ModuleID     string `json:"module_id"`
	MerchantID   string `json:"merchant_id"`
	EndpointMode string `json:"endpoint_mode"` // CLOUD | LOCAL_POS
	EndpointURL  string `json:"endpoint_url"`
	SecretKey    string `json:"secret_key"`
}

// BYOCWizardTestResult reports the live handshake result in Step 2 of the wizard.
type BYOCWizardTestResult struct {
	OK          bool   `json:"ok"`
	HTTPStatus  int    `json:"http_status"`
	Detail      string `json:"detail"`
	TestedAt    string `json:"tested_at"`
	MaskedKey   string `json:"masked_key,omitempty"`
}
