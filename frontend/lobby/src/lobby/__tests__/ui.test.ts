import { afterEach, describe, expect, it, vi } from "vitest";

import { type SessionUser } from "@/app/session";
import { type LobbyRooms, type LobbyState, createLobbyState } from "@/lobby/state";
import { renderLobby } from "@/lobby/ui";
import { lastTableStore } from "@/room/last-table";

const NO_ACTIONS = {
    createRoom: () => {},
    pickCharacter: () => {},
    playLastTable: () => {},
    playWithBots: () => {},
    reloadAccount: () => {},
    retryGames: () => {},
    returnToGame: () => {},
};

const ACCOUNT: SessionUser = { character: 1, isGuest: false, username: "dev" };

function lobbyStateOf(user: SessionUser): LobbyState {
    const state = createLobbyState(null);
    state.account = { kind: "loaded", user };
    return state;
}

const LISTED_ROOMS: LobbyRooms["rooms"] = [
    {
        name: "Jade Crane",
        numAiPlayers: 3,
        playerCount: 1,
        players: [
            { isBot: true, name: "ai-1" },
            { isBot: false, name: "dev" },
            { isBot: true, name: "ai-3" },
            { isBot: true, name: "ai-4" },
        ],
        roomId: "r1",
        table: { hints: false, live_delay_minutes: 0, timer: "300+0" },
    },
];

function renderListedFor(user: SessionUser): HTMLElement {
    const state = lobbyStateOf(user);
    state.rooms = { myRoomId: null, rooms: LISTED_ROOMS };
    const host = document.createElement("main");
    document.body.append(host);
    renderLobby(host, state, NO_ACTIONS);
    return host;
}

afterEach(() => {
    localStorage.clear();
    document.body.replaceChildren();
});

describe("renderLobby", () => {
    it("offers a playing user only the way back into their game, even over the table whose game it is", () => {
        const returnToGame = vi.fn();
        const state = lobbyStateOf(ACCOUNT);
        state.liveGame.playing = true;
        state.rooms = { myRoomId: "r1", rooms: LISTED_ROOMS };
        const host = document.createElement("main");
        document.body.append(host);
        renderLobby(host, state, { ...NO_ACTIONS, returnToGame });

        host.querySelector<HTMLButtonElement>(".lobby-return-btn")?.click();

        expect(returnToGame).toHaveBeenCalledOnce();
        expect(host.querySelector<HTMLButtonElement>(".lobby-create-btn")?.disabled).toBe(true);
        expect(host.querySelector(".lobby-bots-btn")).toBeNull();
        expect(host.querySelector(".lobby-room-row .lobby-join-btn")).toBeNull();
        expect(host.querySelector(".lobby-seated-hint")).toBeNull();
    });

    it("offers each bot level's shortcut with its idle count, only once three of that level are free", () => {
        const playWithBots = vi.fn();
        const state = lobbyStateOf(ACCOUNT);
        state.botsAvailable = { hard: 3, medium: 2 };
        const host = document.createElement("main");
        document.body.append(host);
        renderLobby(host, state, { ...NO_ACTIONS, playWithBots });

        const tiles = [...host.querySelectorAll<HTMLButtonElement>(".lobby-bots-btn")];
        for (const tile of tiles) {
            tile.click();
        }

        expect(
            tiles.map((tile) => [
                tile.querySelector(".lobby-action-hint")?.textContent,
                tile.disabled,
            ]),
        ).toEqual([
            ["2 bots free", true],
            ["3 bots free", false],
        ]);
        expect(playWithBots).toHaveBeenCalledExactlyOnceWith("hard");
    });

    it("offers the last table only while every bot it needs is free, and names the missing ones", () => {
        lastTableStore.save({
            bots: { hard: 2, medium: 1 },
            table: { hints: false, live_delay_minutes: 5, timer: "10+20" },
            tsumogiri: 0,
        });
        const state = lobbyStateOf(ACCOUNT);
        const host = document.createElement("main");
        function showWith(hard: number): [string | undefined, boolean | undefined] {
            state.botsAvailable = { hard, medium: 1 };
            renderLobby(host, state, NO_ACTIONS);
            return [
                host.querySelector(".last-table-shortage")?.textContent?.trim(),
                host.querySelector<HTMLButtonElement>(".last-table-btn")?.disabled,
            ];
        }

        expect(showWith(1)).toEqual(["Hard: 1 of 2 free", true]);
        expect(showWith(2)).toEqual(["", false]);
    });

    it("tags only a game without a delay as live, and a table with no delay and no hints as both", () => {
        const game = {
            gameId: "g1",
            gameType: "hanchan",
            observeDelaySeconds: 0,
            players: ["A", "B", "C", "D"],
            startedAt: new Date(),
        };
        const state = lobbyStateOf(ACCOUNT);
        state.games = [game, { ...game, gameId: "g2", observeDelaySeconds: 300 }];
        state.rooms = { myRoomId: null, rooms: LISTED_ROOMS };
        const host = document.createElement("main");
        renderLobby(host, state, NO_ACTIONS);

        expect(
            [...host.querySelectorAll(".current-game")].map(
                (row) => row.querySelector(".current-game-live")?.textContent,
            ),
        ).toEqual(["Live", undefined]);
        expect(
            [...host.querySelectorAll(".lobby-room-label-part")].map((part) => part.textContent),
        ).toEqual(["300+0s", "Live", "Hints off"]);
    });

    it("shows an account without a character only the picker, and a guest without one the lobby", () => {
        const accountHost = renderListedFor({ ...ACCOUNT, character: null });
        const guestHost = renderListedFor({ ...ACCOUNT, character: null, isGuest: true });

        expect(accountHost.querySelector(".character-picker")).not.toBeNull();
        expect(accountHost.querySelector(".lobby-actions")).toBeNull();
        expect(accountHost.querySelector(".lobby-room-list")).toBeNull();
        expect(guestHost.querySelector(".character-picker")).toBeNull();
        expect(guestHost.querySelector(".lobby-actions")).not.toBeNull();
        expect(guestHost.querySelector(".lobby-room-list")).not.toBeNull();
    });
});
