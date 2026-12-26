package tenhou

import (
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
	"github.com/MahjongRepository/ronin/backend/game/internal/wire"
)

const (
	tenhou6Version            = 2.3
	ratingFourPlayer          = "PF4"
	ratingThreePlayer         = "PF3"
	tenhou6HanchanWithoutAka  = "般南喰"
	tenhou6TonpusenWithoutAka = "般東喰"
	redFivesSuffix            = "赤"
	threePlayerPrefix         = "三"
	neutralDan                = "新人"
	neutralRate               = 1500
	neutralSex                = "M"

	tsumogiriCode       = 60
	openKanDiscardCode  = 0
	riichiPrefix        = "r"
	nukiPrefix          = "f"
	redFiveCodeBase     = 50
	suitCodeStep        = 10
	redFiveOrderStep    = 100
	redFiveOrderOffset  = 51
	plainCodeOrderScale = 10
	kyokuSlotCount      = 17
	tenthsPerPoint      = 10
)

type tenhou6Log struct {
	Ver        float64                    `json:"ver"`
	Ref        string                     `json:"ref"`
	Log        [][]any                    `json:"log"`
	RatingC    string                     `json:"ratingc"`
	Rule       tenhou6Rule                `json:"rule"`
	Lobby      int                        `json:"lobby"`
	Dan        [tile.MaxSeats]string      `json:"dan"`
	Rate       [tile.MaxSeats]int         `json:"rate"`
	Sx         [tile.MaxSeats]string      `json:"sx"`
	Scores     [2 * tile.MaxSeats]float64 `json:"sc"`
	PlayerName [tile.MaxSeats]string      `json:"name"`
}

type tenhou6Rule struct {
	Disp  string `json:"disp"`
	Aka53 int    `json:"aka53"`
	Aka52 int    `json:"aka52"`
	Aka51 int    `json:"aka51"`
}

type kyoku struct {
	header      [3]int
	startScores [tile.MaxSeats]int
	dora        []int
	ura         []int
	haipai      [tile.MaxSeats][]int
	draws       [tile.MaxSeats][]any
	discards    [tile.MaxSeats][]any
}

func (k *kyoku) dealer() int {
	return k.header[0] % tile.MaxSeats
}

func ConvertJSON(content []byte) ([]byte, error) {
	events, err := finishedGameEvents(content)
	if err != nil {
		return nil, err
	}

	var c jsonConverter
	if err := walkEvents(events, &c.r, c.convert); err != nil {
		return nil, err
	}

	return json.Marshal(c.log)
}

type jsonConverter struct {
	seatedReader
	started bool
	aka     tile.AkaDora
	log     tenhou6Log
	round   kyoku
}

func (c *jsonConverter) convert(event wire.Map) {
	code := wire.EventType(c.r.int(event, wire.KeyEventType))
	if !c.started && code != wire.EventGameStarted {
		c.r.fail(errBeforeGameStart)
		return
	}

	switch code {
	case wire.EventGameStarted:
		c.gameStarted(event)
	case wire.EventRoundStarted:
		c.roundStarted(event)
	case wire.EventDraw:
		c.drew(event)
	case wire.EventDiscard:
		c.discarded(event)
	case wire.EventMeld:
		c.called(event)
	case wire.EventNuki:
		c.setNorthAside(event)
	case wire.EventDoraRevealed:
		c.round.dora = append(c.round.dora, c.code(c.r.tileID(event, wire.KeyTileID)))
	case wire.EventRoundEnd:
		c.roundEnded(event)
	case wire.EventGameEnd:
		c.gameEnded(event)
	case wire.EventRiichiDeclared, wire.EventCallPrompt, wire.EventError, wire.EventFuriten, wire.EventTurn,
		wire.EventDrawNotice, wire.EventPaoAssigned, wire.EventSeatControl:
	}
}

func (c *jsonConverter) gameStarted(event wire.Map) {
	c.firstDealer = c.r.seat(event, wire.KeyDealer)
	c.started = true
	c.table = c.tableOf(event)
	c.aka = tile.AkaDoraDisabled
	if c.r.boolean(event, wire.KeyHasAkadora) {
		c.aka = tile.AkaDoraEnabled
	}

	c.log = tenhou6Log{
		Ver:     tenhou6Version,
		Ref:     c.r.str(event, wire.KeyGameID),
		Log:     [][]any{},
		RatingC: ratingClass(c.table),
		Rule:    ruleOf(c.table, c.gameType(event), c.aka),
	}
	for s, player := range c.bySeat(c.r.objects(event, wire.KeyPlayers)) {
		c.log.PlayerName[s] = c.r.str(player, wire.KeyName)
		c.log.Dan[s], c.log.Rate[s], c.log.Sx[s] = neutralDan, neutralRate, neutralSex
	}
}

func (c *jsonConverter) tableOf(event wire.Map) tile.Table {
	if _, moded := event.Get(wire.KeyGameMode); !moded {
		return tile.FourPlayer
	}

	if mode := c.r.int(event, wire.KeyGameMode); mode != int(wire.GameModeSanma) {
		c.r.fail(fmt.Errorf("game mode %d has no Tenhou table", mode))
	}

	return tile.ThreePlayer
}

func ratingClass(table tile.Table) string {
	if table == tile.ThreePlayer {
		return ratingThreePlayer
	}

	return ratingFourPlayer
}

func ruleOf(table tile.Table, gameType wire.GameType, aka tile.AkaDora) tenhou6Rule {
	withoutAka := tenhou6HanchanWithoutAka
	if gameType == wire.GameTonpusen {
		withoutAka = tenhou6TonpusenWithoutAka
	}

	rule := tenhou6Rule{Disp: withoutAka}
	if aka == tile.AkaDoraEnabled {
		rule = tenhou6Rule{Disp: withoutAka + redFivesSuffix, Aka53: 1, Aka52: 1, Aka51: 1}
	}

	if table == tile.ThreePlayer {
		rule.Disp = threePlayerPrefix + rule.Disp
		rule.Aka51 = 0
	}

	return rule
}

func (c *jsonConverter) roundStarted(event wire.Map) {
	dealer := c.readSeat(event, wire.KeyDealer)
	c.round = kyoku{
		header: [3]int{
			c.r.int(event, wire.KeyWind)*tile.MaxSeats + dealer,
			c.r.int(event, wire.KeyHonba),
			c.r.int(event, wire.KeyRiichiSticks),
		},
		dora: c.codes(c.r.ints(event, wire.KeyDoraIndicators)),
		ura:  []int{},
	}
	for s := range tile.MaxSeats {
		c.round.haipai[s], c.round.draws[s], c.round.discards[s] = []int{}, []any{}, []any{}
	}

	for s, player := range c.bySeat(c.r.objects(event, wire.KeyPlayers)) {
		c.round.startScores[s] = c.r.int(player, wire.KeyScore) * wire.ScoreDivisor
		c.round.haipai[s] = slices.SortedFunc(slices.Values(c.codes(c.r.ints(player, wire.KeyTiles))), compareCodes)
	}
}

func (c *jsonConverter) drew(event wire.Map) {
	seat, drawn, err := wire.UnpackDraw(c.r.int(event, wire.KeyPackedMove))
	if err != nil {
		c.r.fail(err)
		return
	}

	s := c.seat(seat)
	c.round.draws[s] = append(c.round.draws[s], tileCode(drawn, c.aka))
}

func (c *jsonConverter) discarded(event wire.Map) {
	move, err := wire.UnpackDiscard(c.r.int(event, wire.KeyPackedMove))
	if err != nil {
		c.r.fail(err)
		return
	}

	code := tileCode(move.Tile, c.aka)
	if move.Tsumogiri {
		code = tsumogiriCode
	}

	var entry any = code
	if move.Riichi {
		entry = riichiPrefix + strconv.Itoa(code)
	}

	s := c.seat(move.Seat)
	c.round.discards[s] = append(c.round.discards[s], entry)
}

func (c *jsonConverter) called(event wire.Map) {
	meld, err := wire.UnpackMeld(c.r.int(event, wire.KeyPackedMeld))
	if err != nil {
		c.r.fail(err)
		return
	}

	call, err := callString(c.reseated(meld), c.aka)
	if err != nil {
		c.r.fail(err)
		return
	}

	s := c.seat(meld.Caller)
	switch meld.Kind {
	case play.MeldChi, play.MeldPon:
		c.round.draws[s] = append(c.round.draws[s], call)
	case play.MeldOpenKan:
		c.round.draws[s] = append(c.round.draws[s], call)
		c.round.discards[s] = append(c.round.discards[s], openKanDiscardCode)
	case play.MeldAddedKan, play.MeldClosedKan:
		c.round.discards[s] = append(c.round.discards[s], call)
	}
}

func (c *jsonConverter) reseated(m wire.Meld) wire.Meld {
	m.Caller, _ = tile.NewSeat(c.seat(m.Caller))
	if m.From.OK {
		m.From.Value, _ = tile.NewSeat(c.seat(m.From.Value))
	}

	return m
}

func (c *jsonConverter) setNorthAside(event wire.Map) {
	s := c.readSeat(event, wire.KeySeat)
	north, ok := tile.NewTileID(c.r.int(event, wire.KeyTileID))
	if !ok || north.Kind() != tile.KindNorth || c.table != tile.ThreePlayer {
		c.r.fail(errNoNuki)
		return
	}

	c.round.discards[s] = append(c.round.discards[s], nukiPrefix+strconv.Itoa(tileCode(north, c.aka)))
}

func (c *jsonConverter) closeKyoku(result []any) {
	k := &c.round
	slots := make([]any, 0, kyokuSlotCount)
	slots = append(slots, k.header, k.startScores, k.dora, k.ura)
	for s := range tile.MaxSeats {
		discards := k.discards[s]
		if last := len(discards) - 1; last >= 0 && discards[last] == any(openKanDiscardCode) {
			discards = discards[:last]
		}

		slots = append(slots, k.haipai[s], k.draws[s], discards)
	}

	c.log.Log = append(c.log.Log, append(slots, result))
}

func (c *jsonConverter) gameEnded(event wire.Map) {
	for s, standing := range c.bySeat(c.r.objects(event, wire.KeyStandings)) {
		c.log.Scores[2*s] = float64(c.r.int(standing, wire.KeyScore) * wire.ScoreDivisor)
		c.log.Scores[2*s+1] = float64(c.r.int(standing, wire.KeyFinalScore)) / tenthsPerPoint
	}
}

func (c *jsonConverter) code(id int) int {
	t, ok := tile.NewTileID(id)
	if !ok {
		c.r.fail(errors.New("a tile id is no tile"))
	}

	return tileCode(t, c.aka)
}

func (c *jsonConverter) codes(ids []int) []int {
	codes := make([]int, 0, len(ids))
	for _, id := range ids {
		codes = append(codes, c.code(id))
	}

	return codes
}

func tileCode(id tile.TileID, aka tile.AkaDora) int {
	suit, rank := int(id.Kind())/ranksPerSuit, int(id.Kind())%ranksPerSuit
	if id.Tile(aka).IsRed() {
		return redFiveCodeBase + suit + 1
	}

	return (suit+1)*suitCodeStep + rank + 1
}

func codeOrder(code int) int {
	if code > redFiveCodeBase {
		return (code-redFiveCodeBase)*redFiveOrderStep + redFiveOrderOffset
	}

	return code * plainCodeOrderScale
}

func compareCodes(a, b int) int {
	return cmp.Compare(codeOrder(a), codeOrder(b))
}

func callString(m wire.Meld, aka tile.AkaDora) (string, error) {
	code := func(t tile.TileID) string { return strconv.Itoa(tileCode(t, aka)) }
	var hand []string
	for _, t := range slices.SortedFunc(slices.Values(m.Tiles), func(a, b tile.TileID) int {
		return compareCodes(tileCode(a, aka), tileCode(b, aka))
	}) {
		if (m.Called.OK && t == m.Called.Value) || (m.Added.OK && t == m.Added.Value) {
			continue
		}

		hand = append(hand, code(t))
	}

	if m.Kind == play.MeldClosedKan {
		if len(hand) != tile.CopiesPerKind {
			return "", errMeldShape
		}

		return strings.Join(hand[:setTiles], "") + "a" + hand[setTiles], nil
	}

	if !m.Called.OK || !m.From.OK || len(hand) != calledMeldHandTiles(m.Kind) {
		return "", errMeldShape
	}

	called := code(m.Called.Value)
	marker := ""
	switch m.Kind {
	case play.MeldChi:
		return "c" + called + strings.Join(hand, ""), nil
	case play.MeldPon:
		marker = "p" + called
	case play.MeldOpenKan:
		marker = "m" + called
	case play.MeldAddedKan:
		if !m.Added.OK {
			return "", errMeldShape
		}

		marker = "k" + code(m.Added.Value) + called
	case play.MeldClosedKan:
	}

	at := callMarkerIndex(tile.FourPlayer.Distance(m.From.Value, m.Caller), len(hand))
	return strings.Join(hand[:at], "") + marker + strings.Join(hand[at:], ""), nil
}

func calledMeldHandTiles(kind play.MeldKind) int {
	if kind == play.MeldOpenKan {
		return setTiles
	}

	return setTiles - 1
}

func callMarkerIndex(sourceDistance, handTiles int) int {
	const toimen, kamicha = 2, 3
	switch sourceDistance {
	case kamicha:
		return 0
	case toimen:
		return 1
	}

	return handTiles
}
