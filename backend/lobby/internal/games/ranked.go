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
	Rank   string `json:"rank"`
	Points int    `json:"points"`
	Needed *int   `json:"needed"`
}

type rankedGame struct {
	GameType string `json:"game_type"`
	Schedule []int  `json:"schedule"`
}

func (g *Games) ranked(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	answer := rankedAnswer{IsGuest: p.IsGuest}
	for _, mode := range gameserver.Modes {
		progress, err := account.RankProgress(r.Context(), g.db, p.UserID, mode.SeatCount())
		if err != nil {
			g.site.Fail(w, r, err)
			return
		}

		described := rankedMode{Seats: mode.SeatCount()}
		if !p.IsGuest {
			described.Progress = describeProgress(progress)
		}

		for _, length := range gameserver.GameLengths {
			game := ranks.Game{Seats: mode.SeatCount(), Tonpuu: length == gameserver.Tonpusen}
			described.Games = append(described.Games,
				rankedGame{GameType: mode.GameType(length), Schedule: ranks.Schedule(progress.Rank, game)})
		}

		answer.Modes = append(answer.Modes, described)
	}

	web.NoStoreJSON(w, http.StatusOK, answer)
}

func describeProgress(progress ranks.Progress) *rankedProgress {
	described := &rankedProgress{Rank: progress.Rank.Code(), Points: progress.Points}
	if needed, hasNext := progress.Rank.Needed(); hasNext {
		described.Needed = &needed
	}

	return described
}
