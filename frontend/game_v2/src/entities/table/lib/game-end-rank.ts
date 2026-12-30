import { type RankCode, rankName } from "@ronin/shared/rank-names";

import { type TableState } from "@/entities/table/model/types";
import { type MessageKey, formatNumber, t } from "@/shared/i18n";
import { type RankedSettledMessage } from "@/shared/protocol";

import { type RankTotal, rankTotalText, viewerAccountStake } from "./ranked";

type RankProgress = RankedSettledMessage["after"];

export type RankTone = "up" | "down" | "gain" | "loss" | "no_change";

export interface GameEndRankDisplay {
    readonly isSettled: boolean;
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

function barShare({ bar, total }: RankProgress): number | null {
    return bar === null ? null : Math.min((total - bar.start) / (bar.end - bar.start), 1);
}

function rankTone(before: RankTotal, { change, total }: RankedOutcome): RankTone {
    if (change !== null) {
        return change;
    }
    if (total === before.total) {
        return "no_change";
    }
    return total > before.total ? "gain" : "loss";
}

type RankedOutcome = RankTotal & Pick<RankedSettledMessage, "change">;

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

function outcomeDisplay(before: RankTotal, outcome: RankedOutcome): GameEndRankDisplay {
    const tone = rankTone(before, outcome);
    const newStakes = tone === "up" ? NEW_STAKES_ON_REACHING[outcome.rank] : undefined;
    const after = outcome.change === null ? formatNumber(outcome.total) : rankTotalText(outcome);
    return {
        afterUnlessSame: tone === "no_change" ? null : after,
        barShareAfter: null,
        barShareBefore: null,
        before: rankTotalText(before),
        isSettled: false,
        newStakes: newStakes === undefined ? null : t(newStakes),
        title: rankTitle(tone, outcome.rank),
        tone,
    };
}

export function gameEndRankDisplay(
    table: TableState,
    viewerSeat: number | null,
    settled: RankedSettledMessage | null,
): GameEndRankDisplay | null {
    if (settled !== null) {
        const { after, before, change } = settled;
        return {
            ...outcomeDisplay(before, { change, rank: after.rank, total: after.total }),
            barShareAfter: barShare(after),
            barShareBefore: barShare(before),
            isSettled: true,
        };
    }
    const stake = viewerAccountStake(table, viewerSeat);
    const standing = table.gameEndResult?.standings.find(({ seat }) => seat === viewerSeat);
    const expected =
        standing === undefined ? undefined : stake?.outcomesByPlace[standing.place - 1];
    return stake === null || expected === undefined ? null : outcomeDisplay(stake, expected);
}
