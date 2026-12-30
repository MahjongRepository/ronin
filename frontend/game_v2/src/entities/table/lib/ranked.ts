import { type RankCode, rankName } from "@ronin/shared/rank-names";

import { type TableState } from "@/entities/table/model/types";
import { type GameLength } from "@/shared/game-mode";
import { type MessageKey, formatNumber, t } from "@/shared/i18n";
import { GAME_TYPE, type GameType, type RankedOptions } from "@/shared/protocol";

const BOT_LEVELS = {
    easy: "ranked.bot.easy",
    medium: "ranked.bot.medium",
} as const satisfies Readonly<Record<string, MessageKey>>;

const PLACES = [
    "ranked.place.first",
    "ranked.place.second",
    "ranked.place.third",
] as const satisfies readonly MessageKey[];

const PLACES_UP_TO = [
    "ranked.place.first",
    "ranked.place.top_two",
    "ranked.place.top_three",
] as const satisfies readonly MessageKey[];

const GAME_LENGTHS: Readonly<Record<GameType, GameLength>> = {
    [GAME_TYPE.HANCHAN]: "hanchan",
    [GAME_TYPE.TONPUSEN]: "tonpusen",
};

export interface RankPoints {
    readonly points: number;
    readonly rank: RankCode;
}

export interface PlaceStake {
    readonly place: string;
    readonly result: string;
    readonly isUp: boolean;
}

export interface RankedStakesDisplay {
    readonly now: string;
    readonly placesUnlessLastDrops: readonly PlaceStake[];
    readonly dropWarning: string | null;
}

export interface ViewerStake extends RankPoints {
    readonly outcomesByPlace: RankedOptions["viewerStake"]["outcomesByPlace"];
}

export function rankPointsText({ points, rank }: RankPoints): string {
    return t("ranked.progress", { points: formatNumber(points), rank: rankName(rank) });
}

export function rankedSeatName(ranked: RankedOptions, seat: number): string | null {
    const seated = ranked.seats[seat];
    if (seated === undefined) {
        return null;
    }
    return seated.kind === "person" ? rankName(seated.rank) : t(BOT_LEVELS[seated.level]);
}

export function viewerRankStake(
    { options }: TableState,
    viewerSeat: number | null,
): ViewerStake | null {
    const ranked = options?.ranked ?? null;
    const seated = viewerSeat === null ? undefined : ranked?.seats[viewerSeat];
    if (ranked === null || seated?.kind !== "person") {
        return null;
    }
    const { outcomesByPlace, points } = ranked.viewerStake;
    return { outcomesByPlace, points, rank: seated.rank };
}

function placeName(index: number, placeCount: number): string {
    const key = index === placeCount - 1 ? undefined : PLACES[index];
    return t(key ?? "ranked.place.last");
}

function stakesUnlessLastDrops({ outcomesByPlace, points }: ViewerStake): PlaceStake[] {
    const lastRising = outcomesByPlace.findLastIndex(({ change }) => change === "up");
    const best = outcomesByPlace[lastRising];
    const bestPlaces = PLACES_UP_TO[lastRising];
    const rising: PlaceStake[] =
        best === undefined || bestPlaces === undefined
            ? []
            : [{ isUp: true, place: t(bestPlaces), result: rankName(best.rank) }];
    const others = outcomesByPlace.flatMap((outcome, index): PlaceStake[] => {
        if (outcome.change !== null) {
            return [];
        }
        const result =
            outcome.points === points ? t("ranked.no_change") : formatNumber(outcome.points);
        return [{ isUp: false, place: placeName(index, outcomesByPlace.length), result }];
    });
    return [...rising, ...others];
}

export function rankedStakesDisplay(
    table: TableState,
    viewerSeat: number | null,
): RankedStakesDisplay | null {
    const stake = viewerRankStake(table, viewerSeat);
    if (stake === null) {
        return null;
    }
    const last = stake.outcomesByPlace.at(-1);
    return {
        dropWarning:
            last?.change === "down" ? t("ranked.last_drops", { rank: rankName(last.rank) }) : null,
        now: rankPointsText(stake),
        placesUnlessLastDrops: stakesUnlessLastDrops(stake),
    };
}

export function rankedGameTypeToPlayAgain({ gameType, mode, options }: TableState): string | null {
    return gameType === null || (options?.ranked ?? null) === null
        ? null
        : mode.storedGameTypes[GAME_LENGTHS[gameType]];
}
