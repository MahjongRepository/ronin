import { SOUND_SETTING_KEY, readSoundSetting } from "@ronin/shared/sound-setting";
import { STICKER_SETTING_KEY, readStickerSetting } from "@ronin/shared/sticker-setting";
import { WIND_SCRIPT_KEY, applyWindScript, pageWindScript } from "@ronin/shared/winds";
import { type Mock, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { startChrome } from "@/app/chrome";
import { mountSettingsView } from "@/settings";

function settingsPage(path = "/settings"): HTMLElement {
    const nav = document.createElement("nav");
    const host = document.createElement("main");
    const footer = document.createElement("footer");
    document.body.append(nav, host, footer);
    const meta = { appVersion: "dev", currentYear: 2026, devMode: false, releaseUrl: "" };
    const chrome = startChrome({ footer, nav, notice: null }, meta, () => view.rerender());
    const view = mountSettingsView(host, new URL(path, "http://localhost"), {
        setLanguage: chrome.switchLanguage,
    });
    return host;
}

function click(host: HTMLElement, selector: string): void {
    host.querySelector<HTMLButtonElement>(selector)?.click();
}

type FetchMock = Mock<(path: string, init?: RequestInit) => Promise<Response>>;

function answerByPath(answers: Readonly<Record<string, readonly unknown[]>>): FetchMock {
    const queues = new Map(Object.entries(answers).map(([path, bodies]) => [path, [...bodies]]));
    const fetchMock: FetchMock = vi.fn((path: string) => {
        const queue = queues.get(path) ?? [];
        const body = queue.length > 1 ? queue.shift() : queue[0];
        return body === undefined
            ? new Promise<Response>(() => {})
            : Promise.resolve(Response.json(body));
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
}

function settled(): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
}

const SESSION_PATH = "/api/lobby/session";
const API_TOKEN_PATH = "/api/lobby/api-token";
const CHARACTER_PATH = "/api/lobby/character";

const GUEST_SESSION = {
    user: { character: null, is_guest: true, username: "Nanashi-1234" },
};
const ACCOUNT_SESSION = {
    user: { character: 1, is_guest: false, username: "dev" },
};
const GUEST_TOKEN_STATUS = { has_account: false, has_token: false, header: "X-API-Key" };
const ACCOUNT_TOKEN_STATUS = { has_account: true, has_token: false, header: "X-API-Key" };

function pressedCharacters(host: HTMLElement): (string | null)[] {
    return [...host.querySelectorAll(".character-picker__option")].map((option) =>
        option.getAttribute("aria-pressed"),
    );
}

beforeEach(() => {
    answerByPath({ [API_TOKEN_PATH]: [GUEST_TOKEN_STATUS], [SESSION_PATH]: [GUEST_SESSION] });
});

afterEach(() => {
    vi.unstubAllGlobals();
    document.body.replaceChildren();
    document.documentElement.lang = "en";
    delete document.documentElement.dataset.winds;
    document.cookie = "lang=; Path=/; Max-Age=0";
    localStorage.clear();
});

describe("mountSettingsView", () => {
    it("turns sound off in the setting the game reads", () => {
        const host = settingsPage();

        click(host, ".settings-page__sound");

        const stored: unknown = JSON.parse(localStorage.getItem(SOUND_SETTING_KEY) ?? "null");
        expect(readSoundSetting(stored)).toEqual({ sound_on: false });
        expect(host.querySelector(".settings-page__sound")?.getAttribute("aria-checked")).toBe(
            "false",
        );
    });

    it("turns stickers off in the setting the game reads", () => {
        const host = settingsPage();

        click(host, ".settings-page__stickers");

        const stored: unknown = JSON.parse(localStorage.getItem(STICKER_SETTING_KEY) ?? "null");
        expect(readStickerSetting(stored)).toEqual({ stickers: false });
        expect(host.querySelector(".settings-page__stickers")?.getAttribute("aria-checked")).toBe(
            "false",
        );
    });

    it("switches the page language and resets the wind letters to the new language's default", () => {
        document.documentElement.lang = "en";
        const host = settingsPage();
        applyWindScript("kanji");
        const chosenInEnglish = pageWindScript();

        click(host, '.settings-page__language-option[lang="ru"]');

        expect(chosenInEnglish).toBe("kanji");
        expect(document.documentElement.lang).toBe("ru");
        expect(localStorage.getItem(WIND_SCRIPT_KEY)).toBeNull();
        expect(pageWindScript()).toBe("latin");
        expect(
            host.querySelector(".settings-page__sound .settings-page__item-name")?.textContent,
        ).toBe("Звук");
    });

    it("shows an issued API token once and offers to rotate it from then on", async () => {
        answerByPath({
            [API_TOKEN_PATH]: [ACCOUNT_TOKEN_STATUS, { token: "tok-1" }],
            [SESSION_PATH]: [ACCOUNT_SESSION],
        });
        const host = settingsPage();
        await settled();

        click(host, "#settings-tab-api");
        host.querySelector<HTMLButtonElement>("form button[type=submit]")?.click();
        await settled();

        expect(host.querySelector(".settings-page__item")).toBeNull();
        expect(host.querySelector<HTMLInputElement>("#api-token")?.value).toBe("tok-1");
        expect(host.querySelector("form button[type=submit]")?.textContent?.trim()).toBe(
            "Rotate token",
        );
    });

    it("shows a guest Game and Board tabs, with Board linking to the preview and kept in the URL", async () => {
        const host = settingsPage();
        const boardHost = settingsPage("/settings?tab=board");
        await settled();

        expect([...host.querySelectorAll('[role="tab"]')].map((tab) => tab.id)).toEqual([
            "settings-tab-game",
            "settings-tab-board",
        ]);
        expect(host.querySelector(".settings-page__sound")).not.toBeNull();
        expect(
            boardHost.querySelector('[aria-labelledby="settings-tab-board"] a[href="/play/board"]'),
        ).not.toBeNull();
        click(host, "#settings-tab-board");
        expect(window.location.search).toBe("?tab=board");
        click(host, "#settings-tab-game");
        expect(window.location.search).toBe("");
    });

    it("marks an account's saved character in the Dorm tab and saves the other one on click", async () => {
        const fetchMock = answerByPath({
            [API_TOKEN_PATH]: [ACCOUNT_TOKEN_STATUS],
            [CHARACTER_PATH]: [{ character: 2 }],
            [SESSION_PATH]: [ACCOUNT_SESSION],
        });
        const host = settingsPage();
        await settled();

        click(host, "#settings-tab-dorm");
        const savedBefore = pressedCharacters(host);
        click(host, '.character-picker__option[data-character="2"]');
        await settled();

        expect(savedBefore).toEqual(["true", "false"]);
        expect(pressedCharacters(host)).toEqual(["false", "true"]);
        expect(
            fetchMock.mock.calls
                .filter(([path]) => path === CHARACTER_PATH)
                .map(([, init]) => init?.body),
        ).toEqual([JSON.stringify({ character: 2 })]);
    });
});
