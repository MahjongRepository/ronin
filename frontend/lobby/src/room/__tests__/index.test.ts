import { switchLocale } from "@ronin/shared/locale-switch";
import { type MountedView } from "@ronin/shared/router";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { FOUR_PLAYER, SANMA } from "@/game-modes";
import { t } from "@/i18n";
import type * as LobbySocketModule from "@/lobby-socket";
import { type SocketStatus } from "@/lobby-socket";
import type * as PageLifetimeModule from "@/page-lifetime";
import { type PageLifetime } from "@/page-lifetime";
import { handOverCreatedRoom } from "@/room/created-room";
import { JOIN_RETRY_DELAY_MS } from "@/room/handlers";
import { handOverJoinedMode } from "@/room/joined-mode";
import { GAME_REOPEN_OFFER_MS } from "@/session";
import { MAX_RECONNECT_ATTEMPTS } from "@/socket-session";
import { STANDARD_TABLE } from "@/table-settings";

let capturedMessageHandler: ((message: Record<string, unknown>) => void) | null = null;
let capturedStatusHandler: ((status: SocketStatus) => void) | null = null;
let capturedLifetime: PageLifetime | null = null;

const mockConnect = vi.fn();
const mockDisconnect = vi.fn();
const mockSocketCreated = vi.fn();

vi.mock("@/lobby-socket", async (importOriginal) => ({
    ...(await importOriginal<typeof LobbySocketModule>()),
    LobbySocket: class MockLobbySocket {
        constructor(
            onMessage: (message: Record<string, unknown>) => void,
            onStatusChange: (status: SocketStatus) => void,
        ) {
            capturedMessageHandler = onMessage;
            capturedStatusHandler = onStatusChange;
            mockSocketCreated();
        }

        connect = mockConnect;
        disconnect = mockDisconnect;
        send = vi.fn();
    },
}));

vi.mock("@/page-lifetime", async (importOriginal) => {
    const actual = await importOriginal<typeof PageLifetimeModule>();
    return {
        ...actual,
        bindToPageLifetime: (lifetime: PageLifetime) => {
            capturedLifetime = lifetime;
            return actual.bindToPageLifetime(lifetime);
        },
    };
});

const { mountRoomView } = await import("@/room");

const WS_URL = "ws://lobby/ws/rooms/room-1";
const ROOM_CONFIG = {
    chat_max_length: 1000,
    room_name: "Jade Crane",
    table: STANDARD_TABLE,
    ws_url: WS_URL,
};

const navigate = vi.fn();
let mounted: MountedView | null = null;

function answerRoomConfig(status: number, body: unknown): void {
    vi.stubGlobal(
        "fetch",
        vi.fn(async () => Response.json(body, { status })),
    );
}

function mountRoom(): HTMLElement {
    const host = document.createElement("main");
    document.body.append(host);
    mounted = mountRoomView(host, "room-1", { navigate });
    return host;
}

async function openRoom(body: unknown = ROOM_CONFIG): Promise<HTMLElement> {
    answerRoomConfig(200, body);
    const host = mountRoom();
    await vi.waitFor(() =>
        expect(
            mockSocketCreated.mock.calls.length + host.querySelectorAll(".lobby-alert").length,
        ).toBe(1),
    );
    return host;
}

function receive(message: Record<string, unknown>): void {
    capturedMessageHandler?.(message);
}

function joinAsHost(): void {
    receive({
        can_start: false,
        is_owner: true,
        player_name: "dev",
        players: [{ is_bot: false, is_owner: true, name: "dev", ready: true }],
        type: "room_joined",
    });
}

function stubPendingClipboardWrite(): () => void {
    const writes: (() => void)[] = [];
    vi.stubGlobal("navigator", {
        clipboard: {
            writeText: async () =>
                new Promise<void>((resolve) => {
                    writes.push(resolve);
                }),
        },
    });
    return () => {
        for (const finish of writes) {
            finish();
        }
    };
}

function refuseWhileTheGameStarts(): void {
    receive({ message: "room_transitioning", type: "error" });
    capturedStatusHandler?.("disconnected");
}

function actionHint(container: HTMLElement): string | null | undefined {
    return container.querySelector("#room-action-hint")?.textContent;
}

function chatInput(container: HTMLElement): HTMLInputElement {
    const input = container.querySelector("#chat-input");
    if (!(input instanceof HTMLInputElement)) {
        throw new Error("chat input not rendered");
    }
    return input;
}

function alertText(container: HTMLElement): string {
    return container.querySelector(".lobby-alert")?.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

function readRoom(container: HTMLElement): Record<string, unknown> {
    return {
        actionHint: actionHint(container),
        chat: [...container.querySelectorAll(".room-chat-text")].map((line) => line.textContent),
        seats: [...container.querySelectorAll(".room-player-item")].map((seat) => [
            seat.querySelector(".room-player-name")?.textContent,
            seat.querySelector(".room-player-status")?.getAttribute("aria-label"),
        ]),
        start: container.querySelector(".room-start-btn")?.textContent?.trim(),
        title: document.title,
    };
}

beforeEach(() => {
    mockConnect.mockClear();
    mockDisconnect.mockClear();
    mockSocketCreated.mockClear();
    navigate.mockClear();
    vi.useFakeTimers();
});

afterEach(() => {
    mounted?.unmount();
    mounted = null;
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    sessionStorage.clear();
    document.body.replaceChildren();
    document.documentElement.lang = "";
    document.cookie = "lang=; Path=/; Max-Age=0";
});

describe("mountRoomView", () => {
    test("shows a reload alert instead of a blank page when the room config is invalid", async () => {
        const host = await openRoom({ room_name: "Jade Crane", ws_url: WS_URL });

        expect(alertText(host)).toContain(t("room.error.page_setup_failed"));
        expect(host.querySelector(".lobby-alert a")?.textContent).toBe(t("common.reload"));
        expect(mockSocketCreated).not.toHaveBeenCalled();
    });

    test.each([
        { gameUrl: "/play/game-1", navigated: [], replaced: [["/play/game-1"]] },
        {
            gameUrl: null,
            navigated: [["/?notice=table_gone", { replace: true }]],
            replaced: [],
        },
    ])(
        "leaves a room that is gone for its game page or else the lobby notice (game_url $gameUrl)",
        async ({ gameUrl, navigated, replaced }) => {
            const replace = vi.spyOn(window.location, "replace").mockImplementation(() => {});
            answerRoomConfig(404, { error: "room_not_found", game_url: gameUrl });

            mountRoom();
            await vi.waitFor(() =>
                expect(replace.mock.calls.length + navigate.mock.calls.length).toBe(1),
            );

            expect(replace.mock.calls).toEqual(replaced);
            expect(navigate.mock.calls).toEqual(navigated);
            expect(mockSocketCreated).not.toHaveBeenCalled();
        },
    );

    test("opens no socket when unmounted before the room config arrives", async () => {
        answerRoomConfig(200, ROOM_CONFIG);
        const host = mountRoom();

        mounted?.unmount();
        await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
        await vi.advanceTimersByTimeAsync(0);

        expect(mockSocketCreated).not.toHaveBeenCalled();
        expect(host.querySelector(".room h2")?.textContent?.trim()).toBe("");
    });

    test("loads a table joined from the list with the seats of its mode", () => {
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => new Promise(() => {})),
        );
        handOverJoinedMode("room-1", SANMA);
        expect(readRoom(mountRoom()).seats).toHaveLength(SANMA.seatCount);
    });

    test("opens a table the lobby just created at once with its name and the user's seat, then shows the seats the server confirms", () => {
        vi.stubGlobal("fetch", vi.fn());
        handOverCreatedRoom("room-1", {
            config: {
                chatMaxLength: 1000,
                mode: FOUR_PLAYER,
                roomName: "Jade Crane",
                table: STANDARD_TABLE,
                wsUrl: WS_URL,
            },
            preview: { playerName: "dev", unlimitedLevels: [] },
        });
        const host = mountRoom();
        const firstPaint = readRoom(host);

        capturedStatusHandler?.("connected");
        receive({
            can_start: false,
            is_owner: false,
            player_name: "dev",
            players: [
                { is_bot: false, is_owner: true, name: "rival", ready: true },
                { is_bot: false, is_owner: false, name: "dev", ready: false },
            ],
            type: "room_joined",
        });

        expect(fetch).not.toHaveBeenCalled();
        expect(mockConnect).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(WS_URL));
        expect(firstPaint).toMatchObject({
            actionHint: t("room.hint.connecting"),
            chat: [],
            seats: [
                ["dev", null],
                [undefined, t("room.seat.open")],
                [undefined, t("room.seat.open")],
                [undefined, t("room.seat.open")],
            ],
            title: t("page.title.with_page", { page: "Jade Crane" }),
        });
        expect(readRoom(host).seats).toEqual([
            ["rival", t("room.seat.host")],
            ["dev", t("room.seat.not_ready")],
        ]);
    });

    test("closes the socket on unmount and a later online event does not reconnect", async () => {
        await openRoom();
        capturedStatusHandler?.("connected");
        joinAsHost();

        mounted?.unmount();
        window.dispatchEvent(new Event("online"));
        vi.runOnlyPendingTimers();

        expect(mockDisconnect).toHaveBeenCalledTimes(1);
        expect(mockConnect).toHaveBeenCalledTimes(1);
    });

    test("leaves the next page untouched when an invite copy settles after unmount", async () => {
        const finishWrite = stubPendingClipboardWrite();
        const host = await openRoom();
        capturedStatusHandler?.("connected");
        joinAsHost();
        host.querySelector<HTMLButtonElement>(".room-share-btn")?.click();

        mounted?.unmount();
        host.replaceChildren("next page");
        document.title = "Next";
        finishWrite();
        await vi.advanceTimersByTimeAsync(0);

        expect(host.textContent).toBe("next page");
        expect(document.title).toBe("Next");
        expect(vi.getTimerCount()).toBe(0);
    });

    test("keeps a chat draft through a reconnect, but not into the next room opened in its place", async () => {
        const host = await openRoom();
        capturedStatusHandler?.("connected");
        joinAsHost();
        const draft = chatInput(host);
        draft.value = "half a thought";

        capturedStatusHandler?.("disconnected");
        vi.runOnlyPendingTimers();
        capturedStatusHandler?.("connected");
        joinAsHost();
        expect(chatInput(host).value).toBe("half a thought");

        mounted?.unmount();
        mounted = mountRoomView(host, "room-2", { navigate });
        await vi.waitFor(() => expect(mockSocketCreated).toHaveBeenCalledTimes(2));
        joinAsHost();
        expect(chatInput(host).value).toBe("");
    });

    test("says it is reconnecting from the drop until the seat is back, not just the socket", async () => {
        const host = await openRoom();
        capturedStatusHandler?.("connected");
        joinAsHost();
        expect(actionHint(host)).toBe("");

        capturedStatusHandler?.("disconnected");
        expect(actionHint(host)).toBe(t("room.hint.reconnecting"));

        vi.runOnlyPendingTimers();
        capturedStatusHandler?.("connected");
        expect(actionHint(host)).toBe(t("room.hint.reconnecting"));

        joinAsHost();
        expect(actionHint(host)).toBe("");
    });

    test("connects again after the backoff when the first connection fails, and takes the seat as a first join", async () => {
        const host = await openRoom();

        capturedStatusHandler?.("error");
        vi.advanceTimersByTime(999);
        expect(mockConnect).toHaveBeenCalledTimes(1);
        expect(readRoom(host)).toMatchObject({ actionHint: t("room.hint.connecting"), chat: [] });
        vi.advanceTimersByTime(1);
        expect(mockConnect).toHaveBeenCalledTimes(2);
        capturedStatusHandler?.("connected");
        joinAsHost();

        expect(readRoom(host)).toMatchObject({ actionHint: "", chat: [t("room.chat.you_joined")] });
    });

    test("shows the lost connection with a reload once the reconnects of a retried join run out", async () => {
        const host = await openRoom();
        refuseWhileTheGameStarts();
        expect(host.querySelector(".lobby-alert")).toBeNull();

        vi.advanceTimersByTime(JOIN_RETRY_DELAY_MS);
        expect(mockConnect).toHaveBeenCalledTimes(2);
        for (let attempt = 0; attempt < MAX_RECONNECT_ATTEMPTS; attempt += 1) {
            capturedStatusHandler?.("error");
            vi.runOnlyPendingTimers();
        }
        expect(host.querySelector(".lobby-alert")).toBeNull();
        capturedStatusHandler?.("error");

        expect(alertText(host)).toContain(t("room.connection_lost"));
    });

    test.each([
        ["after taking a seat", joinAsHost],
        ["as the join's first and only message", () => {}],
    ])(
        "hands the game session to the game client %s, offers to open it again while the page stays, and never rejoins the room",
        async (_when, before) => {
            const replace = vi.spyOn(window.location, "replace").mockImplementation(() => {});
            const nav = document.createElement("nav");
            document.body.append(nav);
            const host = await openRoom();
            before();

            receive({
                game_client_url: "/play",
                game_id: "game-1",
                game_ticket: "ticket-1",
                seat_version: 2,
                type: "game_starting",
                ws_url: "ws://game/ws",
            });

            const storedSession = sessionStorage.getItem("game_session:game-1");
            expect(JSON.parse(storedSession ?? "null")).toEqual({
                claimId: expect.any(String),
                gameTicket: "ticket-1",
                seatVersion: 2,
                wsUrl: "ws://game/ws",
            });
            expect(replace).toHaveBeenCalledExactlyOnceWith("/play/game-1");
            expect(mockDisconnect).toHaveBeenCalledTimes(1);
            expect(host.querySelector(".room")).toBeNull();
            expect(host.querySelector("#page-loader")?.getAttribute("data-loading")).toBe(
                t("common.loading"),
            );
            expect(nav.inert).toBe(true);

            window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
            vi.advanceTimersByTime(GAME_REOPEN_OFFER_MS);
            const reopen = host.querySelector<HTMLButtonElement>(".game-reopen-btn");
            reopen?.click();

            expect(mockConnect).toHaveBeenCalledTimes(1);
            expect(replace.mock.calls).toEqual([["/play/game-1"], ["/play/game-1"]]);
            expect(sessionStorage.getItem("game_session:game-1")).toBe(storedSession);

            mounted?.unmount();
            mounted = null;
            reopen?.click();
            vi.runOnlyPendingTimers();

            expect(replace).toHaveBeenCalledTimes(2);
            expect(nav.inert).toBe(false);
        },
    );

    test("stays on the page with a reload when the game start names no game", async () => {
        const replace = vi.spyOn(window.location, "replace").mockImplementation(() => {});
        const host = await openRoom();
        joinAsHost();

        receive({ game_ticket: "ticket-1", type: "game_starting", ws_url: "ws://game/ws" });

        expect(replace).not.toHaveBeenCalled();
        expect(alertText(host)).toContain(t("room.error.game_start_invalid"));
        expect(host.querySelector(".lobby-alert a")?.textContent).toBe(t("common.reload"));
    });
});

describe("mountRoomView across the back-forward cache", () => {
    test("closes the socket when the page is hidden and takes a seat again when the cache restores it", async () => {
        const host = await openRoom();
        joinAsHost();

        capturedLifetime?.release();
        expect(mockDisconnect).toHaveBeenCalledTimes(1);

        capturedLifetime?.restore("reopened");
        expect(mockConnect).toHaveBeenCalledTimes(2);
        expect(mockConnect).toHaveBeenLastCalledWith(expect.stringContaining(WS_URL));
        expect(actionHint(host)).toBe(t("room.hint.connecting"));
        expect(host.querySelector(".room-player-name")?.textContent).toBe(t("room.taking_seat"));
        expect(host.querySelector(".room-player-item.me, .room-chat-entry")).toBeNull();
    });

    test("drops a join retry pending when the page was hidden, so the restored seat is not taken twice", async () => {
        await openRoom();
        refuseWhileTheGameStarts();

        capturedLifetime?.release();
        capturedLifetime?.restore("reopened");
        joinAsHost();
        vi.advanceTimersByTime(JOIN_RETRY_DELAY_MS);

        expect(mockConnect).toHaveBeenCalledTimes(2);
    });

    test("keeps a page that another tab took over ended when the cache restores it", async () => {
        const host = await openRoom();
        joinAsHost();
        receive({ message: "replaced_by_new_connection", type: "error" });

        capturedLifetime?.release();
        capturedLifetime?.restore("reopened");

        expect(mockConnect).toHaveBeenCalledTimes(1);
        expect(alertText(host)).toContain(t("room.occupancy.replaced_by_new_connection"));
    });
});

describe("mountRoomView language switch", () => {
    test("re-renders the seated room in the new language, keeping the socket, the seats and the chat", async () => {
        document.documentElement.lang = "en";
        const host = await openRoom();
        capturedStatusHandler?.("connected");
        receive({
            can_start: true,
            is_owner: true,
            player_name: "dev",
            players: [
                { is_bot: false, is_owner: true, name: "dev", ready: true },
                { is_bot: false, is_owner: false, name: "guest", ready: true },
            ],
            type: "room_joined",
        });

        const joinedLineInEnglish = t("room.chat.you_joined");

        switchLocale("ru");
        mounted?.rerender();

        expect(document.documentElement.lang).toBe("ru");
        expect(readRoom(host)).toEqual({
            actionHint: "",
            chat: [joinedLineInEnglish],
            seats: [
                ["dev", t("room.seat.host")],
                ["guest", t("room.seat.ready")],
            ],
            start: t("room.start"),
            title: t("page.title.with_page", { page: "Jade Crane" }),
        });
        expect(mockSocketCreated).toHaveBeenCalledOnce();
        expect(mockConnect).toHaveBeenCalledOnce();
        expect(mockDisconnect).not.toHaveBeenCalled();
    });
});
