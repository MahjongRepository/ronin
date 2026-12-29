import { restoreBoardSettings } from "@ronin/shared/board-colours";
import { SOUND_SETTING_KEY, readSoundSetting } from "@ronin/shared/sound-setting";
import { soundGain } from "@ronin/shared/sound-volume";
import { type Mock, afterEach, assert, beforeEach, describe, expect, it, vi } from "vitest";

import { startChrome } from "@/app/chrome";
import { mountSettingsView } from "@/settings";

function settingsPage(path = "/settings", { showApiToken = false } = {}): HTMLElement {
    const nav = document.createElement("nav");
    const host = document.createElement("main");
    const footer = document.createElement("footer");
    document.body.append(nav, host, footer);
    const meta = { appVersion: "dev", currentYear: 2026, devMode: false, releaseUrl: "" };
    const chrome = startChrome(
        { content: host, footer, nav, notice: null },
        meta,
        { onLanguageSwitched: () => view.rerender() },
        null,
    );
    const view = mountSettingsView(host, new URL(path, "http://localhost"), {
        onAchievementsChanged: () => {},
        setLanguage: chrome.switchLanguage,
        showApiToken,
    });
    return host;
}

function click(host: HTMLElement, selector: string): void {
    host.querySelector<HTMLButtonElement>(selector)?.click();
}

class PendingImage extends EventTarget {
    static readonly made: PendingImage[] = [];
    src = "";

    constructor() {
        super();
        PendingImage.made.push(this);
    }
}

function tableColourCovered(host: HTMLElement): string | undefined {
    return host.querySelector<HTMLElement>('[data-setting="tableColour"]')?.dataset.disabled;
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
const EMAIL_PATH = "/api/lobby/email";

const GUEST_SESSION = {
    user: { character: null, is_guest: true, username: "Nanashi-1234" },
};
const ACCOUNT_SESSION = {
    user: { character: 1, is_guest: false, username: "dev" },
};
const GUEST_TOKEN_STATUS = { has_account: false, has_token: false, header: "X-API-Key" };
const ACCOUNT_TOKEN_STATUS = { has_account: true, has_token: false, header: "X-API-Key" };

const EMAIL = {
    confirmed: false,
    email: "dev@example.com",
    has_account: true,
    link_sent: true,
    username: "dev",
};

async function openAccountTab(): Promise<HTMLElement> {
    const host = settingsPage("/settings?tab=account");
    await settled();
    return host;
}

async function comeBack(): Promise<void> {
    document.dispatchEvent(new Event("visibilitychange"));
    await settled();
}

function emailStatus(host: HTMLElement): string | null | undefined {
    return host.querySelector(".settings-email__status")?.textContent;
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
    restoreBoardSettings();
});

describe("mountSettingsView", () => {
    it("turns sound off in the setting the game reads, from its switch and not from a press on the row", () => {
        const host = settingsPage();

        click(host, '[data-setting="sound"] .settings__name');
        expect(localStorage.getItem(SOUND_SETTING_KEY)).toBeNull();

        click(host, '[data-setting="sound"] [role="switch"]');

        const stored: unknown = JSON.parse(localStorage.getItem(SOUND_SETTING_KEY) ?? "null");
        expect(readSoundSetting(stored)).toEqual({ sound_on: false });
        expect(
            host
                .querySelector('[data-setting="sound"] [role="switch"]')
                ?.getAttribute("aria-checked"),
        ).toBe("false");
    });

    it("sets the volume sounds play at, and keeps it while sound is switched off and on", () => {
        const host = settingsPage();
        const slider = host.querySelector<HTMLInputElement>('[data-setting="sound"] input');
        assert(slider !== null);

        slider.value = "50";
        slider.dispatchEvent(new Event("input"));
        expect(soundGain()).toBe(1);

        click(host, '[data-setting="sound"] [role="switch"]');
        expect(slider.disabled).toBe(true);
        click(host, '[data-setting="sound"] [role="switch"]');
        expect([slider.disabled, slider.value, soundGain()]).toEqual([false, "50", 1]);
    });

    it("shows the board choices this browser keeps, and frees the table colour once the image is removed", () => {
        localStorage.setItem("ronin.v2.table-pattern", '"flowers"');
        localStorage.setItem("ronin.v2.table-image", '"https://example.com/felt.jpg"');
        const host = settingsPage("/settings?tab=board");
        const pressed = host.querySelector<HTMLElement>('[data-pattern][aria-pressed="true"]');
        const coveredBefore = tableColourCovered(host);

        click(host, ".board-image__remove");

        expect(pressed?.dataset.pattern).toBe("flowers");
        expect(coveredBefore).toBe("true");
        expect(tableColourCovered(host)).toBe("false");
        expect(localStorage.getItem("ronin.v2.table-image")).toBeNull();
    });

    it("applies nothing from a table image that loads after the settings close", async () => {
        vi.stubGlobal("Image", PendingImage);
        const host = document.createElement("main");
        document.body.append(host);
        const view = mountSettingsView(host, new URL("http://localhost/settings?tab=board"), {
            onAchievementsChanged: () => {},
            setLanguage: () => {},
        });
        const field = host.querySelector<HTMLInputElement>(".board-image__url");
        if (field !== null) {
            field.value = "https://example.com/late.jpg";
        }
        click(host, ".board-image__apply");

        view.unmount();
        PendingImage.made[0]?.dispatchEvent(new Event("load"));
        await settled();

        expect(PendingImage.made[0]?.src).toBe("https://example.com/late.jpg");
        expect(localStorage.getItem("ronin.v2.table-image")).toBeNull();
        expect(host.childElementCount).toBe(0);
    });

    it("shows an issued API token once and offers to rotate it from then on", async () => {
        answerByPath({
            [API_TOKEN_PATH]: [ACCOUNT_TOKEN_STATUS, { token: "tok-1" }],
            [SESSION_PATH]: [ACCOUNT_SESSION],
        });
        const host = settingsPage("/settings", { showApiToken: true });
        await settled();

        click(host, "#settings-tab-api");
        host.querySelector<HTMLButtonElement>("form button[type=submit]")?.click();
        await settled();

        expect(host.querySelector(".settings__row")).toBeNull();
        expect(host.querySelector<HTMLInputElement>("#api-token")?.value).toBe("tok-1");
        expect(host.querySelector("form button[type=submit]")?.textContent?.trim()).toBe(
            "Rotate token",
        );
    });

    it("keeps the email through a failed refresh, then shows it confirmed without the old error", async () => {
        const fetchMock = answerByPath({
            [EMAIL_PATH]: [EMAIL],
            [SESSION_PATH]: [ACCOUNT_SESSION],
        });
        const host = await openAccountTab();
        fetchMock.mockResolvedValueOnce(
            Response.json({ error: "email_rate_limited" }, { status: 429 }),
        );
        click(host, ".settings-email .lobby-button-row button");
        await settled();

        fetchMock.mockRejectedValueOnce(new TypeError("offline"));
        await comeBack();
        expect(emailStatus(host)).toBe("Not confirmed");
        expect(host.querySelector(".settings-email [role=alert]")).not.toBeNull();

        fetchMock.mockResolvedValueOnce(
            Response.json({ ...EMAIL, confirmed: true, link_sent: false }),
        );
        await comeBack();
        expect(emailStatus(host)).toBe("Confirmed");
        expect(host.querySelector(".settings-email [role=alert]")).toBeNull();
    });

    it("says so when the player comes back with another account logged in", async () => {
        answerByPath({
            [EMAIL_PATH]: [EMAIL, { ...EMAIL, email: null, link_sent: false, username: "other" }],
            [SESSION_PATH]: [ACCOUNT_SESSION],
        });
        const host = await openAccountTab();

        await comeBack();

        expect(host.querySelector(".settings-email [role=alert]")?.textContent).toContain(
            "Another account is logged in now",
        );
    });

    it("asks for the password before it removes a confirmed email", async () => {
        const fetchMock = answerByPath({
            [EMAIL_PATH]: [{ ...EMAIL, confirmed: true, link_sent: false }],
            [SESSION_PATH]: [ACCOUNT_SESSION],
        });
        const host = await openAccountTab();
        const requests = fetchMock.mock.calls.length;

        click(host, ".settings-email__manage button:last-child");
        expect(fetchMock.mock.calls.length).toBe(requests);
        const password = host.querySelector<HTMLInputElement>("#account-email-password");
        assert(password !== null);
        password.value = "dev-password";
        click(host, ".settings-email form button[type=submit]");
        await settled();

        expect(JSON.parse(String(fetchMock.mock.lastCall?.[1]?.body))).toEqual({
            email: "dev@example.com",
            password: "dev-password",
            username: "dev",
        });
    });

    it("opens the game settings for a guest who follows a link to the account tab", async () => {
        answerByPath({
            [EMAIL_PATH]: [{ ...EMAIL, email: null, has_account: false, username: "" }],
            [SESSION_PATH]: [GUEST_SESSION],
        });

        const host = await openAccountTab();

        expect(host.querySelector("#settings-tab-account")).toBeNull();
        expect(host.querySelector('[data-setting="sound"]')).not.toBeNull();
    });

    it("keeps the account tab with a retry when the email does not load", async () => {
        const fetchMock = answerByPath({ [SESSION_PATH]: [ACCOUNT_SESSION] });
        fetchMock.mockImplementation((path) =>
            Promise.resolve(
                path === EMAIL_PATH
                    ? Response.json({ error: "server" }, { status: 500 })
                    : Response.json(ACCOUNT_SESSION),
            ),
        );
        const host = settingsPage("/settings?tab=account");
        await settled();

        expect(host.querySelector(".settings-email [role=alert]")).not.toBeNull();
        expect(host.querySelector(".settings-email button")?.textContent).toBe("Try again");
    });
});
