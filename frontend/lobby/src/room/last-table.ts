import { localStore } from "@ronin/shared/local-store";

import { isCount, isRecord } from "@/api";
import { BOT_LEVELS, FOUR_PLAYER, type GameMode, gameModeOfRoom } from "@/game-modes";
import { type BotPicks } from "@/room/state";
import {
    STANDARD_TABLE,
    type TableSettings,
    isSameTable,
    readTableSettings,
} from "@/room/table-settings";

interface LastTable extends BotPicks {
    readonly mode?: GameMode["roomMode"];
    readonly table: TableSettings;
}

function lastTableMode({ mode }: Pick<LastTable, "mode">): GameMode {
    return gameModeOfRoom(mode) ?? FOUR_PLAYER;
}

function otherSeats(last: Pick<LastTable, "mode">): number {
    return lastTableMode(last).seatCount - 1;
}

function readBots(data: unknown): BotPicks["bots"] | null {
    if (!isRecord(data)) {
        return null;
    }
    const bots: Record<string, number> = {};
    for (const [key, count] of Object.entries(data)) {
        const level = BOT_LEVELS.find((known) => known === key);
        if (level === undefined || !isCount(count)) {
            return null;
        }
        bots[level] = count;
    }
    return bots;
}

function fillOtherSeats(last: LastTable): boolean {
    const picked = Object.values(last.bots).reduce((sum, count) => sum + count, last.tsumogiri);
    return picked === otherSeats(last);
}

function isStartedByBotTile(last: LastTable): boolean {
    return (
        isSameTable(last.table, STANDARD_TABLE) &&
        BOT_LEVELS.some((level) => last.bots[level] === otherSeats(last))
    );
}

function readLastTable(data: unknown): LastTable | null {
    if (!isRecord(data) || !isCount(data.tsumogiri)) {
        return null;
    }
    const table = readTableSettings(data.table);
    const bots = readBots(data.bots);
    const mode = gameModeOfRoom(data.mode);
    if (table === null || bots === null || mode === null) {
        return null;
    }
    const last = { bots, mode: mode.roomMode, table, tsumogiri: data.tsumogiri };
    return fillOtherSeats(last) ? last : null;
}

const lastTableStore = localStore<LastTable | null>("ronin.v2.last-table", readLastTable, null);

export { fillOtherSeats, isStartedByBotTile, lastTableMode, lastTableStore };
export type { LastTable };
