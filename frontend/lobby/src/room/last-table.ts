import { localStore } from "@ronin/shared/local-store";

import { isCount, isRecord } from "@/api";
import { BOT_LEVELS, FOUR_PLAYER } from "@/game-modes";
import { type BotPicks } from "@/room/state";
import {
    STANDARD_TABLE,
    type TableSettings,
    isSameTable,
    readTableSettings,
} from "@/room/table-settings";

interface LastTable extends BotPicks {
    readonly table: TableSettings;
}

const OTHER_SEATS = FOUR_PLAYER.seatCount - 1;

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

function fillOtherSeats({ bots, tsumogiri }: BotPicks): boolean {
    return Object.values(bots).reduce((sum, count) => sum + count, tsumogiri) === OTHER_SEATS;
}

function isStartedByBotTile({ bots, table }: LastTable): boolean {
    return (
        isSameTable(table, STANDARD_TABLE) &&
        BOT_LEVELS.some((level) => bots[level] === OTHER_SEATS)
    );
}

function readLastTable(data: unknown): LastTable | null {
    if (!isRecord(data) || !isCount(data.tsumogiri)) {
        return null;
    }
    const table = readTableSettings(data.table);
    const bots = readBots(data.bots);
    if (table === null || bots === null) {
        return null;
    }
    const last = { bots, table, tsumogiri: data.tsumogiri };
    return fillOtherSeats(last) ? last : null;
}

const lastTableStore = localStore<LastTable | null>("ronin.v2.last-table", readLastTable, null);

export { fillOtherSeats, isStartedByBotTile, lastTableStore };
export type { LastTable };
