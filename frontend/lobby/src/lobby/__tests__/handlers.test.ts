import { afterEach, describe, expect, it, vi } from "vitest";

import { FOUR_PLAYER, SANMA } from "@/game-modes";
import { createRoom } from "@/lobby/handlers";
import { type LobbyRoom, type LobbyState, createLobbyState } from "@/lobby/state";
import { renderLobby } from "@/lobby/ui";
import { takeCreatedRoom } from "@/room/created-room";
import {
    STANDARD_TABLE,
    TOURNAMENT_TABLE,
    type TableSettings,
    savedTableStore,
} from "@/table-settings";

const NO_ACTIONS = {
    createRoom: () => {},
    pickCharacter: () => {},
    playLastTable: () => {},
    playWithBots: () => {},
    reloadAccount: () => {},
    removeLastTable: () => {},
    retryGames: () => {},
    returnToGame: () => {},
    showMode: () => {},
};

function listedRoom(name: string, roomId: string): LobbyRoom {
    return {
        mode: FOUR_PLAYER,
        name,
        numAiPlayers: 3,
        playerCount: 1,
        players: [{ isBot: false, name: "guest" }],
        roomId,
        table: STANDARD_TABLE,
    };
}

const LISTED = listedRoom("Jade Crane", "r1");
const PUSHED = listedRoom("Starry Bonsai", "r2");

function answerCreate(): (status: number, body: unknown) => void {
    const answers: ((response: Response) => void)[] = [];
    vi.stubGlobal(
        "fetch",
        vi.fn(
            async () =>
                new Promise<Response>((resolve) => {
                    answers.push(resolve);
                }),
        ),
    );
    return (status, body) => {
        for (const answer of answers) {
            answer(Response.json(body, { status }));
        }
    };
}

function mountLobby(playingWhileCreating = false): {
    host: HTMLElement;
    navigate: ReturnType<typeof vi.fn>;
    state: LobbyState;
} {
    const state = createLobbyState(null);
    state.account = {
        kind: "loaded",
        user: { character: null, isGuest: true, username: "Nanashi-1089" },
    };
    state.rooms = { myRoomId: "r1", rooms: [LISTED] };
    const host = document.createElement("main");
    document.body.append(host);
    const navigate = vi.fn();
    const context = {
        isDisposed: () => false,
        navigate,
        render: () => renderLobby(host, state, NO_ACTIONS),
    };
    context.render();
    void createRoom(state, context, FOUR_PLAYER);
    state.rooms = { myRoomId: "r1", rooms: [LISTED, PUSHED] };
    state.liveGame.playing = playingWhileCreating;
    context.render();
    return { host, navigate, state };
}

function isBlocked(host: HTMLElement, selector: string): boolean {
    const entry = host.querySelector(selector);
    if (entry === null) {
        throw new Error(`${selector} not rendered`);
    }
    return entry.closest("[inert]") !== null || entry.hasAttribute("disabled");
}

function listedNames(host: HTMLElement): string[] {
    return [...host.querySelectorAll(".lobby-room-row .lobby-table-name")].map(
        (name) => name.textContent ?? "",
    );
}

afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
    document.body.replaceChildren();
    takeCreatedRoom("");
});

describe("createRoom", () => {
    it.each([
        { body: {}, mode: FOUR_PLAYER },
        { body: { mode: "sanma" }, mode: SANMA },
    ])("asks the server for a table of the shown mode ($mode.gameType)", ({ body, mode }) => {
        answerCreate();
        const state = createLobbyState(null);
        state.account = { kind: "loaded", user: null };
        state.shownMode = mode;
        const host = document.createElement("main");
        document.body.append(host);
        const context = { isDisposed: () => false, navigate: vi.fn(), render: () => {} };
        renderLobby(host, state, {
            ...NO_ACTIONS,
            createRoom: (pressed) => void createRoom(state, context, pressed),
        });

        host.querySelector<HTMLButtonElement>(".lobby-create-btn")?.click();

        const [[, request] = []] = vi.mocked(fetch).mock.calls;
        expect(JSON.parse(String(request?.body))).toEqual(body);
    });

    it("keeps the listed tables while the table is created and shows the latest list with the error once it fails", async () => {
        const answer = answerCreate();
        const { host } = mountLobby();
        const shownWhileCreating = listedNames(host);

        answer(500, { error: "internal_error" });
        await vi.waitFor(() => expect(host.querySelector(".lobby-alert")).not.toBeNull());

        expect(shownWhileCreating).toEqual(["Jade Crane"]);
        expect(listedNames(host)).toEqual(["Jade Crane", "Starry Bonsai"]);
    });

    it("shows the maintenance notice instead of an error and blocks every new table once the server refuses for maintenance", async () => {
        const answer = answerCreate();
        const { host, navigate } = mountLobby();

        answer(503, { error: "maintenance_mode" });
        await vi.waitFor(() => expect(host.querySelector(".lobby-maintenance")).not.toBeNull());

        expect(host.querySelectorAll(".lobby-alert")).toHaveLength(1);
        expect(
            [...host.querySelectorAll<HTMLButtonElement>(".lobby-choice-btn")].map(
                (tile) => tile.disabled,
            ),
        ).toEqual(Array.from({ length: 6 }, () => true));
        expect(navigate).not.toHaveBeenCalled();
    });

    it.each([
        { entry: ".lobby-seated-hint a", playing: false },
        { entry: ".lobby-return-btn", playing: true },
    ])(
        "blocks the way back to the user's place ($entry) while the table is created and frees it once creating fails",
        async ({ entry, playing }) => {
            const answer = answerCreate();
            const { host } = mountLobby(playing);
            const blockedWhileCreating = isBlocked(host, entry);

            answer(500, { error: "internal_error" });
            await vi.waitFor(() => expect(host.querySelector(".lobby-alert")).not.toBeNull());

            expect(blockedWhileCreating).toBe(true);
            expect(isBlocked(host, entry)).toBe(false);
        },
    );

    it("enters the created table with the config the answer carries and the user's name for its first paint", async () => {
        const answer = answerCreate();
        const { host, navigate } = mountLobby();

        answer(201, {
            chat_max_length: 1000,
            room_id: "r2",
            room_name: "Starry Bonsai",
            table: { hints: true, live_delay_minutes: 5, timer: "5+20" },
            ws_url: "ws://lobby/ws/rooms/r2",
        });
        await vi.waitFor(() => expect(navigate).toHaveBeenCalledOnce());

        expect(navigate).toHaveBeenCalledWith("/rooms/r2");
        expect(listedNames(host)).toEqual(["Jade Crane"]);
        expect(takeCreatedRoom("r2")).toEqual({
            config: {
                chatMaxLength: 1000,
                mode: FOUR_PLAYER,
                roomName: "Starry Bonsai",
                table: STANDARD_TABLE,
                wsUrl: "ws://lobby/ws/rooms/r2",
            },
            preview: { playerName: "Nanashi-1089", unlimitedLevels: [] },
        });
    });

    it("sends the set of settings saved on this device with the next new table", () => {
        const saved: TableSettings = {
            ...TOURNAMENT_TABLE,
            hints: false,
            length: "tonpusen",
            live_delay_minutes: 0,
            timer: "3+5",
        };
        savedTableStore.save(saved);
        answerCreate();

        mountLobby();

        const request = vi.mocked(fetch).mock.calls[0]?.[1];
        expect(JSON.parse(String(request?.body))).toEqual({ table: saved });
    });
});
