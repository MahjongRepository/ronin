package server

import (
	"errors"
	"log/slog"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/session"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

const (
	logInvalidMessage = "invalid message"
	logEncodeFailed   = "encode message"
)

const invalidMessageReason = "Invalid message"

type Router struct {
	session *session.Manager
	log     *slog.Logger
	stats   *socketStats
}

// NewRouter returns a Router into manager that logs to logger.
func NewRouter(manager *session.Manager, logger *slog.Logger) *Router {
	return newRouter(manager, logger, &socketStats{})
}

func newRouter(manager *session.Manager, logger *slog.Logger, stats *socketStats) *Router {
	return &Router{session: manager, log: logger, stats: stats}
}

// Route parses m, a message conn's client sent, and hands it to the session.
func (r *Router) Route(conn session.Connection, m wire.Map) {
	message, err := messaging.ParseClientMessage(m)
	if err != nil {
		r.stats.malformed.Add(1)
		r.connLog(conn).Warn(logInvalidMessage, "error_type", invalidMessageType(err))
		sendMessage(r.connLog(conn), conn, messaging.SessionError(
			messaging.SessionInvalidMessage, invalidMessageReason, play.Option[int]{},
		))
		return
	}

	switch msg := message.(type) {
	case messaging.GameActionMessage:
		r.session.Act(conn, msg)
	case messaging.JoinGameMessage:
		r.session.Join(conn, msg.Ticket, msg.Claim)
	case messaging.ReconnectMessage:
		r.session.Reconnect(conn, msg.Ticket, msg.Claim)
	case messaging.ResyncMessage:
		r.session.Resync(conn)
	case messaging.StickerMessage:
		r.session.Sticker(conn, msg.Sticker)
	case messaging.DecisionStepMessage:
		r.session.DecisionStep(conn, msg.WaitID)
	case messaging.FreezeMessage:
		r.session.LogFreeze(conn, msg)
	}
}

func (r *Router) connLog(conn session.Connection) *slog.Logger {
	if c, ok := conn.(*connection); ok {
		return c.log
	}

	return r.log.With("game_id", conn.GameID(), "connection_id", conn.ID())
}

func invalidMessageType(err error) string {
	if invalid, ok := errors.AsType[messaging.InvalidMessageError](err); ok {
		return invalid.Reason
	}

	return "unknown"
}

func sendMessage(log *slog.Logger, conn session.Connection, m wire.Map) {
	data, err := wire.Encode(m)
	if err != nil {
		log.Error(logEncodeFailed, "error", err)
		return
	}

	conn.Send(data)
}
