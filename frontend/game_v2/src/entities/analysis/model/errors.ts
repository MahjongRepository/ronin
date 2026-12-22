const ANALYSIS_REFUSALS = [
    "invalid_notation",
    "too_many_copies",
    "too_many_tiles",
    "invalid_tile_count",
    "unused_kind",
] as const;

export type AnalysisError = (typeof ANALYSIS_REFUSALS)[number] | "unavailable";

const HTTP_BAD_REQUEST = 400;

function isRefusal(code: string | null): code is (typeof ANALYSIS_REFUSALS)[number] {
    return ANALYSIS_REFUSALS.some((refusal) => refusal === code);
}

export function analysisErrorOf(status: number, code: string | null): AnalysisError {
    return status === HTTP_BAD_REQUEST && isRefusal(code) ? code : "unavailable";
}
