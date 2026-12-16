import { resolveLocale } from "@ronin/shared/locale";
import { describe, expect, it } from "vitest";

describe("resolveLocale", () => {
    it("takes a lang cookie naming a supported locale over the browser's languages", () => {
        expect(resolveLocale("session=abc; lang=ja; theme=dark", ["ru-RU", "en"])).toBe("ja");
    });

    it("falls back to the browser's languages for a lang cookie that is not exactly a supported code", () => {
        expect(resolveLocale("lang=ja-JP", ["ru"])).toBe("ru");
        expect(resolveLocale("lang=fr", ["ru"])).toBe("ru");
    });

    it("matches a browser language by its primary subtag case-insensitively, skipping the wildcard", () => {
        expect(resolveLocale("", ["*", "de-DE", "RU-ru", "ja"])).toBe("ru");
    });
});
