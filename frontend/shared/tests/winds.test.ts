import { switchLocale } from "@ronin/shared/locale-switch";
import {
    WIND_SCRIPT_KEY,
    applyWindScript,
    pageWindScript,
    restoreWindScript,
} from "@ronin/shared/winds";
import { afterEach, describe, expect, it } from "vitest";

afterEach(() => {
    document.documentElement.lang = "";
    delete document.documentElement.dataset.winds;
    localStorage.removeItem(WIND_SCRIPT_KEY);
});

describe("pageWindScript", () => {
    it("falls back to the language's default for a script the language does not offer", () => {
        document.documentElement.lang = "en";
        document.documentElement.dataset.winds = "cyrillic";

        expect(pageWindScript()).toBe("latin");
    });

    it("drops the chosen script for the new language's default when the language switches", () => {
        document.documentElement.lang = "ru";
        applyWindScript("kanji");
        expect(pageWindScript()).toBe("kanji");

        switchLocale("en");
        expect(pageWindScript()).toBe("latin");

        switchLocale("ru");
        expect(pageWindScript()).toBe("latin");
        expect(localStorage.getItem(WIND_SCRIPT_KEY)).toBeNull();
    });
});

describe("restoreWindScript", () => {
    it("restores a choice made in the page's language and ignores one made in another", () => {
        document.documentElement.lang = "ru";
        applyWindScript("cyrillic");
        delete document.documentElement.dataset.winds;

        restoreWindScript();
        expect(pageWindScript()).toBe("cyrillic");

        delete document.documentElement.dataset.winds;
        document.documentElement.lang = "ja";
        restoreWindScript();
        expect(pageWindScript()).toBe("kanji");
    });
});
