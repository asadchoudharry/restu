package aggregator

import "time"

// Platform enumerates supported 3rd-party delivery aggregators.
type Platform string

const (
	PlatformFoodpanda Platform = "FOODPANDA"
	PlatformYangoFood Platform = "YANGO_FOOD"
	PlatformKraveMart Platform = "KRAVE_MART"
)

// OrderState represents the aggregator order lifecycle state machine.
type OrderState string

const (
	StateReceived                 OrderState = "RECEIVED"
	StateAccepted                 OrderState = "ACCEPTED"
	StateRejected                 OrderState = "REJECTED"
	StatePreparing                OrderState = "PREPARING"
	StateReadyForPickup           OrderState = "READY_FOR_PICKUP"
	StateHandedToPartner          OrderState = "HANDED_TO_PARTNER"
	StateCancelledPreCook         OrderState = "CANCELLED_PRE_COOK"
	StatePartnerCompensationClaim OrderState = "PARTNER_COMPENSATION_CLAIM"
)

// RiderState tracks the external aggregator courier progress.
type RiderState string

const (
	RiderWaitingAssignment RiderState = "WAITING_ASSIGNMENT"
	RiderArriving          RiderState = "RIDER_ARRIVING"
	RiderAtVendor          RiderState = "COURIER_ARRIVED_AT_VENDOR"
	RiderWaitingWarning    RiderState = "RIDER_WAITING_WARNING"
	RiderPickedUp          RiderState = "ORDER_PICKED_UP"
)

// Ledger account constants enforcing Rektrs double-entry accounting rules.
const (
	AccountBankAccount          = "1010" // Bank Account (Net payout received)
	AccountAggregatorReceivable = "1205" // Aggregator Receivable Clearing
	AccountAdvanceTaxWHT        = "1402" // Advance Tax / WHT Receivable
	AccountRevenueFB            = "4001" // Food & Beverage Revenue
	AccountOutputTaxPayable     = "2201" // PRA / FBR Output Tax Payable
	AccountCommissionExpense    = "5201" // Aggregator Commission Expense
	AccountPromoDiscountExpense = "5205" // Marketing / Promo Discount Expense
)

// CallbackURLs stores Delivery Hero / Foodpanda POS Plugin API callback endpoints.
type CallbackURLs struct {
	OrderAcceptedURL                  string `json:"orderAcceptedUrl,omitempty"`
	OrderRejectedURL                  string `json:"orderRejectedUrl,omitempty"`
	OrderPreparedURL                  string `json:"orderPreparedUrl,omitempty"`
	OrderPreparationTimeAdjustmentURL string `json:"orderPreparationTimeAdjustmentUrl,omitempty"`
	OrderPickedUpURL                  string `json:"orderPickedUpUrl,omitempty"`
}

// DispatchWebhookPayload models the inbound Foodpanda / Delivery Hero POS Plugin dispatch payload.
type DispatchWebhookPayload struct {
	Token          string `json:"token"`
	Code           string `json:"code"`
	ShortCode      string `json:"shortCode"`
	ExpeditionType string `json:"expeditionType"`
	Delivery       *struct {
		RiderPickupTime      *string `json:"riderPickupTime"`
		ExpectedDeliveryTime *string `json:"expectedDeliveryTime"`
	} `json:"delivery"`
	Customer struct {
		FirstName   string `json:"firstName"`
		LastName    string `json:"lastName"`
		MobilePhone string `json:"mobilePhone"`
	} `json:"customer"`
	Price struct {
		GrandTotal string `json:"grandTotal"`
	} `json:"price"`
	Products []struct {
		RemoteCode       string `json:"remoteCode"`
		Name             string `json:"name"`
		Quantity         int    `json:"quantity"`
		UnitPrice        string `json:"unitPrice"`
		Comment          string `json:"comment"`
		SelectedToppings []struct {
			RemoteCode string `json:"remoteCode"`
			Name       string `json:"name"`
			Price      string `json:"price"`
		} `json:"selectedToppings"`
	} `json:"products"`
	CallbackURLs CallbackURLs `json:"callbackUrls"`
}

// StatusWebhookPayload models inbound PUT /api/v1/webhooks/aggregators/{platform}/status updates.
type StatusWebhookPayload struct {
	AggregatorOrderID string `json:"aggregatorOrderId"`
	Code              string `json:"code"`
	Status            string `json:"status"` // COURIER_ARRIVED_AT_VENDOR | SHOW_RIDER_WAITING_WARNING | ORDER_PICKED_UP | ORDER_CANCELLED | CANCELED_AFTER_COOK
	Reason            string `json:"reason"`
}

// IsExternalRiderOnly implements Rule 1:
// Detect Foodpanda Own Delivery when expeditionType == "delivery" && delivery.riderPickupTime != nil.
// Completely bypasses in-house Rider Dispatch & Rider Cash Float workflow.
func (p *DispatchWebhookPayload) IsExternalRiderOnly() bool {
	return p.ExpeditionType == "delivery" && p.Delivery != nil && p.Delivery.RiderPickupTime != nil && *p.Delivery.RiderPickupTime != ""
}

// AggregatorOrder is the canonical database record for an ingested aggregator order.
type AggregatorOrder struct {
	ID                      string       `json:"id"`
	TenantID                string       `json:"tenantId"`
	Platform                Platform     `json:"platform"`
	AggregatorOrderID       string       `json:"aggregatorOrderId"`
	ShortPickupCode         string       `json:"shortPickupCode"`
	POSOrderID              string       `json:"posOrderId"`
	ExpeditionType          string       `json:"expeditionType"`
	ExternalRiderOnly       bool         `json:"externalRiderOnly"`
	RiderPickupTime         *time.Time   `json:"riderPickupTime,omitempty"`
	State                   OrderState   `json:"state"`
	RiderState              RiderState   `json:"riderState"`
	SettlementStatus        string       `json:"settlementStatus"` // SETTLED_EXTERNAL | REVERSED | CLAIM_PENDING
	LedgerAccountCode       string       `json:"ledgerAccountCode"`
	AggregatorGrossPaisa    int64        `json:"aggregatorGrossPaisa"`
	POSBaseGrossPaisa       int64        `json:"posBaseGrossPaisa"`
	ExpectedCommissionPaisa int64        `json:"expectedCommissionPaisa"`
	CompensationClaimPaisa  int64        `json:"compensationClaimPaisa"`
	PrepMinutes             int          `json:"prepMinutes"`
	CookingStartedAt        *time.Time   `json:"cookingStartedAt,omitempty"`
	PreparedAt              *time.Time   `json:"preparedAt,omitempty"`
	PickedUpAt              *time.Time   `json:"pickedUpAt,omitempty"`
	CancelledAt             *time.Time   `json:"cancelledAt,omitempty"`
	CallbackURLs            CallbackURLs `json:"callbackUrls"`
	CreatedAt               time.Time    `json:"createdAt"`
}

// JournalLine represents one balanced double-entry accounting leg in integer paisa.
type JournalLine struct {
	AccountCode string `json:"accountCode"`
	AccountName string `json:"accountName"`
	DebitPaisa  int64  `json:"debitPaisa"`
	CreditPaisa int64  `json:"creditPaisa"`
}

// OutboxEvent represents a pending outbound callback in aggregator_outbox.
type OutboxEvent struct {
	ID                string         `json:"id"`
	TenantID          string         `json:"tenantId"`
	AggregatorOrderID string         `json:"aggregatorOrderId"`
	EventType         string         `json:"eventType"` // ORDER_ACCEPTED | ORDER_REJECTED | ORDER_PREPARED | PREP_TIME_ADJUSTED
	TargetURL         string         `json:"targetUrl"`
	Payload           map[string]any `json:"payload"`
	Attempts          int            `json:"attempts"`
}
