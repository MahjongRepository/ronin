package monitoring

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/games"
	"github.com/MahjongRepository/ronin/backend/game_v2/internal/lobby/gameserver"
)

const (
	plotWidth  = 300
	plotHeight = 100
	plotInset  = 3

	gameServerUnavailable = "unavailable"
	clockFormat           = "15:04"
	dayFormat             = "01-02"
	dayAndClockFormat     = "01-02 15:04"
	dayOnlyAfterDays      = 3
)

var niceSteps = [...]float64{1, 2, 5, 10}

type page struct {
	metricsReadings
	games      games.Summary
	liveStatus *gameserver.Status
}

type bucketSummary struct {
	Buckets      int      `json:"buckets"`
	EmptyBuckets int      `json:"empty_buckets"`
	Mean         *float64 `json:"mean"`
	Max          *float64 `json:"max"`
}

type chartPlot struct {
	Lines       []string `json:"lines"`
	AxisMaximum float64  `json:"axis_maximum"`
}

type chartReport struct {
	Name          string         `json:"name"`
	Unit          unit           `json:"unit"`
	State         chartState     `json:"state"`
	Latest        *latestReading `json:"latest"`
	Bucketed      *bucketSummary `json:"bucketed"`
	RetentionDays *int           `json:"retention_days"`
	Plot          any            `json:"plot,omitempty"`
}

type groupReport struct {
	group  group
	charts []chartReport
}

type chartGroups []groupReport

func (g chartGroups) MarshalJSON() ([]byte, error) {
	var out bytes.Buffer
	out.WriteByte('{')
	for i, entry := range g {
		if i > 0 {
			out.WriteByte(',')
		}

		name, err := json.Marshal(entry.group)
		if err != nil {
			return nil, err
		}

		charts, err := json.Marshal(entry.charts)
		if err != nil {
			return nil, err
		}

		out.Write(name)
		out.WriteByte(':')
		out.Write(charts)
	}

	out.WriteByte('}')
	return out.Bytes(), nil
}

type report struct {
	Range                monitoringRange   `json:"range"`
	Ranges               []monitoringRange `json:"ranges"`
	ChartedFrom          int64             `json:"charted_from"`
	ChartedTo            int64             `json:"charted_to"`
	StartsAtOldestSample bool              `json:"starts_at_oldest_sample"`
	CollectedSince       *string           `json:"collected_since"`
	TimeAxis             []string          `json:"time_axis"`
	ChartGroups          chartGroups       `json:"chart_groups"`
	LastBackupAgeSeconds *int64            `json:"last_backup_age_seconds"`
	Games                games.Summary     `json:"games"`
	LiveStatus           any               `json:"live_status"`
	PlotWidth            int               `json:"plot_width,omitzero"`
	PlotHeight           int               `json:"plot_height,omitzero"`
}

func bucketed(buckets []*float64) *bucketSummary {
	if len(buckets) == 0 {
		return nil
	}

	summary := &bucketSummary{Buckets: len(buckets)}
	var total float64
	var values int
	for _, value := range buckets {
		if value == nil {
			continue
		}

		total += *value
		values++
		if summary.Max == nil || *value > *summary.Max {
			summary.Max = value
		}
	}

	summary.EmptyBuckets = len(buckets) - values
	if values > 0 {
		mean := total / float64(values)
		summary.Mean = &mean
	}

	return summary
}

func axisMaximum(peak float64) float64 {
	if peak <= 0 {
		return 1
	}

	magnitude := math.Pow(10, math.Floor(math.Log10(peak)))
	for _, step := range niceSteps {
		if peak <= step*magnitude {
			return step * magnitude
		}
	}

	return niceSteps[len(niceSteps)-1] * magnitude
}

// plotBuckets lays the buckets out left to right, an empty bucket ending a line; nil when no bucket holds
// a value. A run of one bucket repeats its point, so the round line cap draws it as a dot.
func plotBuckets(buckets []*float64) *chartPlot {
	summary := bucketed(buckets)
	if summary == nil || summary.Max == nil {
		return nil
	}

	top := axisMaximum(*summary.Max)
	var lines []string
	var run []string
	flush := func() {
		if len(run) == 1 {
			run = append(run, run[0])
		}

		if len(run) > 0 {
			lines = append(lines, strings.Join(run, " "))
		}

		run = nil
	}
	for i, value := range buckets {
		if value == nil {
			flush()
			continue
		}

		x := (float64(i) + 0.5) * plotWidth / float64(len(buckets))
		y := plotHeight - plotInset - *value/top*(plotHeight-2*plotInset)
		run = append(run, fmt.Sprintf("%.2f,%.2f", x, y))
	}

	flush()
	return &chartPlot{Lines: lines, AxisMaximum: top}
}

func timeAxis(from, to int64) []string {
	span := to - from
	format := dayFormat
	switch {
	case span <= secondsPerDay:
		format = clockFormat
	case span <= dayOnlyAfterDays*secondsPerDay:
		format = dayAndClockFormat
	}

	axis := make([]string, 0, 3)
	for _, at := range [...]int64{from, from + span/2, to} {
		axis = append(axis, time.Unix(at, 0).UTC().Format(format))
	}

	return axis
}

func chartReportOf(c chart, withPlot bool) chartReport {
	r := chartReport{
		Name:          c.spec.name,
		Unit:          c.spec.unit,
		State:         c.state,
		Latest:        c.latest,
		Bucketed:      bucketed(c.buckets),
		RetentionDays: c.retentionDays,
	}
	if withPlot {
		r.Plot = plotBuckets(c.buckets)
	}

	return r
}

// reportOf turns the page into its JSON document; withPlots adds what only the page draws (each chart's
// plot and the plot box). A missing value, an empty bucket and an unknown age are null, never 0.
func reportOf(p page, selected monitoringRange, withPlots bool) report {
	var groups chartGroups
	for _, c := range p.charts {
		if len(groups) == 0 || groups[len(groups)-1].group != c.spec.group {
			groups = append(groups, groupReport{group: c.spec.group})
		}

		last := &groups[len(groups)-1]
		last.charts = append(last.charts, chartReportOf(c, withPlots))
	}

	r := report{
		Range:                selected,
		Ranges:               ranges[:],
		ChartedFrom:          p.chartedFrom,
		ChartedTo:            p.chartedTo,
		StartsAtOldestSample: p.startsAtOldestSample,
		TimeAxis:             timeAxis(p.chartedFrom, p.chartedTo),
		ChartGroups:          groups,
		LastBackupAgeSeconds: p.lastBackupAgeSeconds,
		Games:                p.games,
		LiveStatus:           gameServerUnavailable,
	}
	if p.startsAtOldestSample {
		since := time.Unix(p.chartedFrom, 0).UTC().Format(dayAndClockFormat)
		r.CollectedSince = &since
	}

	if p.liveStatus != nil {
		r.LiveStatus = p.liveStatus
	}

	if withPlots {
		r.PlotWidth, r.PlotHeight = plotWidth, plotHeight
	}

	return r
}
