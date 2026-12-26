import { afterEach, describe, expect, test, vi } from "vitest";

import { t } from "@/i18n";
import {
    ROUND_REFUSAL_CODES,
    TOURNAMENT_ERROR_CODES,
    describeRoundRefusal,
    describeTournamentError,
} from "@/tournament/errors";

describe("describeTournamentError", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    test("words every tournament error code it handles without the generic fallback", () => {
        const report = vi.spyOn(console, "error").mockImplementation(() => undefined);

        const texts = TOURNAMENT_ERROR_CODES.map(describeTournamentError);

        expect(texts).not.toContain(t("tournament.error.unknown"));
        expect(new Set(texts).size).toBe(texts.length);
        expect(report).not.toHaveBeenCalled();
    });

    test("words every refusal of a round's start without the generic fallback", () => {
        const texts = ROUND_REFUSAL_CODES.map((code) => describeRoundRefusal(code, ["Alice"]));

        expect(texts).not.toContain(t("tournament.round.refused.unknown"));
        expect(new Set(texts).size).toBe(texts.length);
    });
});
