package edgebridge

import (
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// PeripheralEventType tags additive hardware spooler signals registered alongside ESC/POS & RJ11 drivers.
type PeripheralEventType string

const (
	PeripheralFootPedalBump PeripheralEventType = "USB_FOOT_PEDAL_BUMP"
	PeripheralScaleWeight   PeripheralEventType = "KITCHEN_SCALE_WEIGHT"
	PeripheralCallerIDRing  PeripheralEventType = "CALLER_ID_RING"
)

// FootPedalHook debounces USB HID foot-pedal closures so chefs can bump KDS tickets hands-free without double-bumping.
type FootPedalHook struct {
	mu           sync.Mutex
	debounce     time.Duration
	lastTrigger  time.Time
	keyBinding   string
	onBump       func(action string, at time.Time)
}

func NewFootPedalHook(debounce time.Duration, keyBinding string, onBump func(action string, at time.Time)) *FootPedalHook {
	if debounce <= 0 {
		debounce = 650 * time.Millisecond
	}
	if keyBinding == "" {
		keyBinding = "F8"
	}
	return &FootPedalHook{
		debounce:   debounce,
		keyBinding: keyBinding,
		onBump:     onBump,
	}
}

// HandleHIDReport decodes standard 1-byte USB HID foot-pedal bitmasks (0x01=Bump Oldest, 0x02=Recall, 0x04=Fire Held).
func (h *FootPedalHook) HandleHIDReport(mask byte, now time.Time) (accepted bool, action string) {
	if mask == 0 {
		return false, ""
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if !h.lastTrigger.IsZero() && now.Sub(h.lastTrigger) < h.debounce {
		return false, ""
	}
	h.lastTrigger = now
	switch {
	case mask&0x02 != 0:
		action = "RECALL_LAST"
	case mask&0x04 != 0:
		action = "FIRE_HELD"
	default:
		action = "BUMP_OLDEST"
	}
	if h.onBump != nil {
		h.onBump(action, now)
	}
	return true, action
}

// ScaleReading holds parsed Bluetooth/USB RS-232 kitchen scale frames for module E-06 portion QC.
type ScaleReading struct {
	Stable    bool      `json:"stable"`
	Grams     int       `json:"grams"`
	RawFrame  string    `json:"raw_frame"`
	CapturedAt time.Time `json:"captured_at"`
}

var scaleWeightPattern = regexp.MustCompile(`(?i)(ST|US)?[,:\s]*([+-]?\d+(?:\.\d+)?)\s*(kg|g|lb)`)

// ParseScaleSerialFrame parses standard Toledo/CAS/A&D RS-232 or BLE GATT ASCII frames (e.g. "ST,GS,+00248.5 g").
func ParseScaleSerialFrame(frame string, now time.Time) (ScaleReading, bool) {
	m := scaleWeightPattern.FindStringSubmatch(strings.TrimSpace(frame))
	if len(m) < 4 {
		return ScaleReading{}, false
	}
	val, err := strconv.ParseFloat(m[2], 64)
	if err != nil {
		return ScaleReading{}, false
	}
	unit := strings.ToLower(m[3])
	grams := val
	switch unit {
	case "kg":
		grams = val * 1000
	case "lb":
		grams = val * 453.592
	}
	if grams < 0 {
		grams = 0
	}
	return ScaleReading{
		Stable:     strings.ToUpper(m[1]) != "US",
		Grams:      int(grams + 0.5),
		RawFrame:   strings.TrimSpace(frame),
		CapturedAt: now,
	}, true
}

// CallerIDEvent holds parsed FSK/AT serial modem caller-ID lines for In-House Delivery intake (M-06).
type CallerIDEvent struct {
	Phone      string    `json:"phone"`
	CallerName string    `json:"caller_name"`
	LinePort   string    `json:"line_port"`
	RawFrame   string    `json:"raw_frame"`
	ReceivedAt time.Time `json:"received_at"`
}

var (
	nmbrPattern = regexp.MustCompile(`(?i)NMBR\s*=\s*([+\d\- ]{7,20})`)
	namePattern = regexp.MustCompile(`(?i)NAME\s*=\s*([^\r\n]+)`)
)

// ParseCallerIDSerialBuffer extracts Caller-ID phone and CNAM from standard AT+VCID=1 serial modem frames.
func ParseCallerIDSerialBuffer(buf string, port string, now time.Time) (CallerIDEvent, bool) {
	nm := nmbrPattern.FindStringSubmatch(buf)
	if len(nm) < 2 {
		return CallerIDEvent{}, false
	}
	phone := strings.TrimSpace(nm[1])
	callerName := "Incoming Caller"
	if na := namePattern.FindStringSubmatch(buf); len(na) >= 2 {
		cleaned := strings.TrimSpace(na[1])
		if cleaned != "" && strings.ToUpper(cleaned) != "O" && strings.ToUpper(cleaned) != "P" {
			callerName = cleaned
		}
	}
	return CallerIDEvent{
		Phone:      phone,
		CallerName: callerName,
		LinePort:   port,
		RawFrame:   strings.TrimSpace(buf),
		ReceivedAt: now,
	}, true
}
