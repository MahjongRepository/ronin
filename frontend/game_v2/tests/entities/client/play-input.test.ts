import { nothing, render } from "lit-html";
import { assert, describe, expect, it, onTestFinished } from "vitest";

import { ManualClock, steadyClockOn } from "#tests/fixtures/clock";
import {
    checkpointState,
    loadSeatScenario,
    receivedPayload,
} from "#tests/fixtures/seat-transcripts";
import {
    type ClientEffect,
    type LiveClient,
    NO_PLAY_UI,
    PlayBoard,
    type PlayCommand,
    type PlayUi,
    decisionOf,
    playDisplay,
    roundConfirmOf,
    startGameClient,
    stepGameClient,
    stepPlayUi,
} from "@/entities/client";
import { SHORTCUT_SETTLE_MS } from "@/entities/client/ui/play-input";
import { HAND_TILE_FOCUS_KEY, PLAYABLE_TILE_FOCUS_KEY } from "@/entities/tile";
import { keyedControls } from "@/shared/lib";
import {
    type ClientMessage,
    buildConfirmRoundAction,
    buildDiscardAction,
    buildPassAction,
} from "@/shared/protocol";

const FOUR_PIN = 48;
const SIX_PIN = 56;
const SEVEN_PIN = 60;
const NINE_PIN = 68;
const manualClock = new ManualClock();
const inputClock = steadyClockOn(manualClock);
const SETTINGS_OPEN: PlayUi = { ...NO_PLAY_UI, settingsOpen: true };

function passTime(ms: number): void {
    manualClock.advanceTo(manualClock.elapsedNow() + ms);
}

class InputBoard {
    readonly host = document.createElement("div");
    readonly commands: PlayCommand[] = [];
    readonly effects: ClientEffect[] = [];
    readonly board: HTMLElement;

    constructor(
        private state: LiveClient,
        private ui: PlayUi,
    ) {
        document.body.append(this.host);
        this.draw();
        this.board = element(this.host, ".game-board");
        onTestFinished(() => {
            render(nothing, this.host);
            this.host.remove();
        });
    }

    private readonly onCommand = (command: PlayCommand): void => {
        this.commands.push(command);
        if (command.kind === "intent") {
            const { effects, state } = stepGameClient(this.state, {
                at: this.state.now,
                intent: command.intent,
                kind: "intent",
            });
            this.state = state;
            this.effects.push(...effects);
        }
        this.ui = stepPlayUi(this.state, this.ui, command);
        this.draw();
    };

    private draw(): void {
        render(
            PlayBoard({
                clock: inputClock,
                display: playDisplay(this.state, this.ui),
                onBoardAppearance: () => {},
                onCommand: this.onCommand,
                onLanguage: () => {},
                onWinds: () => {},
            }),
            this.host,
        );
    }

    readonly show = (state: LiveClient): void => {
        this.state = state;
        this.ui = stepPlayUi(state, this.ui, { kind: "client_stepped" });
        this.draw();
    };
}

function mountInput(state: LiveClient, ui: PlayUi = NO_PLAY_UI): InputBoard {
    return new InputBoard(state, ui);
}

function element(host: HTMLElement, selector: string): HTMLElement {
    const found = host.querySelector<HTMLElement>(selector);
    if (found === null) {
        throw new Error(`Missing ${selector}`);
    }
    return found;
}

function key(target: HTMLElement, init: KeyboardEventInit, type = "keydown"): KeyboardEvent {
    const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event;
}

function keys(target: HTMLElement, inputs: readonly KeyboardEventInit[]): void {
    for (const init of inputs) {
        key(target, init);
    }
}

function activate(input: "pointer" | "keyboard", target: HTMLElement, phase: "down" | "up"): void {
    if (input === "pointer") {
        pointer(target, `pointer${phase}`, { button: 0 });
    } else {
        key(target, { key: " " }, `key${phase}`);
    }
}

function sendPreventedEscape(target: HTMLElement): void {
    const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape" });
    event.preventDefault();
    target.dispatchEvent(event);
}

function pointer(target: HTMLElement, type: string, init: PointerEventInit = {}): void {
    target.dispatchEvent(
        new PointerEvent(type, {
            bubbles: true,
            button: 2,
            cancelable: true,
            isPrimary: true,
            pointerId: 1,
            pointerType: "mouse",
            ...init,
        }),
    );
}

function rightPress(target: HTMLElement): void {
    pointer(target, "pointerdown");
    pointer(target, "pointerup");
}

function rightClick(target: HTMLElement): void {
    passTime(SHORTCUT_SETTLE_MS);
    rightPress(target);
}

function rightPressBeforeSettled(target: HTMLElement): void {
    passTime(SHORTCUT_SETTLE_MS - 1);
    rightPress(target);
}

function fingerTap(target: HTMLElement): void {
    const finger = { button: 0, pointerType: "touch" };
    pointer(target, "pointerdown", finger);
    pointer(target, "pointerup", finger);
    target.click();
}

function pointerClick(target: HTMLElement, pointerType: "mouse" | "touch"): void {
    const press = { button: 0, pointerType };
    pointer(target, "pointerdown", press);
    pointer(target, "pointerup", press);
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
}

function discardableTiles(state: LiveClient): readonly [number, number] {
    const [first, second] = playDisplay(state, NO_PLAY_UI).tileIntents.keys();
    assert(first !== undefined && second !== undefined);
    return [first, second];
}

function tileButton(host: HTMLElement, tileId: number): HTMLElement {
    return element(host, `[data-tile-id="${tileId}"]`);
}

function armedAfterTap(host: HTMLElement, target: HTMLElement): number[] {
    fingerTap(target);
    return [...host.querySelectorAll<HTMLElement>(".hand-tile--armed")].map((button) =>
        Number(button.dataset.tileId),
    );
}

function messages(effects: readonly ClientEffect[]): ClientMessage[] {
    return effects.flatMap((effect) => (effect.type === "send" ? [effect.message] : []));
}

function waitId(state: LiveClient): number {
    const decision = decisionOf(state);
    assert(decision !== null);
    return decision.waitId;
}

/**
 * A fresh page's client on the named transcript's game after its snapshot and the wait the server re-sent behind it:
 * the resume screen showing over that open decision.
 */
function resumedOver(name: string, resent: string): LiveClient {
    const { transcript } = loadSeatScenario(name);
    const handoff = {
        claimId: "claim",
        gameTicket: "ticket",
        seatVersion: 0,
        wsUrl: `ws://game/ws/${transcript.gameId}`,
    };
    const steps = [
        { at: 0, kind: "transport_opened" },
        { at: 100, kind: "server_message", raw: receivedPayload(transcript, "reconnected") },
        { at: 100, kind: "server_message", raw: receivedPayload(transcript, resent) },
    ] as const;
    return steps.reduce(
        (state, event) => stepGameClient(state, event).state,
        startGameClient(transcript.gameId, handoff, 0).state,
    );
}

describe("live board input", () => {
    it("passes the call under a fresh page's resume screen on Escape, leaving the screen up", () => {
        const state = resumedOver("reconnect_seat_1", "prompt re-sent");
        assert(state.opening.kind === "showing" && state.opening.cause === "resume");
        const { board, effects, host } = mountInput(state);
        key(board, { key: "Escape" });

        expect(messages(effects)).toEqual([buildPassAction(waitId(state))]);
        expect(host.querySelector(".seating")).not.toBeNull();
    });

    it("discards the re-sent draw under a fresh page's resume screen on right-click", () => {
        const state = resumedOver("bank_reconnect_seat_1", "draw re-sent");
        const drawn = playDisplay(state, NO_PLAY_UI).board?.players[0].drawnTile?.tileId;
        assert(state.opening.kind === "showing" && drawn !== undefined);
        const { board, effects } = mountInput(state);
        rightClick(board);

        expect(messages(effects)).toEqual([buildDiscardAction(drawn, waitId(state))]);
    });

    it("presses the opening screen's OK on Enter from the board, once for a held key, sending the start confirm", () => {
        const state = checkpointState("own_turn_seat_1", "dealt");
        const owed = roundConfirmOf(state);
        assert(owed?.kind === "owed");
        const { board, commands, effects, host } = mountInput(state);
        keys(board, [{ key: "Enter" }, { key: "Enter", repeat: true }]);

        expect(commands).toEqual([{ intent: { type: "confirm_opening" }, kind: "intent" }]);
        expect(messages(effects)).toEqual([buildConfirmRoundAction(owed.waitId)]);
        expect(element(host, ".seating__confirm")).toHaveProperty("disabled", true);
    });

    it("passes a call once on Escape, ignoring a held key and a double press", () => {
        const state = checkpointState("call_prompt_seat_1", "prompt");
        const { board, effects } = mountInput(state);
        keys(board, [{ key: "Escape", repeat: true }]);
        expect(messages(effects)).toEqual([]);

        keys(board, [{ key: "Escape" }, { key: "Escape" }]);
        expect(messages(effects)).toEqual([buildPassAction(waitId(state))]);
    });

    it("cancels riichi selection on right-click before allowing a drawn-tile discard", () => {
        const state = checkpointState("own_turn_seat_1", "rinshan");
        const { board, commands, effects, host } = mountInput(state);
        element(host, '[data-focus-key~="riichi-pick"]').click();
        rightClick(board);
        expect(commands).toEqual([{ kind: "toggle_riichi_pick" }, { kind: "step_back" }]);
        expect(messages(effects)).toEqual([]);

        rightClick(board);
        expect(messages(effects)).toEqual([buildDiscardAction(120, waitId(state))]);
    });

    it("discards the draw despite a tsumo offer by Escape as by right-click, once per double press", () => {
        const state = checkpointState("own_turn_seat_1", "tsumo draw");
        const drawn = playDisplay(state, NO_PLAY_UI).board?.players[0].drawnTile?.tileId;
        assert(drawn !== undefined);
        const byKey = mountInput(state);
        keys(byKey.board, [{ key: "Escape" }, { key: "Escape" }]);
        const byMouse = mountInput(state);
        rightClick(byMouse.board);
        rightClick(byMouse.board);
        expect([messages(byKey.effects), messages(byMouse.effects)]).toEqual([
            [buildDiscardAction(drawn, waitId(state))],
            [buildDiscardAction(drawn, waitId(state))],
        ]);
    });

    it("lifts a tile on a finger's first tap, moves the lift, drops it elsewhere, and discards on the second tap", () => {
        const state = checkpointState("own_turn_seat_1", "rinshan");
        const [first, second] = discardableTiles(state);
        const { board, effects, host } = mountInput(state);
        expect([
            armedAfterTap(host, tileButton(host, first)),
            armedAfterTap(host, tileButton(host, second)),
            armedAfterTap(host, board),
        ]).toEqual([[first], [second], []]);
        expect(messages(effects)).toEqual([]);

        fingerTap(tileButton(host, first));
        fingerTap(tileButton(host, first));
        expect(messages(effects)).toEqual([buildDiscardAction(first, waitId(state))]);
    });

    it("discards on one mouse press", () => {
        const state = checkpointState("own_turn_seat_1", "rinshan");
        const [tileId] = discardableTiles(state);
        const { effects, host } = mountInput(state);
        const tile = tileButton(host, tileId);
        pointer(tile, "pointerdown", { button: 0 });
        pointer(tile, "pointerup", { button: 0 });
        tile.click();
        expect(messages(effects)).toEqual([buildDiscardAction(tileId, waitId(state))]);
    });

    it("lifts riichi's discard on a finger's first tap and declares on the second", () => {
        const state = checkpointState("own_turn_seat_1", "rinshan");
        const { commands, host } = mountInput(state);
        element(host, '[data-focus-key~="riichi-pick"]').click();
        const tileId = Number(element(host, ".hand-tile--declaring").dataset.tileId);
        expect(armedAfterTap(host, tileButton(host, tileId))).toEqual([tileId]);
        expect(commands.at(-1)?.kind).toBe("arm_tile");

        fingerTap(tileButton(host, tileId));
        expect(commands.at(-1)).toMatchObject({
            intent: { offer: { kind: "riichi", tileId } },
            kind: "intent",
        });
    });

    it("passes a call by right-click under open settings or the sticker picker, closing it with the same click, and does nothing on one inside the picker", () => {
        const state = checkpointState("call_prompt_seat_1", "prompt");
        const { board, commands, effects, host } = mountInput(state, SETTINGS_OPEN);
        rightClick(board);
        const picker = mountInput(state, { ...NO_PLAY_UI, stickersOpen: true });
        rightClick(element(picker.host, ".sticker-picker__panel"));
        const inside = messages(picker.effects);
        rightClick(picker.board);
        expect([
            messages(effects),
            commands.at(-1),
            host.querySelector(".game-menu__panel"),
        ]).toEqual([[buildPassAction(waitId(state))], { kind: "close_settings" }, null]);
        expect([inside, messages(picker.effects), picker.commands.at(-1)]).toEqual([
            [],
            [buildPassAction(waitId(state))],
            { kind: "close_stickers" },
        ]);
    });
});

function handChanged(
    state: LiveClient,
    change: (tiles: readonly number[]) => readonly number[],
): LiveClient {
    const players = state.table.players.map((player) =>
        player.seat === state.viewerSeat ? { ...player, tiles: change(player.tiles) } : player,
    );
    return { ...state, table: { ...state.table, players } };
}

async function showSettled(input: InputBoard, state: LiveClient): Promise<void> {
    input.show(state);
    await Promise.resolve();
}

describe("live board pointed tile", () => {
    it("points at the tile under the mouse, once per tile, and at none under a finger or off the board", () => {
        const { board, commands, host } = mountInput(
            checkpointState("full_turn_seat_1", "win offer"),
        );
        const tile = tileButton(host, NINE_PIN);
        pointer(tile, "pointerover", { pointerType: "touch" });
        expect(commands).toEqual([]);

        pointer(tile, "pointerover");
        pointer(tile, "pointermove");
        expect(host.querySelector(".board-tile-counts")).not.toBeNull();

        pointer(board, "pointerleave");
        expect(commands).toEqual([
            { kind: "hover_tile", tileId: NINE_PIN },
            { kind: "hover_tile", tileId: null },
        ]);
        expect(host.querySelector(".board-tile-counts")).toBeNull();
    });

    it("shows a resting mouse's tile's waits once the turn opens", () => {
        const { host, show } = mountInput(checkpointState("full_turn_seat_1", "discarded"));
        pointer(tileButton(host, NINE_PIN), "pointerover");
        expect(host.querySelector(".board-tile-counts")).toBeNull();

        show(checkpointState("full_turn_seat_1", "win offer"));
        expect(host.querySelector(".board-tile-counts")).not.toBeNull();
    });

    it("follows the tile that comes under a resting mouse as the hand changes, or none once its place is gone", async () => {
        const state = checkpointState("full_turn_seat_1", "win offer");
        const input = mountInput(state);
        pointer(tileButton(input.host, SIX_PIN), "pointerover");

        const played = handChanged(state, (tiles) => tiles.filter((id) => id !== FOUR_PIN));
        await showSettled(input, played);
        await showSettled(input, played);
        await showSettled(
            input,
            handChanged(state, (tiles) => tiles.slice(0, 1)),
        );

        expect(input.commands).toEqual(
            [SIX_PIN, SEVEN_PIN, null].map((tileId) => ({ kind: "hover_tile", tileId })),
        );
    });

    it("points at nothing in a game without hints", () => {
        const state = checkpointState("full_turn_seat_1", "win offer");
        const { commands, host } = mountInput({
            ...state,
            table: { ...state.table, options: { hints: false } },
        });
        pointer(tileButton(host, NINE_PIN), "pointerover");
        expect(commands).toEqual([]);
    });

    it("shows a tile's waits on a finger's first tap and discards it on the second", () => {
        const state = checkpointState("full_turn_seat_1", "win offer");
        const { effects, host } = mountInput(state);
        fingerTap(tileButton(host, NINE_PIN));
        expect(host.querySelector(".board-tile-counts")).not.toBeNull();
        expect(messages(effects)).toEqual([]);

        fingerTap(tileButton(host, NINE_PIN));
        expect(messages(effects)).toEqual([buildDiscardAction(NINE_PIN, waitId(state))]);
    });
});

describe("live board click outside open settings", () => {
    it("closes settings and discards on one mouse click on a tile, with no backdrop to catch it", () => {
        const state = checkpointState("own_turn_seat_1", "rinshan");
        const [tileId] = discardableTiles(state);
        const { effects, host } = mountInput(state, SETTINGS_OPEN);
        expect(host.querySelector(".game-menu__backdrop")).toBeNull();

        pointerClick(tileButton(host, tileId), "mouse");
        expect(messages(effects)).toEqual([buildDiscardAction(tileId, waitId(state))]);
        expect(host.querySelector(".game-menu__panel")).toBeNull();
    });

    it("closes settings and lifts the tile on a finger's tap, leaving the discard to the second", () => {
        const state = checkpointState("own_turn_seat_1", "rinshan");
        const [tileId] = discardableTiles(state);
        const { effects, host } = mountInput(state, SETTINGS_OPEN);

        pointerClick(tileButton(host, tileId), "touch");
        expect(host.querySelector(".game-menu__panel")).toBeNull();
        expect(host.querySelector(".hand-tile--armed")).not.toBeNull();
        expect(messages(effects)).toEqual([]);
    });

    it("closes settings and passes on one pointer click on a call's Pass", () => {
        const state = checkpointState("call_prompt_seat_1", "prompt");
        const { effects, host } = mountInput(state, SETTINGS_OPEN);
        pointerClick(element(host, ".decision-controls__action--pass"), "mouse");
        expect(messages(effects)).toEqual([buildPassAction(waitId(state))]);
        expect(host.querySelector(".game-menu__panel")).toBeNull();
    });

    it("presses a decision control by its digit under open settings, leaving them open", () => {
        const state = checkpointState("kan_choice_seat_1", "kan offer");
        const [first] = playDisplay(state, NO_PLAY_UI).actions;
        const { board, commands, host } = mountInput(state, SETTINGS_OPEN);
        key(board, { code: "Digit1", key: "1" });
        expect(commands).toEqual([first.command]);
        expect(host.querySelector(".game-menu__panel")).not.toBeNull();
    });

    it("answers a keyboard's activation of Pass under open settings", () => {
        const state = checkpointState("call_prompt_seat_1", "prompt");
        const { effects, host } = mountInput(state, SETTINGS_OPEN);
        element(host, ".decision-controls__action--pass").click();
        expect(messages(effects)).toEqual([buildPassAction(waitId(state))]);
    });
});

describe("live board keys", () => {
    it("moves focus across the whole hand while no tile plays, wrapping, by arrow or by D and A on a Russian layout, without sending anything", () => {
        const { board, effects } = mountInput(checkpointState("call_prompt_seat_1", "prompt"));
        const all = keyedControls(board, HAND_TILE_FOCUS_KEY);
        board.focus();
        key(board, { code: "KeyD", key: "в" });
        const first = document.activeElement;
        key(all[0], { code: "KeyA", key: "ф" });
        expect([
            keyedControls(board, PLAYABLE_TILE_FOCUS_KEY).length,
            first,
            document.activeElement,
            messages(effects),
        ]).toEqual([0, all[0], all.at(-1), []]);
    });

    it("presses a control by its digit, dropping a quick second tap of any digit", () => {
        const state = checkpointState("kan_choice_seat_1", "kan offer");
        const [first] = playDisplay(state, NO_PLAY_UI).actions;
        const { board, commands } = mountInput(state);
        key(board, { code: "Digit1", key: "1" });
        key(board, { code: "Digit1", key: "1" });
        expect(commands).toEqual([first.command]);
    });

    it("leaves a held digit's repeats, a numpad navigating with NumLock off and a modified digit alone", () => {
        const { board, commands } = mountInput(checkpointState("call_prompt_seat_1", "prompt"));
        key(board, { code: "Digit1", key: "1", repeat: true });
        key(board, { code: "Numpad1", key: "End" });
        key(board, { code: "Digit1", key: "!", shiftKey: true });
        expect(commands).toEqual([]);
    });
});

describe("live board gesture guards", () => {
    it("accepts an accessibility click after the pointer leaves without a press", () => {
        const state = checkpointState("call_prompt_seat_1", "prompt");
        const { board, effects, host } = mountInput(state);
        pointer(board, "pointerleave");
        element(host, ".decision-controls__action--pass").click();
        expect(messages(effects)).toEqual([buildPassAction(waitId(state))]);
    });

    it("drops a right press when a new decision arrives before release", () => {
        const { board, effects, show } = mountInput(
            checkpointState("call_prompt_seat_1", "prompt"),
        );
        pointer(board, "pointerdown");
        show(checkpointState("own_turn_seat_1", "rinshan"));
        pointer(board, "pointerup");
        expect(messages(effects)).toEqual([]);
    });

    it("cancels a right press released on another element or after leaving the board", () => {
        const { board, effects, host } = mountInput(
            checkpointState("call_prompt_seat_1", "prompt"),
        );
        pointer(board, "pointerdown");
        pointer(element(host, ".hand-tile"), "pointerup");
        pointer(board, "pointerdown");
        pointer(board, "pointerleave");
        pointer(board, "pointerup");
        expect(messages(effects)).toEqual([]);
    });

    it.each(["pointer", "keyboard"] as const)(
        "does not let a %s press activate a tile in the next decision",
        (input) => {
            const { effects, host, show } = mountInput(
                checkpointState("own_turn_seat_1", "rinshan"),
            );
            const tile = element(host, ".hand-tile--selectable");
            element(host, ".game-menu__toggle").focus();
            activate(input, tile, "down");
            tile.focus();
            show(checkpointState("call_prompt_seat_1", "turn"));
            const nextTile = element(host, ".hand-tile--selectable");
            activate(input, nextTile, "up");
            nextTile.click();
            expect(messages(effects)).toEqual([]);
        },
    );

    it("moves focus past kuikae-blocked tiles, wraps round the hand’s edges, without playing a tile", () => {
        const state = checkpointState("call_prompt_seat_1", "turn");
        const { board, effects } = mountInput(state);
        const all = keyedControls(board, HAND_TILE_FOCUS_KEY);
        const playable = keyedControls(board, PLAYABLE_TILE_FOCUS_KEY);
        key(all[0], { key: "ArrowRight" });
        expect([all.length > playable.length, document.activeElement]).toEqual([true, playable[0]]);
        key(playable[0], { key: "ArrowLeft" });
        const wrappedLeft = document.activeElement;
        key(playable.at(-1) ?? board, { key: "ArrowRight" });
        expect([wrappedLeft, document.activeElement, messages(effects)]).toEqual([
            playable.at(-1),
            playable[0],
            [],
        ]);
    });

    it("leaves modified shortcuts, field typing, and prevented events alone", () => {
        const { board, effects } = mountInput(checkpointState("call_prompt_seat_1", "prompt"));
        const field = document.createElement("input");
        board.append(field);
        key(field, { key: "Escape" });
        keys(board, [
            { ctrlKey: true, key: "Escape" },
            { isComposing: true, key: "Escape" },
        ]);
        pointer(board, "pointerdown", { shiftKey: true });
        pointer(board, "pointerup", { shiftKey: true });
        sendPreventedEscape(board);
        expect(messages(effects)).toEqual([]);
    });

    it("keeps the browser context menu shut but does nothing on a right-click when switched off", () => {
        const { board, effects } = mountInput(checkpointState("call_prompt_seat_1", "prompt"), {
            ...NO_PLAY_UI,
            rightClick: false,
        });
        rightClick(board);
        const menu = new MouseEvent("contextmenu", { bubbles: true, button: 2, cancelable: true });
        board.dispatchEvent(menu);
        expect([menu.defaultPrevented, messages(effects)]).toEqual([true, []]);
    });

    it("blocks a canceled primary press even after it returns to a new decision", () => {
        const { board, effects, host, show } = mountInput(
            checkpointState("own_turn_seat_1", "rinshan"),
        );
        pointer(element(host, ".hand-tile--selectable"), "pointerdown", { button: 0 });
        pointer(board, "pointerleave", { button: 0 });
        show(checkpointState("call_prompt_seat_1", "turn"));
        const tile = element(host, ".hand-tile--selectable");
        pointer(tile, "pointerup", { button: 0 });
        tile.click();
        expect(messages(effects)).toEqual([]);
    });

    it("allows a fresh native menu row activation after Enter opened settings", () => {
        const { host } = mountInput(checkpointState("call_prompt_seat_1", "prompt"));
        const toggle = element(host, ".game-menu__toggle");
        key(toggle, { key: "Enter" });
        toggle.click();
        key(toggle, { key: "Enter" }, "keyup");
        const row = element(host, ".game-menu__controls");
        key(row, { key: "Enter" });
        const click = new MouseEvent("click", { bubbles: true, cancelable: true });
        row.dispatchEvent(click);
        expect(click.defaultPrevented).toBe(false);
    });

    it.each([
        ["call_prompt_seat_1", "turn"],
        ["double_ron_seat_1", "round end"],
    ])("keeps %s's %s on explicit buttons", (scenario, checkpoint) => {
        const { board, effects } = mountInput(checkpointState(scenario, checkpoint));
        board.click();
        key(board, { key: "Escape" });
        rightClick(board);
        expect(messages(effects)).toEqual([]);
    });
});

describe("live board right-click settling", () => {
    it("keeps a double right-click from passing a call and discarding the draw that follows", () => {
        const call = checkpointState("call_prompt_seat_1", "prompt");
        const turn = checkpointState("own_turn_seat_1", "rinshan");
        const { board, effects, show } = mountInput(call);
        rightPress(board);
        show(turn);
        rightPressBeforeSettled(board);
        rightPressBeforeSettled(board);
        expect(messages(effects)).toEqual([buildPassAction(waitId(call))]);

        rightClick(board);
        expect(messages(effects)).toEqual([
            buildPassAction(waitId(call)),
            buildDiscardAction(120, waitId(turn)),
        ]);
    });
});
