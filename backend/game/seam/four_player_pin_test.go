package seam_test

import (
	"cmp"
	"crypto/sha256"
	"errors"
	"flag"
	"fmt"
	"os"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

var update = flag.Bool("update", false, "rewrite the four-player digests from the games the engine plays now")

const (
	fourPlayerDigestsPath = "testdata/four_player_digests.txt"

	consecutivePinnedGames               = 30
	gameWithDoubleRon                    = 42
	gameWithFourRiichi                   = 52
	gameWithExtensionLimit               = 420
	gameWithTiedLeadersAndLeftoverSticks = 117
	gameWithTripleRon                    = 1728

	leftoverSticks               = "leftover_sticks"
	tiedLeadersAndLeftoverSticks = "tied_leaders_and_sticks"
	tiedScores                   = "tied_scores"
	leadingDealerStopped         = "leading_dealer_stopped"
)

type shantenCaller struct {
	random *randomLegal
	seen   play.SeatRecord
}

func (c *shantenCaller) observe(event play.Emitted) error {
	c.seen = engine.Follow(c.seen, event)
	return nil
}

func (c *shantenCaller) decide(decision play.Decision) (play.Action, error) {
	var norths, riichis, ownKans, calls, discards []play.Action
	for _, action := range decision.Legal {
		switch action.Kind() {
		case play.ActionTsumo, play.ActionRon:
			return action, nil
		case play.ActionNuki:
			norths = append(norths, action)
		case play.ActionRiichi:
			riichis = append(riichis, action)
		case play.ActionPon, play.ActionChi:
			calls = append(calls, action)
		case play.ActionKan:
			if action.AnswersCall() {
				calls = append(calls, action)
			} else {
				ownKans = append(ownKans, action)
			}
		case play.ActionDiscard:
			discards = append(discards, action)
		case play.ActionKyuushu, play.ActionPass:
		}
	}

	switch {
	case len(norths) > 0:
		return c.oneOf(norths), nil
	case len(riichis) > 0:
		return c.oneOf(riichis), nil
	case len(ownKans) > 0:
		return c.oneOf(ownKans), nil
	case len(calls) > 0 && c.random.nextWord()%4 == 0:
		return c.oneOf(calls), nil
	case len(discards) > 0:
		return c.lowestShantenDiscard(discards)
	}

	return play.PassAction(), nil
}

func (c *shantenCaller) oneOf(actions []play.Action) play.Action {
	return actions[c.random.nextWord()%uint64(len(actions))]
}

func (c *shantenCaller) lowestShantenDiscard(discards []play.Action) (play.Action, error) {
	held, countErr := tile.KindCounts(c.seen.Hand)
	if countErr != nil {
		return play.Action{}, countErr
	}

	var best []play.Action
	lowest := 0
	for _, discard := range discards {
		discarded, _ := discard.Tile()
		kept, ok := held.WithoutOne(discarded.Kind())
		if !ok {
			return play.Action{}, errors.New("a legal discard is not in the hand the seat's events built")
		}

		shanten, err := engine.Shanten(kept)
		if err != nil {
			return play.Action{}, err
		}

		if len(best) == 0 || shanten < lowest {
			best, lowest = best[:0], shanten
		}

		if shanten == lowest {
			best = append(best, discard)
		}
	}

	return c.oneOf(best), nil
}

type factLog struct {
	game       *engine.Game
	text       strings.Builder
	lastDealer tile.Seat
	lastRound  play.RoundEnded
}

func (l *factLog) line(format string, values ...any) {
	fmt.Fprintf(&l.text, format+"\n", values...)
}

type loggedAgent struct {
	agent
	log *factLog
}

func (a loggedAgent) decide(decision play.Decision) (play.Action, error) {
	if err := a.log.prompts(); err != nil {
		return play.Action{}, err
	}

	action, err := a.agent.decide(decision)
	a.log.line("answer seat=%d action=%s", decision.Seat.Index(), actionText(action))
	return action, err
}

func (l *factLog) prompts() error {
	var prompted []tile.Seat
	for s := range tile.FourPlayer.Seats() {
		decision, awaited := l.game.Decision(s)
		if !awaited {
			continue
		}

		prompted = append(prompted, s)
		legal := joined(decision.Legal, ",", actionText)
		l.line("prompt seat=%d %s legal=%s default=%s outranked=%t",
			decision.Seat.Index(), contextText(decision.Context), legal, actionText(decision.Default), l.game.Outranked(s))
	}

	if awaited := awaitedSeats(l.game.Awaiting()); !slices.Equal(awaited, prompted) {
		return fmt.Errorf("the game awaits seats [%s] but prompts seats [%s]", joined(awaited, ",", seatText), joined(prompted, ",", seatText))
	}

	return nil
}

func awaitedSeats(awaiting play.Awaiting) []tile.Seat {
	switch a := awaiting.(type) {
	case play.AwaitingTurn:
		return []tile.Seat{a.Seat}
	case play.AwaitingCall:
		return a.Seats
	case play.AwaitingDealt, play.AwaitingRoundOver, play.AwaitingGameOver:
	}

	return nil
}

func (l *factLog) record(emitted play.Emitted) error {
	to := "none"
	if s, single := emitted.To.Seat(); single {
		to = strconv.Itoa(s.Index())
	} else if emitted.To.All() {
		to = "all"
	}

	fmt.Fprintf(&l.text, "to=%s ", to)
	switch e := emitted.Event.(type) {
	case play.GameStarted:
		l.line("game_started first_dealer=%d dice=%s,%s ruleset=%s red_fives=%t riichi_stick_value=%d",
			e.FirstDealer.Index(), diceText(e.Dice[0]), diceText(e.Dice[1]), rulesetName(e.Ruleset),
			e.AkaDora == tile.AkaDoraEnabled, e.RiichiStickValue)
	case play.RoundStarted:
		h := e.Header
		l.lastDealer = h.Dealer
		l.line("round_started seat=%d round_number=%d wind=%s round_in_wind=%d dealer=%d honba=%d riichi_sticks=%d dice=%s "+
			"scores=%s hand=%s dora_indicators=%s live_tiles=%d",
			e.Seat.Index(), h.RoundNumber, windName(h.Wind), h.RoundInWind, h.Dealer.Index(), h.Honba, h.RiichiSticks, diceText(h.Dice),
			numbers(e.Scores[:]), tileIDs(e.Hand), tileIDs(e.DoraIndicators), e.LiveTiles)
	case play.Drew:
		l.line("drew seat=%d tile=%d rinshan=%t", e.Seat.Index(), e.Tile.Index(), e.Rinshan)
	case play.DrewNotice:
		l.line("drew_notice seat=%d rinshan=%t", e.Seat.Index(), e.Rinshan)
	case play.Discarded:
		l.line("discarded seat=%d tile=%d tsumogiri=%t riichi=%t", e.Seat.Index(), e.Tile.Index(), e.Tsumogiri, e.Riichi)
	case play.RiichiDeposited:
		l.line("riichi_deposited seat=%d score=%d riichi_sticks=%d", e.Seat.Index(), e.Score, e.RiichiSticks)
	case play.FuritenChanged:
		l.line("furiten_changed seat=%d furiten=%t", e.Seat.Index(), e.Furiten)
	case play.Called:
		l.line("called seat=%d meld=%s", e.Seat.Index(), meldText(e.Meld))
	case play.NukiDeclared:
		l.line("nuki_declared seat=%d tile=%d", e.Seat.Index(), e.Tile.Index())
	case play.PaoAssigned:
		l.line("pao_assigned seat=%d liable=%d", e.Seat.Index(), e.Liable.Index())
	case play.DoraRevealed:
		l.line("dora_revealed indicator=%d", e.Indicator.Index())
	case play.RoundEnded:
		l.lastRound = e
		changes := e.Result.TotalScoreChanges()
		l.line("round_ended score_changes=%s scores=%s riichi_sticks=%d", numbers(changes[:]), numbers(e.Scores[:]), e.RiichiSticks)
		l.result(e.Result)
	case play.GameEnded:
		l.line("game_ended")
		l.standings(e.Standings)
	}

	return nil
}

func (l *factLog) result(result play.RoundResult) {
	switch r := result.(type) {
	case play.ExhaustiveDraw:
		l.line("result=exhaustive_draw tenpai_hands=%d nagashi_rivers=%d score_changes=%s",
			len(r.Tenpai), len(r.Nagashi), numbers(r.ScoreChanges[:]))
		l.shownHands(r.Tenpai)
		for _, nagashi := range r.Nagashi {
			l.line("nagashi seat=%d river=%s", nagashi.Seat.Index(), joined(nagashi.River, ",", riverTileText))
		}
	case play.Tsumo:
		l.line("result=tsumo")
		l.win(r.Win)
	case play.Ron:
		l.line("result=ron winners=%d discarder=%d head_bumped=%s", len(r.Wins), r.Discarder.Index(), joined(r.HeadBumped, ",", seatText))
		for _, win := range r.Wins {
			l.win(win)
		}
	case play.Abortive:
		l.abort(r.Kind)
	}
}

func (l *factLog) abort(kind play.AbortKind) {
	switch k := kind.(type) {
	case play.KyuushuKyuuhai:
		l.line("result=abortive_draw cause=kyuushu_kyuuhai seat=%d hand=%s", k.Seat.Index(), tileIDs(k.Hand))
	case play.FourWinds:
		l.line("result=abortive_draw cause=four_winds")
	case play.FourRiichi:
		l.line("result=abortive_draw cause=four_riichi hands=%d", len(k.Hands))
		l.shownHands(k.Hands)
	case play.FourKans:
		l.line("result=abortive_draw cause=four_kans")
	case play.TripleRon:
		l.line("result=abortive_draw cause=triple_ron discarder=%d tile=%d hands=%d%s",
			k.Discarder.Index(), k.Tile.Index(), len(k.Hands), present(" robbed_kan=", k.RobbedKan, kanName))
		l.shownHands(k.Hands)
	}
}

func (l *factLog) shownHands(hands []play.ShownHand) {
	for _, shown := range hands {
		l.line("shown_hand seat=%d hand=%s melds=%s", shown.Seat.Index(), tileIDs(shown.Hand), joined(shown.Melds, ";", meldText))
	}
}

func (l *factLog) win(w play.WinResult) {
	l.line("win winner=%d%s hand=%s melds=%s win_tile=%d value=%s%s yaku=%s dora=%d red_fives=%d ura_dora=%d ura_indicators=%s%s "+
		"honba_bonus=%d score_changes=%s",
		w.Winner.Index(), present(" loser=", w.Loser, seatText), tileIDs(w.Hand), joined(w.Melds, ";", meldText), w.WinTile.Index(),
		valueText(w.Value), present(" limit=", w.Limit, limitName), joined(w.Yaku, ",", yakuText),
		w.Dora.Dora, w.Dora.AkaDora, w.Dora.UraDora, tileIDs(w.UraIndicators), present(" pao=", w.Pao, seatText),
		w.HonbaBonus, numbers(w.ScoreChanges[:]))
}

func (l *factLog) standings(s play.Standings) {
	l.line("standings cause=%s scores=%s points=%s places=%s",
		endCauseName(s.Cause), numbers(s.Scores[:]), numbers(s.Points[:]), numbers(s.Placements[:]))
}

func (l *factLog) endingFacts(cause play.GameEndCause) string {
	var facts []string
	if l.lastRound.RiichiSticks > 0 {
		facts = append(facts, leftoverSticks)
	}

	scores := l.lastRound.Scores
	slices.Sort(scores[:])
	if l.lastRound.RiichiSticks > 0 && scores[len(scores)-1] == scores[len(scores)-2] {
		facts = append(facts, tiedLeadersAndLeftoverSticks)
	}

	if len(slices.Compact(scores[:])) < len(scores) {
		facts = append(facts, tiedScores)
	}

	if cause != play.EndTobi && keepsDealer(l.lastRound.Result, l.lastDealer) {
		facts = append(facts, leadingDealerStopped)
	}

	return strings.Join(facts, " ")
}

func keepsDealer(result play.RoundResult, dealer tile.Seat) bool {
	wonByDealer := func(win play.WinResult) bool { return win.Winner == dealer }
	switch r := result.(type) {
	case play.ExhaustiveDraw:
		return slices.ContainsFunc(r.Tenpai, func(shown play.ShownHand) bool { return shown.Seat == dealer })
	case play.Tsumo:
		return wonByDealer(r.Win)
	case play.Ron:
		return slices.ContainsFunc(r.Wins, wonByDealer)
	case play.Abortive:
		return true
	}

	return false
}

func contextText(context play.DecisionContext) string {
	switch c := context.(type) {
	case play.TurnAfterDraw:
		return fmt.Sprintf("context=after_draw drawn=%d rinshan=%t haitei=%t", c.Drawn.Index(), c.Rinshan, c.Haitei)
	case play.TurnAfterCall:
		return "context=after_call kuikae=" + joined(c.Kuikae, ",", func(kind tile.Kind) string { return strconv.Itoa(int(kind)) })
	case play.Call:
		return fmt.Sprintf("context=call tile=%d from=%d source=%s houtei=%t", c.Tile.Index(), c.From.Index(), sourceName(c.Source), c.Houtei)
	}

	return ""
}

func actionText(action play.Action) string {
	text := actionName(action.Kind())
	if kan, ok := action.Kan(); ok {
		text = kanName(kan) + "_kan"
	}

	if named, ok := action.Tile(); ok {
		text += ":" + strconv.Itoa(named.Index())
	}

	if held, ok := action.Held(); ok {
		text += ":" + joined(held[:], "+", tileIDText)
	}

	return text
}

func valueText(value play.Value) string {
	switch v := value.(type) {
	case play.Han:
		return fmt.Sprintf("han:%d,fu:%d", v.Han, v.Fu)
	case play.Yakuman:
		return fmt.Sprintf("yakuman:%d%s", v.Count, present(",fu:", v.Fu, strconv.Itoa))
	}

	return ""
}

func meldText(meld play.MeldView) string {
	return fmt.Sprintf("%s[%s]%s%s%s", meldName(meld.Kind), tileIDs(meld.Tiles),
		present(",called:", meld.Called, tileIDText), present(",from:", meld.From, seatText), present(",added:", meld.Added, tileIDText))
}

func riverTileText(discard play.RiverTile) string {
	return fmt.Sprintf("%d:tsumogiri=%t:riichi=%t", discard.Tile.Index(), discard.Tsumogiri, discard.Riichi)
}

func diceText(dice tile.Dice) string {
	return fmt.Sprintf("%d+%d", dice.First, dice.Second)
}

func seatText(s tile.Seat) string {
	return strconv.Itoa(s.Index())
}

func tileIDText(id tile.TileID) string {
	return strconv.Itoa(id.Index())
}

func yakuText(yaku play.YakuID) string {
	return strconv.Itoa(int(yaku))
}

func tileIDs(ids []tile.TileID) string {
	return joined(ids, ",", tileIDText)
}

func numbers(values []int) string {
	return joined(values, ",", strconv.Itoa)
}

func joined[T any](values []T, separator string, text func(T) string) string {
	texts := make([]string, 0, len(values))
	for _, value := range values {
		texts = append(texts, text(value))
	}

	return strings.Join(texts, separator)
}

func present[T any](label string, value play.Option[T], text func(T) string) string {
	if !value.OK {
		return ""
	}

	return label + text(value.Value)
}

func rulesetName(ruleset play.Ruleset) string {
	return [...]string{play.RulesetTenhou4P: "tenhou", play.RulesetRRC4P: "rrc"}[ruleset]
}

func windName(wind tile.Wind) string {
	return [...]string{tile.East: "east", tile.South: "south", tile.West: "west", tile.North: "north"}[wind]
}

func sourceName(source play.CallSource) string {
	return [...]string{play.SourceDiscard: "discard", play.SourceAddedKan: "added_kan", play.SourceClosedKan: "closed_kan"}[source]
}

func kanName(kan play.KanKind) string {
	return [...]string{play.KanClosed: "closed", play.KanAdded: "added", play.KanOpen: "open"}[kan]
}

func meldName(kind play.MeldKind) string {
	return [...]string{
		play.MeldChi: "chi", play.MeldPon: "pon",
		play.MeldOpenKan: "open_kan", play.MeldAddedKan: "added_kan", play.MeldClosedKan: "closed_kan",
	}[kind]
}

func limitName(limit play.Limit) string {
	return [...]string{
		play.LimitMangan: "mangan", play.LimitHaneman: "haneman", play.LimitBaiman: "baiman",
		play.LimitSanbaiman: "sanbaiman", play.LimitYakuman: "yakuman",
	}[limit]
}

func endCauseName(cause play.GameEndCause) string {
	return [...]string{
		play.EndTobi: "tobi", play.EndLength: "length", play.EndTargetReached: "target_reached",
		play.EndExtensionLimit: "extension_limit", play.EndFixedWallsDealt: "fixed_walls_dealt",
	}[cause]
}

func actionName(kind play.ActionKind) string {
	return [...]string{
		play.ActionDiscard: "discard", play.ActionRiichi: "riichi", play.ActionTsumo: "tsumo", play.ActionRon: "ron",
		play.ActionKyuushu: "kyuushu", play.ActionPass: "pass", play.ActionPon: "pon", play.ActionChi: "chi", play.ActionKan: "kan",
	}[kind]
}

func playPinnedGame(t *testing.T, ruleset play.Ruleset, number uint64) (text, endingFacts string) {
	t.Helper()
	g, initial := newGame(t, engine.Setup{Ruleset: ruleset, Walls: play.Seeded{Seed: selfPlaySeed(number)}})
	log := &factLog{game: &g}
	seated := make(agents, tile.MaxSeats)
	for s := range tile.FourPlayer.Seats() {
		seated[s.Index()] = loggedAgent{log: log, agent: &shantenCaller{
			random: newRandomLegal(number*uint64(len(seated)) + uint64(s.Index())),
			seen:   play.SeatRecord{Seat: s},
		}}
	}

	standings, err := playGame(&g, initial, seated, log, maxGameSteps)
	if err != nil {
		t.Fatalf("seed %v: %v", selfPlaySeed(number), err)
	}

	assertRanksEverySeatByPlace(t, standings, number)
	log.standings(standings)
	return log.text.String(), log.endingFacts(standings.Cause)
}

func assertRanksEverySeatByPlace(t *testing.T, standings play.Standings, number uint64) {
	t.Helper()
	firstDealer, _, _ := engine.FirstDealer(selfPlaySeed(number), play.RulesetTenhou4P)
	ranked := standings.Ranked(firstDealer, tile.FourPlayer)
	place := func(s tile.Seat) int { return standings.Placements[s.Index()] }
	if !slices.IsSortedFunc(ranked, func(a, b tile.Seat) int { return cmp.Compare(place(a), place(b)) }) {
		t.Errorf("seed %v: ranked seats %s are not in the order of places %s",
			selfPlaySeed(number), joined(ranked, ",", seatText), numbers(standings.Placements[:]))
	}

	seats := slices.SortedFunc(slices.Values(ranked), func(a, b tile.Seat) int { return cmp.Compare(a.Index(), b.Index()) })
	assertEqual(t, "ranked seats", seats, slices.Collect(tile.FourPlayer.Seats()))
}

func TestFourPlayerGames_WhenPlayedByAFixedPolicy_ShouldMatchTheirCommittedDigests(t *testing.T) {
	type pinnedGame struct {
		ruleset play.Ruleset
		number  uint64
	}

	var games []pinnedGame
	for _, ruleset := range []play.Ruleset{play.RulesetTenhou4P, play.RulesetRRC4P} {
		for number := range uint64(consecutivePinnedGames) {
			games = append(games, pinnedGame{ruleset: ruleset, number: number})
		}

		for _, number := range []uint64{gameWithDoubleRon, gameWithFourRiichi} {
			games = append(games, pinnedGame{ruleset: ruleset, number: number})
		}
	}

	games = append(
		games,
		pinnedGame{ruleset: play.RulesetTenhou4P, number: gameWithExtensionLimit},
		pinnedGame{ruleset: play.RulesetRRC4P, number: gameWithTiedLeadersAndLeftoverSticks},
		pinnedGame{ruleset: play.RulesetTenhou4P, number: gameWithTripleRon},
	)

	var committed []string
	if !*update {
		content, err := os.ReadFile(fourPlayerDigestsPath)
		if err != nil {
			t.Fatal(err)
		}

		committed = strings.Split(strings.TrimSuffix(string(content), "\n"), "\n")
		if len(committed) != len(games) {
			t.Fatalf("%s holds %d games, want %d", fourPlayerDigestsPath, len(committed), len(games))
		}
	}

	texts := make([]string, len(games))
	endings := make([]string, len(games))
	digests := make([]string, len(games))
	t.Run("games", func(t *testing.T) {
		for i, game := range games {
			name := rulesetName(game.ruleset)
			t.Run(name+"/"+strconv.FormatUint(game.number, 10), func(t *testing.T) {
				t.Parallel()
				texts[i], endings[i] = playPinnedGame(t, game.ruleset, game.number)
				digests[i] = fmt.Sprintf("%s %d %x", name, game.number, sha256.Sum256([]byte(texts[i])))
				if !*update && digests[i] != committed[i] {
					t.Errorf("%s game %d, seed %v, no longer plays as committed:\n got %s\nwant %s",
						name, game.number, selfPlaySeed(game.number), digests[i], committed[i])
				}
			})
		}
	})

	if slices.Contains(texts, "") {
		return
	}

	for _, fact := range []string{
		"result=tsumo", "result=ron", "result=ron winners=2", "riichi_deposited", "meld=pon", "meld=chi",
		"meld=open_kan", "meld=added_kan", "meld=closed_kan", "result=exhaustive_draw", "cause=four_riichi", "cause=triple_ron", "furiten=true",
		"wind=west", "standings cause=tobi", "standings cause=length", "standings cause=target_reached", "standings cause=extension_limit",
	} {
		if !slices.ContainsFunc(texts, func(text string) bool { return strings.Contains(text, fact) }) {
			t.Errorf("no pinned game holds %q", fact)
		}
	}

	for _, want := range []struct {
		ruleset play.Ruleset
		ending  string
	}{
		{ruleset: play.RulesetTenhou4P, ending: leadingDealerStopped},
		{ruleset: play.RulesetTenhou4P, ending: leftoverSticks},
		{ruleset: play.RulesetTenhou4P, ending: tiedScores},
		{ruleset: play.RulesetRRC4P, ending: leftoverSticks},
		{ruleset: play.RulesetRRC4P, ending: tiedScores},
		{ruleset: play.RulesetRRC4P, ending: tiedLeadersAndLeftoverSticks},
	} {
		held := false
		for i, game := range games {
			held = held || game.ruleset == want.ruleset && strings.Contains(endings[i], want.ending)
		}

		if !held {
			t.Errorf("no pinned %s game ends with %q", rulesetName(want.ruleset), want.ending)
		}
	}

	if *update && !t.Failed() {
		if err := os.WriteFile(fourPlayerDigestsPath, []byte(strings.Join(digests, "\n")+"\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}
