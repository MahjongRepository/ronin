import { describe, expect, test } from "vitest";

import { t } from "@/i18n";
import { TOURNAMENT_ERROR_CODES, describeTournamentError } from "@/tournament/errors";

describe("describeTournamentError", () => {
    test("words every tournament error code it handles without the generic fallback", () => {
        const texts = TOURNAMENT_ERROR_CODES.map(describeTournamentError);

        expect(texts).not.toContain(t("tournament.error.unknown"));
    });
});
