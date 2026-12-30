package gametime

import "time"

const offsetFreeLayout = "2006-01-02T15:04:05.999999999"

func Column(t time.Time) string {
	return isoformat(t, "+00:00")
}

func JSON(t time.Time) string {
	return isoformat(t, "Z")
}

func isoformat(t time.Time, utcSuffix string) string {
	utc := t.UTC()
	layout := "2006-01-02T15:04:05"
	if utc.Nanosecond()/int(time.Microsecond) != 0 {
		layout += ".000000"
	}

	return utc.Format(layout) + utcSuffix
}

func ParseOffsetFreeAsUTC(stored string) (time.Time, error) {
	parsed, err := time.Parse(time.RFC3339Nano, stored)
	if err == nil {
		return parsed, nil
	}

	parsed, offsetFreeErr := time.ParseInLocation(offsetFreeLayout, stored, time.UTC)
	if offsetFreeErr != nil {
		return time.Time{}, err
	}

	return parsed, nil
}
