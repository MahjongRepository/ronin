import { afterEach, describe, expect, it, vi } from "vitest";

import { type CurrentGame } from "@/current-games";
import { watchCurrentGames } from "@/lobby/games-feed";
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

function startWatching(): { bots: BotCounts[]; shown: string[][]; stop: () => void } {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const shown: string[][] = [];
    const bots: BotCounts[] = [];
    const stop = watchCurrentGames(
        "ws://test/ws/games",
        (games: CurrentGame[], botsAvailable: BotCounts) => {
            shown.push(games.map((game) => game.gameId));
            bots.push(botsAvailable);
        },
    );
    return { bots, shown, stop };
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

describe("watchCurrentGames", () => {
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
        expect([second.url, second.close.mock.calls]).toEqual(["ws://test/ws/games", [[1000]]]);
        expect(FakeWebSocket.instances).toHaveLength(2);
    });

    it("reads the idle bots per level beside the games, a missing or malformed count as none", () => {
        const { bots, stop } = startWatching();
        const [ws] = FakeWebSocket.instances;
        ws.dispatchEvent(new Event("open"));

        ws.receive({ ...gamesMessage("g1"), bots_available: { hard: 4, medium: 3 } });
        ws.receive({ ...gamesMessage("g1"), bots_available: { hard: "4", medium: -1 } });
        ws.receive(gamesMessage("g1"));
        stop();

        expect(bots).toEqual([
            { hard: 4, medium: 3 },
            { hard: 0, medium: 0 },
            { hard: 0, medium: 0 },
        ]);
    });
});
