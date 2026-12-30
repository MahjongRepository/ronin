package main

type app struct {
	catalogDir                  string
	sourceRoots                 []string
	excludedDirs                []string
	sourceSuffixes              []string
	dynamicPrefixes             []string
	identicalKeys               []string
	literalsInNamespacesAreKeys bool
}

var apps = []app{
	{
		catalogDir:                  "backend/lobby/internal/web/locales",
		sourceRoots:                 []string{"backend/lobby/internal"},
		sourceSuffixes:              []string{".go", ".html"},
		identicalKeys:               []string{"page.title.default", "page.title.with_page"},
		literalsInNamespacesAreKeys: true,
	},
	{
		catalogDir:      "frontend/lobby/src/i18n/locales",
		sourceRoots:     []string{"frontend/lobby/src"},
		excludedDirs:    []string{"frontend/lobby/src/achievements", "frontend/lobby/src/learn"},
		sourceSuffixes:  []string{".ts"},
		dynamicPrefixes: []string{"character.name.", "occupancy.", "room.error.", "tournament.error.", "tournament.round.refused."},
		identicalKeys: []string{
			"character.name.hiroshi",
			"character.name.yuki",
			"current_games.live",
			"monitoring.group.traefik",
			"monitoring.unit.cores",
			"monitoring.unit.count",
			"monitoring.unit.mib",
			"monitoring.unit.milliseconds",
			"monitoring.unit.percent",
			"nav.beta",
			"page.title.default",
			"page.title.with_page",
			"ranked.progress",
			"ranked.progress_to_next",
			"room.seat.bot_mark",
		},
	},
	{
		catalogDir:      "frontend/lobby/src/achievements/locales",
		sourceRoots:     []string{"frontend/lobby/src/achievements"},
		sourceSuffixes:  []string{".ts"},
		dynamicPrefixes: []string{"condition.", "group.", "group_about.", "series."},
		identicalKeys:   []string{"page.title.with_page"},
	},
	{
		catalogDir:     "frontend/lobby/src/learn/locales",
		sourceRoots:    []string{"frontend/lobby/src/learn"},
		sourceSuffixes: []string{".ts"},
		identicalKeys:  []string{"page.title.with_page"},
	},
	{
		catalogDir:      "frontend/shared/src/achievement-names/locales",
		sourceRoots:     []string{"frontend/shared/src/achievement-names"},
		sourceSuffixes:  []string{".ts"},
		dynamicPrefixes: []string{"name."},
	},
	{
		catalogDir:      "frontend/game_v2/src/shared/i18n/locales",
		sourceRoots:     []string{"frontend/game_v2/src"},
		sourceSuffixes:  []string{".ts"},
		dynamicPrefixes: []string{"sticker."},
		identicalKeys: []string{
			"common.ok",
			"game.board.call",
			"game.nameplate.away_title",
			"game.seat.ai_tag",
			"game.seating.heading",
			"game.status.round_trip",
			"list.separator",
			"ranked.progress",
			"ranked.result.progress",
			"replay.observe.live",
			"replay.outcome.draw_seats",
			"replay.outcome.win_separator",
			"replay.rounds.incomplete_label",
			"replay.step_count",
			"replay.tip",
			"replay.ukeire.heading",
			"round.unknown",
			"wind.short.unknown",
		},
	},
	{
		catalogDir:      "frontend/shared/src/locales",
		sourceRoots:     []string{"frontend/shared/src"},
		excludedDirs:    []string{"frontend/shared/src/achievement-names"},
		sourceSuffixes:  []string{".ts"},
		dynamicPrefixes: []string{"tile.spoken.", "yaku."},
		identicalKeys: []string{
			"help.abort_key",
			"help.arrows_key",
			"help.back_key",
			"help.calls_key",
			"help.confirm_key",
			"help.draw_key",
			"help.escape_pass_key",
			"help.nuki_key",
			"help.riichi_key",
			"help.send_key",
			"help.space_twice_key",
			"help.switches_key",
			"help.tiles_key",
			"help.win_key",
			"settings.image.placeholder",
			"settings.tile_set.fluffy_stuff",
			"settings.tile_set.ronin",
		},
	},
}
