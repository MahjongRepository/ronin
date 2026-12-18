package monitoring

import (
	"context"
	"database/sql"
	"errors"
	"io"
	"time"
)

const (
	maxBuckets            = 300
	sampleIntervalSeconds = 60
	bucketEdgeSecond      = 30
)

// window splits a range into count buckets of width seconds from start (Unix seconds); every edge falls
// half a sample interval away from the minute the collector samples on.
type window struct {
	start int64
	width int64
	count int
}

func (w window) end() int64 {
	return w.start + int64(w.count)*w.width
}

func ceilDiv(a, b int64) int64 {
	return (a + b - 1) / b
}

// bucketWindow splits duration up to now into at most maxBuckets buckets; a range reaching back past
// collectedFrom, the oldest sample (nil before the first), starts at it instead.
func bucketWindow(duration time.Duration, now int64, collectedFrom *int64) window {
	end := now - now%sampleIntervalSeconds + bucketEdgeSecond
	seconds := int64(duration.Seconds())
	if collectedFrom != nil {
		seconds = max(min(seconds, end-*collectedFrom), sampleIntervalSeconds)
	}

	width := sampleIntervalSeconds * ceilDiv(seconds, maxBuckets*sampleIntervalSeconds)
	count := ceilDiv(seconds, width)
	return window{start: end - count*width, width: width, count: int(count)}
}

func readCollectedFrom(ctx context.Context, conn *sql.Conn) (*int64, error) {
	var oldest sql.NullInt64
	err := conn.QueryRowContext(ctx, "SELECT min(timestamp) FROM mem").Scan(&oldest)
	if err != nil || !oldest.Valid {
		return nil, err
	}

	return &oldest.Int64, nil
}

// seriesRows is a chart's series as read, in stored units: each bucket's value (nil when empty), and the
// latest value with the Unix time of the newest sample holding one (latestAt nil when there is none).
type seriesRows struct {
	buckets     []*float64
	latestValue *float64
	latestAt    *int64
}

func bucketsOf(values map[int]float64, count int) []*float64 {
	buckets := make([]*float64, count)
	for i := range buckets {
		buckets[i] = valueAt(values, i)
	}

	return buckets
}

func valueAt(values map[int]float64, bucket int) *float64 {
	value, ok := values[bucket]
	if !ok {
		return nil
	}

	return &value
}

func newestSample(ctx context.Context, conn *sql.Conn, spec chartSpec) (sql.NullInt64, error) {
	var newest sql.NullInt64
	err := conn.QueryRowContext(ctx,
		"SELECT timestamp FROM "+spec.table+" WHERE "+spec.series+" AND ("+spec.value+") IS NOT NULL "+
			"ORDER BY timestamp DESC LIMIT 1", spec.seriesParams...).Scan(&newest)
	if errors.Is(err, sql.ErrNoRows) {
		return sql.NullInt64{}, nil
	}

	return newest, err
}

func readGauge(ctx context.Context, conn *sql.Conn, g gauge, w window) (seriesRows, error) {
	aggregate := "avg"
	if g.bucketPeak {
		aggregate = "max"
	}

	params := append([]any{w.start, w.width, w.start, w.end()}, g.seriesParams...)
	means, err := queryBucketValues(ctx, conn, 1,
		"SELECT (timestamp - ?) / ? AS bucket, "+aggregate+"(value) FROM ("+
			"SELECT timestamp, "+g.value+" AS value FROM "+g.table+" "+
			"WHERE timestamp >= ? AND timestamp < ? AND "+g.series+
			") WHERE value IS NOT NULL GROUP BY bucket", params...)
	if err != nil {
		return seriesRows{}, err
	}

	var latestAt sql.NullInt64
	var latestValue sql.NullFloat64
	err = conn.QueryRowContext(ctx,
		"SELECT timestamp, "+g.value+" FROM "+g.table+" WHERE "+g.series+" AND ("+g.value+") IS NOT NULL "+
			"ORDER BY timestamp DESC LIMIT 1", g.seriesParams...).Scan(&latestAt, &latestValue)
	if errors.Is(err, sql.ErrNoRows) {
		return seriesRows{buckets: bucketsOf(means[0], w.count)}, nil
	}

	if err != nil {
		return seriesRows{}, err
	}

	return seriesRows{
		buckets:     bucketsOf(means[0], w.count),
		latestValue: &latestValue.Float64,
		latestAt:    &latestAt.Int64,
	}, nil
}

func readBackupStamp(ctx context.Context, conn *sql.Conn) (*int64, error) {
	var exists sql.NullBool
	var modified sql.NullInt64
	err := conn.QueryRowContext(ctx,
		`SELECT "exists", modification_time FROM filestat WHERE file LIKE ? ORDER BY timestamp DESC LIMIT 1`,
		"%"+backupStampName).Scan(&exists, &modified)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}

	if err != nil || !exists.Bool || !modified.Valid {
		return nil, err
	}

	seconds := modified.Int64 / int64(time.Second)
	return &seconds, nil
}

func joinClose(err error, closer io.Closer) error {
	return errors.Join(err, closer.Close())
}
