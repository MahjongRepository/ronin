import { type CharacterId, DEFAULT_CHARACTER } from "@ronin/shared/characters";
import { type MountedView } from "@ronin/shared/router";
import { type Mock, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FakeWebSocket, settled } from "@/__tests__/test-helpers";
import { apiPost } from "@/api";
import { mountLobbyView } from "@/lobby";
import * as lobbyFeed from "@/lobby/lobby-feed";
import { type LobbyFeedWatch } from "@/lobby/lobby-feed";
import { BUSY_RETRY_MS, MAX_CHECK_DELAY_MS, UNANSWERED_RETRY_MS } from "@/lobby/release-reload";
import { type ModeBotCounts } from "@/lobby/state";
import { type LastTable, lastTableStore } from "@/room/last-table";
import { GAME_REOPEN_OFFER_MS } from "@/session";
import { RECONNECT_FIRST_DELAY_MS } from "@/socket-session";
import { TOURNAMENT_TABLE } from "@/table-settings";

type ShowGames = (games: [], bots: ModeBotCounts, playing?: boolean) => void;

let showGames: ShowGames | null = null;

vi.mock("@/lobby/lobby-feed", () => ({
    watchLobbyFeed: (_url: string, feed: { showGames: ShowGames }): LobbyFeedWatch => {
        showGames = feed.showGames;
        return { retry: () => {}, stop: () => {} };
    },
}));

const BOTS_AVAILABLE: ModeBotCounts = {
    hanchan: { easy: 0, hard: 0, medium: 3 },
    sanma_hanchan: { easy: 0, hard: 0, medium: 2 },
};

const HANDOFF = {
    game_client_url: "/play",
    game_id: "game-1",
    game_ticket: "ticket-1",
    seat_version: 0,
    ws_url: "ws://game/ws/game-1",
};

let mounted: MountedView | null = null;
let nav = document.createElement("nav");
let host = document.createElement("main");
let settleStart: ((response: Response) => void) | null = null;

function answerStart(status: number, body: unknown): void {
    settleStart?.(Response.json(body, { status }));
}

function tile(): HTMLButtonElement | null {
    return host.querySelector<HTMLButtonElement>('.lobby-bots-btn[data-level="medium"]');
}

const LAST_TABLE: LastTable = {
    bots: { easy: 1, medium: 2 },
    table: {
        ...TOURNAMENT_TABLE,
        hints: false,
        length: "tonpusen",
        live_delay_minutes: 0,
        timer: "3+5",
    },
};

function listedRoom(roomId: string): Record<string, unknown> {
    return {
        name: "Quiet Pond",
        num_ai_players: 0,
        player_count: 0,
        players: [],
        room_id: roomId,
        table: LAST_TABLE.table,
    };
}

function rankedMode(seats: number): Record<string, unknown> {
    return {
        games: [],
        progress: { needed: 400, points: 250, rank: "1d" },
        seats,
    };
}

function countRankedRequests(): number {
    return vi.mocked(fetch).mock.calls.filter(([path]) => path === "/api/lobby/ranked").length;
}

function pageOf(script: string): string {
    return `<script type="module" src="${script}"></script>`;
}

function sendLists(roomId: string): void {
    FakeWebSocket.latest?.receive({ my_room: null, rooms: [listedRoom(roomId)], type: "rooms" });
    FakeWebSocket.latest?.receive({ games: [], type: "games" });
}

function mountLobby(character: CharacterId | null = DEFAULT_CHARACTER, seeded = true): MountedView {
    return mountLobbyView(host, new URL("http://lobby/"), {
        navigate: vi.fn(),
        seededSession: seeded ? { user: { character, isGuest: false, username: "dev" } } : null,
    });
}

function newer(): Response {
    return new Response(pageOf("/lobby-new.js"));
}

function newerLate(): Promise<Response> {
    return new Promise((resolve) => {
        setTimeout(() => resolve(newer()), MAX_CHECK_DELAY_MS);
    });
}

function same(): Response {
    return new Response(pageOf("/lobby-old.js"));
}

async function openOldLobby(
    answers: (() => Response | Promise<Response>)[],
    seeded = true,
): Promise<Mock> {
    const actual = await vi.importActual<typeof lobbyFeed>("@/lobby/lobby-feed");
    vi.spyOn(lobbyFeed, "watchLobbyFeed").mockImplementation(actual.watchLobbyFeed);
    const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});
    const answerLobby = vi.mocked(fetch).getMockImplementation();
    vi.mocked(fetch).mockImplementation(async (path, init) =>
        path === location.href
            ? (answers.shift()?.() ?? Response.error())
            : (answerLobby?.(path, init) ?? Response.error()),
    );
    vi.stubGlobal("WebSocket", FakeWebSocket);
    document.head.innerHTML = pageOf("/lobby-old.js");
    mounted?.unmount();
    vi.useFakeTimers();
    mounted = mountLobby(DEFAULT_CHARACTER, seeded);
    await vi.advanceTimersByTimeAsync(0);
    return reload;
}

async function reconnect(): Promise<void> {
    FakeWebSocket.latest?.dispatchEvent(new Event("close"));
    await vi.advanceTimersByTimeAsync(RECONNECT_FIRST_DELAY_MS);
    FakeWebSocket.latest?.dispatchEvent(new Event("open"));
}

async function openLobbyWithBots(): Promise<void> {
    mounted = mountLobby();
    await vi.waitFor(() => expect(showGames).not.toBeNull());
    showGames?.([], BOTS_AVAILABLE);
}

beforeEach(async () => {
    lastTableStore.save(LAST_TABLE);
    vi.stubGlobal(
        "fetch",
        vi.fn(async (path: string, init?: RequestInit) => {
            if (path === "/api/lobby/rooms") {
                return Response.json({ lobby_ws_url: "ws://lobby", my_room: null, rooms: [] });
            }
            if (path === "/api/lobby/ranked") {
                return new Promise<Response>(() => {});
            }
            return new Promise<Response>((resolve, reject) => {
                settleStart = resolve;
                init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
            });
        }),
    );
    nav = document.createElement("nav");
    host = document.createElement("main");
    document.body.append(nav, host);
    await openLobbyWithBots();
});

afterEach(async () => {
    mounted?.unmount();
    mounted = null;
    answerStart(409, {});
    vi.useRealTimers();
    await settled();
    showGames = null;
    FakeWebSocket.latest = null;
    settleStart = null;
    document.body.replaceChildren();
    localStorage.clear();
    sessionStorage.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("the bot shortcut", () => {
    it("covers the page with the game loader from the click until it leaves for the game, and shows the lobby again on Back", async () => {
        const assign = vi.spyOn(window.location, "assign").mockImplementation(() => {});

        tile()?.click();
        const shownAtOnce = [
            host.querySelector("#page-loader") !== null,
            tile() === null,
            nav.inert,
        ];
        vi.useFakeTimers();
        answerStart(201, HANDOFF);
        await vi.advanceTimersByTimeAsync(GAME_REOPEN_OFFER_MS);

        expect(shownAtOnce).toEqual([true, true, true]);
        expect(assign).toHaveBeenCalledExactlyOnceWith("/play/game-1");
        expect(JSON.parse(sessionStorage.getItem("game_session:game-1") ?? "null")).toMatchObject({
            gameTicket: "ticket-1",
            wsUrl: "ws://game/ws/game-1",
        });
        host.querySelector<HTMLButtonElement>(".game-reopen-btn")?.click();
        expect(assign).toHaveBeenCalledTimes(2);

        window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
        expect(host.querySelector("#page-loader")).toBeNull();
        expect(tile()).not.toBeNull();
        expect(nav.inert).toBe(false);
    });

    it("asks for bots of the pressed tab's mode, which is still shown when the page is opened again", async () => {
        host.querySelector<HTMLButtonElement>('.mode-switch [aria-pressed="false"]')?.click();
        mounted?.unmount();
        showGames = null;
        host = document.createElement("main");
        document.body.append(host);
        await openLobbyWithBots();

        tile()?.click();

        const request = vi.mocked(fetch).mock.lastCall?.[1];
        expect(JSON.parse(String(request?.body))).toEqual({ level: "medium", mode: "sanma" });
    });

    it.each([
        {
            heading: "4 players",
            last: { ...LAST_TABLE, bots: { easy: 2, hard: 1 } },
            mix: "1 Hard",
        },
        {
            heading: "3 players",
            last: { ...LAST_TABLE, bots: { easy: 1, medium: 1 }, mode: "sanma" },
            mix: "1 Medium",
        },
    ])(
        "starts the last table another tab remembers again with its $heading, settings and bots",
        ({ heading, last, mix }) => {
            localStorage.setItem("ronin.v2.last-table", JSON.stringify(last));
            window.dispatchEvent(new Event("storage"));
            expect(host.querySelector(".last-table-title")?.textContent).toContain(heading);
            expect(host.querySelector(".last-table-mix")?.textContent).toContain(mix);

            host.querySelector<HTMLButtonElement>(".last-table-btn")?.click();

            expect(host.querySelector("#page-loader")).not.toBeNull();
            expect(fetch).toHaveBeenLastCalledWith("/api/lobby/bot-games", expect.anything());
            const request = vi.mocked(fetch).mock.lastCall?.[1];
            expect(JSON.parse(String(request?.body))).toEqual(last);
        },
    );

    it("removes the last table for good, and takes the focus to the custom table", () => {
        host.querySelector<HTMLButtonElement>(".last-table-remove")?.click();

        expect(host.querySelector(".last-table")).toBeNull();
        expect(lastTableStore.load()).toBeNull();
        expect(document.activeElement).toBe(host.querySelector(".lobby-create-btn"));
    });

    it("gives the lobby back when the start is never answered", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const deadline = new AbortController();
        vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);

        tile()?.click();
        deadline.abort();
        await vi.waitFor(() => expect(host.querySelector("[role='alert']")).not.toBeNull());

        expect(host.querySelector("#page-loader")).toBeNull();
        expect(nav.inert).toBe(false);
    });

    it("does not leave for a game whose answer comes after the page was restored without its loader", async () => {
        const assign = vi.spyOn(window.location, "assign").mockImplementation(() => {});

        tile()?.click();
        window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
        vi.useFakeTimers();
        answerStart(201, HANDOFF);
        await vi.advanceTimersByTimeAsync(GAME_REOPEN_OFFER_MS);

        expect(assign).not.toHaveBeenCalled();
        expect(host.querySelector("#page-loader")).toBeNull();
    });

    it("takes the loader down and says why when the start is refused, and can be tried again", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});

        tile()?.click();
        answerStart(409, { error: "already_in_room" });
        await vi.waitFor(() => expect(host.querySelector("[role='alert']")).not.toBeNull());

        expect(host.querySelector("[role='alert']")?.textContent).toContain("already seated");
        expect(host.querySelector("#page-loader")).toBeNull();
        expect(nav.inert).toBe(false);
        expect(tile()?.disabled).toBe(false);
    });
});

describe("the lobby feed", () => {
    it("takes its stale lists down for one Try again once it gives up, which brings the new lists", async () => {
        const actual = await vi.importActual<typeof lobbyFeed>("@/lobby/lobby-feed");
        vi.spyOn(lobbyFeed, "watchLobbyFeed").mockImplementation(actual.watchLobbyFeed);
        vi.stubGlobal("WebSocket", FakeWebSocket);
        mounted?.unmount();
        vi.useFakeTimers();
        mounted = mountLobby();
        await vi.advanceTimersByTimeAsync(0);
        sendLists("room-1");
        expect(host.querySelector('a[href="/rooms/room-1"]')).not.toBeNull();

        for (let lost = 0; lost < 30; lost += 1) {
            FakeWebSocket.latest?.dispatchEvent(new Event("close"));
            vi.advanceTimersByTime(15_000);
        }
        const retries = host.querySelectorAll<HTMLButtonElement>("[role='alert'] button");
        expect(retries).toHaveLength(1);
        expect(host.querySelector('a[href="/rooms/room-1"]')).toBeNull();

        retries[0]?.click();
        sendLists("room-2");

        expect(host.querySelector("[role='alert']")).toBeNull();
        expect(host.querySelector('a[href="/rooms/room-2"]')).not.toBeNull();
    });
});

describe("a deploy under an open lobby", () => {
    afterEach(() => {
        document.head.replaceChildren();
    });

    it("does not reload on its first connect, nor when the same release comes back", async () => {
        const reload = await openOldLobby([same]);
        FakeWebSocket.latest?.dispatchEvent(new Event("open"));
        await vi.advanceTimersByTimeAsync(MAX_CHECK_DELAY_MS);
        expect(fetch).not.toHaveBeenCalledWith(location.href, expect.anything());

        await reconnect();
        await vi.advanceTimersByTimeAsync(MAX_CHECK_DELAY_MS + UNANSWERED_RETRY_MS);

        expect(reload).not.toHaveBeenCalled();
    });

    it("reloads once for a newer release, also when its first connect failed and the first answer is an error", async () => {
        const reload = await openOldLobby([() => new Response("", { status: 502 }), newer]);

        await reconnect();
        await vi.advanceTimersByTimeAsync(MAX_CHECK_DELAY_MS);
        expect(reload).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(UNANSWERED_RETRY_MS);

        expect(reload).toHaveBeenCalledOnce();
    });

    it("reloads when opened from a page that saw the deploy", async () => {
        const reload = await openOldLobby([newer], false);

        await vi.advanceTimersByTimeAsync(MAX_CHECK_DELAY_MS);

        expect(reload).toHaveBeenCalledOnce();
    });

    it("waits for an open dialog and for an unanswered POST, then reloads without any feed message", async () => {
        const reload = await openOldLobby([newer]);
        const dialog = document.createElement("dialog");
        dialog.setAttribute("open", "");
        document.body.append(dialog);
        await reconnect();
        await vi.advanceTimersByTimeAsync(MAX_CHECK_DELAY_MS);
        const saved = apiPost("/api/lobby/character", {});
        dialog.remove();
        await vi.advanceTimersByTimeAsync(BUSY_RETRY_MS);
        expect(reload).not.toHaveBeenCalled();

        answerStart(200, {});
        await saved;
        await vi.advanceTimersByTimeAsync(BUSY_RETRY_MS);

        expect(reload).toHaveBeenCalledOnce();
    });

    it("never reloads over a navigation that has begun", async () => {
        const reload = await openOldLobby([newerLate, newer]);
        await reconnect();
        await vi.advanceTimersByTimeAsync(MAX_CHECK_DELAY_MS);
        expect(fetch).toHaveBeenLastCalledWith(location.href, expect.anything());

        window.dispatchEvent(new Event("beforeunload"));
        await vi.advanceTimersByTimeAsync(MAX_CHECK_DELAY_MS + UNANSWERED_RETRY_MS);

        expect(reload).not.toHaveBeenCalled();
    });
});

describe("Return to game", () => {
    it("loads the ranks again when the game turns out to be over", async () => {
        showGames?.([], BOTS_AVAILABLE, true);
        const before = countRankedRequests();

        host.querySelector<HTMLButtonElement>(".lobby-return-btn")?.click();
        answerStart(404, { error: "not_playing" });

        await vi.waitFor(() => expect(host.querySelector(".lobby-return-btn")).toBeNull());
        expect(countRankedRequests()).toBe(before + 1);
    });
});

describe("a lobby whose connection came back", () => {
    it("loads the ranks again, and keeps the ones it shows when that fails", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const answerLobby = vi.mocked(fetch).getMockImplementation();
        let points: number | null = 250;
        vi.mocked(fetch).mockImplementation(async (path, init) => {
            if (path !== "/api/lobby/ranked") {
                return answerLobby?.(path, init) ?? Response.error();
            }
            const mode = { ...rankedMode(4), progress: { needed: 400, points, rank: "1d" } };
            return points === null
                ? Response.error()
                : Response.json({ is_guest: false, modes: [mode, rankedMode(3)] });
        });
        await openOldLobby([same]);
        FakeWebSocket.latest?.dispatchEvent(new Event("open"));
        await vi.advanceTimersByTimeAsync(0);
        expect(host.querySelector(".lobby-ranked")?.textContent).toContain("250");

        points = 350;
        await reconnect();
        await vi.advanceTimersByTimeAsync(0);
        expect(host.querySelector(".lobby-ranked")?.textContent).toContain("350");

        points = null;
        await reconnect();
        await vi.advanceTimersByTimeAsync(0);
        expect(host.querySelector(".lobby-ranked")?.textContent).toContain("350");
    });
});

describe("the tables request", () => {
    it("offers one Try again when it fails, which shows the tables and attaches one feed", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const attachFeed = vi.spyOn(lobbyFeed, "watchLobbyFeed");
        mounted?.unmount();
        vi.mocked(fetch)
            .mockRejectedValueOnce(new TypeError("offline"))
            .mockRejectedValueOnce(new TypeError("offline"))
            .mockRejectedValueOnce(new TypeError("offline"))
            .mockResolvedValueOnce(
                Response.json({
                    lobby_ws_url: "ws://lobby",
                    my_room: null,
                    rooms: [listedRoom("room-1")],
                }),
            )
            .mockResolvedValueOnce(
                Response.json({ is_guest: false, modes: [rankedMode(4), rankedMode(3)] }),
            );
        mounted = mountLobby();

        await vi.waitFor(() => expect(host.querySelector("[role='alert']")).not.toBeNull());
        const retries = host.querySelectorAll<HTMLButtonElement>("[role='alert'] button");
        expect(retries).toHaveLength(1);
        expect(tile()).not.toBeNull();
        expect(attachFeed).not.toHaveBeenCalled();

        retries[0]?.click();
        await vi.waitFor(() => expect(attachFeed).toHaveBeenCalledOnce());

        expect(host.querySelector('a[href="/rooms/room-1"]')).not.toBeNull();
        const retriesOfRanks = host.querySelectorAll<HTMLButtonElement>("[role='alert'] button");
        expect(retriesOfRanks).toHaveLength(1);
        expect(host.querySelector('.lobby-ranked[aria-busy="false"]')).toBeNull();

        retriesOfRanks[0]?.click();
        await vi.waitFor(() =>
            expect(host.querySelectorAll('.lobby-ranked[aria-busy="false"]')).toHaveLength(1),
        );

        expect(host.querySelector("[role='alert']")).toBeNull();
        expect(attachFeed).toHaveBeenCalledOnce();
    });
});

describe("the first character pick", () => {
    it("is saved to the account and opens the lobby", async () => {
        mounted?.unmount();
        mounted = mountLobby(null);
        expect(tile()).toBeNull();
        vi.mocked(fetch).mockResolvedValueOnce(Response.json({ character: 2 }));

        host.querySelector<HTMLButtonElement>('[data-character="2"]')?.click();
        await settled();

        expect(fetch).toHaveBeenLastCalledWith("/api/lobby/character", expect.anything());
        const request = vi.mocked(fetch).mock.lastCall?.[1];
        expect(JSON.parse(String(request?.body))).toEqual({ character: 2 });
        expect(host.querySelector(".character-prompt")).toBeNull();
        expect(tile()).not.toBeNull();
    });
});
