import { afterEach, describe, expect, test, vi } from "vitest";

import { t } from "@/i18n";
import { TOURNAMENT_ERROR_CODES, describeTournamentError } from "@/tournament/errors";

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
});
