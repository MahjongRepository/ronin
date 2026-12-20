import { t } from "@ronin/shared/shared-i18n";
import { yakuName } from "@ronin/shared/yaku-names";
import { afterEach, describe, expect, it, vi } from "vitest";

const SERVER_YAKU_IDS = [
    ...Array.from({ length: 40 }).keys(),
    ...[...Array.from({ length: 24 }).keys()].map((index) => 100 + index),
];

describe("yakuName", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("names every server yaku id without the generic fallback", () => {
        const report = vi.spyOn(console, "error").mockImplementation(() => undefined);

        const unnamed = SERVER_YAKU_IDS.filter(
            (id) => yakuName(id) === t("yaku.unknown", { id: String(id) }),
        );

        expect(unnamed).toEqual([]);
        expect(yakuName(14)).toBe("Iipeikou");
        expect(report).not.toHaveBeenCalled();
    });

    it("names an unknown id by its number and reports it", () => {
        const report = vi.spyOn(console, "error").mockImplementation(() => undefined);

        expect(yakuName(99)).toBe("Yaku 99");
        expect(report).toHaveBeenCalledWith(
            "i18n error",
            expect.objectContaining({ key: "yaku.99" }),
        );
    });
});
