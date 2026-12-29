import {
    type MockInstance,
    afterEach,
    assert,
    describe,
    expect,
    onTestFinished,
    test,
    vi,
} from "vitest";

import { FakeWebSocket, buildSession } from "@/__tests__/test-helpers";
import { type BotLevel, SANMA } from "@/game-modes";
import { formatList, t } from "@/i18n";
import { handleMessage } from "@/message-handlers";
import { withFocus } from "@/room/focus";
import {
    buildActionCallbacks,
    buildMessageHandlers,
    buildStatusHandler,
    createRoomTimers,
} from "@/room/handlers";
import { type RoomState, createRoomState, unlimitedLevels } from "@/room/state";
import { describeStartBlocker, renderRoom } from "@/room/ui";
import { type SocketSession } from "@/socket-session";
import { STANDARD_TABLE, TOURNAMENT_TABLE, savedTableStore } from "@/table-settings";

const ROOM_NAME = "Jade Crane";
const ROOM_URL = "https://ronin.example/rooms/r1";
const EASY_BOT_CHOICE = `${t("room.seat.easy_bot")} ${t("lobby.action.easy_bots_rank")}`;
const MEDIUM_BOT_CHOICE = `${t("room.seat.medium_bot")} ${t("lobby.action.medium_bots_rank")}`;
const NO_FREE_HARD_BOT = `${t("room.seat.hard_bot")} ${t("lobby.action.hard_bots_rank")} ${t("room.seat.none_free")}`;

function seatedState(): RoomState {
    const state = createRoomState(true);
    state.connectionStatus = "connected";
    state.currentPlayerName = "dev";
    state.isOwner = true;
    state.players = [
        { is_bot: false, is_owner: true, name: "dev", ready: true },
        { is_bot: true, is_owner: false, name: "open-seat-2", ready: true },
    ];
    return state;
}

function handlersFor(
    state: RoomState,
    draw: () => void,
    session = buildSession(),
): ReturnType<typeof buildMessageHandlers> {
    return buildMessageHandlers(state, draw, session, createRoomTimers());
}

function mountDrawn(
    state: RoomState,
    session: SocketSession | null = null,
): { container: HTMLElement; draw: () => void } {
    const container = document.createElement("div");
    const mountKey = Symbol("test mount");
    document.body.append(container);
    function draw(): void {
        renderRoom({
            actions,
            chatMaxLength: 1000,
            container,
            mountKey,
            roomName: ROOM_NAME,
            roomUrl: ROOM_URL,
            state,
        });
    }
    const actions = withFocus(
        container,
        state,
        buildActionCallbacks(state, {
            navigate: () => {},
            render: draw,
            session,
            timers: createRoomTimers(),
        }),
    );
    draw();
    return { container, draw };
}

function mount(state: RoomState, session: SocketSession | null = null): HTMLElement {
    return mountDrawn(state, session).container;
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
    confirmBots: () => void;
    container: HTMLElement;
    draw: () => void;
    send: MockInstance<SocketSession["send"]>;
    state: RoomState;
} {
    const state = seatedState();
    state.players.push(
        { is_bot: true, is_owner: false, name: "open-seat-3", ready: true },
        { is_bot: true, is_owner: false, name: "open-seat-4", ready: true },
    );
    state.botsAvailable = botsAvailable;
    state.canStart = true;
    const session = buildSession();
    const { container, draw } = mountDrawn(state, session);
    const handlers = handlersFor(state, draw, session);
    const send = vi.spyOn(session, "send").mockReturnValue(true);
    let confirmed = 0;
    function confirmBots(): void {
        for (const [message] of send.mock.calls.slice(confirmed)) {
            if (message.type === "pick_bot" || message.type === "remove_bot") {
                handleMessage(handlers, {
                    bots_available: state.botsAvailable,
                    can_start: state.canStart,
                    players: state.players.map((player, seat) =>
                        seat === message.seat ? { ...player, bot: message.bot } : player,
                    ),
                    server_bots: unlimitedLevels(state.botsAvailable),
                    type: "bots_changed",
                });
            }
        }
        confirmed = send.mock.calls.length;
    }
    return { confirmBots, container, draw, send, state };
}

function sentStarts(send: MockInstance<SocketSession["send"]>): unknown[] {
    return send.mock.calls.map(([message]) => message).filter(({ type }) => type === "start_game");
}

function clickStart(container: HTMLElement): void {
    container.querySelector<HTMLButtonElement>(".room-start-btn")?.click();
}

function pickButtons(container: HTMLElement, pick?: BotLevel): HTMLButtonElement[] {
    const selector = pick === undefined ? "" : `[data-pick="${pick}"]`;
    return [...container.querySelectorAll<HTMLButtonElement>(`.room-seat-pick-btn${selector}`)];
}

function pickButtonStates(container: HTMLElement, pick?: BotLevel): [string, boolean][] {
    return pickButtons(container, pick).map((button) => [
        (button.textContent ?? "").replaceAll(/\s+/g, " ").trim(),
        button.disabled,
    ]);
}

function pickEveryOpenSeat(container: HTMLElement, pick: BotLevel): void {
    for (let open = pickButtons(container, pick).length; open > 0; open -= 1) {
        pickButtons(container, pick)[0]?.click();
    }
}

function seatLabels(container: HTMLElement): string[] {
    return [...container.querySelectorAll(".room-player-item")].map(
        (seat) => seat.querySelector(".room-player-status")?.getAttribute("aria-label") ?? "",
    );
}

function startButton(container: HTMLElement): HTMLButtonElement | null {
    return container.querySelector<HTMLButtonElement>(".room-start-btn");
}

function startFailure(container: HTMLElement): string | null | undefined {
    return container.querySelector(".room-start-failure")?.textContent;
}

function actionHint(container: HTMLElement): string | null | undefined {
    return container.querySelector("#room-action-hint")?.textContent;
}

describe("renderRoom", () => {
    afterEach(() => {
        document.documentElement.lang = "";
        document.body.replaceChildren();
    });

    test("links an already_in_room refusal to the table the server names", () => {
        const state = createRoomState(true);
        const handlers = handlersFor(state, vi.fn());
        handleMessage(handlers, { message: "already_in_room", room_id: "room 1", type: "error" });

        const container = mount(state);

        const links = [...container.querySelectorAll(".lobby-alert a")].map((link) =>
            link.getAttribute("href"),
        );
        expect(links).toEqual(["/rooms/room%201", "/"]);
    });

    test("keeps the chat draft when the send fails and clears it once sent", () => {
        const state = seatedState();
        const session = buildSession();
        const send = vi.spyOn(session, "send").mockReturnValue(false);
        const container = mount(state, session);

        submitChat(container, "  hello  ");
        expect(chatInput(container).value).toBe("  hello  ");

        send.mockReturnValue(true);
        submitChat(container, "  hello  ");
        expect(send).toHaveBeenLastCalledWith({ text: "hello", type: "chat" });
        expect(chatInput(container).value).toBe("");
    });

    test("draws the chat of a player named system with its sender, and a system line without one", () => {
        const state = seatedState();
        const { container, draw } = mountDrawn(state);
        const handlers = handlersFor(state, draw);

        handleMessage(handlers, { player_name: "system", text: "hi", type: "chat" });
        handleMessage(handlers, { message: "rate_limited", type: "error" });

        const senders = [...container.querySelectorAll(".room-chat-entry")].map(
            (entry) => entry.querySelector(".room-chat-sender")?.textContent,
        );
        expect(senders).toEqual(["system", undefined]);
    });

    test("keeps the seats and Start as they are when a server message is malformed", () => {
        const report = vi.spyOn(console, "error").mockImplementation(() => undefined);
        onTestFinished(() => report.mockRestore());
        const state = createRoomState(true);
        state.connectionStatus = "connected";
        const { container, draw } = mountDrawn(state);
        const handlers = handlersFor(state, draw);
        const host = { is_bot: false, is_owner: true, name: "dev", ready: true };
        const guest = { is_bot: false, is_owner: false, name: "bob", ready: true };
        const joined = {
            can_start: true,
            is_owner: true,
            player_name: "dev",
            players: [host, guest],
            type: "room_joined",
        };
        function readSeatsAndStart(): unknown {
            return {
                seats: seatLabels(container),
                startDisabled: startButton(container)?.disabled,
            };
        }
        handleMessage(handlers, joined);
        const drawn = readSeatsAndStart();

        const malformed = [
            { ...joined, players: [host, { name: "bob" }] },
            { ...joined, is_owner: "no", players: [host] },
            { can_start: false, type: "player_ready_changed" },
            { players: [host], type: "settings_changed" },
            { can_start: false, players: [host], type: "player_left" },
        ];
        const afterMalformed = malformed.map((message) => {
            handleMessage(handlers, message);
            draw();
            return readSeatsAndStart();
        });

        expect(drawn).toMatchObject({ startDisabled: false });
        expect(afterMalformed).toEqual(malformed.map(() => drawn));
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
});

describe("renderRoom tabs", () => {
    afterEach(() => {
        document.body.replaceChildren();
    });

    test("select and focus the tab an arrow, Home or End key moves to, the only one Tab reaches", () => {
        const state = seatedState();
        state.wide = false;
        const container = mount(state);
        container.querySelector<HTMLElement>("#room-tab-players")?.focus();

        const reached = ["ArrowRight", "End", "ArrowRight", "ArrowLeft", "Home"].map((key) => {
            document.activeElement?.dispatchEvent(
                new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key }),
            );
            return {
                focused: document.activeElement?.id,
                inTabOrder: [...container.querySelectorAll('[role="tab"][tabindex="0"]')].map(
                    (tab) => tab.id,
                ),
                selected: container.querySelector('[role="tab"][aria-selected="true"]')?.id,
            };
        });

        expect(reached).toEqual(
            ["chat", "settings", "players", "settings", "players"].map((tab) => ({
                focused: `room-tab-${tab}`,
                inTabOrder: [`room-tab-${tab}`],
                selected: `room-tab-${tab}`,
            })),
        );
    });
});

describe("renderRoom unread chat", () => {
    afterEach(() => {
        document.body.replaceChildren();
    });

    test("marks the tab that holds the chat while a new message is out of sight, on a phone and a laptop", () => {
        const { container, draw, state } = mountOwnerWithGuest();
        const handlers = handlersFor(state, draw);
        function receiveChat(): void {
            handleMessage(handlers, { player_name: "bob", text: "hi", type: "chat" });
        }
        function unreadTabs(): string[] {
            return [...container.querySelectorAll("[role=tab]:has(.room-tab-unread)")].map(
                (tab) => tab.id,
            );
        }

        state.wide = false;
        receiveChat();
        expect(unreadTabs()).toEqual(["room-tab-chat"]);
        click(container, "#room-tab-chat");
        expect(unreadTabs()).toEqual([]);

        state.wide = true;
        click(container, "#room-tab-players");
        receiveChat();
        expect(unreadTabs()).toEqual([]);
        click(container, "#room-tab-settings");
        receiveChat();
        expect(unreadTabs()).toEqual(["room-tab-players"]);
    });
});

function mountOwnerWithGuest(): {
    container: HTMLElement;
    draw: () => void;
    send: MockInstance<SocketSession["send"]>;
    state: RoomState;
} {
    const state = seatedState();
    state.players[1] = { is_bot: false, is_owner: false, name: "bob", ready: false };
    const session = buildSession();
    const send = vi.spyOn(session, "send").mockReturnValue(true);
    return { ...mountDrawn(state, session), send, state };
}

function click(container: HTMLElement, selector: string): void {
    const button = container.querySelector<HTMLButtonElement>(selector);
    expect(button, selector).not.toBeNull();
    button?.click();
}

function press(container: HTMLElement, selector: string): void {
    container.querySelector<HTMLButtonElement>(selector)?.focus();
    click(container, selector);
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
        ).toEqual([t("room.kick.ask", { name: "bob" })]);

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

    test("moves the keyboard's focus to Cancel on Ask, back to that guest's Ask on Cancel, and to the seat list on Confirm", () => {
        const { container, draw, state } = mountOwnerWithGuest();
        const carol = { is_bot: false, is_owner: false, name: "carol", ready: false };
        const askToKickCarol = t("room.kick.ask", { name: "carol" });
        state.players[2] = carol;
        draw();

        press(container, `[aria-label="${askToKickCarol}"]`);
        expect(document.activeElement).toBe(container.querySelector(".room-kick-cancel-btn"));

        press(container, ".room-kick-cancel-btn");
        expect(document.activeElement?.getAttribute("aria-label")).toBe(askToKickCarol);

        press(container, `[aria-label="${askToKickCarol}"]`);
        press(container, ".room-kick-btn");
        handleMessage(handlersFor(state, draw), {
            can_start: false,
            player_name: "carol",
            players: state.players.with(2, { ...carol, is_bot: true, name: "open-seat-3" }),
            type: "player_kicked",
        });
        expect(seatLabels(container)[2]).toBe(t("room.seat.open"));
        expect(document.activeElement).toBe(container.querySelector(".room-player-list"));
    });

    test("offers a guest no host controls until the host leaves, then everything it takes to start the table", () => {
        const { container, draw, send, state } = mountOwnerWithGuest();
        const handlers = handlersFor(state, draw);
        const bob = { is_bot: false, is_owner: false, name: "bob", ready: true };
        const carol = { ...bob, name: "carol" };
        const openSeat = { ...bob, is_bot: true, name: "open-seat-1" };
        const botSeat = { ...openSeat, bot: "easy" };
        handleMessage(handlers, {
            can_start: false,
            is_owner: false,
            player_name: "bob",
            players: [{ ...bob, is_owner: true, name: "dev" }, bob, carol, botSeat],
            server_bots: ["easy"],
            type: "room_joined",
        });
        expect(container.querySelector(".room-kick-ask-btn")).toBeNull();
        expect(startButton(container)).toBeNull();

        const host = { ...bob, is_owner: true };
        handleMessage(handlers, {
            can_start: true,
            is_owner: true,
            players: [openSeat, host, carol, botSeat],
            server_bots: ["easy"],
            type: "owner_changed",
        });
        expect(container.querySelectorAll(".room-kick-ask-btn")).toHaveLength(1);
        pickButtons(container, "easy")[0]?.click();
        expect(send).toHaveBeenCalledExactlyOnceWith({
            bot: "easy",
            seat: 0,
            type: "pick_bot",
        });
        handleMessage(handlers, {
            can_start: true,
            players: [botSeat, host, carol, botSeat],
            server_bots: ["easy"],
            type: "bots_changed",
        });
        clickStart(container);

        expect(sentStarts(send)).toHaveLength(1);
    });
});

describe("renderRoom table settings", () => {
    afterEach(() => {
        document.body.replaceChildren();
    });

    test("shows a guest the settings the server sends, with nothing to change them", () => {
        const { container, draw, state } = mountOwnerWithGuest();
        state.currentPlayerName = "bob";
        handleMessage(handlersFor(state, draw), {
            can_start: false,
            players: state.players,
            settings: {
                table: {
                    ...TOURNAMENT_TABLE,
                    length: "tonpusen",
                    live_delay_minutes: 0,
                    timer: "600+0",
                },
            },
            type: "settings_changed",
        });

        click(container, "#room-tab-settings");

        const panel = container.querySelector("#room-tabpanel-settings:not(.inactive)");
        expect(
            [...(panel?.querySelectorAll(".settings__value") ?? [])].map(
                (value) => value.textContent,
            ),
        ).toEqual([
            t("game_type.tonpusen"),
            t("table_settings.timer_value", { timer: "600+0" }),
            t("table_settings.live_delay_value", { minutes: 0 }),
            t("table_settings.hints_value_off"),
            "30,000",
            "30/10",
            ...["off", "off", "off", "off", "on", "off", "off"].map((value) =>
                t(value === "on" ? "table_rules.on" : "table_rules.off"),
            ),
        ]);
        expect(panel?.querySelectorAll("button, [role=switch]")).toHaveLength(0);
    });

    test("tells a ready guest that a settings change, seen live or missed while away, cleared the flag, until ready again", () => {
        const { container, draw, state } = mountOwnerWithGuest();
        const handlers = handlersFor(state, draw);
        function receiveAsBob(type: string, ready: boolean, timer: string): void {
            handleMessage(handlers, {
                can_start: false,
                is_owner: false,
                player_name: "bob",
                players: [
                    { is_bot: false, is_owner: true, name: "dev", ready: true },
                    { is_bot: false, is_owner: false, name: "bob", ready },
                ],
                settings: { table: { ...STANDARD_TABLE, timer } },
                type,
            });
        }
        const notice = t("room.hint.settings_changed");

        receiveAsBob("room_joined", true, "5+20");
        receiveAsBob("settings_changed", false, "3+5");
        expect(actionHint(container)).toBe(notice);

        receiveAsBob("player_ready_changed", true, "3+5");
        expect(actionHint(container)).toBe(t("room.hint.ready"));

        receiveAsBob("room_joined", false, "60+0");
        expect(actionHint(container)).toBe(notice);
    });

    test("tells a guest why the start failed until they press Ready or the host changes the settings, but not why their own message was refused", () => {
        const { container, draw, state } = mountOwnerWithGuest();
        state.currentPlayerName = "bob";
        state.isOwner = false;
        const handlers = handlersFor(state, draw);

        handleMessage(handlers, { message: "rate_limited", type: "error" });
        expect(startFailure(container)).toBeUndefined();

        handleMessage(handlers, { message: "game_server_full", type: "error" });
        const room = { can_start: false, players: state.players };
        handleMessage(handlers, { ...room, type: "player_ready_changed" });
        expect(startFailure(container)).toBe(t("room.error.game_server_full"));

        click(container, ".room-ready-btn");
        expect(startFailure(container)).toBeUndefined();

        handleMessage(handlers, { message: "game_server_full", type: "error" });
        handleMessage(handlers, { ...room, type: "settings_changed" });
        expect(startFailure(container)).toBeUndefined();
    });

    test("sends only the timer the host picks, and nothing for the one in use", () => {
        const { container, draw, send, state } = mountOwnerWithGuest();
        state.table = STANDARD_TABLE;
        draw();

        click(container, '[data-setting="timer"] [aria-pressed="true"]');
        click(container, '[data-setting="timer"] .settings__option');

        expect(send).toHaveBeenCalledExactlyOnceWith({
            table: { timer: "turbo" },
            type: "change_settings",
        });
    });

    test("sends the tournament preset whole from a four-player table, never to be saved as the host's own, and offers a sanma one no rules at all", () => {
        const { container, draw, send, state } = mountOwnerWithGuest();
        state.table = STANDARD_TABLE;
        draw();

        click(container, "[data-setting=presets] .settings__option:nth-of-type(2)");

        expect(send).toHaveBeenCalledExactlyOnceWith({
            table: TOURNAMENT_TABLE,
            type: "change_settings",
        });

        state.table = TOURNAMENT_TABLE;
        draw();
        expect(container.querySelector(".table-presets-save")).toBeNull();

        const sanma = createRoomState(true, null, TOURNAMENT_TABLE, SANMA);
        sanma.isOwner = true;
        const { container: sanmaRoom } = mountDrawn(sanma, buildSession());

        expect(sanmaRoom.querySelector("[data-setting=timer]")).not.toBeNull();
        expect(sanmaRoom.querySelector("[data-setting=uma]")).toBeNull();
        expect(sanmaRoom.querySelectorAll("[data-setting=presets] .settings__option")).toHaveLength(
            1,
        );
        expect(sanmaRoom.textContent).not.toContain(t("table_rules.summary.tournament"));
    });

    test("takes a starting score the host types, and refuses one no game can start from until another choice", () => {
        const { container, draw, send, state } = mountOwnerWithGuest();
        state.table = STANDARD_TABLE;
        draw();
        const field = container.querySelector<HTMLInputElement>(
            "[data-setting=startingScore] input",
        );
        assert(field !== null);
        function type(score: string): void {
            assert(field !== null);
            field.value = score;
            field.dispatchEvent(new Event("change"));
        }

        for (const refused of ["9900", "100100", "28050", "-20000", "many"]) {
            type(refused);
            expect(field.getAttribute("aria-invalid")).toBe("true");
        }
        expect(send).not.toHaveBeenCalled();

        type("２８ ０００");
        expect(field.hasAttribute("aria-invalid")).toBe(false);
        expect(send).toHaveBeenCalledExactlyOnceWith({
            table: { starting_score: 28_000 },
            type: "change_settings",
        });

        state.table = { ...STANDARD_TABLE, starting_score: 28_000 };
        draw();
        expect(field.value).toBe("28,000");

        type("5");
        click(container, "[data-setting=presets] .settings__option");
        expect(field.hasAttribute("aria-invalid")).toBe(false);
        state.table = STANDARD_TABLE;
        draw();
        expect(field.value).toBe("");
    });

    test("drops the Mine preset once the host deletes their own", () => {
        onTestFinished(() => localStorage.clear());
        savedTableStore.save({ ...STANDARD_TABLE, timer: "3+5" });
        const { container, draw, state } = mountOwnerWithGuest();
        state.table = STANDARD_TABLE;
        draw();

        click(container, ".table-presets-save");

        expect(
            [...container.querySelectorAll("[data-setting=presets] .settings__option")].map(
                (preset) => preset.textContent,
            ),
        ).toEqual([t("table_settings.presets.standard"), t("table_settings.presets.tournament")]);
        expect(savedTableStore.load()).toBeNull();
    });

    test("keeps a preset saved with the removed 10+20 timer, on the standard one", () => {
        onTestFinished(() => localStorage.clear());
        localStorage.setItem(
            "ronin.v2.table-settings",
            JSON.stringify({ ...TOURNAMENT_TABLE, hints: true, timer: "10+20" }),
        );

        expect(savedTableStore.load()).toEqual({
            ...TOURNAMENT_TABLE,
            hints: true,
            timer: STANDARD_TABLE.timer,
        });
    });

    test("tells the host their preset was not saved when the browser refuses to store it", () => {
        const { container, draw, state } = mountOwnerWithGuest();
        state.table = { ...STANDARD_TABLE, timer: "3+5" };
        draw();
        const setItem = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
            throw new DOMException("full", "QuotaExceededError");
        });
        onTestFinished(() => setItem.mockRestore());

        click(container, ".table-presets-save");

        const presets = container.querySelector("[data-setting=presets]");
        expect(presets?.querySelector("[role=alert]")?.textContent).toBe(
            t("table_settings.presets.save_failed"),
        );
        expect(presets?.querySelector("[role=status]")?.textContent).toBe("");
        expect(presets?.querySelector(".table-presets-save")?.textContent).toBe(
            t("table_settings.presets.save"),
        );
    });
});

describe("renderRoom bot seats", () => {
    afterEach(() => {
        document.body.replaceChildren();
    });

    test("blocks Start while a seat is open, saying why, and starts once every open seat has a bot", () => {
        const { confirmBots, container, send } = mountOwnerWithThreeOpenSeats({
            easy: Infinity,
            hard: 0,
            medium: 0,
        });
        expect(actionHint(container)).toBe(t("room.start_blocker.seats_open", { count: 3 }));
        expect(seatLabels(container).slice(1)).toEqual([
            t("room.seat.open"),
            t("room.seat.open"),
            t("room.seat.open"),
        ]);
        expect(startButton(container)?.disabled).toBe(true);

        clickStart(container);
        pickEveryOpenSeat(container, "easy");
        confirmBots();
        clickStart(container);

        expect(actionHint(container)).toBe("");
        expect(startButton(container)?.getAttribute("aria-describedby")).toBeNull();
        expect(seatLabels(container).slice(1)).toEqual([
            t("room.seat.easy_bot"),
            t("room.seat.easy_bot"),
            t("room.seat.easy_bot"),
        ]);
        expect(sentStarts(send)).toHaveLength(1);
    });

    test("shows a refused start until the host changes a bot, then starts with every seat filled", () => {
        const { confirmBots, container, draw, send, state } = mountOwnerWithThreeOpenSeats({
            easy: Infinity,
            hard: 3,
            medium: 3,
        });

        pickButtons(container, "medium").at(-1)?.click();
        pickButtons(container, "hard")[0]?.click();
        pickButtons(container, "easy")[0]?.click();
        click(container, "#room-tab-settings");
        confirmBots();
        clickStart(container);
        clickStart(container);
        const pendingStart = [
            startButton(container)?.getAttribute("aria-busy"),
            startButton(container)?.disabled,
        ];
        handleMessage(handlersFor(state, draw), {
            message: "bots_unavailable",
            type: "error",
        });
        const failureShown = startFailure(container);
        click(container, ".room-seat-remove-btn");
        confirmBots();
        clickStart(container);
        const startsWithAnOpenSeat = sentStarts(send).length;
        pickButtons(container, "easy")[0]?.click();
        confirmBots();
        clickStart(container);

        expect(pendingStart).toEqual(["true", true]);
        expect(failureShown).toBe(t("room.error.bots_unavailable"));
        expect(startFailure(container)).toBeUndefined();
        expect(startsWithAnOpenSeat).toBe(1);
        expect(sentStarts(send)).toHaveLength(2);
    });

    test("shows a bot change at once but holds its seat and Start until the server confirms it", () => {
        const { confirmBots, container, send } = mountOwnerWithThreeOpenSeats({
            easy: 0,
            hard: 3,
            medium: 3,
        });
        pickEveryOpenSeat(container, "medium");
        confirmBots();
        expect(startButton(container)?.disabled).toBe(false);

        click(container, ".room-seat-remove-btn");
        pickButtons(container, "hard")[0]?.click();
        clickStart(container);
        expect(seatLabels(container)[1]).toBe(t("room.seat.open"));
        expect(sentStarts(send)).toHaveLength(0);

        confirmBots();
        pickButtons(container, "hard")[0]?.click();
        click(container, ".room-seat-remove-btn");
        clickStart(container);
        expect(seatLabels(container)[1]).toBe(t("room.seat.hard_bot"));
        expect(sentStarts(send)).toHaveLength(0);
    });

    test("keeps the seats and Start locked after an error with picks pending until a rejoin brings the server's seats", () => {
        const { confirmBots, container, draw, send, state } = mountOwnerWithThreeOpenSeats({
            easy: 0,
            hard: 3,
            medium: 3,
        });
        vi.stubGlobal("WebSocket", FakeWebSocket);
        onTestFinished(() => {
            vi.unstubAllGlobals();
        });
        const session = buildSession({ onStatus: buildStatusHandler(state, draw) });
        const rejoin = vi.spyOn(session, "rejoin");
        const handlers = handlersFor(state, draw, session);
        pickButtons(container, "medium")[0]?.click();
        confirmBots();
        handleMessage(handlers, { message: "rate_limited", type: "error" });
        expect(rejoin).not.toHaveBeenCalled();

        const serverSeats = state.players.map((player, seat) =>
            seat === 2 ? { ...player, bot: "hard" } : player,
        );
        pickEveryOpenSeat(container, "hard");
        handleMessage(handlers, { message: "rate_limited", type: "error" });
        FakeWebSocket.latest?.dispatchEvent(new Event("open"));
        clickStart(container);

        expect(rejoin).toHaveBeenCalledOnce();
        expect(seatLabels(container).slice(1)).toEqual([
            t("room.seat.medium_bot"),
            t("room.seat.hard_bot"),
            t("room.seat.hard_bot"),
        ]);
        expect(
            [...container.querySelectorAll<HTMLButtonElement>(".room-seat-remove-btn")].every(
                (remove) => remove.disabled,
            ),
        ).toBe(true);
        expect(sentStarts(send)).toHaveLength(0);

        handleMessage(handlers, {
            bots_available: state.botsAvailable,
            can_start: true,
            is_owner: true,
            player_name: "dev",
            players: serverSeats,
            type: "room_joined",
        });
        expect(seatLabels(container).slice(1)).toEqual([
            t("room.seat.medium_bot"),
            t("room.seat.hard_bot"),
            t("room.seat.open"),
        ]);
        expect(pickButtons(container, "hard")[0]?.disabled).toBe(false);
    });

    test("moves the keyboard's focus to the seat whose bot was picked or removed, and leaves focus elsewhere alone", () => {
        const { confirmBots, container } = mountOwnerWithThreeOpenSeats({
            easy: 0,
            hard: 3,
            medium: 3,
        });
        function seatRow(): Element | undefined {
            return container.querySelectorAll(".room-player-item")[2];
        }

        const pick = pickButtons(container, "hard")[1];
        pick?.focus();
        pick?.click();
        confirmBots();
        expect(document.activeElement).toBe(seatRow());

        press(container, ".room-seat-remove-btn");
        confirmBots();
        expect(document.activeElement).toBe(seatRow());

        chatInput(container).focus();
        pickButtons(container, "hard")[1]?.click();
        expect(document.activeElement).toBe(chatInput(container));
    });

    test("keeps Start pending with the seats locked through another request's refusal, and drops it once the connection is lost", () => {
        vi.useFakeTimers();
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const { confirmBots, container, draw, state } = mountOwnerWithThreeOpenSeats({
            easy: Infinity,
            hard: 3,
            medium: 3,
        });
        pickEveryOpenSeat(container, "easy");
        confirmBots();
        clickStart(container);

        handleMessage(handlersFor(state, draw), {
            message: "invalid_kick_target",
            type: "error",
        });
        const afterRefusal = {
            busy: startButton(container)?.getAttribute("aria-busy"),
            seatsLocked: [
                ...container.querySelectorAll<HTMLButtonElement>(".room-seat-remove-btn"),
            ].every((remove) => remove.disabled),
        };
        buildStatusHandler(state, draw)("retrying", 1);

        expect(afterRefusal).toEqual({ busy: "true", seatsLocked: true });
        expect(startButton(container)?.getAttribute("aria-busy")).toBe("false");
    });

    test("counts each level's free bots net of the other seats' picks, offers an unlimited level with no count, disables a level with none free and blocks Start on a shortage", () => {
        const { confirmBots, container, draw, state } = mountOwnerWithThreeOpenSeats({
            easy: Infinity,
            hard: 1,
            medium: 3,
        });

        pickButtons(container, "hard")[0]?.click();
        pickButtons(container, "medium")[0]?.click();
        expect(pickButtonStates(container, "hard")).toEqual([[NO_FREE_HARD_BOT, true]]);
        expect(pickButtonStates(container, "medium")).toEqual([
            [`${MEDIUM_BOT_CHOICE} ${t("room.seat.free_count", { free: 2 })}`, false],
        ]);

        expect(pickButtonStates(container, "easy")).toEqual([[EASY_BOT_CHOICE, false]]);

        pickButtons(container, "easy")[0]?.click();
        confirmBots();
        expect(startButton(container)?.disabled).toBe(false);

        handleMessage(handlersFor(state, draw), {
            bots_available: { easy: 0, hard: 0, medium: 3 },
            server_bots: ["easy"],
            type: "bots_available",
        });

        expect(seatLabels(container).slice(1)).toEqual([
            t("room.seat.hard_bot"),
            t("room.seat.medium_bot"),
            t("room.seat.easy_bot"),
        ]);
        expect(startButton(container)?.disabled).toBe(true);
        expect(actionHint(container)).toBe(
            t("room.start_blocker.hard_short", { count: 1, free: 0 }),
        );
    });

    test("offers the owner every choice on an open seat, a level with no free bot disabled, and shows a guest the bots with nothing to change them", () => {
        const owner = seatedState();
        const guest = seatedState();
        guest.isOwner = false;
        guest.players.push({
            bot: "hard",
            is_bot: true,
            is_owner: false,
            name: "open-seat-3",
            ready: true,
        });
        const ownerView = mount(owner);
        const guestView = mount(guest);

        expect(pickButtonStates(ownerView)).toEqual([
            [`${EASY_BOT_CHOICE} ${t("room.seat.none_free")}`, true],
            [`${MEDIUM_BOT_CHOICE} ${t("room.seat.none_free")}`, true],
            [NO_FREE_HARD_BOT, true],
        ]);
        expect(seatLabels(guestView).slice(1)).toEqual([
            t("room.seat.open"),
            t("room.seat.hard_bot"),
        ]);
        expect(guestView.querySelectorAll(".room-player-list button")).toHaveLength(0);
    });
});

describe("renderRoom test play", () => {
    test("starts for a host seated alone, with seats open, once the warning is accepted", () => {
        const { container, draw, send, state } = mountOwnerWithThreeOpenSeats({
            easy: 0,
            hard: 0,
            medium: 0,
        });

        click(container, ".room-test-play-btn");
        click(document.body, ".lobby-question .secondary");
        const sentOnRefusal = send.mock.calls.length;
        click(container, ".room-test-play-btn");
        const warning = document.querySelector(".lobby-question p")?.textContent;
        click(document.body, ".lobby-question button:not(.secondary)");

        expect(warning).toBe(t("room.test_play_question.detail"));
        expect(sentOnRefusal).toBe(0);
        expect(send.mock.calls).toEqual([[{ type: "start_test_play" }]]);
        expect(startButton(container)?.disabled).toBe(true);
        expect(
            [".room-test-play-btn", ".room-start-btn"].map((button) =>
                container.querySelector(button)?.getAttribute("aria-busy"),
            ),
        ).toEqual(["true", "false"]);

        handleMessage(handlersFor(state, draw), { message: "seats_changed", type: "error" });
        expect(startFailure(container)).toBe(t("room.error.seats_changed"));

        click(container, ".room-test-play-btn");
        state.players[1] = { is_bot: false, is_owner: false, name: "guest", ready: false };
        draw();
        click(document.body, ".lobby-question button:not(.secondary)");
        expect(send).toHaveBeenCalledTimes(1);
        expect(container.querySelector(".room-test-play-btn")).toBeNull();
    });
});

describe("describeStartBlocker", () => {
    test("names the seats nobody picked, then every guest who is not ready, ignoring the host and bots", () => {
        const state = createRoomState(true);
        state.botsAvailable = { easy: Infinity, hard: 0, medium: 0 };
        state.players = [
            { is_bot: false, is_owner: true, name: "host", ready: false },
            { is_bot: false, is_owner: false, name: "dev2", ready: false },
            { is_bot: true, is_owner: false, name: "Bot", ready: true },
            { is_bot: false, is_owner: false, name: "dev3", ready: false },
        ];
        expect(describeStartBlocker(state)).toBe(t("room.start_blocker.seats_open", { count: 1 }));

        state.players = state.players.map((player) =>
            player.is_bot ? { ...player, bot: "easy" } : player,
        );
        expect(describeStartBlocker(state)).toBe(
            t("room.waiting_for", { names: formatList(["dev2", "dev3"]) }),
        );

        state.players = state.players.map((player) => ({ ...player, ready: true }));
        state.canStart = true;
        expect(describeStartBlocker(state)).toBeNull();
    });
});
