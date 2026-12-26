import { isCount, isRecord } from "@/api";
import { FOUR_PLAYER, type GameMode, gameModeOfType } from "@/game-modes";
import { parseStartedAt } from "@/history/state";
import { type YakumanListParams, gameModeParam, showBotsParam } from "@/stats/state";

/** One yakuman win; a counted (kazoe) yakuman holds no yakuman yaku. */
export interface YakumanWin {
    readonly gameType: string;
    readonly isBot: boolean;
    readonly replayUrl: string;
    readonly startedAt: Date;
    readonly username: string;
    readonly yaku: readonly number[];
}

export interface YakumanListState {
    loadFailed: boolean;
    mode: GameMode;
    showBots: boolean;
    wins: readonly YakumanWin[] | null;
}

export function createYakumanListState(url: URL): YakumanListState {
    return {
        loadFailed: false,
        mode: gameModeParam(url.searchParams) ?? FOUR_PLAYER,
        showBots: showBotsParam(url.searchParams),
        wins: null,
    };
}

function parseWin(value: unknown): YakumanWin | null {
    if (!isRecord(value)) {
        return null;
    }
    const { game_type: gameType, is_bot: isBot, replay_url: replayUrl, username, yaku } = value;
    const startedAt = parseStartedAt(value.started_at);
    if (
        startedAt === null ||
        typeof gameType !== "string" ||
        typeof isBot !== "boolean" ||
        typeof replayUrl !== "string" ||
        typeof username !== "string" ||
        !Array.isArray(yaku) ||
        !yaku.every(isCount)
    ) {
        return null;
    }
    return { gameType, isBot, replayUrl, startedAt, username, yaku };
}

export function parseYakumanWins(data: unknown): readonly YakumanWin[] | null {
    if (!isRecord(data) || !Array.isArray(data.wins)) {
        return null;
    }
    const wins = data.wins.map(parseWin);
    return wins.includes(null) ? null : wins.filter((win) => win !== null);
}

export function shownWins(
    wins: readonly YakumanWin[],
    { mode, showBots }: YakumanListParams,
): readonly YakumanWin[] {
    return wins.filter((win) => gameModeOfType(win.gameType) === mode && (showBots || !win.isBot));
}
