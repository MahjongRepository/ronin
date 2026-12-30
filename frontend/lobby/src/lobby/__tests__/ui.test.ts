import { rankName } from "@ronin/shared/rank-names";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type SessionUser } from "@/app/session";
import { FOUR_PLAYER, SANMA } from "@/game-modes";
import { t } from "@/i18n";
import { parseRankedModes } from "@/lobby/ranked";
import { type LobbyRooms, type LobbyState, createLobbyState, roomPath } from "@/lobby/state";
import { renderLobby } from "@/lobby/ui";
import { takeJoinedMode } from "@/room/joined-mode";
import { STANDARD_TABLE } from "@/table-settings";

const NO_ACTIONS = {
    createRoom: () => {},
    pickCharacter: () => {},
    playLastTable: () => {},
    playWithBots: () => {},
    reloadAccount: () => {},
    removeLastTable: () => {},
    retryGames: () => {},
    returnToGame: () => {},
};

const ACCOUNT: SessionUser = { character: 1, isGuest: false, username: "dev" };

function lobbyStateOf(user: SessionUser): LobbyState {
    const state = createLobbyState(null);
    state.account = { kind: "loaded", user };
    return state;
}

function listedRoom(roomId: string): LobbyRooms["rooms"][number] {
    return {
        mode: FOUR_PLAYER,
        name: "Jade Crane",
        numAiPlayers: 3,
        playerCount: 1,
        players: [
            { isBot: true, name: "ai-1" },
            { isBot: false, name: "dev" },
            { isBot: true, name: "ai-3" },
            { isBot: true, name: "ai-4" },
        ],
        roomId,
        table: {
            ...STANDARD_TABLE,
            hints: false,
            length: "tonpusen",
            live_delay_minutes: 0,
            timer: "600+0",
        },
    };
}

function rankedMode(seats: number, gameType: string, last: object): object {
    return {
        games: [
            {
                game_type: gameType,
                outcomes: [{ change: "up", rank: "5d", total: 1600 }, last],
                schedule: [200, 100, -200],
            },
        ],
        progress: { bar: { end: 1600, start: 1000 }, rank: "4d", total: 1000 },
        seats,
    };
}

const LISTED_ROOMS = [listedRoom("r1")];

function renderListedFor(user: SessionUser, rooms = LISTED_ROOMS): HTMLElement {
    const state = lobbyStateOf(user);
    state.rooms = { myRoomId: null, rooms };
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
        expect(host.querySelector(".lobby-create-btn")).toBeNull();
        expect(host.querySelector(".lobby-bots-btn")).toBeNull();
        expect(host.querySelector(".lobby-room-row .lobby-join-btn")).toBeNull();
        expect(host.querySelector(".lobby-seated-hint")).toBeNull();
    });

    it.each([".lobby-seated-hint a", ".lobby-room-row a.lobby-join-btn"])(
        "hands the table's mode to the room page from the way back to the user's table (%s)",
        (link) => {
            const state = lobbyStateOf(ACCOUNT);
            state.rooms = { myRoomId: "r1", rooms: [{ ...listedRoom("r1"), mode: SANMA }] };
            const host = document.createElement("main");
            host.addEventListener("click", (event) => event.preventDefault());
            document.body.append(host);
            renderLobby(host, state, NO_ACTIONS);

            host.querySelector<HTMLAnchorElement>(link)?.click();

            expect(takeJoinedMode("r1")).toBe(SANMA);
        },
    );

    it("offers each mode's bots with their own idle count, only once enough of that mode and level are free, and an unlimited level always and with no count", () => {
        const playWithBots = vi.fn();
        const state = lobbyStateOf(ACCOUNT);
        state.botsAvailable = {
            hanchan: { easy: Infinity, hard: 3, medium: 2 },
            sanma_hanchan: { easy: Infinity, hard: 1, medium: 2 },
        };
        const host = document.createElement("main");
        document.body.append(host);
        renderLobby(host, state, { ...NO_ACTIONS, playWithBots });

        const tiles = [...host.querySelectorAll<HTMLButtonElement>(".lobby-bots-btn")];
        for (const tile of tiles) {
            tile.click();
        }

        expect(
            tiles.map((tile) => [
                tile.closest(".lobby-choice")?.querySelector(".lobby-label-part:last-child")
                    ?.textContent,
                tile.disabled,
            ]),
        ).toEqual([
            ["2 available", true],
            ["3 available", false],
            [t("lobby.action.easy_bots_rank"), false],
            ["2 available", false],
            ["1 available", true],
            [t("lobby.action.easy_bots_rank"), false],
        ]);
        expect(playWithBots.mock.calls).toEqual([
            [FOUR_PLAYER, "hard"],
            [FOUR_PLAYER, "easy"],
            [SANMA, "medium"],
            [SANMA, "easy"],
        ]);
    });

    it("offers no Join on a sanma table once its three seats are taken", () => {
        const players = ["haru", "kazu", "niko"].map((name) => ({ isBot: false, name }));
        const host = renderListedFor(ACCOUNT, [
            { ...listedRoom("r2"), mode: SANMA, numAiPlayers: 0, playerCount: 3, players },
        ]);

        expect(host.querySelector(".lobby-full-badge")).not.toBeNull();
        expect(host.querySelector("a.lobby-join-btn")).toBeNull();
    });

    it("tags only a game without a delay as live and only a turbo one as turbo, and a table by its own settings", () => {
        const game = {
            gameId: "g1",
            gameType: "hanchan",
            isTurbo: false,
            observeDelaySeconds: 0,
            players: ["A", "B", "C", "D"],
            startedAt: new Date(),
        };
        const state = lobbyStateOf(ACCOUNT);
        state.games = [game, { ...game, gameId: "g2", isTurbo: true, observeDelaySeconds: 300 }];
        const turboRoom = {
            ...listedRoom("r2"),
            table: { ...STANDARD_TABLE, timer: "turbo" },
        } as const;
        state.rooms = { myRoomId: null, rooms: [...LISTED_ROOMS, turboRoom] };
        const host = document.createElement("main");
        renderLobby(host, state, NO_ACTIONS);

        function tagsOf(rows: string, tags: string): (string | undefined)[][] {
            return [...host.querySelectorAll(rows)].map((row) =>
                [...row.querySelectorAll(tags)].map((tag) => tag.textContent?.trim()),
            );
        }
        expect(tagsOf(".current-game", ".current-game-live, .turbo-badge")).toEqual([
            ["Live"],
            ["Turbo"],
        ]);
        expect(tagsOf(".lobby-room-row", ".lobby-label-part, .turbo-badge")).toEqual([
            ["Tonpuu", "600+0s", "Live", "Hints off"],
            ["Turbo"],
        ]);
    });

    it("keeps a focused Join on its own table when the table above it goes away", () => {
        const tables = ["a", "b", "c"].map(listedRoom);
        const state = lobbyStateOf(ACCOUNT);
        state.rooms = { myRoomId: null, rooms: tables };
        const host = document.createElement("main");
        document.body.append(host);
        renderLobby(host, state, NO_ACTIONS);
        host.querySelector<HTMLAnchorElement>(`.lobby-join-btn[href="${roomPath("b")}"]`)?.focus();

        state.rooms = { myRoomId: null, rooms: tables.slice(1) };
        renderLobby(host, state, NO_ACTIONS);

        expect(document.activeElement?.getAttribute("href")).toBe(roomPath("b"));
    });

    it("keeps a focused Watch on its own game when the game above it ends", () => {
        const games = ["a", "b", "c"].map((gameId) => ({
            gameId,
            gameType: "hanchan",
            isTurbo: false,
            observeDelaySeconds: 0,
            players: ["A", "B", "C", "D"],
            startedAt: new Date(),
        }));
        const state = lobbyStateOf(ACCOUNT);
        state.games = games;
        const host = document.createElement("main");
        document.body.append(host);
        renderLobby(host, state, NO_ACTIONS);
        host.querySelector<HTMLAnchorElement>('.current-game a[href="/play/observe/b"]')?.focus();

        state.games = games.slice(1);
        renderLobby(host, state, NO_ACTIONS);

        expect(document.activeElement?.getAttribute("href")).toBe("/play/observe/b");
    });

    it("warns that the next last place loses the rank exactly when the server's outcome says it goes down", () => {
        const state = lobbyStateOf(ACCOUNT);
        state.ranked = parseRankedModes({
            is_guest: false,
            modes: [
                rankedMode(4, "hanchan", { change: "down", rank: "3d", total: 1000 }),
                rankedMode(3, "sanma_hanchan", { rank: "4d", total: 1000 }),
            ],
        });
        const host = document.createElement("main");
        renderLobby(host, state, NO_ACTIONS);

        const warnings = [...host.querySelectorAll(".lobby-mode")].map((mode) =>
            mode.querySelector(".lobby-ranked-warning")?.textContent?.trim(),
        );
        expect(warnings).toEqual([
            t("ranked.points.last_drops", { rank: rankName("3d") }),
            undefined,
        ]);
        expect(host.querySelector(".lobby-ranked-rank")?.textContent).toBe(
            t("ranked.progress_to_next", { needed: "1,600", rank: rankName("4d"), total: "1,000" }),
        );
    });

    it("disables a guest's ranked choices before the ranks load, described by a note to register", () => {
        const guestHost = renderListedFor({ ...ACCOUNT, isGuest: true });
        const buttons = [...guestHost.querySelectorAll(".lobby-ranked .lobby-choice-btn")];
        const notes = buttons.map((button) =>
            (button.getAttribute("aria-describedby") ?? "")
                .split(" ")
                .map((id) => guestHost.querySelector(`#${id} a[href^="/register"]`))
                .find((link) => link !== null),
        );

        expect(buttons).toHaveLength(4);
        expect(buttons.every((button) => button.matches(":disabled"))).toBe(true);
        expect(notes).not.toContain(undefined);
        expect(
            renderListedFor(ACCOUNT).querySelectorAll(".lobby-ranked a.lobby-choice-btn"),
        ).toHaveLength(4);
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
