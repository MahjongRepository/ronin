package session

import "time"

const (
	logDropReason = "drop_reason"
	logSilence    = "silent_ms"
)

// DropReason says why a connection ended, in the words the logs use.
type DropReason string

const (
	DropPingTimeout  DropReason = "ping_timeout"
	DropSendBlocked  DropReason = "send_blocked"
	DropClientClosed DropReason = "client_closed"
	DropServerClosed DropReason = "server_closed"
	DropReplaced     DropReason = "replaced"
	DropNetworkError DropReason = "network_error"
)

func (r DropReason) losesPlayer() bool {
	switch r {
	case DropPingTimeout, DropSendBlocked, DropNetworkError:
		return true
	case DropClientClosed, DropServerClosed, DropReplaced:
	}

	return false
}

func silenceMillis(conn Connection, now time.Time) int64 {
	return max(0, now.Sub(conn.SilentSince(now)).Milliseconds())
}
