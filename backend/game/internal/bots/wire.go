package bots

import (
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

const protocolVersion = 1

type helloRequest struct {
	Type     string `json:"type"`
	Protocol int    `json:"protocol"`
}

type helloReply struct {
	Protocol int     `json:"protocol"`
	Levels   []Level `json:"levels"`
	Error    string  `json:"error"`
}

type releaseRequest struct {
	Type string `json:"type"`
	Game string `json:"game"`
}

type releaseReply struct{}

type decideRequest struct {
	Type        string       `json:"type"`
	Game        string       `json:"game"`
	Seat        int          `json:"seat"`
	Level       Level        `json:"level"`
	Ruleset     wireRuleset  `json:"ruleset"`
	FirstDealer int          `json:"first_dealer"`
	Round       uint32       `json:"round"`
	From        int          `json:"from"`
	Events      []wireEvent  `json:"events"`
	Decision    wireDecision `json:"decision"`
}

type decideReply struct {
	Index  *int    `json:"index"`
	Resync bool    `json:"resync"`
	Error  *string `json:"error"`
}

type wireRuleset struct {
	Name    string       `json:"name"`
	GameEnd *wireGameEnd `json:"game_end,omitempty"`
}

type wireGameEnd struct {
	StartingScore int  `json:"starting_score"`
	WinningScore  int  `json:"winning_score"`
	Tobi          bool `json:"tobi"`
	Agariyame     bool `json:"agariyame"`
	Extension     bool `json:"extension"`
}

type wireEvent any

type roundStarted struct {
	Type           string             `json:"type"`
	RoundNumber    uint32             `json:"round_number"`
	Wind           int                `json:"wind"`
	RoundInWind    int                `json:"round_in_wind"`
	Dealer         int                `json:"dealer"`
	Honba          int                `json:"honba"`
	RiichiSticks   int                `json:"riichi_sticks"`
	Scores         [tile.MaxSeats]int `json:"scores"`
	Hand           []int              `json:"hand"`
	DoraIndicators []int              `json:"dora_indicators"`
	LiveTiles      int                `json:"live_tiles"`
}

type drew struct {
	Type    string `json:"type"`
	Seat    int    `json:"seat"`
	Tile    int    `json:"tile"`
	Rinshan bool   `json:"rinshan"`
}

type drewNotice struct {
	Type    string `json:"type"`
	Seat    int    `json:"seat"`
	Rinshan bool   `json:"rinshan"`
}

type discarded struct {
	Type      string `json:"type"`
	Seat      int    `json:"seat"`
	Tile      int    `json:"tile"`
	Tsumogiri bool   `json:"tsumogiri"`
	Riichi    bool   `json:"riichi"`
}

type riichiDeposited struct {
	Type         string `json:"type"`
	Seat         int    `json:"seat"`
	Score        int    `json:"score"`
	RiichiSticks int    `json:"riichi_sticks"`
}

type furitenChanged struct {
	Type    string `json:"type"`
	Seat    int    `json:"seat"`
	Furiten bool   `json:"furiten"`
}

type called struct {
	Type string   `json:"type"`
	Seat int      `json:"seat"`
	Meld wireMeld `json:"meld"`
}

type wireMeld struct {
	Kind   string `json:"kind"`
	Tiles  []int  `json:"tiles"`
	Called *int   `json:"called,omitempty"`
	From   *int   `json:"from,omitempty"`
}

type nukiDeclared struct {
	Type string `json:"type"`
	Seat int    `json:"seat"`
	Tile int    `json:"tile"`
}

type paoAssigned struct {
	Type   string `json:"type"`
	Seat   int    `json:"seat"`
	Liable int    `json:"liable"`
}

type doraRevealed struct {
	Type string `json:"type"`
	Tile int    `json:"tile"`
}

type wireDecision struct {
	Context wireContext  `json:"context"`
	Legal   []wireAction `json:"legal"`
	Default wireAction   `json:"default"`
}

type wireContext any

type drawContext struct {
	Type    string `json:"type"`
	Tile    int    `json:"tile"`
	Rinshan bool   `json:"rinshan"`
	Haitei  bool   `json:"haitei"`
}

type afterCallContext struct {
	Type   string `json:"type"`
	Kuikae []int  `json:"kuikae"`
}

type callContext struct {
	Type   string `json:"type"`
	Tile   int    `json:"tile"`
	From   int    `json:"from"`
	Source string `json:"source"`
	Houtei bool   `json:"houtei"`
}

type wireAction struct {
	Kind  string `json:"kind"`
	Tiles []int  `json:"tiles,omitempty"`
}

func rulesetOf(ruleset play.Ruleset) wireRuleset {
	out := wireRuleset{Name: "4p", GameEnd: changedGameEnd(ruleset.Variations())}
	if ruleset.Table() == tile.ThreePlayer {
		out = wireRuleset{Name: "3p"}
	}

	if ruleset.Length() == play.Tonpusen {
		out.Name += "_tonpusen"
	}

	return out
}

func changedGameEnd(variations play.Variations) *wireGameEnd {
	standard := wireGameEnd{StartingScore: 25000, WinningScore: 30000, Tobi: true, Agariyame: true, Extension: true}
	end := wireGameEnd{
		StartingScore: standard.StartingScore,
		WinningScore:  standard.WinningScore,
		Tobi:          !variations.Has(play.VariationNoTobi),
		Agariyame:     !variations.Has(play.VariationNoAgariyame),
		Extension:     !variations.Has(play.VariationNoExtension),
	}
	if score, ok := variations.StartingScore(); ok {
		end.StartingScore, end.WinningScore = score, max(standard.WinningScore, score)
	}

	if end == standard {
		return nil
	}

	return &end
}

func eventOf(event play.Event) (wireEvent, bool) {
	switch e := event.(type) {
	case play.RoundStarted:
		return roundStarted{
			Type:           "round_started",
			RoundNumber:    e.Header.RoundNumber,
			Wind:           int(e.Header.Wind),
			RoundInWind:    e.Header.RoundInWind,
			Dealer:         e.Header.Dealer.Index(),
			Honba:          e.Header.Honba,
			RiichiSticks:   e.Header.RiichiSticks,
			Scores:         e.Scores,
			Hand:           tileIDs(e.Hand),
			DoraIndicators: tileIDs(e.DoraIndicators),
			LiveTiles:      e.LiveTiles,
		}, true
	case play.Drew:
		return drew{Type: "drew", Seat: e.Seat.Index(), Tile: e.Tile.Index(), Rinshan: e.Rinshan}, true
	case play.DrewNotice:
		return drewNotice{Type: "drew_notice", Seat: e.Seat.Index(), Rinshan: e.Rinshan}, true
	case play.Discarded:
		return discarded{
			Type: "discarded", Seat: e.Seat.Index(), Tile: e.Tile.Index(), Tsumogiri: e.Tsumogiri, Riichi: e.Riichi,
		}, true
	case play.RiichiDeposited:
		return riichiDeposited{
			Type: "riichi_deposited", Seat: e.Seat.Index(), Score: e.Score, RiichiSticks: e.RiichiSticks,
		}, true
	case play.FuritenChanged:
		return furitenChanged{Type: "furiten_changed", Seat: e.Seat.Index(), Furiten: e.Furiten}, true
	case play.Called:
		return called{Type: "called", Seat: e.Seat.Index(), Meld: meldOf(e.Meld)}, true
	case play.NukiDeclared:
		return nukiDeclared{Type: "nuki_declared", Seat: e.Seat.Index(), Tile: e.Tile.Index()}, true
	case play.PaoAssigned:
		return paoAssigned{Type: "pao_assigned", Seat: e.Seat.Index(), Liable: e.Liable.Index()}, true
	case play.DoraRevealed:
		return doraRevealed{Type: "dora_revealed", Tile: e.Indicator.Index()}, true
	case play.GameStarted, play.RoundEnded, play.GameEnded:
	}

	return nil, false
}

func meldOf(meld play.MeldView) wireMeld {
	kinds := [...]string{
		play.MeldChi: "chi", play.MeldPon: "pon", play.MeldOpenKan: "open_kan", play.MeldAddedKan: "added_kan",
		play.MeldClosedKan: "closed_kan",
	}
	out := wireMeld{Kind: kinds[meld.Kind], Tiles: tileIDs(meld.Tiles)}
	if meld.Called.OK {
		out.Called = new(meld.Called.Value.Index())
	}

	if meld.From.OK {
		out.From = new(meld.From.Value.Index())
	}

	return out
}

func decisionOf(decision play.Decision) wireDecision {
	out := wireDecision{
		Context: contextOf(decision.Context),
		Legal:   make([]wireAction, len(decision.Legal)),
		Default: actionOf(decision.Default),
	}
	for i, action := range decision.Legal {
		out.Legal[i] = actionOf(action)
	}

	return out
}

func contextOf(context play.DecisionContext) wireContext {
	switch c := context.(type) {
	case play.TurnAfterDraw:
		return drawContext{Type: "draw", Tile: c.Drawn.Index(), Rinshan: c.Rinshan, Haitei: c.Haitei}
	case play.TurnAfterCall:
		kuikae := make([]int, len(c.Kuikae))
		for i, kind := range c.Kuikae {
			kuikae[i] = int(kind)
		}

		return afterCallContext{Type: "after_call", Kuikae: kuikae}
	case play.Call:
		sources := [...]string{
			play.SourceDiscard: "discard", play.SourceAddedKan: "added_kan", play.SourceClosedKan: "closed_kan",
			play.SourceNuki: "nuki",
		}
		return callContext{
			Type: "call", Tile: c.Tile.Index(), From: c.From.Index(), Source: sources[c.Source], Houtei: c.Houtei,
		}
	}

	return nil
}

func actionOf(action play.Action) wireAction {
	kinds := [...]string{
		play.ActionDiscard: "discard", play.ActionRiichi: "riichi", play.ActionTsumo: "tsumo", play.ActionRon: "ron",
		play.ActionKyuushu: "kyuushu", play.ActionPass: "pass", play.ActionPon: "pon", play.ActionChi: "chi",
		play.ActionKan: "", play.ActionNuki: "nuki",
	}
	out := wireAction{Kind: kinds[action.Kind()]}
	if kan, ok := action.Kan(); ok {
		kans := [...]string{play.KanClosed: "closed_kan", play.KanAdded: "added_kan", play.KanOpen: "open_kan"}
		out.Kind = kans[kan]
	}

	if t, ok := action.Tile(); ok {
		out.Tiles = []int{t.Index()}
	} else if held, ok := action.Held(); ok {
		out.Tiles = tileIDs(held[:])
	}

	return out
}

func tileIDs(tiles []tile.TileID) []int {
	ids := make([]int, len(tiles))
	for i, t := range tiles {
		ids[i] = t.Index()
	}

	return ids
}
