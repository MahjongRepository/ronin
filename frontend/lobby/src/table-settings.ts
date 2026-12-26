import { localStore } from "@ronin/shared/local-store";

import { isRecord } from "@/api";
import { GAME_LENGTHS, GAME_LENGTH_NAMES, type GameLength, HANCHAN, TONPUSEN } from "@/game-modes";
import { t } from "@/i18n";

const TABLE_TIMERS = ["3+5", "5+10", "10+20", "60+0", "600+0"] as const;

type TableTimer = (typeof TABLE_TIMERS)[number];

const LIVE_DELAYS = [0, 5] as const;

type LiveDelay = (typeof LIVE_DELAYS)[number];

interface TableSettings {
    readonly length: GameLength;
    readonly timer: TableTimer;
    readonly live_delay_minutes: LiveDelay;
    readonly hints: boolean;
}

const STANDARD_TABLE: TableSettings = {
    hints: true,
    length: HANCHAN,
    live_delay_minutes: 5,
    timer: "10+20",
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
    if (length === undefined || timer === undefined || liveDelay === undefined) {
        return null;
    }
    return { hints: data.hints, length, live_delay_minutes: liveDelay, timer };
}

function isSameTable(left: TableSettings, right: TableSettings): boolean {
    return (
        left.length === right.length &&
        left.timer === right.timer &&
        left.live_delay_minutes === right.live_delay_minutes &&
        left.hints === right.hints
    );
}

function withoutStandard(table: TableSettings | null): TableSettings | null {
    return table !== null && isSameTable(table, STANDARD_TABLE) ? null : table;
}

const savedTableStore = localStore<TableSettings | null>(
    "ronin.v2.table-settings",
    (stored) => withoutStandard(readTableSettings(stored)),
    null,
);

function lengthLabel(length: GameLength): string {
    return t(GAME_LENGTH_NAMES[length]);
}

function timerLabel(timer: TableTimer): string {
    return t("table_settings.timer_value", { timer });
}

function liveDelayLabel(minutes: LiveDelay): string {
    return t("table_settings.live_delay_value", { minutes });
}

function hintsLabel(hints: boolean): string {
    return hints ? t("table_settings.hints_value_on") : t("table_settings.hints_value_off");
}

function tableSummaryParts(table: TableSettings): string[] {
    return [
        lengthLabel(table.length),
        timerLabel(table.timer),
        table.hints ? t("table_settings.summary.hints_on") : t("table_settings.summary.hints_off"),
    ];
}

function tableLabelParts(table: TableSettings): string[] {
    return [
        ...(table.length === TONPUSEN ? [lengthLabel(table.length)] : []),
        timerLabel(table.timer),
        ...(table.live_delay_minutes === 0 ? [t("current_games.live")] : []),
        ...(table.hints ? [] : [t("table_settings.summary.hints_off")]),
    ];
}

export {
    LIVE_DELAYS,
    STANDARD_TABLE,
    TABLE_TIMERS,
    hintsLabel,
    isSameTable,
    lengthLabel,
    liveDelayLabel,
    readTableSettings,
    savedTableStore,
    tableLabelParts,
    tableSummaryParts,
    timerLabel,
    withoutStandard,
};
export type { TableSettings };
