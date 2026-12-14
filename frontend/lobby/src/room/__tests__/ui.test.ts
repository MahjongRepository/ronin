import { type MockInstance, afterEach, describe, expect, test, vi } from "vitest";

import { LobbySocket } from "@/lobby-socket";
import { buildActionCallbacks, buildMessageHandlers, handleMessage } from "@/room/handlers";
import { type BotLevel, ROOM_SEATS, type RoomState, createRoomState } from "@/room/state";
import { renderRoom } from "@/room/ui";

const ROOM_NAME = "Jade Crane";
const TSUMOGIRI_SEAT = "Tsumogiri bot: Only discards what it draws";

function seatedState(): RoomState {
    const state = createRoomState();
    state.connectionStatus = "connected";
    state.currentPlayerName = "dev";
    state.isOwner = true;
    state.players = [
        { is_bot: false, is_owner: true, name: "dev", ready: true },
        { is_bot: true, is_owner: false, name: "ai-tsumogiri-2", ready: true },
    ];
    return state;
}

function mountDrawn(state: RoomState): { container: HTMLElement; draw: () => void } {
    const container = document.createElement("div");
    document.body.append(container);
    function draw(): void {
        renderRoom({ actions, chatMaxLength: 1000, container, roomName: ROOM_NAME, state });
    }
    const actions = buildActionCallbacks(state, draw, () => {});
    draw();
    return { container, draw };
}

function mount(state: RoomState): HTMLElement {
    return mountDrawn(state).container;
}

function chatInput(container: HTMLElement): HTMLInputElement {
    const input = container.querySelector("#chat-input");
    if (!(input instanceof HTMLInputElement)) {
        throw new Error("chat input not rendered");
    }
    return input;
}

function submitChat(container: HTMLElement, text: string): void {
    chatInput(container).value = text;
    container.querySelector("form")?.dispatchEvent(new Event("submit", { cancelable: true }));
}

function mountOwnerWithThreeOpenSeats(botsAvailable: RoomState["botsAvailable"]): {
    container: HTMLElement;
    draw: () => void;
    send: MockInstance<LobbySocket["send"]>;
    state: RoomState;
} {
    const state = seatedState();
    state.players.push(
        { is_bot: true, is_owner: false, name: "ai-tsumogiri-3", ready: true },
        { is_bot: true, is_owner: false, name: "ai-tsumogiri-4", ready: true },
    );
    Object.assign(state, { botsAvailable, canStart: true });
    state.socket = new LobbySocket(vi.fn(), vi.fn());
    const send = vi.spyOn(state.socket, "send").mockReturnValue(true);
    return { ...mountDrawn(state), send, state };
}

function clickStart(container: HTMLElement): void {
    container.querySelector<HTMLButtonElement>(".room-start-btn")?.click();
}

function addBotButtons(container: HTMLElement, level?: BotLevel): HTMLButtonElement[] {
    const selector = level === undefined ? "" : `[data-level="${level}"]`;
    return [...container.querySelectorAll<HTMLButtonElement>(`.room-seat-add-btn${selector}`)];
}

function seatLabels(container: HTMLElement): string[] {
    return [...container.querySelectorAll(".room-player-item")].map((seat) => {
        const label = seat.querySelector(".room-player-status")?.getAttribute("aria-label") ?? "";
        const hint = seat.querySelector(".room-seat-hint")?.textContent;
        return hint === undefined ? label : `${label}: ${hint}`;
    });
}

function startButton(container: HTMLElement): HTMLButtonElement | null {
    return container.querySelector<HTMLButtonElement>(".room-start-btn");
}

describe("renderRoom", () => {
    afterEach(() => {
        document.documentElement.lang = "";
        document.body.replaceChildren();
    });

    test("keeps the seated layout with its controls disabled before the join lands", () => {
        const container = mount(createRoomState());

        expect(container.querySelector(".room-header h2")?.textContent).toBe(ROOM_NAME);
        expect(container.querySelector(".connection-status-label")?.textContent).toBe(
            "Connecting…",
        );
        expect(container.querySelector(".lobby-alert")).toBeNull();
        expect(container.querySelectorAll(".room-player-item")).toHaveLength(ROOM_SEATS);
        expect(container.querySelector(".room-player-name")?.textContent).toBe("Taking a seat…");
        expect(container.querySelector<HTMLButtonElement>(".room-start-btn")?.disabled).toBe(true);
        expect(container.querySelector(".room-leave-btn")).not.toBeNull();
        expect(chatInput(container).disabled).toBe(true);
    });

    test("shows a refused join as a page alert with a way out and no seat controls", () => {
        const state = createRoomState();
        state.connectionStatus = "disconnected";
        state.pageError = { code: "room_full" };

        const container = mount(state);

        const alert = container.querySelector(".lobby-alert");
        expect(alert?.textContent).toContain("This table filled up before you joined.");
        const links = [...(alert?.querySelectorAll("a") ?? [])].map((link) =>
            link.getAttribute("href"),
        );
        expect(links).toEqual(["/"]);
        expect(
            container.querySelector("#chat-input, .room-leave-btn, .connection-status"),
        ).toBeNull();
    });

    test("links an already_in_room refusal to the table the server names", () => {
        const state = createRoomState();
        const handlers = buildMessageHandlers(state, vi.fn(), vi.fn());
        handleMessage(handlers, { message: "already_in_room", room_id: "room 1", type: "error" });

        const container = mount(state);

        const links = [...container.querySelectorAll(".lobby-alert a")].map((link) => [
            link.getAttribute("href"),
            link.textContent,
        ]);
        expect(links).toEqual([
            ["/rooms/room%201", "Go to your table"],
            ["/", "Back to lobby"],
        ]);
    });

    test("warns when a seated player's connection drops and disables sending", () => {
        const state = seatedState();
        state.connectionStatus = "error";

        const container = mount(state);

        expect(container.querySelector(".lobby-alert.warning")?.textContent).toContain("Reload");
        expect(container.querySelector(".connection-status.status-error")).not.toBeNull();
        expect(chatInput(container).disabled).toBe(true);
        expect(container.querySelector<HTMLButtonElement>(".room-start-btn")?.disabled).toBe(true);
    });

    test("keeps the chat draft when the send fails and clears it once sent", () => {
        const state = seatedState();
        state.socket = new LobbySocket(vi.fn(), vi.fn());
        const send = vi.spyOn(state.socket, "send").mockReturnValue(false);
        const container = mount(state);

        submitChat(container, "  hello  ");
        expect(chatInput(container).value).toBe("  hello  ");

        send.mockReturnValue(true);
        submitChat(container, "  hello  ");
        expect(send).toHaveBeenLastCalledWith({ text: "hello", type: "chat" });
        expect(chatInput(container).value).toBe("");
    });

    test("does not submit the chat on the Enter that confirms an IME composition", () => {
        const container = mount(seatedState());
        const input = chatInput(container);

        const composing = new KeyboardEvent("keydown", {
            cancelable: true,
            isComposing: true,
            key: "Enter",
        });
        input.dispatchEvent(composing);
        const plain = new KeyboardEvent("keydown", { cancelable: true, key: "Enter" });
        input.dispatchEvent(plain);

        expect(composing.defaultPrevented).toBe(true);
        expect(plain.defaultPrevented).toBe(false);
    });

    test("explains why the host cannot start yet, in the page language with its list format", () => {
        const state = seatedState();
        state.players.push({ is_bot: false, is_owner: false, name: "dev2", ready: false });

        const container = mount(state);

        const start = container.querySelector<HTMLButtonElement>(".room-start-btn");
        expect(start?.disabled).toBe(true);
        expect(
            container.querySelector(`#${start?.getAttribute("aria-describedby")}`)?.textContent,
        ).toBe("Waiting for dev2 to get ready.");

        document.documentElement.lang = "ru";
        state.players.push(
            ...["Аня", "Nanashi-1234"].map((name) => ({
                is_bot: false,
                is_owner: false,
                name,
                ready: false,
            })),
        );
        const russian = mount(state);

        expect(russian.querySelector("#room-action-hint")?.textContent).toBe(
            "Ждём готовности: dev2, Аня и Nanashi-1234.",
        );
    });

    test("marks your own seat and shows the host as the host rather than ready", () => {
        const state = seatedState();
        state.players.push({ is_bot: false, is_owner: false, name: "dev2", ready: true });

        const container = mount(state);

        const rows = [...container.querySelectorAll(".room-player-item")].map((row) => ({
            badges: [...row.querySelectorAll(".room-player-badge")].map(
                (badge) => badge.textContent,
            ),
            me: row.classList.contains("me"),
            status: row.querySelector(".room-player-status")?.getAttribute("aria-label"),
        }));
        expect(rows).toEqual([
            { badges: ["You", "Host"], me: true, status: "Host" },
            { badges: [], me: false, status: "Tsumogiri bot" },
            { badges: [], me: false, status: "Ready" },
        ]);
    });

    test("drops the ready hint while a guest's connection is lost", () => {
        const state = seatedState();
        state.isOwner = false;
        state.players = [{ is_bot: false, is_owner: false, name: "dev", ready: false }];
        state.connectionStatus = "disconnected";

        const container = mount(state);

        expect(container.querySelector<HTMLButtonElement>(".room-ready-btn")?.disabled).toBe(true);
        expect(container.querySelector(".room-action-hint")).toBeNull();
    });
});

describe("renderRoom bot seats", () => {
    afterEach(() => {
        document.body.replaceChildren();
    });

    test("marks the clicked seat, keeps the other marks in place when one is removed or taken, and sends them per level with the start", () => {
        const { container, draw, send, state } = mountOwnerWithThreeOpenSeats({
            hard: 3,
            medium: 3,
        });

        clickStart(container);
        addBotButtons(container, "medium").at(-1)?.click();
        addBotButtons(container, "hard")[0]?.click();
        clickStart(container);
        container.querySelector<HTMLButtonElement>('[aria-label="Remove bot"]')?.click();
        addBotButtons(container, "hard")[0]?.click();
        handleMessage(buildMessageHandlers(state, draw, vi.fn()), {
            bots_available: { hard: 3, medium: 3 },
            can_start: true,
            player_name: "dev2",
            players: [
                state.players[0],
                { is_bot: false, is_owner: false, name: "dev2", ready: true },
                ...state.players.slice(2),
            ],
            type: "player_joined",
        });
        clickStart(container);

        expect({ seats: seatLabels(container), starts: send.mock.calls }).toEqual({
            seats: ["Host", "Ready", TSUMOGIRI_SEAT, "Medium bot"],
            starts: [
                [{ type: "start_game" }],
                [{ bots: { hard: 1, medium: 1 }, type: "start_game" }],
                [{ bots: { medium: 1 }, type: "start_game" }],
            ],
        });
    });

    test("disables Add hard bot and Start once hard bots free drop below the marks, showing both counts", () => {
        const { container, draw, state } = mountOwnerWithThreeOpenSeats({ hard: 1, medium: 3 });

        addBotButtons(container, "hard")[0]?.click();

        expect(addBotButtons(container, "hard").map((button) => button.disabled)).toEqual([
            true,
            true,
        ]);
        expect(addBotButtons(container, "medium").map((button) => button.disabled)).toEqual([
            false,
            false,
        ]);
        expect(startButton(container)?.disabled).toBe(false);

        handleMessage(buildMessageHandlers(state, draw, vi.fn()), {
            bots_available: { hard: 0, medium: 3 },
            type: "bots_available",
        });

        expect(startButton(container)?.disabled).toBe(true);
        expect(
            [...container.querySelectorAll(".room-bots-free span")].map(
                (count) => count.textContent,
            ),
        ).toEqual(["3 medium bots free", "0 hard bots free"]);
    });

    test("offers the add-bot buttons to the owner, disabled while no bot stands by, and never to a guest", () => {
        const owner = seatedState();
        const guest = seatedState();
        guest.isOwner = false;

        const ownerButtons = addBotButtons(mount(owner));
        expect(ownerButtons.map((button) => [button.textContent?.trim(), button.disabled])).toEqual(
            [
                ["Add medium bot", true],
                ["Add hard bot", true],
            ],
        );
        expect(addBotButtons(mount(guest))).toEqual([]);
    });
});
