import { afterEach, describe, expect, test, vi } from "vitest";

import { t } from "@/i18n";
import { OCCUPANCY } from "@/occupancy-errors";
import { ROOM_ERROR_CODES, describeRoomError } from "@/room/errors";

describe("describeRoomError", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    test("words every room error and occupancy code it handles without the generic fallback", () => {
        const report = vi.spyOn(console, "error").mockImplementation(() => undefined);

        const texts = [...ROOM_ERROR_CODES, ...Object.values(OCCUPANCY)].map(describeRoomError);

        expect(texts).not.toContain(t("room.error.unknown"));
        expect(new Set(texts).size).toBe(texts.length);
        expect(report).not.toHaveBeenCalled();
    });

    test("shows the generic failure for an unknown code and reports the code, never the code itself", () => {
        const report = vi.spyOn(console, "error").mockImplementation(() => undefined);

        const text = describeRoomError("server_exploded");

        expect(text).toBe("Something went wrong at this table.");
        expect(report).toHaveBeenCalledWith(
            "i18n error",
            expect.objectContaining({ key: "room.error.server_exploded" }),
        );
    });
});
