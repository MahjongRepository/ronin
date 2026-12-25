import { type MessageKey, t } from "@/i18n";

const REFUSALS: ReadonlyMap<string, MessageKey> = new Map([
    ["invalid_notation", "analysis.error.invalid_notation"],
    ["invalid_tile_count", "analysis.error.invalid_tile_count"],
    ["too_many_copies", "analysis.error.too_many_copies"],
    ["too_many_tiles", "analysis.error.too_many_tiles"],
    ["unused_kind", "analysis.error.unused_kind"],
]);

export function analysisErrorText(code: string): string {
    return t(REFUSALS.get(code) ?? "analysis.error.unavailable");
}

export function reportUnknownAnalysisError(code: string): void {
    if (!REFUSALS.has(code)) {
        console.error("hand analysis not loaded", code);
    }
}
