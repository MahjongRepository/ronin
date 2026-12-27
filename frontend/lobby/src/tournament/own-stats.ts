import { type ApiResult, isRecord } from "@/api";
import { type StatsTotals, parseTotals } from "@/stats/state";

const GUEST_ACCOUNT = "guest_account";

type OwnStatsAnswer =
    | { readonly kind: "guest" }
    | { readonly kind: "none" }
    | { readonly kind: "played"; readonly totals: StatsTotals };

export interface OwnStats {
    readonly answer: OwnStatsAnswer | null;
    readonly loadFailed: boolean;
}

export const NO_OWN_STATS: OwnStats = { answer: null, loadFailed: false };

export function readOwnStats(result: ApiResult): OwnStatsAnswer | null {
    if (!result.ok) {
        return result.error === GUEST_ACCOUNT ? { kind: "guest" } : null;
    }
    if (!isRecord(result.data)) {
        return null;
    }
    if (result.data.stats === null) {
        return { kind: "none" };
    }
    const totals = parseTotals(result.data.stats);
    return totals === null ? null : { kind: "played", totals };
}
