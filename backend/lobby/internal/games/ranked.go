package games

import (
	"net/http"

	"github.com/MahjongRepository/ronin/backend/internal/ranks"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/account"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
)

type rankedAnswer struct {
	IsGuest bool         `json:"is_guest"`
	Modes   []rankedMode `json:"modes"`
}

type rankedMode struct {
	Seats    int             `json:"seats"`
	Progress *rankedProgress `json:"progress,omitempty"`
	Games    []rankedGame    `json:"games"`
}

type rankedProgress struct {
	Rank  string     `json:"rank"`
	Total int        `json:"total"`
	Bar   *rankedBar `json:"bar,omitempty"`
}

type rankedBar struct {
	Start int `json:"start"`
	End   int `json:"end"`
}

type rankedGame struct {
	GameType string          `json:"game_type"`
	Schedule []int           `json:"schedule"`
	Outcomes []rankedOutcome `json:"outcomes,omitempty"`
	NextStep *rankedNextStep `json:"next_step,omitempty"`
}

type rankedOutcome struct {
	Rank   string       `json:"rank"`
	Total  int          `json:"total"`
	Change ranks.Change `json:"change,omitempty"`
}

type rankedNextStep struct {
	Rank          string `json:"rank"`
	PointsMissing int    `json:"points_missing"`
	FirstPays     int    `json:"first_pays"`
	WorstPlace    int    `json:"worst_place,omitempty"`
}

func (g *Games) ranked(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	answer := rankedAnswer{IsGuest: p.IsGuest}
	for _, mode := range []gameserver.Mode{gameserver.FourPlayer, gameserver.Sanma} {
		progress, err := account.RankProgress(r.Context(), g.db, p.UserID, mode.SeatCount())
		if err != nil {
			g.site.Fail(w, r, err)
			return
		}

		described := rankedMode{Seats: mode.SeatCount()}
		if !p.IsGuest {
			described.Progress = describeProgress(progress)
		}

		for _, length := range []gameserver.GameLength{gameserver.Hanchan, gameserver.Tonpusen} {
			game := ranks.Game{Seats: mode.SeatCount(), Tonpuu: length == gameserver.Tonpusen}
			choice := rankedGame{GameType: mode.GameType(length), Schedule: ranks.Schedule(progress.Rank, game)}
			if !p.IsGuest {
				choice.Outcomes = describeOutcomes(progress.Outcomes(game))
				choice.NextStep = describeNextStep(progress.NextStep(game))
			}

			described.Games = append(described.Games, choice)
		}

		answer.Modes = append(answer.Modes, described)
	}

	web.NoStoreJSON(w, http.StatusOK, answer)
}

func describeProgress(progress ranks.Progress) *rankedProgress {
	described := &rankedProgress{Rank: progress.Rank.Code(), Total: progress.Total}
	if next, hasNext := progress.Rank.Next(); hasNext {
		described.Bar = &rankedBar{Start: progress.Rank.Line(), End: next.Start()}
	}

	return described
}

func describeOutcomes(outcomes []ranks.Outcome) []rankedOutcome {
	described := make([]rankedOutcome, len(outcomes))
	for i, outcome := range outcomes {
		described[i] = rankedOutcome{Rank: outcome.After.Rank.Code(), Total: outcome.After.Total, Change: outcome.Change}
	}

	return described
}

func describeNextStep(step ranks.NextStep, hasNext bool) *rankedNextStep {
	if !hasNext {
		return nil
	}

	return &rankedNextStep{
		Rank: step.Rank.Code(), PointsMissing: step.Missing, FirstPays: step.FirstPays, WorstPlace: step.WorstPlaceOrZero,
	}
}
