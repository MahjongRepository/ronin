import { achievementSettingStore } from "@ronin/shared/achievement-setting";
import { DEFAULT_CHARACTER } from "@ronin/shared/characters";
import { type Router, startRouter } from "@ronin/shared/router";
import { claimGameSession, getGameSession, storeGameSession } from "@ronin/shared/session-storage";
import { afterEach, describe, expect, it } from "vitest";

import { type Chrome, startChrome } from "@/app/chrome";
import { type PageMeta } from "@/app/page-meta";
import { parseSession } from "@/app/session";

const META: PageMeta = { appVersion: "dev", currentYear: 2026, devMode: false, releaseUrl: "" };

function chromeOnPage(onLanguageSwitched: () => void = () => {}): {
    chrome: Chrome;
    nav: HTMLElement;
} {
    const csrfToken = document.createElement("meta");
    csrfToken.name = "csrf-token";
    csrfToken.content = "first-token";
    document.head.append(csrfToken);
    const nav = document.createElement("nav");
    const content = document.createElement("main");
    const footer = document.createElement("footer");
    document.body.append(nav, content, footer);
    const chrome = startChrome(
        { content, footer, nav, notice: null },
        META,
        { onLanguageSwitched },
        null,
    );
    return { chrome, nav };
}

function countingRouter(): { counts: { mounts: number; rerenders: number }; router: Router } {
    const host = document.createElement("main");
    document.body.append(host);
    const counts = { mounts: 0, rerenders: 0 };
    const router = startRouter(
        host,
        [
            {
                mount: () => {
                    counts.mounts += 1;
                    return { rerender: () => (counts.rerenders += 1), unmount: () => {} };
                },
                pattern: /^\/$/,
            },
        ],
        () => {},
    );
    return { counts, router };
}

function postedTokenAfterRotation(nav: HTMLElement, rotatedToken: string): string | undefined {
    document.querySelector('meta[name="csrf-token"]')?.setAttribute("content", rotatedToken);
    const form = nav.querySelector<HTMLFormElement>('form[action="/logout"]');
    document.addEventListener("submit", (event) => event.preventDefault(), { once: true });
    form?.requestSubmit();
    return form?.querySelector<HTMLInputElement>('input[name="csrf_token"]')?.value;
}

function clickLanguage(locale: string): void {
    document.querySelector<HTMLButtonElement>(`nav button[lang="${locale}"]`)?.click();
}

afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    document.body.replaceChildren();
    document.head.replaceChildren();
    document.documentElement.lang = "";
    delete document.documentElement.dataset.winds;
    document.cookie = "lang=; Path=/; Max-Age=0";
    history.replaceState(null, "", "/");
});

describe("startChrome", () => {
    it("logs out with the CSRF token current at submit", () => {
        const { chrome, nav } = chromeOnPage();
        chrome.showSession({
            user: { character: DEFAULT_CHARACTER, isGuest: false, username: "dev" },
        });

        expect(postedTokenAfterRotation(nav, "rotated-token")).toBe("rotated-token");
    });

    it("forgets every game handoff of the tab on logout", () => {
        const { chrome, nav } = chromeOnPage();
        chrome.showSession({
            user: { character: DEFAULT_CHARACTER, isGuest: false, username: "dev" },
        });
        storeGameSession("game-1", claimGameSession("ws://game", "ticket-of-dev", 0));

        postedTokenAfterRotation(nav, "first-token");

        expect(getGameSession("game-1")).toBeNull();
    });

    it("marks the account button and the link while the account has unseen achievements", () => {
        const { chrome, nav } = chromeOnPage();
        const user = { character: DEFAULT_CHARACTER, isGuest: false, username: "dev" };
        const buttonAndLinkDots =
            ".lobby-account-toggle .lobby-new-dot, a[href='/stats/players/dev/achievements'] .lobby-new-dot";

        const seeded = parseSession({
            user: {
                character: DEFAULT_CHARACTER,
                has_new_achievements: true,
                is_guest: false,
                username: "dev",
            },
        });
        chrome.showSession(seeded ?? { user: null });
        expect(nav.querySelectorAll(buttonAndLinkDots)).toHaveLength(2);

        const setting = achievementSettingStore();
        setting.save({ newDot: false, shown: true });
        chrome.render();
        expect(nav.querySelectorAll(buttonAndLinkDots)).toHaveLength(0);
        setting.save({ newDot: true, shown: false });
        chrome.render();
        expect(nav.querySelectorAll(".lobby-new-dot, a[href$='/achievements']")).toHaveLength(0);
        setting.save({ newDot: true, shown: true });
        chrome.render();

        const toggle = nav.querySelector<HTMLButtonElement>(".lobby-account-toggle");
        toggle?.click();
        chrome.showSession({ user });
        expect(nav.querySelectorAll(buttonAndLinkDots)).toHaveLength(0);
        expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    });

    it("closes a menu once the keyboard's focus leaves it, not while it moves inside", () => {
        const { chrome, nav } = chromeOnPage();
        chrome.showSession({
            user: { character: DEFAULT_CHARACTER, isGuest: false, username: "dev" },
        });
        const toggle = nav.querySelector<HTMLButtonElement>(".lobby-account-toggle");
        toggle?.focus();
        toggle?.click();

        nav.querySelector<HTMLElement>('.lobby-account-panel a[href="/settings"]')?.focus();
        expect(toggle?.getAttribute("aria-expanded")).toBe("true");

        nav.querySelector<HTMLElement>(".lobby-brand")?.focus();
        expect(toggle?.getAttribute("aria-expanded")).toBe("false");
        expect(document.activeElement).toBe(nav.querySelector(".lobby-brand"));
    });

    it("closes the language menu and returns focus to it when the current language is chosen", () => {
        const { chrome, nav } = chromeOnPage();
        chrome.render();
        const toggle = nav.querySelector<HTMLButtonElement>(".lobby-language-toggle");
        toggle?.click();
        nav.querySelector<HTMLButtonElement>('button[lang="en"]')?.focus();
        expect(toggle?.getAttribute("aria-expanded")).toBe("true");

        clickLanguage("en");

        expect(toggle?.getAttribute("aria-expanded")).toBe("false");
        expect(document.activeElement).toBe(toggle);
    });

    it("switches language by cookie and page lang, re-rendering the view without a remount, once", () => {
        const { counts, router } = countingRouter();
        chromeOnPage(() => router.rerender()).chrome.render();

        clickLanguage("ja");
        document.documentElement.dataset.winds = "kanji";
        clickLanguage("ja");

        expect(document.cookie).toContain("lang=ja");
        expect(document.documentElement.lang).toBe("ja");
        expect(counts).toEqual({ mounts: 1, rerenders: 1 });
        expect(document.documentElement.dataset.winds).toBe("kanji");
        expect(
            document.querySelector('nav button[aria-current="true"]')?.getAttribute("lang"),
        ).toBe("ja");
        expect(document.querySelector("nav")?.getAttribute("aria-label")).toBe("メイン");
    });
});
