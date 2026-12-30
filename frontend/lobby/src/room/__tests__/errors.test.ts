import { afterEach, describe, expect, test, vi } from "vitest";

import { t } from "@/i18n";
import { OCCUPANCY } from "@/occupancy-errors";
import { describeRoomError } from "@/room/errors";

describe("describeRoomError", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    test("words every occupancy code without the generic fallback", () => {
        const texts = Object.values(OCCUPANCY).map(describeRoomError);

        expect(texts).not.toContain(t("room.error.unknown"));
    });

    test("shows the generic failure for an unknown code and reports the code, never the code itself", () => {
        const report = vi.spyOn(console, "error").mockImplementation(() => undefined);

        const text = describeRoomError("server_exploded");

        expect(text).toBe(t("room.error.unknown"));
        expect(report).toHaveBeenCalledWith(
            "i18n error",
            expect.objectContaining({ key: "room.error.server_exploded" }),
        );
    });
});
