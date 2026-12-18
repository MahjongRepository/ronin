package monitoring

import (
	"context"
	"database/sql"
	"slices"
	"time"
)

const (
	staleAfterSeconds = 180
	secondsPerDay     = 86400
)

type chartState string

const (
	stateReadable       chartState = ""
	stateCurrent        chartState = "current"
	stateStale          chartState = "stale"
	stateNeverCollected chartState = "never_collected"
	stateUnavailable    chartState = "unavailable"
)

type latestReading struct {
	Value      *float64 `json:"value"`
	AgeSeconds int64    `json:"age_seconds"`
}

// chart is one chart's data in its display unit; a never-collected or unavailable chart has no latest
// reading and no buckets. retentionDays is set when the range reaches past what the collector keeps.
type chart struct {
	spec          chartSpec
	state         chartState
	latest        *latestReading
	buckets       []*float64
	retentionDays *int
}

type metricsReadings struct {
	charts               []chart
	chartedFrom          int64
	chartedTo            int64
	startsAtOldestSample bool
	lastBackupAgeSeconds *int64
}

func emptyChart(spec chartSpec, state chartState) chart {
	return chart{spec: spec, state: state}
}

func chartOf(spec chartSpec, rows seriesRows, now int64, retentionDays *int) chart {
	if rows.latestAt == nil {
		return emptyChart(spec, stateNeverCollected)
	}

	divisor := unitDivisors[spec.unit]
	ageSeconds := max(now-*rows.latestAt, 0)
	state := stateCurrent
	if ageSeconds > staleAfterSeconds {
		state = stateStale
	}

	latest := &latestReading{AgeSeconds: ageSeconds}
	if rows.latestValue != nil {
		value := *rows.latestValue / divisor
		latest.Value = &value
	}

	buckets := make([]*float64, len(rows.buckets))
	for i, bucket := range rows.buckets {
		if bucket != nil {
			value := *bucket / divisor
			buckets[i] = &value
		}
	}

	return chart{spec: spec, state: state, latest: latest, buckets: buckets, retentionDays: retentionDays}
}

func counterRetention(c counter, chartedSeconds int64) *int {
	if c.retentionDays == 0 || chartedSeconds <= int64(c.retentionDays)*secondsPerDay {
		return nil
	}

	return &c.retentionDays
}

func (m metricsReader) read(ctx context.Context, selected monitoringRange, now int64) metricsReadings {
	metricsDB, conn, failure := m.open(ctx)
	if failure == stateReadable {
		defer closeQuietly(metricsDB, conn)
	}

	var collectedFrom *int64
	if failure == stateReadable {
		oldest, err := readCollectedFrom(ctx, conn)
		if err != nil {
			m.failureOf(err)
		}

		collectedFrom = oldest
	}

	w := bucketWindow(selected.duration(), now, collectedFrom)
	chartedSeconds := w.end() - w.start
	var charts []chart
	for _, g := range gauges() {
		charts = append(charts, m.gaugeChart(ctx, conn, failure, g, w, now))
	}

	for _, family := range counterFamilies(counters()) {
		charts = append(charts, m.counterCharts(ctx, conn, failure, family, w, now, chartedSeconds)...)
	}

	slices.SortStableFunc(charts, func(a, b chart) int {
		return slices.Index(groupOrder[:], a.spec.group) - slices.Index(groupOrder[:], b.spec.group)
	})

	readings := metricsReadings{
		charts:               charts,
		chartedFrom:          w.start,
		chartedTo:            w.end(),
		startsAtOldestSample: collectedFrom != nil && *collectedFrom > now-int64(selected.duration().Seconds()),
	}
	if failure == stateReadable {
		stampedAt, err := readBackupStamp(ctx, conn)
		if err != nil {
			m.failureOf(err)
		}

		if stampedAt != nil {
			age := max(now-*stampedAt, 0)
			readings.lastBackupAgeSeconds = &age
		}
	}

	return readings
}

func (m metricsReader) gaugeChart(
	ctx context.Context, conn *sql.Conn, failure chartState, g gauge, w window, now int64,
) chart {
	if failure != stateReadable {
		return emptyChart(g.chartSpec, failure)
	}

	rows, err := readGauge(ctx, conn, g, w)
	if err != nil {
		return emptyChart(g.chartSpec, m.failureOf(err))
	}

	return chartOf(g.chartSpec, rows, now, nil)
}

func (m metricsReader) counterCharts(
	ctx context.Context, conn *sql.Conn, failure chartState, family []counter, w window, now, chartedSeconds int64,
) []chart {
	var rows []seriesRows
	if failure == stateReadable {
		var err error
		rows, err = readCounterFamily(ctx, conn, family, w)
		if err != nil {
			failure = m.failureOf(err)
		}
	}

	charts := make([]chart, len(family))
	for i, c := range family {
		if failure != stateReadable {
			charts[i] = emptyChart(c.chartSpec, failure)
			continue
		}

		charts[i] = chartOf(c.chartSpec, rows[i], now, counterRetention(c, chartedSeconds))
	}

	return charts
}

type monitoringRange string

const (
	rangeHour    monitoringRange = "1h"
	rangeDay     monitoringRange = "24h"
	rangeWeek    monitoringRange = "7d"
	rangeMonth   monitoringRange = "30d"
	rangeQuarter monitoringRange = "90d"

	defaultRange = rangeDay
)

var ranges = [...]monitoringRange{rangeHour, rangeDay, rangeWeek, rangeMonth, rangeQuarter}

var rangeDurations = map[monitoringRange]time.Duration{
	rangeHour:    time.Hour,
	rangeDay:     24 * time.Hour,
	rangeWeek:    7 * 24 * time.Hour,
	rangeMonth:   30 * 24 * time.Hour,
	rangeQuarter: 90 * 24 * time.Hour,
}

func (r monitoringRange) duration() time.Duration {
	return rangeDurations[r]
}

func rangeOf(value string) (monitoringRange, bool) {
	r := monitoringRange(value)
	_, known := rangeDurations[r]
	return r, known
}
