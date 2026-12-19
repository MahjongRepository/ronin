import { afterEach, describe, expect, it, vi } from "vitest";

import { startLobbyApp } from "@/app/start";

function seedSession(session: unknown): void {
    const meta = document.createElement("meta");
    meta.name = "ronin-session";
    meta.content = JSON.stringify(session);
    document.head.append(meta);
}

const LIMITS = {
    password_max_length: 72,
    password_min_length: 8,
    username_max_length: 16,
    username_min_length: 3,
};

async function freshStartLobbyApp(): Promise<typeof startLobbyApp> {
    vi.resetModules();
    const fresh = await import("@/app/start");
    return fresh.startLobbyApp;
}

function canCreateTable(host: HTMLElement): boolean {
    const tile = host.querySelector<HTMLButtonElement>(".lobby-create-btn");
    return tile !== null && !tile.disabled && tile.closest("[inert]") === null;
}

function shownAccountName(): string | null | undefined {
    return document.querySelector(".lobby-username")?.textContent;
}

function answerSessionWith(user: unknown): void {
    vi.stubGlobal(
        "fetch",
        vi.fn((path: string) =>
            path === "/api/lobby/session"
                ? Promise.resolve(Response.json({ limits: LIMITS, user }))
                : new Promise<Response>(() => {}),
        ),
    );
}

const SHELL_META = `
    <meta name="csrf-token" content="token">
    <meta name="ronin-app-version" content="dev">
    <meta name="ronin-release-url" content="">
    <meta name="ronin-current-year" content="2026">
    <meta name="ronin-dev-mode" content="false">`;

function shellHost(): HTMLElement {
    document.head.innerHTML = SHELL_META;
    document.body.innerHTML = `<nav data-lobby-nav></nav><main id="lobby-spa"></main><footer data-lobby-footer></footer>`;
    const host = document.getElementById("lobby-spa");
    if (host === null) {
        throw new Error("missing #lobby-spa");
    }
    return host;
}

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.head.replaceChildren();
    document.body.replaceChildren();
    history.replaceState(null, "", "/");
});

describe("startLobbyApp", () => {
    it("shows the page as failed instead of reloading when the first URL matches no route", () => {
        const host = shellHost();
        history.replaceState(null, "", "/rooms/%ZZ");
        vi.stubGlobal(
            "fetch",
            vi.fn(() => new Promise<Response>(() => {})),
        );
        const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});

        startLobbyApp(host);

        expect(reload).not.toHaveBeenCalled();
        expect(host.querySelector(".lobby-alert")?.textContent).toBe("This page failed to load.");
    });

    it("draws the seeded account at once, and both the nav and the lobby follow a different account found later", async () => {
        const host = shellHost();
        seedSession({
            limits: LIMITS,
            user: { character: null, is_guest: true, username: "Nanashi-1" },
        });
        answerSessionWith({ character: null, is_guest: false, username: "dev" });
        const start = await freshStartLobbyApp();

        start(host);
        const firstDraw = { canCreate: canCreateTable(host), name: shownAccountName() };
        history.pushState(null, "", "/games");
        dispatchEvent(new PopStateEvent("popstate"));
        history.pushState(null, "", "/");
        dispatchEvent(new PopStateEvent("popstate"));

        expect(firstDraw).toEqual({ canCreate: true, name: "Nanashi-1" });
        await vi.waitFor(() => {
            expect(shownAccountName()).toBe("dev");
        });
        expect(host.querySelector(".character-picker")).not.toBeNull();
        expect(canCreateTable(host)).toBe(false);
    });

    it("draws an unseeded session in both the nav and the lobby once it is answered", async () => {
        const host = shellHost();
        answerSessionWith({ character: null, is_guest: true, username: "Nanashi-2" });
        const start = await freshStartLobbyApp();

        start(host);

        expect(canCreateTable(host)).toBe(false);
        await vi.waitFor(() => {
            expect(shownAccountName()).toBe("Nanashi-2");
        });
        expect(canCreateTable(host)).toBe(true);
    });

    it("opens settings from the account menu in a dialog over the page, which stays mounted", async () => {
        const host = shellHost();
        history.replaceState(null, "", "/games");
        const dev = { character: null, is_guest: false, username: "dev" };
        seedSession({ limits: LIMITS, user: dev });
        answerSessionWith(dev);
        const start = await freshStartLobbyApp();
        start(host);
        const page = host.firstElementChild;

        document.querySelector<HTMLElement>('.lobby-account-panel a[href="/settings"]')?.click();

        const dialog = document.querySelector("dialog");
        expect(dialog?.open).toBe(true);
        expect(dialog?.querySelector("#settings-panel")).not.toBeNull();
        expect(page?.isConnected).toBe(true);
        expect(location.pathname).toBe("/games");

        dialog?.querySelector<HTMLButtonElement>('button[aria-label="Close"]')?.click();

        expect(document.querySelector("#settings-panel")).toBeNull();
        expect(page?.isConnected).toBe(true);
    });

    it("replaces the first-character picker with the tables once a loaded session has a character", async () => {
        const host = shellHost();
        const dev = { character: null, is_guest: false, username: "dev" };
        seedSession({ limits: LIMITS, user: dev });
        answerSessionWith({ ...dev, character: 1 });
        const start = await freshStartLobbyApp();
        const { fetchSession } = await import("@/app/session");
        start(host);
        expect(host.querySelector(".character-picker")).not.toBeNull();

        await fetchSession();

        expect(host.querySelector(".character-picker")).toBeNull();
        expect(canCreateTable(host)).toBe(true);
    });
});
