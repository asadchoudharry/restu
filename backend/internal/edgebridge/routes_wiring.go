package edgebridge

import (
	"encoding/json"
	"net/http"
	"time"
)

// RegisterRoutes attaches EDGE-01 conflict audit, guardrail configuration, causal replay, and peripheral test routes
// alongside existing POS/Edge routes without altering any existing endpoint contract.
func RegisterRoutes(
	mux *http.ServeMux,
	store *ConflictStore,
	rlsMiddleware func(http.Handler) http.Handler,
	managerAuth func(http.Handler) http.Handler,
) {
	mux.Handle("POST /api/v1/edge/conflicts/{id}/sign-off", rlsMiddleware(managerAuth(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conflictID := r.PathValue("id")
		tenantID := r.Header.Get("X-Rektrs-Tenant")
		var body struct {
			ManagerID   string `json:"manager_id"`
			ManagerName string `json:"manager_name"`
			Note        string `json:"note"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		if err := store.ManagerSignOff(r.Context(), tenantID, conflictID, body.ManagerID, body.ManagerName, body.Note); err != nil {
			http.Error(w, err.Error(), http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"ok":            true,
			"conflict_id":   conflictID,
			"status":        ConflictManagerSignedOff,
			"signed_off_at": time.Now().UTC(),
		})
	}))))

	mux.Handle("POST /api/v1/edge/peripherals/caller-id-test", rlsMiddleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			RawFrame string `json:"raw_frame"`
			Port     string `json:"port"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			http.Error(w, "invalid payload", http.StatusBadRequest)
			return
		}
		ev, ok := ParseCallerIDSerialBuffer(body.RawFrame, body.Port, time.Now().UTC())
		if !ok {
			http.Error(w, "could not parse AT+VCID=1 Caller-ID frame", http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(ev)
	})))
}
