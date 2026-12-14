package modulegate

import "net/http"

// MountModuleGatedRoutes demonstrates the exact additive wiring onto an existing
// Go 1.24 http.ServeMux without altering any CORE-01..06 routes (Auth, Shifts,
// Orders, Payments, Close-Z, or Core Ledger).
//
// Example wiring in cmd/api/main.go:
//
//	gate := &modulegate.Gate{
//	    Store:          pgModuleStore,        // reuses existing pgxpool + RLS middleware
//	    ResolveTenant:  auth.TenantFromReq,   // reuses existing Keycloak OIDC / Staff PIN claims
//	    EncryptSecret:  vault.EncryptAESGCM,  // reuses existing AES-256-GCM BYOC vault
//	    TestConnection: plugins.TestEndpoint, // reuses existing SSRF-safe HTTP client
//	}
//	gate.RegisterRoutes(mux)
//	modulegate.MountModuleGatedRoutes(mux, gate, moduleHandlers)
type OptionalHandlers struct {
	KDSBump               http.Handler // M-01
	FloorTables           http.Handler // M-02
	SplitCheck            http.Handler // M-03
	MandiInventory        http.Handler // M-04
	RiderDispatch         http.Handler // M-06
	CorporateKhata        http.Handler // M-07
	QROrderCheckout       http.Handler // M-09
	AggregatorDispatch    http.Handler // M-10
	WebstoreCheckout      http.Handler // M-11
	WorkforcePayroll      http.Handler // M-12
	ReviewInterceptor     http.Handler // M-14
	SendqonDispatch       http.Handler // P-07
	WhatsAppAIBot         http.Handler // E-01
}

// MountModuleGatedRoutes wraps only optional module routes with gate.RequireModule(...)
// so unactivated modules fail closed with HTTP 403 MODULE_NOT_ACTIVE.
func MountModuleGatedRoutes(mux *http.ServeMux, gate *Gate, h OptionalHandlers) {
	mount := func(pattern, moduleID string, handler http.Handler) {
		if handler == nil {
			return
		}
		mux.Handle(pattern, gate.RequireModule(moduleID)(handler))
	}

	mount("POST /api/v1/kds/tickets/{id}/bump", "M-01", h.KDSBump)
	mount("POST /api/v1/floor/tables/{id}/action", "M-02", h.FloorTables)
	mount("POST /api/v1/orders/{id}/split", "M-03", h.SplitCheck)
	mount("POST /api/v1/inventory/mandi-buy", "M-04", h.MandiInventory)
	mount("POST /api/v1/delivery/assign", "M-06", h.RiderDispatch)
	mount("POST /api/v1/customers/corporate-invoice", "M-07", h.CorporateKhata)
	mount("POST /api/v1/guest/qr-checkout", "M-09", h.QROrderCheckout)
	mount("POST /api/v1/webhooks/aggregators/{platform}/dispatch", "M-10", h.AggregatorDispatch)
	mount("POST /api/v1/webstore/checkout", "M-11", h.WebstoreCheckout)
	mount("POST /api/v1/workforce/run-payroll", "M-12", h.WorkforcePayroll)
	mount("POST /api/v1/feedback/submit", "M-14", h.ReviewInterceptor)
	mount("POST /api/v1/comms/sendqon", "P-07", h.SendqonDispatch)
	mount("POST /api/v1/enterprise/ai-whatsapp-parse", "E-01", h.WhatsAppAIBot)
}
