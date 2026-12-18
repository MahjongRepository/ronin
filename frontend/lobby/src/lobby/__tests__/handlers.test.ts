import { afterEach, describe, expect, it, vi } from "vitest";

import { createRoom } from "@/lobby/handlers";
import { type LobbyRoom, type LobbyState, createLobbyState } from "@/lobby/state";
import { renderLobby } from "@/lobby/ui";
import { takeCreatedRoom } from "@/room/created-room";
import { type BotLevel } from "@/room/state";

const NO_ACTIONS = {
    createRoom: () => {},
    pickCharacter: () => {},
    playWithBots: () => {},
    reloadAccount: () => {},
    retryGames: () => {},
    returnToGame: () => {},
};

function listedRoom(name: string, roomId: string): LobbyRoom {
    return {
        name,
        numAiPlayers: 3,
        playerCount: 1,
        players: [{ isBot: false, name: "guest" }],
        roomId,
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

function mountLobby(
    playingWhileCreating = false,
    botLevel: BotLevel | null = null,
): {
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
    void createRoom(state, context, botLevel);
    state.rooms = { myRoomId: "r1", rooms: [LISTED, PUSHED] };
    state.liveGame.playing = playingWhileCreating;
    context.render();
    return { host, navigate, state };
}

function postedBody(): unknown {
    const [, init] = vi.mocked(fetch).mock.calls[0] ?? [];
    return JSON.parse(String(init?.body));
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
    document.body.replaceChildren();
    takeCreatedRoom("");
});

describe("createRoom", () => {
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
            [...host.querySelectorAll<HTMLButtonElement>(".lobby-create-btn, .lobby-bots-btn")].map(
                (tile) => tile.disabled,
            ),
        ).toEqual([true, true, true]);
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

    it.each([
        { botLevel: null, listed: true },
        { botLevel: "medium" as const, listed: false },
    ])(
        "lists the new table on the lobby only when it is not a bot shortcut ($botLevel)",
        ({ botLevel, listed }) => {
            answerCreate();
            mountLobby(false, botLevel);

            expect(postedBody()).toEqual({ listed });
        },
    );

    it("enters the created table with the config the answer carries and the user's name for its first paint", async () => {
        const answer = answerCreate();
        const { host, navigate } = mountLobby();

        answer(201, {
            chat_max_length: 1000,
            room_id: "r2",
            room_name: "Starry Bonsai",
            ws_url: "ws://lobby/ws/rooms/r2",
        });
        await vi.waitFor(() => expect(navigate).toHaveBeenCalledOnce());

        expect(navigate).toHaveBeenCalledWith("/rooms/r2");
        expect(listedNames(host)).toEqual(["Jade Crane"]);
        expect(takeCreatedRoom("r2")).toEqual({
            config: {
                chatMaxLength: 1000,
                roomName: "Starry Bonsai",
                wsUrl: "ws://lobby/ws/rooms/r2",
            },
            preview: { playerName: "Nanashi-1089" },
        });
    });
});
