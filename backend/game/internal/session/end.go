package session

import (
	"context"
	"errors"
	"time"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
	"github.com/MahjongRepository/ronin/backend/game/internal/stats"
	"github.com/MahjongRepository/ronin/backend/game/internal/store"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
	"github.com/MahjongRepository/ronin/backend/internal/achievements"
	"github.com/MahjongRepository/ronin/backend/internal/playerstats"
)

type endReason uint8

const (
	endCompleted endReason = iota
	endAbandoned
	endFailed
)

type endedSeat struct {
	conn Connection
	seat tile.Seat
}

type ending struct {
	reason     endReason
	seats      []endedSeat
	keepReplay bool
	content    []byte
	result     play.Option[store.Result]
	endedAt    time.Time
}

func (g *game) withdraw() bool {
	if g.lifecycle != lifecyclePending || g.connectedCount() > 0 {
		g.log.Warn("withdrawn game kept, a player already joined it")
		return false
	}

	g.log.Info("pending game withdrawn")
	g.m.markWithdrawn(g.id)
	g.endGame(endAbandoned, play.Option[store.Result]{})
	return true
}

func (g *game) endGame(reason endReason, result play.Option[store.Result]) {
	if !g.active() {
		return
	}

	g.lifecycle = lifecycleEnding
	g.m.inFlight.Add(1)
	g.logAnswerTimes()

	conns := make([]Connection, 0, len(g.participants))
	seats := make([]endedSeat, 0, len(g.participants))
	for p := range g.connected() {
		conns = append(conns, p.conn)
		seats = append(seats, endedSeat{conn: p.conn, seat: p.seat})
	}

	g.showObserversAll()
	g.end = ending{reason: reason, seats: seats, result: result, endedAt: g.clock.Now()}
	if g.replay != nil && reason != endAbandoned && !g.testPlay {
		g.end.keepReplay, g.end.content = true, g.replay.Content()
	}

	g.replay = nil
	if g.observed != nil {
		g.observed.seal(g.end.endedAt)
	}

	g.m.release(g, conns)
	for _, p := range g.participants {
		p.timer.cancel()
		p.conn = nil
	}

	g.pending.cancel()
	g.returning.due.cancel()
	g.hold.drop()
	g.dropRequests()
	g.dropBotStickers()
	close(g.ended)
}

func (g *game) stopIfSaved() error {
	if g.saving.on && g.lifecycle == lifecyclePlaying && !g.holdsGameEnd() {
		g.log.Info("game stopped, its saved rows kept")
		g.vanish()
	}

	return nil
}

func (g *game) stopForShutdown() error {
	switch {
	case g.lifecycle == lifecyclePending:
		g.vanish()
	case g.lifecycle == lifecyclePlaying && g.holdsGameEnd():
		return g.showHeld()
	default:
		g.endGame(endAbandoned, play.Option[store.Result]{})
	}

	return nil
}

func (g *game) vanish() {
	g.lifecycle = lifecycleClosed
	for _, p := range g.participants {
		p.timer.cancel()
	}

	g.pending.cancel()
	g.returning.due.cancel()
	g.hold.drop()
	g.dropRequests()
	g.dropBotStickers()
	close(g.ended)
}

func (g *game) finish() {
	defer g.m.inFlight.Done()

	e := g.end
	reason := e.reason
	if e.keepReplay {
		err := protect(func() error { return g.m.cfg.Replays.Save(g.id, e.content) })
		if err != nil {
			g.log.Error("save the replay of a finished game", "error", err)
			reason = endFailed
		} else {
			g.log.Info("saved replay")
		}
	}

	if e.keepReplay && reason == endCompleted && e.result.OK {
		g.addStats(&e.result.Value, e.content)
	}

	var recorded store.Recorded
	if g.startRecorded {
		err := retryStoreWrite(g.m.storeCtx, g.clock, func() (recordErr error) {
			recorded, recordErr = g.recordFinish(reason, e)
			return recordErr
		})
		if err != nil {
			g.log.Error("record the finish of a game", "error", err)
			reason = endFailed
		} else {
			g.dropSaved()
		}
	}

	g.m.stopSettling(g)
	for _, ended := range e.seats {
		if recorded.Unlocked != nil {
			g.sendUnlocked(ended.conn, recorded.Unlocked[ended.seat.Index()])
		}

		if settled, isSettled := recorded.SettledBySeat[ended.seat.Index()]; isSettled {
			g.sendSettled(ended.conn, settled)
		}

		g.closeEnded(ended.conn, reason)
	}

	g.lifecycle = lifecycleClosed
}

func (g *game) sendUnlocked(conn Connection, unlocks []achievements.Unlock) {
	if len(unlocks) == 0 {
		return
	}

	err := protect(func() error { return send(conn, messaging.AchievementsUnlocked(unlocks)) })
	if err != nil {
		g.log.Error("send the achievements unlocked in a completed game", "error", err)
	}
}

func (g *game) sendSettled(conn Connection, settled store.Settled) {
	err := protect(func() error {
		return send(conn, messaging.RankedSettled(settled.Before, settled.Outcome, g.start.RankedGame()))
	})
	if err != nil {
		g.log.Error("send the settled rank of a completed game", "error", err)
	}
}

func (g *game) closeEnded(conn Connection, reason endReason) {
	err := protect(func() error {
		switch reason {
		case endCompleted:
			conn.Close(CloseGameEnded, "game_ended")
			return nil
		case endAbandoned:
			conn.Close(CloseGameEnded, "game_abandoned")
			return nil
		case endFailed:
		}

		return closeWithInternalError(conn)
	})
	if err != nil {
		g.log.Error("close a connection of an ended game", "error", err)
	}
}

func (g *game) addStats(result *store.Result, content []byte) {
	var records []wire.Map
	err := protect(func() error {
		var decodeErr error
		records, decodeErr = wire.DecodeReplay(content)
		return decodeErr
	})
	if err != nil {
		g.log.Error("decode the replay of a completed game, recording it without stats and achievements; run stats-rebuild", "error", err)
		return
	}

	played := records[1:]
	result.SeatStats = g.foldStats(played)
	result.Achievements = g.readAchievements(played)
}

func (g *game) foldStats(records []wire.Map) []playerstats.Stats {
	var folded stats.Game
	err := protect(func() error {
		var foldErr error
		folded, foldErr = stats.Fold(records)
		return foldErr
	})
	if err != nil {
		g.log.Error("fold the stats of a completed game, recording it without stats; run stats-rebuild", "error", err)
		return nil
	}

	return folded.Seats
}

func (g *game) readAchievements(records []wire.Map) []achievements.Game {
	var seats []achievements.Game
	err := protect(func() error {
		var readErr error
		seats, readErr = stats.ReadAchievements(records)
		return readErr
	})
	if err != nil {
		g.log.Error("read the achievements of a completed game, recording it without them; run stats-rebuild", "error", err)
		return nil
	}

	return seats
}

var errNoResult = errors.New("a completed game has no result")

func (g *game) recordFinish(reason endReason, e ending) (store.Recorded, error) {
	db, ctx := g.m.cfg.DB, g.m.storeCtx
	switch reason {
	case endCompleted:
		if !e.result.OK {
			return store.Recorded{}, errNoResult
		}

		return db.RecordCompleted(ctx, g.start, e.endedAt, e.result.Value)
	case endAbandoned:
		return store.Recorded{}, db.RecordAbandoned(ctx, g.start, e.endedAt)
	case endFailed:
	}

	return store.Recorded{}, db.RecordFailed(ctx, g.start, e.endedAt)
}

func closeWithInternalError(conn Connection) error {
	defer conn.Close(CloseInternalError, "internal_error")
	return send(conn, messaging.SessionError(
		messaging.SessionInternalError, "The game ended on a server error", play.Option[int]{}))
}

var storeRetryWaits = [...]time.Duration{time.Second, 2 * time.Second}

func retryStoreWrite(ctx context.Context, clock Clock, write func() error) error {
	err := protect(write)
	for _, wait := range storeRetryWaits {
		if err == nil {
			return nil
		}

		waited := make(chan struct{})
		stop := clock.AfterFunc(wait, func() { close(waited) })
		select {
		case <-waited:
		case <-ctx.Done():
			stop()
			return errors.Join(err, ctx.Err())
		}

		err = protect(write)
	}

	return err
}
