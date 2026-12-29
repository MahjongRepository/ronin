import { afterEach, describe, expect, it, vi } from "vitest";

import { startLobbyApp } from "@/app/start";
import { STANDARD_TABLE } from "@/table-settings";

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
    await import("@/__tests__/load-languages");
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

class SilentWebSocket extends EventTarget {
    close(): void {}
}

function answerRoomsOnce(): void {
    const rooms = [
        {
            name: "Jade Crane",
            num_ai_players: 3,
            player_count: 1,
            players: [{ is_bot: false, name: "alice" }],
            room_id: "room-1",
            table: STANDARD_TABLE,
        },
    ];
    let answered = false;
    vi.stubGlobal(
        "fetch",
        vi.fn((path: string) => {
            if (path !== "/api/lobby/rooms" || answered) {
                return new Promise<Response>(() => {});
            }
            answered = true;
            return Promise.resolve(
                Response.json({ lobby_ws_url: "ws://lobby", my_room: null, rooms }),
            );
        }),
    );
}

function showsLoadedRooms(host: HTMLElement): boolean {
    return host.textContent.includes("Jade Crane");
}

async function startLobbyHomeWithLoadedRooms(): Promise<HTMLElement> {
    const host = shellHost();
    seedSession({ limits: LIMITS, user: { character: 1, is_guest: false, username: "dev" } });
    answerRoomsOnce();
    vi.stubGlobal("WebSocket", SilentWebSocket);
    const start = await freshStartLobbyApp();
    start(host);
    await vi.waitFor(() => expect(showsLoadedRooms(host)).toBe(true));
    return host;
}

class RoomWebSocket extends EventTarget {
    static latest: RoomWebSocket | null = null;

    constructor() {
        super();
        RoomWebSocket.latest = this;
    }

    close(): void {}

    receive(message: Record<string, unknown>): void {
        this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }));
    }
}

function answerRoomConfig(): void {
    const config = {
        chat_max_length: 1000,
        room_name: "Jade Crane",
        table: { hints: true, live_delay_minutes: 5, timer: "5+20" },
        ws_url: "ws://room",
    };
    vi.stubGlobal(
        "fetch",
        vi.fn((path: string) =>
            path === "/api/lobby/rooms/room-1"
                ? Promise.resolve(Response.json(config))
                : new Promise<Response>(() => {}),
        ),
    );
}

async function startSeatedRoom(): Promise<RoomWebSocket> {
    const host = shellHost();
    history.replaceState(null, "", "/rooms/room-1");
    seedSession({ limits: LIMITS, user: { character: 1, is_guest: false, username: "dev" } });
    answerRoomConfig();
    RoomWebSocket.latest = null;
    vi.stubGlobal("WebSocket", RoomWebSocket);
    const start = await freshStartLobbyApp();
    start(host);
    const socket = await vi.waitFor(() => {
        if (RoomWebSocket.latest === null) {
            throw new Error("the room opened no socket");
        }
        return RoomWebSocket.latest;
    });
    socket.receive({
        can_start: false,
        is_owner: true,
        player_name: "dev",
        players: [{ is_bot: false, is_owner: true, name: "dev", ready: true }],
        type: "room_joined",
    });
    return socket;
}

function clickGamesInHeader(): void {
    document.querySelector<HTMLElement>('[data-lobby-nav] a[href="/games"]')?.click();
}

function answerLeaveQuestion(answer: "Leave table" | "Stay"): void {
    [...document.querySelectorAll<HTMLElement>('[role="alertdialog"] button')]
        .find((button) => button.textContent.trim() === answer)
        ?.click();
}

function openSettingsFromMenu(): void {
    document.querySelector<HTMLElement>('.lobby-account-panel a[href="/settings"]')?.click();
}

function openSettingsRecordingEntries(): { dialogEntry: unknown; pageEntry: unknown } {
    const replace = vi.spyOn(history, "replaceState");
    openSettingsFromMenu();
    return { dialogEntry: history.state, pageEntry: replace.mock.calls[0]?.[0] };
}

function closeSettingsByButton(): void {
    document.querySelector<HTMLElement>('dialog button[aria-label="Close"]')?.click();
}

function answerAnalysesWithTheAskedPair(): void {
    vi.stubGlobal(
        "fetch",
        vi.fn((path: string) => {
            if (!path.startsWith("/api/hand-analysis?")) {
                return new Promise<Response>(() => {});
            }
            const face = `${new URLSearchParams(path.split("?")[1]).get("q")?.slice(1) ?? ""}`;
            const complete = { discards: [], shanten: -1 };
            return Promise.resolve(
                Response.json({ all: complete, hand: [face, face], regular: complete }),
            );
        }),
    );
}

function analysedTiles(host: HTMLElement): (string | null)[] {
    return [...host.querySelectorAll(".analysis-hand svg[aria-label]")].map((tile) =>
        tile.getAttribute("aria-label"),
    );
}

function submitAnalysedHand(host: HTMLElement, notation: string): void {
    const input = host.querySelector<HTMLInputElement>(".analysis-form input");
    if (input !== null) {
        input.value = notation;
        input.dispatchEvent(new Event("input"));
    }
    host.querySelector(".analysis-form")?.dispatchEvent(new Event("submit", { cancelable: true }));
}

function popTo(state: unknown, path: string): void {
    history.replaceState(state, "", path);
    dispatchEvent(new PopStateEvent("popstate", { state }));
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

    it("opens settings from the account menu over the page, which stays mounted, and steps back when the button closes them", async () => {
        const host = await startLobbyHomeWithLoadedRooms();
        const back = vi.spyOn(history, "back").mockImplementation(() => {});

        openSettingsFromMenu();

        const dialog = document.querySelector("dialog");
        expect(dialog?.open).toBe(true);
        expect(dialog?.querySelector("#settings-panel")).not.toBeNull();
        expect(showsLoadedRooms(host)).toBe(true);
        expect(location.pathname).toBe("/");

        closeSettingsByButton();

        expect(document.querySelector("#settings-panel")).toBeNull();
        expect(showsLoadedRooms(host)).toBe(true);
        expect(back).toHaveBeenCalledOnce();
    });

    it("closes settings on Back and reopens them on Forward without remounting the page", async () => {
        const host = await startLobbyHomeWithLoadedRooms();
        const back = vi.spyOn(history, "back").mockImplementation(() => {});
        const { dialogEntry, pageEntry } = openSettingsRecordingEntries();

        popTo(pageEntry, "/");
        expect(document.querySelector("dialog")).toBeNull();
        expect(document.activeElement).not.toBe(host);
        popTo(dialogEntry, "/");
        expect(document.querySelector("dialog")?.open).toBe(true);

        expect(showsLoadedRooms(host)).toBe(true);
        expect(back).not.toHaveBeenCalled();
    });

    it("shows the earlier hand on Back from a hand analysed after settings were opened and closed over it", async () => {
        const host = shellHost();
        history.replaceState(null, "", "/tools/analysis?q=11z");
        seedSession({ limits: LIMITS, user: { character: 1, is_guest: false, username: "dev" } });
        answerAnalysesWithTheAskedPair();
        const start = await freshStartLobbyApp();
        start(host);
        await vi.waitFor(() => expect(analysedTiles(host)).toEqual(["east wind", "east wind"]));

        const { pageEntry } = openSettingsRecordingEntries();
        popTo(pageEntry, "/tools/analysis?q=11z");
        submitAnalysedHand(host, "22z");
        await vi.waitFor(() => expect(analysedTiles(host)).toEqual(["south wind", "south wind"]));
        popTo(pageEntry, "/tools/analysis?q=11z");

        await vi.waitFor(() => expect(analysedTiles(host)).toEqual(["east wind", "east wind"]));
    });

    it("dismisses settings on a route mount without stepping back, then resolves their old entry", async () => {
        const host = await startLobbyHomeWithLoadedRooms();
        const back = vi.spyOn(history, "back").mockImplementation(() => {});
        const { pageEntry } = openSettingsRecordingEntries();

        popTo(null, "/games");
        expect(document.querySelector("dialog")).toBeNull();
        expect(host.querySelector(".lobby-create-btn")).toBeNull();
        popTo(pageEntry, "/");

        expect(host.querySelector(".lobby-create-btn")).not.toBeNull();
        expect(back).not.toHaveBeenCalled();
    });

    it("moves focus to the page on a route change, but not on the first load", async () => {
        const host = await startLobbyHomeWithLoadedRooms();
        expect(document.activeElement).not.toBe(host);
        document.querySelector<HTMLElement>('[data-lobby-nav] a[href="/games"]')?.focus();

        popTo(null, "/games");

        expect(document.activeElement).toBe(host);
    });

    it("leaves focus on the username after a route change to an auth page", async () => {
        const host = shellHost();
        history.replaceState(null, "", "/login");
        seedSession({ limits: LIMITS, user: null });
        answerSessionWith(null);
        const start = await freshStartLobbyApp();
        start(host);

        popTo(null, "/register");

        await vi.waitFor(() => {
            expect(host.querySelector("#confirm_password")).not.toBeNull();
        });
        expect(document.activeElement).toBe(host.querySelector("#username"));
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

    it("asks a seated player before a header link leaves the table, and follows it only on Leave", async () => {
        await startSeatedRoom();
        const entries = history.length;

        clickGamesInHeader();
        expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
        answerLeaveQuestion("Stay");
        expect(document.querySelector("dialog")).toBeNull();
        expect(location.pathname).toBe("/rooms/room-1");

        clickGamesInHeader();
        expect(location.pathname).toBe("/rooms/room-1");
        answerLeaveQuestion("Leave table");

        expect(document.querySelector("dialog")).toBeNull();
        expect(location.pathname).toBe("/games");
        expect(history.length).toBe(entries);
    });

    it("asks a seated player before a footer link leaves the table for a server page", async () => {
        const replace = vi.spyOn(window.location, "replace").mockImplementation(() => {});
        await startSeatedRoom();

        document.querySelector<HTMLElement>('[data-lobby-footer] a[href="/man"]')?.click();
        expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
        expect(replace).not.toHaveBeenCalled();
        answerLeaveQuestion("Leave table");

        expect(replace).toHaveBeenCalledExactlyOnceWith(new URL("/man", location.href).href);
    });

    it("drops the leave question when the game starts", async () => {
        const replace = vi.spyOn(window.location, "replace").mockImplementation(() => {});
        const socket = await startSeatedRoom();
        clickGamesInHeader();
        expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();

        socket.receive({ game_id: "game-1", seat_version: 0, type: "game_starting" });

        expect(document.querySelector("dialog")).toBeNull();
        expect(replace).toHaveBeenCalledExactlyOnceWith("/play/game-1");
    });
});
