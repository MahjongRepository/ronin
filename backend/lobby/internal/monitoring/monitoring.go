package monitoring

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/MahjongRepository/ronin/backend/internal/database"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/account"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/games"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/gameserver"
	"github.com/MahjongRepository/ronin/backend/lobby/internal/web"
)

var errUnknownRange = errors.New("unknown range")

type Monitoring struct {
	db         *database.DB
	gameServer *gameserver.Client
	metrics    metricsReader
	site       *web.Site
}

func New(
	conn *database.DB, gameServer *gameserver.Client, metricsDBPath string, site *web.Site, logger *slog.Logger,
) *Monitoring {
	return &Monitoring{
		db: conn, gameServer: gameServer, metrics: metricsReader{path: metricsDBPath, logger: logger}, site: site,
	}
}

func (m *Monitoring) Register(router *account.Router) {
	router.AdminJSON("GET /api/lobby/monitoring", m.monitoringData)
}

func (m *Monitoring) assemble(ctx context.Context, selected monitoringRange) (page, error) {
	now := time.Now()
	readings := m.metrics.read(ctx, selected, now.Unix())
	summary, err := games.SummarizeStartedSince(ctx, m.db, now.Add(-selected.duration()))
	if err != nil {
		return page{}, err
	}

	p := page{metricsReadings: readings, games: summary}
	if status, ok := m.gameServer.Status(ctx); ok {
		p.liveStatus = &status
	}

	return p, nil
}

func (m *Monitoring) monitoringData(w http.ResponseWriter, r *http.Request, _ *account.Principal) {
	selected, known := rangeOf(r.URL.Query().Get("range"))
	if !known {
		selected = defaultRange
	}

	p, err := m.assemble(r.Context(), selected)
	if err != nil {
		m.site.Fail(w, r, err)
		return
	}

	web.NoStoreJSON(w, http.StatusOK, reportOf(p, selected, true))
}

func RangeNames() string {
	names := make([]string, len(ranges))
	for i, r := range ranges {
		names[i] = string(r)
	}

	return strings.Join(names, "|")
}

func IsRange(name string) bool {
	_, known := rangeOf(name)
	return known
}

func DefaultRange() string {
	return string(defaultRange)
}

// Report answers the monitoring page's data for rangeName as the JSON document monitoring-report prints,
// without the plots, failing for a range the page does not offer.
func (m *Monitoring) Report(ctx context.Context, rangeName string) (any, error) {
	selected, known := rangeOf(rangeName)
	if !known {
		return nil, fmt.Errorf("%q: %w", rangeName, errUnknownRange)
	}

	p, err := m.assemble(ctx, selected)
	if err != nil {
		return nil, err
	}

	return reportOf(p, selected, false), nil
}
