import { type MockInstance, afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { LobbySocket } from "@/lobby-socket";
import {
    SHARE_OUTCOME_MS,
    buildActionCallbacks,
    buildMessageHandlers,
    handleMessage,
} from "@/room/handlers";
import { ROOM_SEATS, type RoomState, type SeatPick, createRoomState } from "@/room/state";
import { renderRoom } from "@/room/ui";

const ROOM_NAME = "Jade Crane";
const ROOM_URL = "https://ronin.example/rooms/r1";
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
        renderRoom({
            actions,
            chatMaxLength: 1000,
            container,
            roomName: ROOM_NAME,
            roomUrl: ROOM_URL,
            state,
        });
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

function pickButtons(container: HTMLElement, pick?: SeatPick): HTMLButtonElement[] {
    const selector = pick === undefined ? "" : `[data-pick="${pick}"]`;
    return [...container.querySelectorAll<HTMLButtonElement>(`.room-seat-pick-btn${selector}`)];
}

function pickButtonStates(container: HTMLElement, pick?: SeatPick): [string, boolean][] {
    return pickButtons(container, pick).map((button) => [
        (button.textContent ?? "").replaceAll(/\s+/g, " ").trim(),
        button.disabled,
    ]);
}

function pickEveryOpenSeat(container: HTMLElement, pick: SeatPick): void {
    for (let open = pickButtons(container, pick).length; open > 0; open -= 1) {
        pickButtons(container, pick)[0]?.click();
    }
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

function startHint(container: HTMLElement): string | null | undefined {
    return container.querySelector("#room-action-hint")?.textContent;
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
            { badges: [], me: false, status: "Open seat" },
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
        expect(startHint(container)).toBe("");
    });
});

function inviteButton(container: HTMLElement): HTMLButtonElement | null {
    return container.querySelector<HTMLButtonElement>(".room-share-btn");
}

function inviteStatus(container: HTMLElement): string | undefined {
    return container.querySelector(".room-title [role=status]")?.textContent?.trim();
}

function mountOwnerWithGuest(): {
    container: HTMLElement;
    draw: () => void;
    send: MockInstance<LobbySocket["send"]>;
    state: RoomState;
} {
    const state = seatedState();
    state.players[1] = { is_bot: false, is_owner: false, name: "bob", ready: false };
    state.socket = new LobbySocket(vi.fn(), vi.fn());
    const send = vi.spyOn(state.socket, "send").mockReturnValue(true);
    return { ...mountDrawn(state), send, state };
}

function click(container: HTMLElement, selector: string): void {
    const button = container.querySelector<HTMLButtonElement>(selector);
    expect(button, selector).not.toBeNull();
    button?.click();
}

describe("renderRoom kick", () => {
    afterEach(() => {
        document.body.replaceChildren();
    });

    test("offers the owner a kick on the guest only, and a Cancel that sends nothing", () => {
        const { container, send } = mountOwnerWithGuest();
        expect(
            [...container.querySelectorAll(".room-kick-ask-btn")].map((button) =>
                button.getAttribute("aria-label"),
            ),
        ).toEqual(["Kick bob"]);

        click(container, ".room-kick-ask-btn");
        click(container, ".room-kick-cancel-btn");
        expect(container.querySelector(".room-kick-confirm")).toBeNull();
        expect(send).not.toHaveBeenCalled();
    });

    test("kicks the guest once confirmed", () => {
        const { container, send } = mountOwnerWithGuest();

        click(container, ".room-kick-ask-btn");
        click(container, ".room-kick-btn");
        expect(send).toHaveBeenCalledExactlyOnceWith({ player_name: "bob", type: "kick_player" });
        expect(container.querySelector(".room-kick-confirm")).toBeNull();
    });

    test("drops the kicked guest's row and logs the kick when the server confirms it", () => {
        const { container, draw, state } = mountOwnerWithGuest();

        const handlers = buildMessageHandlers(state, draw, vi.fn());
        handleMessage(handlers, {
            can_start: true,
            player_name: "bob",
            players: [
                state.players[0],
                { is_bot: true, is_owner: false, name: "ai-tsumogiri-2", ready: true },
            ],
            type: "player_kicked",
        });
        expect(container.querySelector(".room-kick-ask-btn")).toBeNull();
        expect(container.querySelector(".room-chat-messages")?.textContent).toContain(
            "The host kicked bob",
        );
    });

    test("offers a guest no kick", () => {
        const { container, draw, state } = mountOwnerWithGuest();
        state.players[2] = { is_bot: false, is_owner: false, name: "carol", ready: false };
        Object.assign(state, { currentPlayerName: "bob", isOwner: false });
        draw();

        expect(container.querySelector(".room-kick-ask-btn")).toBeNull();
    });
});

describe("renderRoom invite", () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        document.body.replaceChildren();
    });

    test("copies the table's invite and shows the outcome until it fades", async () => {
        const writeText = vi
            .fn()
            .mockResolvedValueOnce(undefined)
            .mockRejectedValueOnce(new Error("denied"));
        vi.stubGlobal("navigator", { clipboard: { writeText } });
        const container = mount(seatedState());

        inviteButton(container)?.click();
        await vi.waitFor(() => expect(inviteStatus(container)).toBe("Invite copied"));
        inviteButton(container)?.click();
        await vi.waitFor(() => expect(inviteStatus(container)).toBe("Couldn't copy"));
        vi.advanceTimersByTime(SHARE_OUTCOME_MS);

        expect({
            copied: writeText.mock.calls[0],
            name: inviteButton(container)?.getAttribute("aria-label"),
            status: inviteStatus(container),
        }).toEqual({
            copied: [`Ronin table ${ROOM_NAME} (Hanchan): ${ROOM_URL}`],
            name: "Invite",
            status: "",
        });
    });
});

describe("renderRoom bot seats", () => {
    afterEach(() => {
        document.body.replaceChildren();
    });

    test("blocks Start while a seat is open, saying why, and starts once every open seat is a tsumogiri bot", () => {
        const { container, send } = mountOwnerWithThreeOpenSeats({ hard: 0, medium: 0 });
        const opened = {
            hint: startHint(container),
            seats: seatLabels(container).slice(1),
            startDisabled: startButton(container)?.disabled,
        };
        clickStart(container);
        pickButtons(container, "tsumogiri")[0]?.click();
        const hintAfterOnePick = startHint(container);
        pickEveryOpenSeat(container, "tsumogiri");
        clickStart(container);

        expect({
            hintAfterOnePick,
            opened,
            picked: {
                describedBy: startButton(container)?.getAttribute("aria-describedby"),
                hint: startHint(container),
                seats: seatLabels(container).slice(1),
            },
            starts: send.mock.calls,
        }).toEqual({
            hintAfterOnePick: "2 seats open. Add bots or wait for players",
            opened: {
                hint: "3 seats open. Add bots or wait for players",
                seats: ["Open seat", "Open seat", "Open seat"],
                startDisabled: true,
            },
            picked: {
                describedBy: null,
                hint: "",
                seats: [TSUMOGIRI_SEAT, TSUMOGIRI_SEAT, TSUMOGIRI_SEAT],
            },
            starts: [[{ bots: {}, tsumogiri: 3, type: "start_game" }]],
        });
    });

    test("keeps the other picks in place when one is removed or its seat taken, and sends them per level with the start", () => {
        const { container, draw, send, state } = mountOwnerWithThreeOpenSeats({
            hard: 3,
            medium: 3,
        });

        pickButtons(container, "medium").at(-1)?.click();
        pickButtons(container, "hard")[0]?.click();
        pickButtons(container, "tsumogiri")[0]?.click();
        clickStart(container);
        container.querySelector<HTMLButtonElement>('[aria-label="Remove bot"]')?.click();
        clickStart(container);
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
                [{ bots: { hard: 1, medium: 1 }, tsumogiri: 1, type: "start_game" }],
                [{ bots: { medium: 1 }, tsumogiri: 1, type: "start_game" }],
            ],
        });
    });

    test("counts each level's free bots net of the other seats' picks, disables a level with none free and blocks Start on a shortage", () => {
        const { container, draw, state } = mountOwnerWithThreeOpenSeats({ hard: 1, medium: 3 });

        pickButtons(container, "hard")[0]?.click();
        pickButtons(container, "medium")[0]?.click();
        const choices = {
            hard: pickButtonStates(container, "hard"),
            medium: pickButtonStates(container, "medium"),
        };
        pickButtons(container, "tsumogiri")[0]?.click();
        const startDisabledWhileFree = startButton(container)?.disabled;
        handleMessage(buildMessageHandlers(state, draw, vi.fn()), {
            bots_available: { hard: 0, medium: 3 },
            type: "bots_available",
        });

        expect({
            choices,
            seats: seatLabels(container).slice(1),
            short: { disabled: startButton(container)?.disabled, hint: startHint(container) },
            startDisabledWhileFree,
        }).toEqual({
            choices: { hard: [["Hard none free", true]], medium: [["Medium 2 free", false]] },
            seats: ["Hard bot", "Medium bot", TSUMOGIRI_SEAT],
            short: { disabled: true, hint: "1 hard bot picked, 0 free — change a pick" },
            startDisabledWhileFree: false,
        });
    });

    test("offers the owner every choice on an open seat, a level with no free bot disabled, and a guest none", () => {
        const owner = seatedState();
        const guest = seatedState();
        guest.isOwner = false;

        expect(pickButtonStates(mount(owner))).toEqual([
            ["Tsumogiri", false],
            ["Medium none free", true],
            ["Hard none free", true],
        ]);
        const guestView = mount(guest);
        expect(seatLabels(guestView)[1]).toBe("Open seat");
        expect(pickButtons(guestView)).toEqual([]);
    });
});
