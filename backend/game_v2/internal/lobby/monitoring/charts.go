package monitoring

import (
	"fmt"
	"strings"
)

type group string

const (
	groupHost     group = "host"
	groupServices group = "services"
	groupGame     group = "game"
	groupSockets  group = "sockets"
	groupTraefik  group = "traefik"
	groupStorage  group = "storage"
)

var groupOrder = [...]group{groupHost, groupServices, groupGame, groupSockets, groupTraefik, groupStorage}

type unit string

const (
	unitPercent      unit = "percent"
	unitMiB          unit = "mib"
	unitCores        unit = "cores"
	unitCount        unit = "count"
	unitPerSecond    unit = "per_second"
	unitPerMinute    unit = "per_minute"
	unitMilliseconds unit = "milliseconds"
)

var unitDivisors = map[unit]float64{
	unitPercent:      1,
	unitMiB:          1 << 20,
	unitCores:        1,
	unitCount:        1,
	unitPerSecond:    1,
	unitPerMinute:    1.0 / 60,
	unitMilliseconds: 1e-3,
}

const (
	backupStampName = "last-backup"
	basisNone       = ""
	basisTimestamp  = "timestamp"

	traefikTable         = "traefik"
	traefikRetentionDays = 30
	traefikCount         = "traefik_router_request_duration_seconds_count"
	traefikDuration      = "traefik_router_request_duration_seconds_sum"
	traefikSeriesKey     = "router || ' ' || code || ' ' || method || ' ' || protocol"
	plainHTTPRouters     = "router NOT LIKE 'lobby-ws@%' AND router NOT LIKE 'game-ws@%'"

	hostCPUIdle = "time_idle + time_iowait"
	hostCPUBusy = "time_user + time_nice + time_system + time_irq + time_softirq + time_steal"
)

var services = [...]string{"traefik", "lobby", "game"}

var resetIdentities = map[string]string{"game_status": "boot || ' ' || started_at"}

var seriesExportedAfterFirstEventTotalsResetTogether = map[string][]string{
	traefikTable: {traefikCount, traefikDuration},
}

type chartSpec struct {
	group        group
	name         string
	unit         unit
	table        string
	value        string
	series       string
	seriesParams []any
}

// gauge charts a sampled value: a bucket takes the mean of its samples, or their maximum with bucketPeak.
// Every SQL fragment is a constant of this package, never request input.
type gauge struct {
	chartSpec
	bucketPeak bool
}

// counter charts a raw counter as a rate: its delta over the delta of basis (per second for
// basisTimestamp, the plain delta for basisNone). Every SQL fragment is a constant of this package.
type counter struct {
	chartSpec
	seriesKey     string
	basis         string
	retentionDays int
}

func everySeries(spec chartSpec) chartSpec {
	if spec.series == "" {
		spec.series = "1"
	}

	return spec
}

func serviceSeries(service string) []any {
	return []any{fmt.Sprintf("%%/ronin-%s.slice", service)}
}

func serviceMemory(service string) gauge {
	return gauge{
		group: groupServices, name: service + "_memory", unit: unitMiB, table: "cgroup",
		value: "memory_current - memory_stat_inactive_file", series: "path LIKE ?", seriesParams: serviceSeries(service),
	}
}

func gauges() []gauge {
	list := []gauge{
		{group: groupHost, name: "memory_used", unit: unitPercent, table: "mem", value: "100.0 * used / total"},
		{
			group: groupHost, name: "disk_used", unit: unitPercent, table: "disk", value: "100.0 * used / total",
			series: "path = ?", seriesParams: []any{"/"},
		},
	}
	for _, service := range services {
		list = append(list, serviceMemory(service))
	}

	list = append(list,
		gauge{group: groupGame, name: "active_games", unit: unitCount, table: "game_status", value: "active_games"},
		gauge{
			group: groupGame, name: "loop_lag_max", unit: unitMilliseconds, table: "game_status", value: "loop_lag_max_ms / 1e3", bucketPeak: true,
		},
		gauge{group: groupSockets, name: "open", unit: unitCount, table: "game_status", value: "connections"},
		gauge{
			group: groupStorage, name: "database", unit: unitMiB, table: "filestat", value: "size_bytes",
			series: "file NOT LIKE '%-wal' AND file NOT LIKE '%" + backupStampName + "'",
		},
		gauge{group: groupStorage, name: "replays", unit: unitMiB, table: "filecount", value: "size_bytes"},
	)
	for i := range list {
		list[i].chartSpec = everySeries(list[i].chartSpec)
	}

	return list
}

func gameStatus(g group, name string, u unit, value, basis string) counter {
	return counter{
		group: g, name: name, unit: u, table: "game_status", value: value,
		seriesKey: "1", basis: basis,
	}
}

func gamePerMinute(g group, name string, columns ...string) counter {
	return gameStatus(g, name, unitPerMinute, strings.Join(columns, " + "), basisTimestamp)
}

func traefik(name string, u unit, value, series, basis string) counter {
	return counter{
		group: groupTraefik, name: name, unit: u, table: traefikTable, value: value, series: series,
		seriesKey: traefikSeriesKey, basis: basis, retentionDays: traefikRetentionDays,
	}
}

func counters() []counter {
	list := []counter{{
		group: groupHost, name: "cpu_busy", unit: unitPercent, table: "cpu", value: "100.0 * (" + hostCPUBusy + ")",
		seriesKey: "cpu", basis: hostCPUBusy + " + " + hostCPUIdle,
	}}
	for _, service := range services {
		list = append(list, counter{
			group: groupServices, name: service + "_cpu", unit: unitCores, table: "cgroup",
			value: "cpu_stat_usage_usec / 1e6", series: "path LIKE ?", seriesParams: serviceSeries(service),
			seriesKey: "path", basis: basisTimestamp,
		})
	}

	closes := make([]string, 0, 4)
	for _, code := range [...]string{"1008", "1011", "4001", "4004"} {
		closes = append(closes, "closes_"+code)
	}

	list = append(list,
		counter{
			group: groupServices, name: "oom_kills", unit: unitCount, table: "cgroup", value: "memory_events_oom_kill",
			series: "path LIKE ?", seriesParams: []any{"%/ronin-%.slice"},
			seriesKey: "path", basis: basisNone,
		},
		gamePerMinute(groupGame, "timeouts", "timeouts_turn", "timeouts_meld", "timeouts_round_advance"),
		gamePerMinute(groupGame, "ai_replacements", "ai_replacements"),
		gamePerMinute(groupGame, "reconnects", "reconnects"),
		gameStatus(groupSockets, "messages_in", unitPerSecond, "messages_in", basisTimestamp),
		gameStatus(groupSockets, "handling_time", unitMilliseconds, "handling_seconds", "handled_messages"),
		gamePerMinute(groupSockets, "rejected_messages", "malformed_messages", "rate_limited_messages"),
		gamePerMinute(groupSockets, "abnormal_closes", closes...),
		traefik("requests", unitPerMinute, traefikCount, plainHTTPRouters, basisTimestamp),
		traefik("response_time", unitMilliseconds, traefikDuration, plainHTTPRouters, traefikCount),
		traefik("server_errors", unitPerMinute, traefikCount, plainHTTPRouters+" AND code LIKE '5%'", basisTimestamp),
	)
	for i := range list {
		list[i].chartSpec = everySeries(list[i].chartSpec)
	}

	return list
}

func counterFamilies(list []counter) [][]counter {
	var families [][]counter
	index := map[string]int{}
	for _, c := range list {
		key := c.table + "\x00" + c.seriesKey
		i, seen := index[key]
		if !seen {
			i = len(families)
			index[key] = i
			families = append(families, nil)
		}

		families[i] = append(families[i], c)
	}

	return families
}
