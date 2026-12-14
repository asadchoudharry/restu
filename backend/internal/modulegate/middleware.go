package modulegate

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"time"
)

// TenantResolver extracts the verified tenant_id and actor user_id from the existing auth/RLS middleware context.
type TenantResolver func(r *http.Request) (tenantID string, actorUserID string, role string, ok bool)

// SecretEncryptor delegates to Rektrs's existing AES-256-GCM BYOC vault.
type SecretEncryptor func(plaintext string) (envelopeJSON []byte, preview string, err error)

// ConnectionTester performs an SSRF-safe live handshake test for Step 2 of the BYOC wizard.
type ConnectionTester func(ctx context.Context, req BYOCWizardRequest) BYOCWizardTestResult

// Gate provides fail-closed HTTP middleware and Operqon module management handlers.
type Gate struct {
	Store          Store
	ResolveTenant  TenantResolver
	EncryptSecret  SecretEncryptor
	TestConnection ConnectionTester
}

// RequireModule returns lightweight fail-closed HTTP middleware.
// If the tenant does not have moduleID active (or its 14-day trial expired), it returns 403 MODULE_NOT_ACTIVE
// without touching or altering existing core routes.
func (g *Gate) RequireModule(moduleID string) func(http.Handler) http.Handler {
	normalized := strings.ToUpper(strings.TrimSpace(moduleID))
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if slices.Contains(CoreModuleIDs, normalized) {
				next.ServeHTTP(w, r)
				return
			}

			tenantID, _, _, ok := g.ResolveTenant(r)
			if !ok || tenantID == "" {
				writeJSON(w, http.StatusUnauthorized, map[string]any{
					"error":   "UNAUTHORIZED",
					"message": "Authenticated tenant context is required.",
				})
				return
			}

			active, err := g.Store.IsModuleActive(r.Context(), tenantID, normalized)
			if err != nil {
				// Fail closed on DB/RLS error
				writeJSON(w, http.StatusServiceUnavailable, map[string]any{
					"error":     "MODULE_GATE_UNAVAILABLE",
					"module_id": normalized,
					"message":   "Unable to verify module entitlement.",
				})
				return
			}

			if !active {
				writeJSON(w, http.StatusForbidden, map[string]any{
					"error":     "MODULE_NOT_ACTIVE",
					"module_id": normalized,
					"message":   "Module " + normalized + " is not active for this branch. Activate it in the Operqon App Store.",
				})
				return
			}

			next.ServeHTTP(w, r)
		})
	}
}

// ResolveDependencies evaluates HARD rules (e.g. E-01/M-14 -> P-07) and ANY_OF_GROUP rules
// (e.g. M-09/M-11 -> at least one of P-04, P-05, P-06).
func ResolveDependencies(activeSet map[string]bool, rules []DependencyRule) DependencyResolution {
	missingHard := make([]string, 0)
	groupOptions := make(map[string][]string)
	groupPrompts := make(map[string]string)

	for _, rule := range rules {
		switch rule.Kind {
		case DependencyHard:
			if !activeSet[rule.DependsOnModuleID] && !slices.Contains(missingHard, rule.DependsOnModuleID) {
				missingHard = append(missingHard, rule.DependsOnModuleID)
			}
		case DependencyAnyOfGroup:
			group := rule.RequirementGroup
			if group == "" {
				group = "CHOICE_REQUIRED"
			}
			if !slices.Contains(groupOptions[group], rule.DependsOnModuleID) {
				groupOptions[group] = append(groupOptions[group], rule.DependsOnModuleID)
			}
			if rule.Prompt != "" && groupPrompts[group] == "" {
				groupPrompts[group] = rule.Prompt
			}
		}
	}

	missingGroups := make([]AnyOfGroupRequirement, 0)
	for group, opts := range groupOptions {
		anyActive := false
		for _, opt := range opts {
			if activeSet[opt] {
				anyActive = true
				break
			}
		}
		if !anyActive {
			missingGroups = append(missingGroups, AnyOfGroupRequirement{
				Group:   group,
				Options: opts,
				Prompt:  groupPrompts[group],
			})
		}
	}

	return DependencyResolution{
		Satisfied:               len(missingHard) == 0 && len(missingGroups) == 0,
		MissingHardDependencies: missingHard,
		MissingAnyOfGroups:      missingGroups,
	}
}

// EnrichSessionContext appends `active_modules[]` to the existing GET /api/v1/session/context map
// without breaking any existing session or role claims.
func (g *Gate) EnrichSessionContext(ctx context.Context, tenantID string, existingPayload map[string]any) error {
	ids, err := g.Store.GetActiveModuleIDs(ctx, tenantID)
	if err != nil {
		return err
	}
	existingPayload["active_modules"] = ids
	return nil
}

// RegisterRoutes mounts additive Operqon App Store & BYOC Wizard endpoints alongside existing routes.
func (g *Gate) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/v1/modules/catalog", g.HandleListCatalog)
	mux.HandleFunc("POST /api/v1/modules/activate", g.HandleActivateModule)
	mux.HandleFunc("POST /api/v1/modules/wizard/test", g.HandleWizardTest)
	mux.HandleFunc("POST /api/v1/modules/wizard/activate", g.HandleWizardActivate)
}

func (g *Gate) HandleListCatalog(w http.ResponseWriter, r *http.Request) {
	tenantID, _, _, ok := g.ResolveTenant(r)
	if !ok || tenantID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "UNAUTHORIZED"})
		return
	}
	modules, err := g.Store.ListTenantModules(r.Context(), tenantID)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": "CATALOG_LOAD_FAILED"})
		return
	}
	activeIDs, _ := g.Store.GetActiveModuleIDs(r.Context(), tenantID)
	writeJSON(w, http.StatusOK, map[string]any{
		"modules":        modules,
		"active_modules": activeIDs,
	})
}

func (g *Gate) HandleActivateModule(w http.ResponseWriter, r *http.Request) {
	tenantID, actorID, role, ok := g.ResolveTenant(r)
	if !ok || tenantID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "UNAUTHORIZED"})
		return
	}
	if role != "OWNER" && role != "MANAGER" && role != "PLATFORM_ADMIN" {
		writeJSON(w, http.StatusForbidden, map[string]any{
			"error":   "FORBIDDEN",
			"message": "Owner or Manager privileges are required to modify active modules.",
		})
		return
	}

	var req ActivateModuleRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "INVALID_JSON"})
		return
	}

	moduleID := strings.ToUpper(strings.TrimSpace(req.ModuleID))
	if slices.Contains(CoreModuleIDs, moduleID) {
		writeJSON(w, http.StatusConflict, map[string]any{
			"error":   "CORE_MODULE_IMMUTABLE",
			"message": "Thin Core modules remain active permanently.",
		})
		return
	}

	targetStatus := ModuleStatus(strings.ToUpper(strings.TrimSpace(req.Status)))
	if targetStatus != StatusActive && targetStatus != StatusTrial && targetStatus != StatusDisabled {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "INVALID_STATUS"})
		return
	}

	var trialEndsAt *time.Time
	if targetStatus == StatusTrial {
		exp := time.Now().UTC().Add(14 * 24 * time.Hour)
		trialEndsAt = &exp
	}

	updates := []ModuleActivationUpdate{
		{
			ModuleID:    moduleID,
			Status:      targetStatus,
			TrialEndsAt: trialEndsAt,
			BillingTier: defaultStr(req.BillingTier, "ALA_CARTE"),
		},
	}

	if targetStatus == StatusActive || targetStatus == StatusTrial {
		activeIDs, err := g.Store.GetActiveModuleIDs(r.Context(), tenantID)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"error": "ENTITLEMENT_LOOKUP_FAILED"})
			return
		}
		activeSet := make(map[string]bool, len(activeIDs))
		for _, id := range activeIDs {
			activeSet[id] = true
		}

		rules, err := g.Store.ListDependenciesForModule(r.Context(), moduleID)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"error": "DEPENDENCY_LOOKUP_FAILED"})
			return
		}
		res := ResolveDependencies(activeSet, rules)

		if !res.Satisfied {
			if !req.ActivateDependencies {
				writeJSON(w, http.StatusConflict, map[string]any{
					"error":                     "MISSING_DEPENDENCIES",
					"module_id":                 moduleID,
					"missing_hard_dependencies": res.MissingHardDependencies,
					"missing_any_of_groups":     res.MissingAnyOfGroups,
				})
				return
			}

			// Bundle all missing HARD dependencies
			for _, depID := range res.MissingHardDependencies {
				updates = append(updates, ModuleActivationUpdate{
					ModuleID:    depID,
					Status:      targetStatus,
					TrialEndsAt: trialEndsAt,
					BillingTier: defaultStr(req.BillingTier, "BUNDLE"),
				})
			}

			// Bundle user-selected (or default first) option for each missing ANY_OF_GROUP
			for _, grp := range res.MissingAnyOfGroups {
				chosen := ""
				for _, candidate := range req.SelectedGroupModuleIDs {
					if slices.Contains(grp.Options, strings.ToUpper(candidate)) {
						chosen = strings.ToUpper(candidate)
						break
					}
				}
				if chosen == "" && len(grp.Options) > 0 {
					chosen = grp.Options[0]
				}
				if chosen != "" {
					updates = append(updates, ModuleActivationUpdate{
						ModuleID:    chosen,
						Status:      StatusActive,
						BillingTier: "BYOC_PLUGIN",
					})
				}
			}
		}
	}

	if err := g.Store.UpsertTenantModulesTx(r.Context(), tenantID, actorID, updates); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": "MODULE_UPDATE_FAILED"})
		return
	}

	activeIDs, _ := g.Store.GetActiveModuleIDs(r.Context(), tenantID)
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":             true,
		"module_id":      moduleID,
		"status":         targetStatus,
		"active_modules": activeIDs,
	})
}

func (g *Gate) HandleWizardTest(w http.ResponseWriter, r *http.Request) {
	_, _, role, ok := g.ResolveTenant(r)
	if !ok || (role != "OWNER" && role != "MANAGER" && role != "PLATFORM_ADMIN") {
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "FORBIDDEN"})
		return
	}
	var req BYOCWizardRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "INVALID_JSON"})
		return
	}
	if strings.TrimSpace(req.MerchantID) == "" || strings.TrimSpace(req.SecretKey) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]any{
			"ok":     false,
			"detail": "Merchant / Store ID and API Secret Key are required before testing.",
		})
		return
	}
	result := g.TestConnection(r.Context(), req)
	status := http.StatusOK
	if !result.OK {
		status = http.StatusBadGateway
	}
	writeJSON(w, status, result)
}

func (g *Gate) HandleWizardActivate(w http.ResponseWriter, r *http.Request) {
	tenantID, actorID, role, ok := g.ResolveTenant(r)
	if !ok || tenantID == "" || (role != "OWNER" && role != "MANAGER" && role != "PLATFORM_ADMIN") {
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "FORBIDDEN"})
		return
	}
	var req BYOCWizardRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "INVALID_JSON"})
		return
	}
	envelope, preview, err := g.EncryptSecret(strings.TrimSpace(req.SecretKey))
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": "VAULT_ENCRYPTION_FAILED"})
		return
	}
	testRes := g.TestConnection(r.Context(), req)
	if err := g.Store.SavePluginCredentialTx(
		r.Context(),
		tenantID,
		actorID,
		req,
		envelope,
		preview,
		testRes.OK,
		testRes.Detail,
	); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": "PLUGIN_SAVE_FAILED"})
		return
	}
	activeIDs, _ := g.Store.GetActiveModuleIDs(r.Context(), tenantID)
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":             true,
		"module_id":      strings.ToUpper(strings.TrimSpace(req.ModuleID)),
		"secret_preview": preview,
		"test_result":    testRes,
		"active_modules": activeIDs,
	})
}

func defaultStr(v, fallback string) string {
	if strings.TrimSpace(v) == "" {
		return fallback
	}
	return strings.TrimSpace(v)
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}
