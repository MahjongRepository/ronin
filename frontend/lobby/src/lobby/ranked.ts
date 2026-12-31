import { type RankCode } from "@ronin/shared/rank-names";

import { isCount, isRecord, readString } from "@/api";
import { GAME_MODES, type GameMode } from "@/game-modes";
import { readRank } from "@/ranks";

export interface RankProgress {
    readonly neededUnlessHighest: number | null;
    readonly points: number;
    readonly rank: RankCode;
}

export type RankedSchedule = readonly number[];

export interface RankedMode {
    readonly progressUnlessGuest: RankProgress | null;
    readonly scheduleByGameType: ReadonlyMap<string, RankedSchedule>;
}

export type RankedModes = Readonly<Record<GameMode["gameType"], RankedMode>>;

export type RankedWaiting = Readonly<Record<string, unknown>>;

export function countRankedWaiting(mode: GameMode, waiting: RankedWaiting): number {
    return Object.values(mode.gameTypes)
        .map((gameType) => waiting[gameType])
        .filter(isCount)
        .reduce((sum, count) => sum + count, 0);
}

function parseProgress(value: unknown): RankProgress | null {
    const rank = isRecord(value) ? readRank(value.rank) : null;
    return isRecord(value) && rank !== null && isCount(value.points)
        ? {
              neededUnlessHighest: isCount(value.needed) ? value.needed : null,
              points: value.points,
              rank,
          }
        : null;
}

function parseSchedule(value: unknown): [string, RankedSchedule] | null {
    const gameType = isRecord(value) ? readString(value, "game_type") : null;
    return isRecord(value) &&
        gameType !== null &&
        Array.isArray(value.schedule) &&
        value.schedule.every((points) => typeof points === "number")
        ? [gameType, value.schedule]
        : null;
}

function parseMode(data: unknown, mode: GameMode): RankedMode | null {
    const modes: unknown[] = isRecord(data) && Array.isArray(data.modes) ? data.modes : [];
    const found = modes.find((value) => isRecord(value) && value.seats === mode.seatCount);
    if (!isRecord(data) || !isRecord(found) || !Array.isArray(found.games)) {
        return null;
    }
    const schedules = found.games.map(parseSchedule).filter((schedule) => schedule !== null);
    const progressUnlessGuest = parseProgress(found.progress);
    if (
        schedules.length !== found.games.length ||
        (progressUnlessGuest === null && data.is_guest !== true)
    ) {
        return null;
    }
    return { progressUnlessGuest, scheduleByGameType: new Map(schedules) };
}

export function parseRankedModes(data: unknown): RankedModes | null {
    const [hanchan, sanma] = GAME_MODES.map((mode) => parseMode(data, mode));
    return hanchan && sanma ? { hanchan, sanma_hanchan: sanma } : null;
}
