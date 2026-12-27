import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type startChrome } from "@/app/chrome";
import en from "@/i18n/locales/en.json";
import ja from "@/i18n/locales/ja.json";
import ru from "@/i18n/locales/ru.json";

const TEXTS = { en, ja, ru };

const OWN_PAGE = `<script type="module" src="/assets/a.js"></script>`;
const NEWER_PAGE = `<script type="module" src="/assets/b.js"></script>`;

let connected = true;
let answerDelayMs = 0;
let servedPage = OWN_PAGE;

async function answerTexts(url: string): Promise<Response> {
    await new Promise((resolve) => {
        setTimeout(resolve, answerDelayMs);
    });
    if (url === window.location.href) {
        return new Response(servedPage);
    }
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

function retryButton(): HTMLButtonElement | null {
    return document.querySelector(".lobby-question__answers button:last-child");
}

beforeEach(() => {
    switched = vi.fn();
    connected = true;
    answerDelayMs = 0;
    servedPage = OWN_PAGE;
    document.head.innerHTML = OWN_PAGE;
    vi.stubGlobal("fetch", vi.fn(answerTexts));
    vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.head.replaceChildren();
    document.body.replaceChildren();
    document.documentElement.lang = "";
    document.cookie = "lang=; Path=/; Max-Age=0";
});

describe("a language whose texts are not loaded yet", () => {
    it("keeps the old language when they fail to load, and switches once a retry brings them", async () => {
        const chrome = await openPage();
        connected = false;

        chrome.switchLanguage("ja");
        await vi.waitFor(() => expect(retryButton()).not.toBeNull());
        expect(document.documentElement.lang).not.toBe("ja");
        expect(document.cookie).not.toContain("lang=ja");

        connected = true;
        retryButton()?.click();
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

    it("follows the last choice when an earlier try for the same language fails late", async () => {
        const chrome = await openPage();
        connected = false;
        servedPage = "";
        const answers: (() => void)[] = [];
        const askedRelease = vi.fn();
        vi.stubGlobal("fetch", async (url: string) => {
            if (url === window.location.href) {
                askedRelease();
                await new Promise<void>((resolve) => {
                    answers.push(resolve);
                });
            }
            return answerTexts(url);
        });

        chrome.switchLanguage("ja");
        await vi.waitFor(() => expect(askedRelease).toHaveBeenCalledOnce());
        chrome.switchLanguage("ru");
        connected = true;
        answerDelayMs = 20;
        chrome.switchLanguage("ja");
        answers[0]?.();

        await vi.waitFor(() => expect(document.documentElement.lang).toBe("ja"));
        expect(retryButton()).toBeNull();
    });

    it("waits for the question already open, whose answer still works", async () => {
        const chrome = await openPage();
        const { askQuestion } = await import("@/app/question");
        connected = false;
        askQuestion({
            confirm: "Leave",
            detail: "",
            onConfirm: () => {},
            refuse: "Stay",
            title: "",
        });
        const [stay] = document.querySelectorAll<HTMLButtonElement>("dialog button");

        chrome.switchLanguage("ja");
        await vi.waitFor(() => expect(console.error).toHaveBeenCalled());
        await new Promise((resolve) => {
            setTimeout(resolve, 5);
        });
        expect(document.querySelectorAll("dialog")).toHaveLength(1);

        stay?.click();
        await vi.waitFor(() => expect(stay?.isConnected).toBe(false));
        expect(document.querySelectorAll("dialog")).toHaveLength(1);
    });

    it("asks nothing once the page is left for a game, neither a waiting question nor a late one", async () => {
        const chrome = await openPage();
        const { askQuestion } = await import("@/app/question");
        const { dismissLobbyDialogs } = await import("@/lobby-dialog");
        const { servedRelease } = await import("@ronin/shared/replaced-release");
        const question = {
            confirm: "Yes",
            detail: "",
            onConfirm: () => {},
            refuse: "No",
            title: "",
        };
        connected = false;
        askQuestion(question);
        askQuestion(question);
        chrome.switchLanguage("ja");

        dismissLobbyDialogs();
        await vi.waitFor(() => expect(console.error).toHaveBeenCalled());
        await servedRelease();
        await new Promise((resolve) => {
            setTimeout(resolve, 5);
        });

        expect(document.querySelector("dialog")).toBeNull();
    });

    it("reloads in the chosen language, once the player agrees, when a deploy removed its texts", async () => {
        const chrome = await openPage();
        const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});
        connected = false;
        servedPage = NEWER_PAGE;

        chrome.switchLanguage("ja");
        await vi.waitFor(() => expect(retryButton()).not.toBeNull());
        expect(reload).not.toHaveBeenCalled();
        retryButton()?.click();

        expect(reload).toHaveBeenCalledOnce();
        expect(document.cookie).toContain("lang=ja");
    });
});

describe("the page's own language", () => {
    it("is asked for again after a lost connection", async () => {
        vi.resetModules();
        const { loadPageLanguage } = await import("@/app/page-language");
        const { languageIsLoaded } = await import("@/i18n");
        connected = false;
        const loaded = loadPageLanguage(1);
        await vi.waitFor(() => expect(console.error).toHaveBeenCalled());
        connected = true;

        await loaded;

        expect(languageIsLoaded("en")).toBe(true);
    });

    it("reloads the page when a deploy removed its texts", async () => {
        vi.resetModules();
        const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});
        const { loadPageLanguage } = await import("@/app/page-language");
        connected = false;
        servedPage = NEWER_PAGE;

        void loadPageLanguage(1);

        await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    });
});
