import { afterEach, describe, expect, it, vi } from "vitest";

import { type CurrentGame } from "@/current-games";
import { CONNECT_TIMEOUT_MS } from "@/lobby-socket";
import { watchLobbyFeed } from "@/lobby/lobby-feed";
import { type LobbyRooms, type ModeBotCounts } from "@/lobby/state";
import { STOPPED_NAVIGATION_GRACE_MS } from "@/page-lifetime";
import { MAX_RECONNECT_ATTEMPTS } from "@/socket-session";
import { STANDARD_TABLE } from "@/table-settings";

class FakeWebSocket extends EventTarget {
    static instances: FakeWebSocket[] = [];
    close = vi.fn();
    send = vi.fn(() => this.receive({ type: "pong" }));
    readonly url: string;

    constructor(url: string) {
        super();
        this.url = url;
        FakeWebSocket.instances.push(this);
    }

    receive(message: Record<string, unknown>): void {
        this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }));
    }
}

function gamesMessage(...gameIds: string[]): Record<string, unknown> {
    return {
        games: gameIds.map((gameId) => ({
            game_id: gameId,
            players: ["A", "B", "C", "D"],
            started_at: 1_700_000_000,
        })),
        type: "games",
    };
}

function roomsMessage(myRoom: string | null, ...roomIds: string[]): Record<string, unknown> {
    return {
        my_room: myRoom,
        rooms: roomIds.map((roomId) => ({
            name: `Table ${roomId}`,
            num_ai_players: 3,
            player_count: 1,
            players: [{ is_bot: false, name: "alice" }],
            room_id: roomId,
            table: STANDARD_TABLE,
        })),
        type: "rooms",
    };
}

interface Watching {
    readonly bots: ModeBotCounts[];
    readonly maintenance: boolean[];
    readonly playing: (boolean | null)[];
    readonly rooms: LobbyRooms[];
    readonly retry: () => void;
    readonly shown: string[][];
    readonly stop: () => void;
    readonly unavailable: string[];
}

function startWatching(): Watching {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const shown: string[][] = [];
    const bots: ModeBotCounts[] = [];
    const rooms: LobbyRooms[] = [];
    const playing: (boolean | null)[] = [];
    const maintenance: boolean[] = [];
    const unavailable: string[] = [];
    const { retry, stop } = watchLobbyFeed("ws://test/ws/lobby", {
        onReconnected: () => {},
        showGames: (
            games: CurrentGame[],
            botsAvailable: ModeBotCounts,
            plays: boolean | null,
            inMaintenance: boolean,
        ) => {
            shown.push(games.map((game) => game.gameId));
            bots.push(botsAvailable);
            playing.push(plays);
            maintenance.push(inMaintenance);
        },
        showOnline: () => {},
        showRankedWaiting: () => {},
        showRooms: (listed) => rooms.push(listed),
        showUnavailable: (lists) => unavailable.push(lists),
    });
    return { bots, maintenance, playing, retry, rooms, shown, stop, unavailable };
}

function firstSocket(): FakeWebSocket {
    const ws = FakeWebSocket.instances[0];
    if (ws === undefined) {
        throw new Error("no socket was opened");
    }
    return ws;
}

function loseConnection(ws: FakeWebSocket): FakeWebSocket {
    ws.dispatchEvent(new Event("close"));
    vi.advanceTimersByTime(CONNECT_TIMEOUT_MS);
    return FakeWebSocket.instances.at(-1) ?? ws;
}

describe("watchLobbyFeed", () => {
    afterEach(() => {
        FakeWebSocket.instances = [];
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it("shows every list the socket pushes, reconnects after a lost connection and stops once unwatched", () => {
        const { shown, stop } = startWatching();
        const first = firstSocket();
        first.dispatchEvent(new Event("open"));
        first.receive(gamesMessage("g1"));
        first.receive(gamesMessage("g1", "g2"));

        const second = loseConnection(first);
        second.receive(gamesMessage("g2"));
        stop();
        loseConnection(second);

        expect(shown).toEqual([["g1"], ["g1", "g2"], ["g2"]]);
        expect(second.url).toMatch(/^ws:\/\/test\/ws\/lobby\?/);
        expect(second.close).toHaveBeenCalledExactlyOnceWith(1000);
        expect(FakeWebSocket.instances).toHaveLength(2);
    });

    it("reads the idle bots per mode and level, without limit for a level the server runs, whether the user plays and whether maintenance is on beside the games, a malformed count as none, a malformed playing as unknown and a malformed flag as off", () => {
        const { bots, maintenance, playing, stop } = startWatching();
        const ws = firstSocket();
        ws.dispatchEvent(new Event("open"));

        ws.receive({
            ...gamesMessage("g1"),
            bots_available: { easy: 1, hard: 4, medium: 3 },
            maintenance_mode: true,
            playing: true,
            sanma_bots_available: { hard: 1, medium: 2 },
            server_bots: ["easy", "medium"],
        });
        ws.receive({
            ...gamesMessage("g1"),
            bots_available: { hard: "4", medium: -1 },
            maintenance_mode: "yes",
            playing: "yes",
        });
        ws.receive(gamesMessage("g1"));
        stop();

        const none = { easy: 0, hard: 0, medium: 0 };
        expect(bots).toEqual([
            {
                hanchan: { easy: Infinity, hard: 4, medium: Infinity },
                sanma_hanchan: { easy: Infinity, hard: 1, medium: Infinity },
            },
            { hanchan: none, sanma_hanchan: none },
            { hanchan: none, sanma_hanchan: none },
        ]);
        expect(playing).toEqual([true, null, null]);
        expect(maintenance).toEqual([true, false, false]);
    });

    it("replaces the rooms with each rooms message between games messages, an empty list included, and drops a malformed one", () => {
        const { rooms, shown, stop } = startWatching();
        const ws = firstSocket();
        vi.spyOn(console, "error").mockImplementation(() => undefined);

        ws.receive(roomsMessage("r1", "r1", "r2"));
        ws.receive(gamesMessage("g1"));
        ws.receive({ ...roomsMessage(null, "r3"), my_room: 7 });
        ws.receive(roomsMessage(null));
        stop();

        expect(
            rooms.map((listed) => [listed.myRoomId, listed.rooms.map((room) => room.roomId)]),
        ).toEqual([
            ["r1", ["r1", "r2"]],
            [null, []],
        ]);
        expect(shown).toEqual([["g1"]]);
    });

    it("reports the games unavailable while its reconnects fail, then every list once it gives up, and a retry after a stopped navigation shows the games and keeps its socket", () => {
        const { retry, shown, stop, unavailable } = startWatching();
        let ws = firstSocket();
        for (let failures = 0; failures < 2 * MAX_RECONNECT_ATTEMPTS; failures += 1) {
            ws.dispatchEvent(new Event("open"));
            ws = loseConnection(ws);
        }
        const unavailableBeforeRetry = [...unavailable];

        window.dispatchEvent(new Event("beforeunload"));
        window.dispatchEvent(new Event("focus"));
        retry();
        const retried = FakeWebSocket.instances.at(-1);
        retried?.receive(gamesMessage("g1"));
        vi.advanceTimersByTime(STOPPED_NAVIGATION_GRACE_MS);
        retried?.receive(gamesMessage("g2"));
        stop();

        expect(unavailableBeforeRetry).toEqual(["games", "all"]);
        expect(shown).toEqual([["g1"], ["g2"]]);
    });

    it("reports the feed unavailable when an open socket sends no games in time, and shows a late games message", () => {
        const { rooms, shown, stop, unavailable } = startWatching();
        const ws = firstSocket();
        ws.dispatchEvent(new Event("open"));
        ws.receive(roomsMessage(null, "r1"));

        vi.advanceTimersByTime(14_000);
        const unavailableBeforeDeadline = unavailable.length;
        vi.advanceTimersByTime(1000);
        const unavailableAtDeadline = unavailable.length;
        ws.receive(gamesMessage("g1"));
        vi.advanceTimersByTime(60_000);
        stop();

        expect([unavailableBeforeDeadline, unavailableAtDeadline]).toEqual([0, 1]);
        expect(rooms).toHaveLength(1);
        expect(shown).toEqual([["g1"]]);
        expect(unavailable).toEqual(["games"]);
    });
});
