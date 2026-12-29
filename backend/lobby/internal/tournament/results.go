package tournament

import (
	"cmp"
	"net/http"
	"slices"
	"strings"

	"github.com/MahjongRepository/ronin/backend/lobby/internal/account"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
)

type playerTotal struct {
	Name       string `json:"name"`
	Place      int    `json:"place"`
	Games      int    `json:"games"`
	Score      int    `json:"score"`
	FinalScore int    `json:"final_score"`
	IsViewer   bool   `json:"is_viewer"`
	IsBot      bool   `json:"is_bot"`
}

type competitor struct {
	userID  string
	botName string
}

func competitorOf(s standing) competitor {
	if s.UserID == "" {
		return competitor{botName: s.Name}
	}

	return competitor{userID: s.UserID}
}

type resultsAnswer struct {
	Results []playerTotal `json:"results"`
}

func totalResults(games []game, viewerID string) []playerTotal {
	byCompetitor := map[competitor]*playerTotal{}
	for _, g := range games {
		for _, s := range g.Result {
			if s.Score == nil || s.FinalScore == nil {
				continue
			}

			key := competitorOf(s)
			total := byCompetitor[key]
			if total == nil {
				total = &playerTotal{IsViewer: s.UserID == viewerID, IsBot: s.UserID == ""}
				byCompetitor[key] = total
			}

			total.Name = s.Name
			total.Games++
			total.Score += *s.Score
			total.FinalScore += *s.FinalScore
		}
	}

	totals := make([]playerTotal, 0, len(byCompetitor))
	for _, total := range byCompetitor {
		totals = append(totals, *total)
	}

	slices.SortFunc(totals, func(a, b playerTotal) int {
		return cmp.Or(cmp.Compare(b.FinalScore, a.FinalScore), strings.Compare(a.Name, b.Name))
	})
	for i := range totals {
		totals[i].Place = i + 1
		if i > 0 && totals[i].FinalScore == totals[i-1].FinalScore {
			totals[i].Place = totals[i-1].Place
		}
	}

	return totals
}

func (t *Tournaments) results(w http.ResponseWriter, r *http.Request, p *account.Principal) {
	found, err := findTournament(r.Context(), t.db, r.PathValue("tournament_id"))
	switch {
	case err != nil:
		t.fail(w, "read a tournament", err)
		return
	case found == nil:
		web.NoStoreJSON(w, http.StatusNotFound, web.ErrorAnswer{Error: tournamentNotFound})
		return
	}

	games, err := listGames(r.Context(), t.db, found.ID)
	if err != nil {
		t.fail(w, "list a tournament's games", err)
		return
	}

	web.NoStoreJSON(w, http.StatusOK, resultsAnswer{Results: totalResults(games, p.UserID)})
}
