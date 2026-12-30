import { type MessageKey, t } from "./shared-i18n";

export const RANK_CODES = ["2k", "1k", "1d", "2d", "3d", "4d", "5d", "6d", "7d"] as const;

export type RankCode = (typeof RANK_CODES)[number];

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

export function rankName(rank: RankCode): string {
    return t(RANK_NAMES[rank]);
}
