import { type RankCode, rankName } from "@ronin/shared/rank-names";

import { type TableState } from "@/entities/table/model/types";
import { type MessageKey, formatNumber, t } from "@/shared/i18n";
import { type RankedSettledMessage } from "@/shared/protocol";

import { type RankPoints, rankPointsText, viewerRankStake } from "./ranked";

type RankProgress = RankedSettledMessage["after"];

export type RankTone = "up" | "down" | "gain" | "loss" | "no_change";

export interface GameEndRankDisplay {
    readonly noteUnlessSettled: string | null;
    readonly tone: RankTone;
    readonly title: string;
    readonly before: string;
    readonly afterUnlessSame: string | null;
    readonly barShareBefore: number | null;
    readonly barShareAfter: number | null;
    readonly newStakes: string | null;
}

const NEW_STAKES_ON_REACHING: Readonly<Partial<Record<RankCode, MessageKey>>> = {
    "1d": "ranked.result.reached_1d",
    "4d": "ranked.result.reached_4d",
};

function barShare({ needed, points }: RankProgress): number | null {
    return needed === null ? null : points / needed;
}

function rankTone(before: RankPoints, { change, points }: RankedOutcome): RankTone {
    if (change !== null) {
        return change;
    }
    if (points === before.points) {
        return "no_change";
    }
    return points > before.points ? "gain" : "loss";
}

type RankedOutcome = RankPoints & Pick<RankedSettledMessage, "change">;

function rankTitle(tone: RankTone, rank: RankCode): string {
    switch (tone) {
        case "up": {
            return t("ranked.result.up", { rank: rankName(rank) });
        }
        case "down": {
            return t("ranked.result.down", { rank: rankName(rank) });
        }
        case "no_change": {
            return t("ranked.no_change");
        }
        default: {
            return t("ranked.result.title");
        }
    }
}

function outcomeDisplay(
    before: RankPoints,
    outcome: RankedOutcome,
    noteUnlessSettled: string | null,
): GameEndRankDisplay {
    const tone = rankTone(before, outcome);
    const newStakes = tone === "up" ? NEW_STAKES_ON_REACHING[outcome.rank] : undefined;
    const after = outcome.change === null ? formatNumber(outcome.points) : rankPointsText(outcome);
    return {
        afterUnlessSame: tone === "no_change" ? null : after,
        barShareAfter: null,
        barShareBefore: null,
        before: rankPointsText(before),
        newStakes: newStakes === undefined ? null : t(newStakes),
        noteUnlessSettled,
        title: rankTitle(tone, outcome.rank),
        tone,
    };
}

export function gameEndRankDisplay(
    table: TableState,
    viewerSeat: number | null,
    settled: RankedSettledMessage | null,
    canStillSettle: boolean,
): GameEndRankDisplay | null {
    if (settled !== null) {
        const { after, before, change } = settled;
        return {
            ...outcomeDisplay(before, { change, points: after.points, rank: after.rank }, null),
            barShareAfter: barShare(after),
            barShareBefore: barShare(before),
        };
    }
    const stake = viewerRankStake(table, viewerSeat);
    const standing = table.gameEndResult?.standings.find(({ seat }) => seat === viewerSeat);
    const expected =
        standing === undefined ? undefined : stake?.outcomesByPlace[standing.place - 1];
    if (stake === null || expected === undefined) {
        return null;
    }
    const note = t(canStillSettle ? "ranked.result.awaiting" : "ranked.result.see_lobby");
    return outcomeDisplay(stake, expected, note);
}
