import { RANK_CODES, type RankCode } from "@ronin/shared/rank-names";

export function readRank(value: unknown): RankCode | null {
    return RANK_CODES.find((rank) => rank === value) ?? null;
}
