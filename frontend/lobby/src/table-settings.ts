import { localStore } from "@ronin/shared/local-store";

import { isRecord } from "@/api";
import {
    GAME_LENGTHS,
    GAME_LENGTH_NAMES,
    type GameLength,
    type GameMode,
    HANCHAN,
    TONPUSEN,
} from "@/game-modes";
import { formatNumber, t } from "@/i18n";
import {
    STANDARD_RULES,
    TOURNAMENT_RULES,
    type TableRules,
    hasSameRules,
    readTableRules,
} from "@/table-rules";

const TURBO = "turbo";

const TABLE_TIMERS = [TURBO, "3+5", "5+10", "5+20", "60+0", "600+0"] as const;

type TableTimer = (typeof TABLE_TIMERS)[number];

const LIVE_DELAYS = [0, 5] as const;

type LiveDelay = (typeof LIVE_DELAYS)[number];

interface TableSettings extends TableRules {
    readonly length: GameLength;
    readonly timer: TableTimer;
    readonly live_delay_minutes: LiveDelay;
    readonly hints: boolean;
}

const STANDARD_TABLE: TableSettings = {
    ...STANDARD_RULES,
    hints: true,
    length: HANCHAN,
    live_delay_minutes: 5,
    timer: "5+20",
};

const TOURNAMENT_TABLE: TableSettings = {
    ...STANDARD_TABLE,
    ...TOURNAMENT_RULES,
    hints: false,
};

function readLength(savedBeforeTheChoice: unknown): GameLength | undefined {
    return GAME_LENGTHS.find((known) => known === (savedBeforeTheChoice ?? HANCHAN));
}

function readTableSettings(data: unknown): TableSettings | null {
    if (!isRecord(data) || typeof data.hints !== "boolean") {
        return null;
    }
    const timer = TABLE_TIMERS.find((known) => known === data.timer);
    const liveDelay = LIVE_DELAYS.find((known) => known === data.live_delay_minutes);
    const length = readLength(data.length);
    const rules = readTableRules(data);
    if (length === undefined || timer === undefined || liveDelay === undefined || rules === null) {
        return null;
    }
    return { ...rules, hints: data.hints, length, live_delay_minutes: liveDelay, timer };
}

function readStoredTable(stored: unknown): TableSettings | null {
    const isOnTheOldStandardTimer = isRecord(stored) && stored.timer === "10+20";
    return readTableSettings(
        isOnTheOldStandardTimer ? { ...stored, timer: STANDARD_TABLE.timer } : stored,
    );
}

function isSameTable(left: TableSettings, right: TableSettings): boolean {
    return (
        left.length === right.length &&
        left.timer === right.timer &&
        left.live_delay_minutes === right.live_delay_minutes &&
        left.hints === right.hints &&
        hasSameRules(left, right)
    );
}

function withoutStandard(table: TableSettings | null): TableSettings | null {
    return table !== null && isSameTable(table, STANDARD_TABLE) ? null : table;
}

const savedTableStore = localStore<TableSettings | null>(
    "ronin.v2.table-settings",
    (stored) => withoutStandard(readStoredTable(stored)),
    null,
);

function lengthLabel(length: GameLength): string {
    return t(GAME_LENGTH_NAMES[length]);
}

function timerLabel(timer: TableTimer): string {
    return timer === TURBO
        ? t("table_settings.timer_turbo")
        : t("table_settings.timer_value", { timer });
}

function liveDelayLabel(minutes: LiveDelay): string {
    return t("table_settings.live_delay_value", { minutes });
}

function hintsLabel(hints: boolean): string {
    return hints ? t("table_settings.hints_value_on") : t("table_settings.hints_value_off");
}

function startingScoreLabel(score: TableRules["starting_score"]): string {
    return formatNumber(score);
}

function switchLabel(on: boolean): string {
    return on ? t("table_rules.on") : t("table_rules.off");
}

function rulesLabelParts(table: TableSettings, mode: GameMode): string[] {
    if (!mode.takesRules || hasSameRules(table, STANDARD_RULES)) {
        return [];
    }
    return [
        hasSameRules(table, TOURNAMENT_RULES)
            ? t("table_rules.summary.tournament")
            : t("table_rules.summary.custom"),
    ];
}

function tableSummaryParts(table: TableSettings, mode: GameMode): string[] {
    return [
        lengthLabel(table.length),
        timerLabel(table.timer),
        table.hints ? t("table_settings.summary.hints_on") : t("table_settings.summary.hints_off"),
        ...rulesLabelParts(table, mode),
    ];
}

function tableLabelPartsBesideTurboBadge(table: TableSettings, mode: GameMode): string[] {
    return [
        ...(table.length === TONPUSEN ? [lengthLabel(table.length)] : []),
        ...(table.timer === TURBO ? [] : [timerLabel(table.timer)]),
        ...(table.live_delay_minutes === 0 ? [t("current_games.live")] : []),
        ...(table.hints ? [] : [t("table_settings.summary.hints_off")]),
        ...rulesLabelParts(table, mode),
    ];
}

export {
    LIVE_DELAYS,
    STANDARD_TABLE,
    TABLE_TIMERS,
    TOURNAMENT_TABLE,
    TURBO,
    type TableTimer,
    hintsLabel,
    isSameTable,
    lengthLabel,
    liveDelayLabel,
    readStoredTable,
    readTableSettings,
    savedTableStore,
    startingScoreLabel,
    switchLabel,
    tableLabelPartsBesideTurboBadge,
    tableSummaryParts,
    timerLabel,
    withoutStandard,
};
export type { TableSettings };
