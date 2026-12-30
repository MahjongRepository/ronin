import { type TableState } from "@/entities/table/model/types";
import { type GameLength } from "@/shared/game-mode";
import { type MessageKey, formatNumber, t } from "@/shared/i18n";
import { GAME_TYPE, type GameType, type RankCode, type RankedOptions } from "@/shared/protocol";

const RANK_NAMES: Readonly<Record<RankCode, MessageKey>> = {
    "1d": "rank.1d",
    "1k": "rank.1k",
    "2d": "rank.2d",
    "2k": "rank.2k",
    "3d": "rank.3d",
    "4d": "rank.4d",
    "5d": "rank.5d",
    "6d": "rank.6d",
    "7d": "rank.7d",
};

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

type AccountStake = Extract<RankedOptions["viewerStake"], { readonly kind: "account" }>;

export interface RankTotal {
    readonly rank: RankCode;
    readonly total: number;
}

export interface PlaceStake {
    readonly place: string;
    readonly result: string;
    readonly isUp: boolean;
}

export type RankedStakesDisplay =
    | { readonly kind: "guest" }
    | {
          readonly kind: "account";
          readonly now: string;
          readonly placesUnlessLastDrops: readonly PlaceStake[];
          readonly dropWarning: string | null;
      };

export interface ViewerStake extends RankTotal {
    readonly outcomesByPlace: AccountStake["outcomesByPlace"];
}

export function rankName(rank: RankCode): string {
    return t(RANK_NAMES[rank]);
}

export function rankTotalText({ rank, total }: RankTotal): string {
    return t("ranked.progress", { rank: rankName(rank), total: formatNumber(total) });
}

export function rankedSeatName(ranked: RankedOptions, seat: number): string | null {
    const seated = ranked.seats[seat];
    if (seated === undefined) {
        return null;
    }
    return seated.kind === "person" ? rankName(seated.rank) : t(BOT_LEVELS[seated.level]);
}

export function viewerAccountStake(
    { options }: TableState,
    viewerSeat: number | null,
): ViewerStake | null {
    const ranked = options?.ranked ?? null;
    const seated = viewerSeat === null ? undefined : ranked?.seats[viewerSeat];
    if (ranked?.viewerStake.kind !== "account" || seated?.kind !== "person") {
        return null;
    }
    const { outcomesByPlace, total } = ranked.viewerStake;
    return { outcomesByPlace, rank: seated.rank, total };
}

function placeName(index: number, placeCount: number): string {
    const key = index === placeCount - 1 ? undefined : PLACES[index];
    return t(key ?? "ranked.place.last");
}

function stakesUnlessLastDrops({ outcomesByPlace, total }: ViewerStake): PlaceStake[] {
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
            outcome.total === total ? t("ranked.no_change") : formatNumber(outcome.total);
        return [{ isUp: false, place: placeName(index, outcomesByPlace.length), result }];
    });
    return [...rising, ...others];
}

export function rankedStakesDisplay(
    table: TableState,
    viewerSeat: number | null,
): RankedStakesDisplay | null {
    if (table.options?.ranked?.viewerStake.kind === "guest") {
        return { kind: "guest" };
    }
    const stake = viewerAccountStake(table, viewerSeat);
    if (stake === null) {
        return null;
    }
    const last = stake.outcomesByPlace.at(-1);
    return {
        dropWarning:
            last?.change === "down" ? t("ranked.last_drops", { rank: rankName(last.rank) }) : null,
        kind: "account",
        now: rankTotalText(stake),
        placesUnlessLastDrops: stakesUnlessLastDrops(stake),
    };
}

export function rankedGameTypeToPlayAgain({ gameType, mode, options }: TableState): string | null {
    return gameType === null || (options?.ranked ?? null) === null
        ? null
        : mode.storedGameTypes[GAME_LENGTHS[gameType]];
}
