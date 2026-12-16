import { afterEach, describe, expect, it, vi } from "vitest";

import { type CurrentGame } from "@/current-games";
import { watchLobbyFeed } from "@/lobby/lobby-feed";
import { type LobbyRooms } from "@/lobby/state";
import { type BotCounts } from "@/room/state";

class FakeWebSocket extends EventTarget {
    static instances: FakeWebSocket[] = [];
    close = vi.fn();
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
        })),
        type: "rooms",
    };
}

interface Watching {
    readonly bots: BotCounts[];
    readonly playing: (boolean | null)[];
    readonly rooms: LobbyRooms[];
    readonly shown: string[][];
    readonly stop: () => void;
}

function startWatching(): Watching {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const shown: string[][] = [];
    const bots: BotCounts[] = [];
    const rooms: LobbyRooms[] = [];
    const playing: (boolean | null)[] = [];
    const stop = watchLobbyFeed("ws://test/ws/lobby", {
        showGames: (games: CurrentGame[], botsAvailable: BotCounts, plays: boolean | null) => {
            shown.push(games.map((game) => game.gameId));
            bots.push(botsAvailable);
            playing.push(plays);
        },
        showRooms: (listed) => rooms.push(listed),
    });
    return { bots, playing, rooms, shown, stop };
}

function openWithLists(ws: FakeWebSocket, ...lists: string[][]): void {
    ws.dispatchEvent(new Event("open"));
    for (const gameIds of lists) {
        ws.receive(gamesMessage(...gameIds));
    }
}

function loseConnection(ws: FakeWebSocket): FakeWebSocket {
    ws.dispatchEvent(new Event("close"));
    vi.advanceTimersByTime(60_000);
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
        const [first] = FakeWebSocket.instances;
        openWithLists(first, ["g1"], ["g1", "g2"]);

        const second = loseConnection(first);
        second.receive(gamesMessage("g2"));
        stop();
        loseConnection(second);

        expect(shown).toEqual([["g1"], ["g1", "g2"], ["g2"]]);
        expect([second.url, second.close.mock.calls]).toEqual(["ws://test/ws/lobby", [[1000]]]);
        expect(FakeWebSocket.instances).toHaveLength(2);
    });

    it("reads the idle bots per level and whether the user plays beside the games, a malformed count as none and a malformed playing as unknown", () => {
        const { bots, playing, stop } = startWatching();
        const [ws] = FakeWebSocket.instances;
        ws.dispatchEvent(new Event("open"));

        ws.receive({
            ...gamesMessage("g1"),
            bots_available: { hard: 4, medium: 3 },
            playing: true,
        });
        ws.receive({
            ...gamesMessage("g1"),
            bots_available: { hard: "4", medium: -1 },
            playing: "yes",
        });
        ws.receive(gamesMessage("g1"));
        stop();

        expect(bots).toEqual([
            { hard: 4, medium: 3 },
            { hard: 0, medium: 0 },
            { hard: 0, medium: 0 },
        ]);
        expect(playing).toEqual([true, null, null]);
    });

    it("replaces the rooms with each rooms message between games messages, an empty list included, and drops a malformed one", () => {
        const { rooms, shown, stop } = startWatching();
        const [ws] = FakeWebSocket.instances;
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
});
