import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type startChrome } from "@/app/chrome";
import en from "@/i18n/locales/en.json";
import ja from "@/i18n/locales/ja.json";
import ru from "@/i18n/locales/ru.json";

const TEXTS = { en, ja, ru };

let connected = true;
let answerDelayMs = 0;

async function answerTexts(url: string): Promise<Response> {
    await new Promise((resolve) => {
        setTimeout(resolve, answerDelayMs);
    });
    const locale = (["en", "ja", "ru"] as const).find((name) => url.includes(`/${name}.json`));
    if (!connected || locale === undefined) {
        throw new Error("offline");
    }
    return Response.json(TEXTS[locale]);
}

let switched = vi.fn();

async function openPage(): Promise<ReturnType<typeof startChrome>> {
    vi.resetModules();
    const { loadLanguage } = await import("@/i18n");
    await Promise.all([loadLanguage("en"), loadLanguage("ru")]);
    const { startChrome: start } = await import("@/app/chrome");
    const [nav, content, footer] = ["nav", "main", "footer"].map((tag) =>
        document.createElement(tag),
    );
    if (nav === undefined || content === undefined || footer === undefined) {
        throw new Error("page not built");
    }
    document.body.append(nav, content, footer);
    const meta = { appVersion: "dev", currentYear: 2026, devMode: false, releaseUrl: "" };
    return start(
        { content, footer, nav, notice: null },
        meta,
        { onLanguageSwitched: switched },
        null,
    );
}

function questionButton(kind: string): HTMLButtonElement | null {
    return document.querySelector<HTMLButtonElement>(`dialog .${kind}`);
}

beforeEach(() => {
    switched = vi.fn();
    connected = true;
    answerDelayMs = 0;
    vi.stubGlobal("fetch", vi.fn(answerTexts));
    vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
    document.documentElement.lang = "";
    document.cookie = "lang=; Path=/; Max-Age=0";
});

describe("a language whose texts are not loaded yet", () => {
    it("keeps the old language when they fail to load, and switches once a retry brings them", async () => {
        const chrome = await openPage();
        connected = false;

        chrome.switchLanguage("ja");
        await vi.waitFor(() => expect(questionButton("lobby-question__confirm")).not.toBeNull());
        expect(document.documentElement.lang).not.toBe("ja");
        expect(document.cookie).not.toContain("lang=ja");

        connected = true;
        questionButton("lobby-question__confirm")?.click();
        await vi.waitFor(() => expect(switched).toHaveBeenCalledOnce());
        expect(document.documentElement.lang).toBe("ja");
        expect(document.cookie).toContain("lang=ja");
    });

    it("drops an earlier choice whose texts arrive after a later one", async () => {
        const chrome = await openPage();
        answerDelayMs = 10;

        chrome.switchLanguage("ja");
        chrome.switchLanguage("ru");
        const { languageIsLoaded } = await import("@/i18n");
        await vi.waitFor(() => expect(languageIsLoaded("ja")).toBe(true));

        expect(document.documentElement.lang).toBe("ru");
        expect(switched).toHaveBeenCalledOnce();
    });
});
