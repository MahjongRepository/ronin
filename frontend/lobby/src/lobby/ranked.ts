import { type RankCode } from "@ronin/shared/rank-names";

import { isCount, isRecord, readString } from "@/api";
import { GAME_MODES, type GameMode } from "@/game-modes";
import { readRank } from "@/ranks";

export interface RankBar {
    readonly end: number;
    readonly start: number;
}

export interface RankProgress {
    readonly bar: RankBar | null;
    readonly rank: RankCode;
    readonly total: number;
}

export interface RankNextStep {
    readonly firstPays: number;
    readonly pointsMissing: number;
    readonly rank: RankCode;
    readonly worstPlace: number | null;
}

export interface RankedGame {
    readonly lastDropsTo: RankCode | null;
    readonly nextStep: RankNextStep | null;
    readonly schedule: readonly number[];
}

export interface RankedMode {
    readonly games: ReadonlyMap<string, RankedGame>;
    readonly progressUnlessGuest: RankProgress | null;
}

export type RankedModes = Readonly<Record<GameMode["gameType"], RankedMode>>;

export type RankedWaiting = Readonly<Record<string, unknown>>;

function parseBar(value: unknown): RankBar | null {
    return isRecord(value) && isCount(value.start) && isCount(value.end)
        ? { end: value.end, start: value.start }
        : null;
}

function parseProgress(value: unknown): RankProgress | null {
    const rank = isRecord(value) ? readRank(value.rank) : null;
    return isRecord(value) && rank !== null && isCount(value.total)
        ? { bar: parseBar(value.bar), rank, total: value.total }
        : null;
}

function parseNextStep(value: unknown): RankNextStep | null {
    const rank = isRecord(value) ? readRank(value.rank) : null;
    if (
        !isRecord(value) ||
        rank === null ||
        !isCount(value.points_missing) ||
        !isCount(value.first_pays)
    ) {
        return null;
    }
    return {
        firstPays: value.first_pays,
        pointsMissing: value.points_missing,
        rank,
        worstPlace: isCount(value.worst_place) ? value.worst_place : null,
    };
}

function readLastDrop(outcomes: unknown): RankCode | null {
    const last: unknown = Array.isArray(outcomes) ? outcomes.at(-1) : null;
    return isRecord(last) && last.change === "down" ? readRank(last.rank) : null;
}

function parseGame(value: unknown): [string, RankedGame] | null {
    const gameType = isRecord(value) ? readString(value, "game_type") : null;
    if (
        !isRecord(value) ||
        gameType === null ||
        !Array.isArray(value.schedule) ||
        !value.schedule.every((points) => typeof points === "number")
    ) {
        return null;
    }
    return [
        gameType,
        {
            lastDropsTo: readLastDrop(value.outcomes),
            nextStep: parseNextStep(value.next_step),
            schedule: value.schedule,
        },
    ];
}

function parseMode(data: unknown, mode: GameMode): RankedMode | null {
    const modes: unknown[] = isRecord(data) && Array.isArray(data.modes) ? data.modes : [];
    const found = modes.find((value) => isRecord(value) && value.seats === mode.seatCount);
    if (!isRecord(data) || !isRecord(found) || !Array.isArray(found.games)) {
        return null;
    }
    const games = found.games.map(parseGame).filter((game) => game !== null);
    const progressUnlessGuest = parseProgress(found.progress);
    if (
        games.length !== found.games.length ||
        (progressUnlessGuest === null && data.is_guest !== true)
    ) {
        return null;
    }
    return { games: new Map(games), progressUnlessGuest };
}

export function parseRankedModes(data: unknown): RankedModes | null {
    const [hanchan, sanma] = GAME_MODES.map((mode) => parseMode(data, mode));
    return hanchan && sanma ? { hanchan, sanma_hanchan: sanma } : null;
}
