package monitoring

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strings"
)

const maxSampleSpacingSeconds = 90

type condition struct {
	sql    string
	params []any
}

func (c condition) key() string {
	return fmt.Sprint(c.sql, c.params)
}

// familyColumns holds the distinct expressions of a counter family, each read and lagged once per
// sample however many counters share it.
type familyColumns struct {
	values     []string
	conditions []condition
}

func familyColumnsOf(family []counter, resetTogether []string) familyColumns {
	var columns familyColumns
	addValue := func(expression string) {
		if expression != basisNone && expression != basisTimestamp && !slices.Contains(columns.values, expression) {
			columns.values = append(columns.values, expression)
		}
	}
	for _, expression := range resetTogether {
		addValue(expression)
	}

	for _, c := range family {
		addValue(c.value)
		addValue(c.basis)
	}

	for _, c := range family {
		cond := condition{sql: c.series, params: c.seriesParams}
		if !slices.ContainsFunc(columns.conditions, func(have condition) bool { return have.key() == cond.key() }) {
			columns.conditions = append(columns.conditions, cond)
		}
	}

	return columns
}

func (f familyColumns) value(expression string) int {
	return slices.Index(f.values, expression)
}

func (f familyColumns) condition(c counter) int {
	key := condition{sql: c.series, params: c.seriesParams}.key()
	return slices.IndexFunc(f.conditions, func(have condition) bool { return have.key() == key })
}

func (f familyColumns) conditionParams() []any {
	var params []any
	for _, cond := range f.conditions {
		params = append(params, cond.params...)
	}

	return params
}

func counterParts(c counter, columns familyColumns, index int) string {
	value := columns.value(c.value)
	valid := []string{fmt.Sprintf("in_%d", columns.condition(c)), fmt.Sprintf("rising_%d", value)}
	if c.basis != basisNone && c.basis != basisTimestamp {
		valid = append(valid, fmt.Sprintf("rising_%d", columns.value(c.basis)))
	}

	selected := "FILTER (WHERE " + strings.Join(valid, " AND ") + ")"
	var denominator string
	switch c.basis {
	case basisNone:
		denominator = "NULL"
	case basisTimestamp:
		denominator = "sum(seconds) " + selected
	default:
		basis := columns.value(c.basis)
		denominator = fmt.Sprintf("sum(value_%d - previous_value_%d) %s", basis, basis, selected)
	}

	return fmt.Sprintf("sum(value_%d - previous_value_%d) %s AS numerator_%d, %s AS denominator_%d",
		value, value, selected, index, denominator, index)
}

func counterRate(c counter, index int) string {
	switch c.basis {
	case basisNone:
		return fmt.Sprintf("sum(numerator_%d)", index)
	case basisTimestamp:
		return fmt.Sprintf("sum(CAST(numerator_%d AS REAL) / denominator_%d)", index, index)
	default:
		return fmt.Sprintf("CAST(sum(numerator_%d) AS REAL) / nullif(sum(denominator_%d), 0)", index, index)
	}
}

func joinEach(count int, format func(int) string) string {
	parts := make([]string, count)
	for i := range count {
		parts[i] = format(i)
	}

	return strings.Join(parts, ", ")
}

// bucketRates reduces the intervals ending inside the window to one rate per bucket, for each counter of
// a family; an interval across a gap, a reset identity change or a decrease is skipped.
func bucketRates(ctx context.Context, conn *sql.Conn, family []counter, w window) ([]map[int]float64, error) {
	table, seriesKey := family[0].table, family[0].seriesKey
	identity, ok := resetIdentities[table]
	if !ok {
		identity = "boot"
	}

	columns := familyColumnsOf(family, nil)
	conditions := make([]string, len(columns.conditions))
	inAny := make([]string, len(columns.conditions))
	for m, cond := range columns.conditions {
		conditions[m] = fmt.Sprintf("(%s) AS in_%d", cond.sql, m)
		inAny[m] = fmt.Sprintf("in_%d", m)
	}

	valueColumns := make([]string, len(columns.values))
	for j, expression := range columns.values {
		valueColumns[j] = fmt.Sprintf("%s AS value_%d", expression, j)
	}

	sampleColumns := strings.Join(append(conditions, valueColumns...), ", ")
	lagColumns := joinEach(len(columns.values), func(j int) string {
		return fmt.Sprintf("lag(value_%d) OVER previous AS previous_value_%d", j, j)
	})
	risingColumns := joinEach(len(columns.values), func(j int) string {
		return fmt.Sprintf("coalesce(value_%d >= previous_value_%d, 0) AS rising_%d", j, j, j)
	})
	partColumns := joinEach(len(family), func(i int) string { return counterParts(family[i], columns, i) })
	rateColumns := joinEach(len(family), func(i int) string { return counterRate(family[i], i) })
	query := "WITH samples AS (SELECT * FROM (" +
		fmt.Sprintf("SELECT timestamp, %s AS series, %s AS identity, %s FROM %s ", seriesKey, identity, sampleColumns, table) +
		"WHERE timestamp >= ? AND timestamp < ?) WHERE " + strings.Join(inAny, " OR ") +
		"), lagged AS (" +
		"SELECT *, lag(timestamp) OVER previous AS previous_timestamp, " +
		"lag(identity) OVER previous AS previous_identity, " + lagColumns + " " +
		"FROM samples WINDOW previous AS (PARTITION BY series ORDER BY timestamp)" +
		"), intervals AS (" +
		"SELECT *, timestamp - previous_timestamp AS seconds, " + risingColumns + " FROM lagged " +
		fmt.Sprintf("WHERE timestamp >= ? AND timestamp - previous_timestamp <= %d ", maxSampleSpacingSeconds) +
		"AND identity = previous_identity" +
		"), series_buckets AS (" +
		"SELECT (timestamp - ?) / ? AS bucket, " + partColumns + " FROM intervals GROUP BY bucket, series" +
		") SELECT bucket, " + rateColumns + " FROM series_buckets GROUP BY bucket"
	params := append(columns.conditionParams(),
		w.start-maxSampleSpacingSeconds, w.end(), w.start, w.start, w.width)
	return queryBucketValues(ctx, conn, len(family), query, params...)
}

func scrapeTickRate(c counter, columns familyColumns) string {
	value := fmt.Sprintf("events_%d_%d", columns.value(c.value), columns.condition(c))
	if c.basis == basisTimestamp {
		return fmt.Sprintf("CAST(coalesce(%s, 0) AS REAL) / seconds", value)
	}

	basis := fmt.Sprintf("events_%d_%d", columns.value(c.basis), columns.condition(c))
	return fmt.Sprintf("CAST(%s AS REAL) / nullif(%s, 0)", value, basis)
}

// scrapeTickRates reduces a family of a table whose series are exported only after their first event and
// all dropped when the exporter restarts (Traefik) to one value per bucket that holds a scrape interval.
func scrapeTickRates(ctx context.Context, conn *sql.Conn, family []counter, w window) ([]map[int]float64, error) {
	table, seriesKey := family[0].table, family[0].seriesKey
	var previousTick sql.NullInt64
	err := conn.QueryRowContext(ctx, "SELECT max(timestamp) FROM "+table+" WHERE timestamp < ?", w.start).Scan(&previousTick)
	if err != nil {
		return nil, err
	}

	loadedFrom := w.start
	if previousTick.Valid {
		loadedFrom = previousTick.Int64
	}

	columns := familyColumnsOf(family, seriesExportedAfterFirstEventTotalsResetTogether[table])
	var sampleColumns []string
	for m, cond := range columns.conditions {
		sampleColumns = append(sampleColumns, fmt.Sprintf("(%s) AS in_%d", cond.sql, m))
	}

	continued := []string{"previous_timestamp = previous_tick"}
	var eventColumns []string
	for j, expression := range columns.values {
		sampleColumns = append(sampleColumns, fmt.Sprintf("%s AS value_%d", expression, j))
		continued = append(continued, fmt.Sprintf("value_%d >= previous_value_%d", j, j))
		for m := range columns.conditions {
			eventColumns = append(eventColumns, fmt.Sprintf(
				"sum(value_%d - CASE WHEN continued THEN previous_value_%d ELSE 0 END) FILTER (WHERE in_%d) AS events_%d_%d",
				j, j, m, j, m))
		}
	}

	lagColumns := joinEach(len(columns.values), func(j int) string {
		return fmt.Sprintf("lag(value_%d) OVER previous AS previous_value_%d", j, j)
	})
	rateColumns := joinEach(len(family), func(i int) string { return scrapeTickRate(family[i], columns) })
	query := "WITH ticks AS (" +
		"SELECT timestamp, min(boot) AS boot FROM " + table + " WHERE timestamp >= ? AND timestamp < ? GROUP BY timestamp" +
		"), tick_intervals AS (" +
		"SELECT timestamp, lag(timestamp) OVER in_order AS previous_tick, " +
		"coalesce(boot = lag(boot) OVER in_order " +
		fmt.Sprintf("AND timestamp - lag(timestamp) OVER in_order BETWEEN 1 AND %d, 0) AS valid ", maxSampleSpacingSeconds) +
		"FROM ticks WINDOW in_order AS (ORDER BY timestamp)" +
		"), coverage AS (" +
		"SELECT (timestamp - ?) / ? AS bucket, sum(timestamp - previous_tick) AS seconds " +
		"FROM tick_intervals WHERE timestamp >= ? AND valid GROUP BY bucket" +
		"), samples AS (" +
		fmt.Sprintf("SELECT timestamp, %s AS series, %s FROM %s ", seriesKey, strings.Join(sampleColumns, ", "), table) +
		"WHERE timestamp >= ? AND timestamp < ?" +
		"), lagged AS (" +
		"SELECT *, lag(timestamp) OVER previous AS previous_timestamp, " + lagColumns + " " +
		"FROM samples WINDOW previous AS (PARTITION BY series ORDER BY timestamp)" +
		"), marked AS (" +
		"SELECT lagged.*, coalesce(" + strings.Join(continued, " AND ") + ", 0) AS continued " +
		"FROM lagged JOIN tick_intervals USING (timestamp) WHERE timestamp >= ? AND valid" +
		"), events AS (" +
		"SELECT (timestamp - ?) / ? AS bucket, " + strings.Join(eventColumns, ", ") + " FROM marked GROUP BY bucket" +
		") SELECT bucket, " + rateColumns + " FROM coverage LEFT JOIN events USING (bucket)"
	params := []any{loadedFrom, w.end(), w.start, w.width, w.start}
	params = append(params, columns.conditionParams()...)
	params = append(params, loadedFrom, w.end(), w.start, w.start, w.width)
	return queryBucketValues(ctx, conn, len(family), query, params...)
}

func queryBucketValues(ctx context.Context, conn *sql.Conn, columns int, query string, params ...any) (
	values []map[int]float64, err error,
) {
	rows, err := conn.QueryContext(ctx, query, params...)
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()

	values = make([]map[int]float64, columns)
	for i := range values {
		values[i] = map[int]float64{}
	}

	bucket := new(int)
	cells := make([]sql.NullFloat64, columns)
	targets := []any{bucket}
	for i := range cells {
		targets = append(targets, &cells[i])
	}

	for rows.Next() {
		err = rows.Scan(targets...)
		if err != nil {
			return nil, err
		}

		for i, cell := range cells {
			if cell.Valid {
				values[i][*bucket] = cell.Float64
			}
		}
	}

	return values, rows.Err()
}

func familyRates(ctx context.Context, conn *sql.Conn, family []counter, w window) ([]map[int]float64, error) {
	if _, scraped := seriesExportedAfterFirstEventTotalsResetTogether[family[0].table]; scraped {
		return scrapeTickRates(ctx, conn, family, w)
	}

	return bucketRates(ctx, conn, family, w)
}

func newestCounterSample(ctx context.Context, conn *sql.Conn, c counter) (sql.NullInt64, error) {
	var newest sql.NullInt64
	if _, scraped := seriesExportedAfterFirstEventTotalsResetTogether[c.table]; scraped {
		err := conn.QueryRowContext(ctx, "SELECT max(timestamp) FROM "+c.table).Scan(&newest)
		return newest, err
	}

	return newestSample(ctx, conn, c.chartSpec)
}

// readCounterFamily reduces each counter of a family to one rate per bucket of the window, and its
// latest value to the rate of the sample interval ending at its newest sample.
func readCounterFamily(ctx context.Context, conn *sql.Conn, family []counter, w window) ([]seriesRows, error) {
	rates, err := familyRates(ctx, conn, family, w)
	if err != nil {
		return nil, err
	}

	result := make([]seriesRows, len(family))
	for i, c := range family {
		latestAt, newestErr := newestCounterSample(ctx, conn, c)
		if newestErr != nil {
			return nil, newestErr
		}

		if !latestAt.Valid {
			result[i] = seriesRows{buckets: make([]*float64, w.count)}
			continue
		}

		latestWindow := window{start: latestAt.Int64 - sampleIntervalSeconds + 1, width: sampleIntervalSeconds, count: 1}
		latestRates, latestErr := familyRates(ctx, conn, []counter{c}, latestWindow)
		if latestErr != nil {
			return nil, latestErr
		}

		result[i] = seriesRows{
			buckets:     bucketsOf(rates[i], w.count),
			latestValue: valueAt(latestRates[0], 0),
			latestAt:    &latestAt.Int64,
		}
	}

	return result, nil
}
