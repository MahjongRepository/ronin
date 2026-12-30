import { type MessageKey } from "@/i18n";

export const RANKS = ["2k", "1k", "1d", "2d", "3d", "4d", "5d", "6d", "7d"] as const;

export type Rank = (typeof RANKS)[number];

export const RANK_NAMES: Readonly<Record<Rank, MessageKey>> = {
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

export function readRank(value: unknown): Rank | null {
    return RANKS.find((rank) => rank === value) ?? null;
}
