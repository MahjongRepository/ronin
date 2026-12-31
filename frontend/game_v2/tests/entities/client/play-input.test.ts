import { nothing, render } from "lit-html";
import { afterEach, assert, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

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
import { replaceDecision } from "@/entities/client/model/pending";
import { NOTICE_MS, PANEL_NOTICE_MS } from "@/entities/client/ui/opening-notice";
import { SHORTCUT_SETTLE_MS } from "@/entities/client/ui/play-input";
import { HELD_PANEL_DELAY_MS } from "@/entities/table";
import { hideFor } from "@/entities/table/ui/tile-hold-player";
import { DRAWN_SLOT_CLASS, HAND_TILE_FOCUS_KEY, PLAYABLE_TILE_FOCUS_KEY } from "@/entities/tile";
import { keyedControls } from "@/shared/lib";
import {
    type ClientMessage,
    buildChiAction,
    buildConfirmRoundAction,
    buildDiscardAction,
    buildPassAction,
} from "@/shared/protocol";

const NINE_PIN = 68;
const manualClock = new ManualClock();
const inputClock = steadyClockOn(manualClock);
const SETTINGS_OPEN: PlayUi = { ...NO_PLAY_UI, settingsOpen: true };
const TWO_CLICKS: PlayUi = { ...NO_PLAY_UI, input: { ...NO_PLAY_UI.input, discardClicks: "two" } };
const DOUBLE_CLICK: PlayUi = { ...NO_PLAY_UI, input: { ...NO_PLAY_UI.input, doubleClick: true } };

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
                links: {
                    achievements: "/achievements",
                    confirm: "/games/g/continue",
                    replay: "/play/history/g",
                },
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

beforeEach(() => {
    vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => {
        frame(0);
        return 0;
    });
});

afterEach(() => {
    vi.unstubAllGlobals();
});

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

function fingerTap(target: HTMLElement, clientX = 0): void {
    const finger = { button: 0, pointerType: "touch" };
    pointer(target, "pointerdown", finger);
    pointer(target, "pointerup", finger);
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX }));
}

function pointerClick(
    target: HTMLElement,
    pointerType: "mouse" | "touch",
    detail = 1,
    init: MouseEventInit = {},
): void {
    const press = { button: 0, pointerType, ...init };
    pointer(target, "pointerdown", press);
    pointer(target, "pointerup", press);
    target.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, detail, ...init }),
    );
}

function doubleClick(
    target: HTMLElement,
    pointerType: "mouse" | "touch" = "mouse",
    at: MouseEventInit = {},
): void {
    pointerClick(target, pointerType, 1, at);
    pointerClick(target, pointerType, 2, at);
    target.dispatchEvent(
        new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2, ...at }),
    );
}

function discardableTiles(state: LiveClient): readonly [number, number] {
    const [first, second] = playDisplay(state, NO_PLAY_UI).tileIntents.keys();
    assert(first !== undefined && second !== undefined);
    return [first, second];
}

function tileButton(host: HTMLElement, tileId: number): HTMLElement {
    return element(host, `[data-tile-id="${tileId}"]`);
}

function armedTiles(host: HTMLElement): number[] {
    return [...host.querySelectorAll<HTMLElement>(".hand-tile--armed")].map((button) =>
        Number(button.dataset.tileId),
    );
}

function liftedTiles(host: HTMLElement): number[] {
    return [...host.querySelectorAll<HTMLElement>(".hand-tile--lifted")].map((button) =>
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
    it("passes the call under a fresh page's resume screen on J then Space, leaving the screen up", () => {
        const state = resumedOver("reconnect_seat_1", "prompt re-sent");
        assert(state.opening.kind === "showing" && state.opening.cause === "resume");
        const { board, effects, host } = mountInput(state);
        passTime(2 * NOTICE_MS);
        letter(board, "KeyJ");
        letter(board, "Space");

        expect(messages(effects)).toEqual([buildPassAction(waitId(state))]);
        expect(host.querySelector(".seating")).not.toBeNull();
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

    it("discards the draw despite a tsumo offer by right-click, once per double press, never by Escape", () => {
        const state = checkpointState("own_turn_seat_1", "tsumo draw");
        const drawn = playDisplay(state, NO_PLAY_UI).board?.players[0].drawnTile?.tileId;
        assert(drawn !== undefined);
        const { board, effects } = mountInput(state);
        passTime(2 * NOTICE_MS);
        key(board, { key: "Escape" });
        expect(messages(effects)).toEqual([]);

        rightClick(board);
        rightClick(board);
        expect(messages(effects)).toEqual([buildDiscardAction(drawn, waitId(state))]);
    });

    it("answers nothing by right-click while the controls are hidden, and guards a mouse's press from the frame that shows them, though their hold was restarted", () => {
        const frames: FrameRequestCallback[] = [];
        vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
        function paint(): void {
            for (const frame of frames.splice(0)) {
                frame(0);
            }
        }
        const state = checkpointState("chankan_robbed_seat_3", "chankan prompt");
        const { board, effects, host } = mountInput(state);
        const controls = element(host, ".decision-controls");
        const hold = hideFor(controls, 200);
        hold.pause();
        hold.currentTime = 85;
        paint();
        hold.currentTime = 0;
        passTime(150);
        paint();
        rightClick(board);
        expect(messages(effects)).toEqual([]);

        hold.currentTime = 200;
        paint();
        const pass = element(host, ".decision-controls__action--pass");
        passTime(NOTICE_MS - 1);
        pointerClick(pass, "mouse");
        expect(messages(effects)).toEqual([]);
        rightClick(board);
        expect(messages(effects)).toEqual([buildPassAction(waitId(state))]);
    });

    it.each([
        { pointerType: "touch", tapper: "a finger's", ui: NO_PLAY_UI },
        { pointerType: "mouse", tapper: "a mouse's, set to two clicks,", ui: TWO_CLICKS },
    ] as const)(
        "lifts a tile on $tapper first tap, moves the lift, drops it elsewhere, and discards on the second tap",
        ({ pointerType, ui }) => {
            const state = checkpointState("own_turn_seat_1", "rinshan");
            const [first, second] = discardableTiles(state);
            const { board, effects, host } = mountInput(state, ui);
            passTime(2 * NOTICE_MS);
            pointerClick(tileButton(host, first), pointerType);
            expect(armedTiles(host)).toEqual([first]);
            pointerClick(tileButton(host, second), pointerType);
            expect(armedTiles(host)).toEqual([second]);
            pointerClick(board, pointerType);
            expect(armedTiles(host)).toEqual([]);
            expect(messages(effects)).toEqual([]);

            pointerClick(tileButton(host, first), pointerType);
            pointerClick(tileButton(host, first), pointerType);
            expect(messages(effects)).toEqual([buildDiscardAction(first, waitId(state))]);
        },
    );

    it("lifts, never discards, a tile on a mouse's Shift+click set to two clicks", () => {
        const state = checkpointState("own_turn_seat_1", "rinshan");
        const [first] = discardableTiles(state);
        const { effects, host } = mountInput(state, TWO_CLICKS);
        passTime(2 * NOTICE_MS);
        pointerClick(tileButton(host, first), "mouse", 1, { shiftKey: true });
        expect(armedTiles(host)).toEqual([first]);
        expect(messages(effects)).toEqual([]);
    });

    it("lifts a waiting tile by finger off the turn, moves or drops the lift, and keeps it into the turn, where one tap on it discards", () => {
        const waiting = checkpointState("call_prompt_seat_1", "prompt");
        const turn = checkpointState("call_prompt_seat_1", "turn re-sent");
        const { board, effects, host, show } = mountInput(waiting);
        const [first, second] = discardableTiles(turn);
        fingerTap(tileButton(host, first));
        expect(liftedTiles(host)).toEqual([first]);
        fingerTap(tileButton(host, second));
        expect(liftedTiles(host)).toEqual([second]);
        fingerTap(tileButton(host, second));
        expect(liftedTiles(host)).toEqual([]);
        fingerTap(tileButton(host, first));
        fingerTap(board);
        expect(liftedTiles(host)).toEqual([]);

        fingerTap(element(host, '[data-focus-key~="chi"]'));
        fingerTap(tileButton(host, first));
        expect(liftedTiles(host)).toEqual([first]);
        show(turn);
        expect(armedTiles(host)).toEqual([first]);
        passTime(2 * NOTICE_MS);
        fingerTap(tileButton(host, first));
        expect(messages(effects)).toEqual([buildDiscardAction(first, waitId(turn))]);
    });

    it("puts a lifted tile down, answering nothing, on a finger's press too soon after the turn or an offer opened to be meant for it", () => {
        const turn = checkpointState("call_prompt_seat_1", "turn re-sent");
        const offer = checkpointState("call_prompt_seat_1", "prompt");
        const [tileId] = discardableTiles(turn);
        const idle = checkpointState("call_prompt_seat_1", "dealt");
        for (const [opened, target] of [
            [turn, `[data-tile-id="${tileId}"]`],
            [offer, ".decision-controls__action--pass"],
        ] as const) {
            const { effects, host, show } = mountInput(idle);
            fingerTap(tileButton(host, tileId));
            expect(liftedTiles(host)).toEqual([tileId]);
            show(opened);
            passTime(NOTICE_MS - 1);
            fingerTap(element(host, target));
            expect(messages(effects)).toEqual([]);
            expect([...armedTiles(host), ...liftedTiles(host)]).toEqual([]);
        }
    });

    it("sends nothing on two quick taps on a tile as the turn opens, nor loses a tap on a call button away from the lifted tile", () => {
        const turn = checkpointState("call_prompt_seat_1", "turn re-sent");
        const [tileId] = discardableTiles(turn);
        const unseen = mountInput(turn);
        fingerTap(tileButton(unseen.host, tileId));
        fingerTap(tileButton(unseen.host, tileId));
        expect(messages(unseen.effects)).toEqual([]);

        const offer = checkpointState("call_prompt_seat_1", "prompt");
        const { effects, host, show } = mountInput(checkpointState("call_prompt_seat_1", "dealt"));
        fingerTap(tileButton(host, tileId));
        show(offer);
        fingerTap(element(host, ".decision-controls__action--pass"), 500);
        expect(messages(effects)).toEqual([buildPassAction(waitId(offer))]);
    });

    it("discards a lifted tile on the tap that closes the sticker picker, long after the turn opened", () => {
        const state = checkpointState("own_turn_seat_1", "rinshan");
        const [tileId] = discardableTiles(state);
        const { effects, host } = mountInput(state);
        passTime(2 * NOTICE_MS);
        fingerTap(tileButton(host, tileId));
        fingerTap(element(host, ".sticker-picker__toggle"));
        const tile = tileButton(host, tileId);
        pointerClick(tile, "touch");
        expect(messages(effects)).toEqual([buildDiscardAction(tileId, waitId(state))]);
    });

    it("passes a call by right-click under open settings or the sticker picker, closing it with the same click, and does nothing on one inside the picker", () => {
        const state = checkpointState("call_prompt_seat_1", "prompt");
        const { board, commands, effects, host } = mountInput(state, SETTINGS_OPEN);
        rightClick(board);
        const picker = mountInput(state, { ...NO_PLAY_UI, stickersOpen: true });
        rightClick(element(picker.host, ".sticker-picker__panel"));
        const inside = messages(picker.effects);
        rightClick(picker.board);
        expect(messages(effects)).toEqual([buildPassAction(waitId(state))]);
        expect(commands.at(-1)).toEqual({ kind: "close_settings" });
        expect(host.querySelector(".game-menu__panel")).toBeNull();
        expect(inside).toEqual([]);
        expect(messages(picker.effects)).toEqual([buildPassAction(waitId(state))]);
        expect(picker.commands.at(-1)).toEqual({ kind: "close_stickers" });
    });
});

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
});

const SLOT_PITCH = 40;

/** Lay every slot of a row out `SLOT_PITCH` apart by its place, as a browser would draw the hand. */
function layRowsOut(): void {
    const spy = vi
        .spyOn(HTMLElement.prototype, "getBoundingClientRect")
        .mockImplementation(function slotBox(this: HTMLElement) {
            const place = [...(this.parentElement?.children ?? [])].indexOf(this);
            return new DOMRect(place * SLOT_PITCH, 0, SLOT_PITCH - 2, 52);
        });
    onTestFinished(() => spy.mockRestore());
}

function rowIds(host: HTMLElement): number[] {
    return [...host.querySelectorAll<HTMLElement>(".board-area--bottom-hand .hand-tile")]
        .filter((slot) => !slot.classList.contains(DRAWN_SLOT_CLASS))
        .map((slot) => Number(slot.dataset.tileId));
}

interface Glide {
    readonly endWith?: "release" | "escape" | "keys";
    readonly pointerType?: string;
}

/** Press a tile, move through `path` (offsets from the press), release where it ends, and click as a browser would. */
function glide(
    tile: HTMLElement,
    path: readonly (readonly [number, number])[],
    { endWith = "release", pointerType = "mouse" }: Glide = {},
): void {
    const press = { button: 0, clientX: 10, clientY: 20, pointerType };
    function at([across, down]: readonly [number, number]): PointerEventInit {
        return { ...press, clientX: press.clientX + across, clientY: press.clientY + down };
    }
    pointer(tile, "pointerdown", press);
    for (const step of path) {
        pointer(tile, "pointermove", at(step));
    }
    if (endWith === "escape") {
        key(tile, { key: "Escape" });
    }
    if (endWith === "keys") {
        key(tile, { key: "Enter", shiftKey: true });
        key(tile, { key: " " });
        tile.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 }));
    }
    pointer(tile, "pointerup", at(path.at(-1) ?? [0, 0]));
    tile.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
}

function drag(tile: HTMLElement, across: number, options: Glide = {}): void {
    glide(
        tile,
        [
            [across / 2, 0],
            [across, 0],
        ],
        options,
    );
}

function sortSwitchOn(host: HTMLElement): string | null {
    return element(host, ".play-switch--auto-sort").getAttribute("aria-checked");
}

describe("live board hand drag", () => {
    it("lays a row tile in a new place by mouse or finger without lifting or playing it, puts it back on Escape, and takes no key while held", () => {
        layRowsOut();
        const state = checkpointState("own_turn_seat_1", "first draw");
        const { effects, host } = mountInput(state);
        const [first, second, third, ...rest] = rowIds(host);
        assert(first !== undefined && second !== undefined && third !== undefined);

        drag(tileButton(host, first), 2 * SLOT_PITCH);
        expect(rowIds(host)).toEqual([second, third, first, ...rest]);
        expect(sortSwitchOn(host)).toBe("false");

        drag(tileButton(host, third), -SLOT_PITCH, { pointerType: "touch" });
        expect(rowIds(host)).toEqual([third, second, first, ...rest]);
        expect(armedTiles(host)).toEqual([]);

        drag(tileButton(host, first), 3 * SLOT_PITCH, { endWith: "escape" });
        expect(rowIds(host)).toEqual([third, second, first, ...rest]);

        drag(tileButton(host, second), SLOT_PITCH, { endWith: "keys" });
        expect(rowIds(host)).toEqual([third, first, second, ...rest]);
        expect(messages(effects)).toEqual([]);
    });

    it("plays nothing on a press that strayed without dragging, and drops a finger's lift once a drag starts", () => {
        layRowsOut();
        const state = checkpointState("own_turn_seat_1", "first draw");
        const { effects, host } = mountInput(state);
        const row = rowIds(host);
        const [first] = row;
        assert(first !== undefined);

        glide(tileButton(host, first), [
            [5, -12],
            [5, -32],
        ]);
        expect(rowIds(host)).toEqual(row);

        fingerTap(tileButton(host, first));
        glide(
            tileButton(host, first),
            [
                [2 * SLOT_PITCH, 0],
                [0, 0],
            ],
            { pointerType: "touch" },
        );
        expect(armedTiles(host)).toEqual([]);
        expect(sortSwitchOn(host)).toBe("true");

        fingerTap(tileButton(host, first));
        expect(armedTiles(host)).toEqual([first]);
        expect(messages(effects)).toEqual([]);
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
});

function letter(target: HTMLElement, code: string, init: KeyboardEventInit = {}): void {
    const press = { code, key: code === "Space" ? " " : "Process", ...init };
    key(target, press);
    key(target, press, "keyup");
}

function letterOf(state: LiveClient, tileId: number): string {
    const found = [...playDisplay(state, NO_PLAY_UI).letterKeys].find(
        ([, pick]) => pick.kind === "tile" && pick.tileId === tileId,
    );
    assert(found !== undefined);
    return found[0];
}

function pickedActions(host: HTMLElement): string[] {
    return [...host.querySelectorAll(".decision-controls__action--picked")].map(
        (button) => button.getAttribute("aria-label") ?? "",
    );
}

describe("live board letter keys", () => {
    it("picks a tile by its place whatever the keyboard's language, discards it on Space, once, never on a held key or a click that began before its key picked it, and turns a switch only with Shift", () => {
        const state = checkpointState("own_turn_seat_1", "rinshan");
        const [, tileId] = discardableTiles(state);
        const { board, commands, effects, host } = mountInput(state, NO_PLAY_UI);
        passTime(2 * NOTICE_MS);
        key(board, { code: letterOf(state, tileId), key: "ц" });
        letter(board, letterOf(state, tileId), { repeat: true });
        letter(board, "KeyZ");
        expect(armedTiles(host)).toEqual([tileId]);
        expect(messages(effects)).toEqual([]);

        const [held] = discardableTiles(state);
        pointer(tileButton(host, held), "pointerdown", { button: 0 });
        letter(board, letterOf(state, held));
        pointer(tileButton(host, held), "pointerup", { button: 0 });
        tileButton(host, held).dispatchEvent(
            new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }),
        );
        expect(messages(effects)).toEqual([]);
        letter(board, letterOf(state, tileId));

        letter(board, "Space");
        letter(board, "Space", { repeat: true });
        letter(board, "KeyZ", { shiftKey: true });
        expect(messages(effects)).toEqual([buildDiscardAction(tileId, waitId(state))]);
        expect(commands.at(-1)).toEqual({ kind: "toggle_auto_sort" });
    });

    it("carries a tile picked off the turn into a plain turn, playing it on a Space only once the turn could be seen, never into a turn offering tsumo", () => {
        const dealt = checkpointState("call_prompt_seat_1", "dealt");
        const turn = checkpointState("call_prompt_seat_1", "turn re-sent");
        const [tileId] = discardableTiles(turn);
        const plain = mountInput(dealt, NO_PLAY_UI);
        letter(plain.board, letterOf(dealt, tileId));
        plain.show(turn);
        passTime(NOTICE_MS - 1);
        letter(plain.board, "Space");
        expect(messages(plain.effects)).toEqual([]);
        expect(armedTiles(plain.host)).toEqual([tileId]);
        passTime(NOTICE_MS);
        letter(plain.board, "Space");
        expect(messages(plain.effects)).toEqual([buildDiscardAction(tileId, waitId(turn))]);

        const before = checkpointState("first_turn_win_seat_1", "tenhou deal");
        const tsumo = checkpointState("first_turn_win_seat_1", "tenhou draw");
        const [kept] = discardableTiles(tsumo);
        const offered = mountInput(before, NO_PLAY_UI);
        letter(offered.board, letterOf(before, kept));
        expect(liftedTiles(offered.host)).toEqual([kept]);
        offered.show(tsumo);
        passTime(2 * NOTICE_MS);
        letter(offered.board, "Space");
        expect(messages(offered.effects)).toEqual([]);
        expect(armedTiles(offered.host)).toEqual([]);
    });

    it("drops a carried tile as a call opens, sends nothing on Space or L there, takes back every quick J with L, and passes only on J then Space, even from a focused switch", () => {
        const dealt = checkpointState("call_prompt_seat_1", "dealt");
        const prompt = checkpointState("call_prompt_seat_1", "prompt");
        const [tileId] = discardableTiles(checkpointState("call_prompt_seat_1", "turn re-sent"));
        const { board, effects, host, show } = mountInput(dealt, NO_PLAY_UI);
        letter(board, letterOf(dealt, tileId));
        expect(liftedTiles(host)).toEqual([tileId]);
        show(prompt);
        expect(liftedTiles(host)).toEqual([]);
        passTime(2 * NOTICE_MS);
        letter(board, "Space");
        letter(board, "KeyL");
        letter(board, "KeyJ");
        letter(board, "KeyL");
        letter(board, "KeyJ");
        letter(board, "KeyL");
        letter(board, "Space");
        letter(board, "KeyL");
        expect(messages(effects)).toEqual([]);

        const autoWin = element(host, ".play-switch--auto-win");
        autoWin.focus();
        letter(autoWin, "KeyJ");
        expect(pickedActions(host)).toHaveLength(1);
        letter(
            document.activeElement instanceof HTMLElement ? document.activeElement : board,
            "Space",
        );
        expect(autoWin.getAttribute("aria-checked")).toBe("false");
        expect(messages(effects)).toEqual([buildPassAction(waitId(prompt))]);
    });

    it("passes a call on Escape only once the offer could be seen and the last step back or pass has settled, never on L", () => {
        const prompt = checkpointState("call_prompt_seat_1", "prompt");
        const decision = decisionOf(prompt);
        assert(decision !== null);
        const next = replaceDecision(prompt, { ...decision, waitId: decision.waitId + 1 });
        const { board, effects, show } = mountInput(prompt, NO_PLAY_UI);
        passTime(NOTICE_MS - 1);
        key(board, { key: "Escape" });
        passTime(NOTICE_MS);
        letter(board, "KeyJ");
        letter(board, "KeyL");
        passTime(SHORTCUT_SETTLE_MS / 2);
        key(board, { key: "Escape" });
        passTime(SHORTCUT_SETTLE_MS);
        letter(board, "KeyL");
        key(board, { key: "Escape", repeat: true });
        expect(messages(effects)).toEqual([]);

        const passed = [buildPassAction(waitId(prompt))];
        key(board, { key: "Escape" });
        expect(messages(effects)).toEqual(passed);
        show(next);
        passTime(SHORTCUT_SETTLE_MS / 2);
        key(board, { key: "Escape" });
        expect(messages(effects)).toEqual(passed);
        passTime(SHORTCUT_SETTLE_MS);
        key(board, { key: "Escape" });
        expect(messages(effects)).toEqual([...passed, buildPassAction(waitId(next))]);
    });

    it.each([
        ["a settings field", SETTINGS_OPEN, ".game-menu input[type=range]", {}],
        [
            "a dialog with Shift",
            { ...NO_PLAY_UI, controlsHelp: true },
            ".controls-help__close",
            { shiftKey: true },
        ],
    ])(
        "passes no call on an Escape right after one that closed %s",
        (_closed, ui, selector, held) => {
            const { board, commands, effects, host } = mountInput(
                checkpointState("call_prompt_seat_1", "prompt"),
                ui,
            );
            passTime(2 * NOTICE_MS);
            key(element(host, selector), { key: "Escape", ...held });
            expect(commands).toHaveLength(1);
            passTime(SHORTCUT_SETTLE_MS / 2);
            key(board, { key: "Escape" });
            expect(messages(effects)).toEqual([]);
            passTime(SHORTCUT_SETTLE_MS);
            key(board, { key: "Escape" });
            expect(messages(effects)).toHaveLength(1);
        },
    );

    it("passes no call on Escape while a rejoined game's opening screen still covers it", () => {
        const { board, effects } = mountInput(
            {
                ...checkpointState("call_prompt_seat_1", "prompt"),
                opening: { cause: "resume", kind: "showing", until: Number.POSITIVE_INFINITY },
            },
            NO_PLAY_UI,
        );
        passTime(2 * NOTICE_MS);
        key(board, { key: "Escape" });
        expect(messages(effects)).toEqual([]);
    });

    it("never passes an offered ron on Escape", () => {
        const { board, effects } = mountInput(
            checkpointState("own_turn_seat_1", "ron prompt"),
            NO_PLAY_UI,
        );
        passTime(2 * NOTICE_MS);
        key(board, { key: "Escape" });
        expect(messages(effects)).toEqual([]);
    });

    it("discards the draw or passes a call on Space twice, does nothing on it while a win is offered, and discards a tile on its key twice even then", () => {
        const turn = checkpointState("own_turn_seat_1", "rinshan");
        const drawn = playDisplay(turn, NO_PLAY_UI).board?.players[0].drawnTile?.tileId;
        assert(drawn !== undefined);
        const call = checkpointState("call_prompt_seat_1", "prompt");
        const win = checkpointState("first_turn_win_seat_1", "tenhou draw");
        const [tileId] = discardableTiles(win);
        const presses = [
            [turn, "Space"],
            [call, "Space"],
            [win, "Space"],
            [win, letterOf(win, tileId)],
        ] as const;
        const sent = presses.map(([state, code]) => {
            const { board, effects } = mountInput(state, NO_PLAY_UI);
            passTime(2 * NOTICE_MS);
            letter(board, code);
            letter(board, code);
            return messages(effects);
        });
        expect(sent).toEqual([
            [buildDiscardAction(drawn, waitId(turn))],
            [buildPassAction(waitId(call))],
            [],
            [buildDiscardAction(tileId, waitId(win))],
        ]);
    });

    it("opens a call's choice on its letter, picks an option by the tile row for Space or Enter, taking the focus off the first, and drops the pick on a key mapped to nothing", () => {
        const state = checkpointState("call_prompt_seat_1", "prompt");
        const { board, effects, host } = mountInput(state, NO_PLAY_UI);
        passTime(2 * NOTICE_MS);
        letter(board, "KeyD");
        letter(board, "KeyW");
        letter(board, "KeyG");
        letter(board, "Space");
        expect(pickedActions(host)).toEqual([]);
        expect(messages(effects)).toEqual([]);

        element(host, ".decision-controls__action").focus();
        letter(
            document.activeElement instanceof HTMLElement ? document.activeElement : board,
            "KeyW",
        );
        expect(document.activeElement).toBe(board);
        key(board, { key: "Enter" });
        expect(messages(effects)).toEqual([buildChiAction(8, [4, 12], waitId(state))]);
    });
});

function handTileIds(host: HTMLElement, focusKey: string): number[] {
    return keyedControls(element(host, ".game-board"), focusKey).map((tile) =>
        Number(tile.dataset.tileId),
    );
}

describe("live board arrows", () => {
    it.each(["Space", "Enter"])(
        "moves the pick a letter made to its neighbour, and %s sends the moved pick",
        (send) => {
            const state = checkpointState("own_turn_seat_1", "rinshan");
            const { board, effects, host } = mountInput(state);
            passTime(2 * NOTICE_MS);
            const tiles = handTileIds(host, PLAYABLE_TILE_FOCUS_KEY);
            letter(board, letterOf(state, tiles[2]));
            key(board, { key: "ArrowRight" });
            key(board, { key: "ArrowRight" });
            key(board, { key: "ArrowLeft" });
            expect(armedTiles(host)).toEqual([tiles[3]]);
            expect(messages(effects)).toEqual([]);

            key(board, { code: send, key: send === "Space" ? " " : send });
            key(board, { code: send, key: send === "Space" ? " " : send, repeat: true });
            expect(messages(effects)).toEqual([buildDiscardAction(tiles[3], waitId(state))]);
        },
    );

    it.each(["Space", "Enter"])(
        "drops the pick as Tab focuses a tile or a call's button, leaving %s to press what is focused",
        (code) => {
            const turn = checkpointState("own_turn_seat_1", "rinshan");
            const call = checkpointState("call_prompt_seat_1", "prompt");
            const picks = [
                {
                    focused: `[data-focus-key~="${PLAYABLE_TILE_FOCUS_KEY}"]`,
                    pick: "KeyT",
                    state: turn,
                },
                {
                    focused: ".decision-controls__action:not(.decision-controls__action--pass)",
                    pick: "KeyJ",
                    state: call,
                },
            ];
            for (const { focused, pick, state } of picks) {
                const { board, effects, host } = mountInput(state);
                passTime(2 * NOTICE_MS);
                letter(board, pick);
                expect([...armedTiles(host), ...pickedActions(host)]).toHaveLength(1);

                const control = element(host, focused);
                control.focus();
                const press = key(control, { code, key: code === "Space" ? " " : code });
                expect(press.defaultPrevented).toBe(false);
                expect([...armedTiles(host), ...pickedActions(host)]).toEqual([]);
                expect(messages(effects)).toEqual([]);
            }
        },
    );

    it("skips kuikae-blocked tiles and wraps round the hand's edges", () => {
        const { board, effects, host } = mountInput(checkpointState("call_prompt_seat_1", "turn"));
        const playable = handTileIds(host, PLAYABLE_TILE_FOCUS_KEY);
        expect(handTileIds(host, HAND_TILE_FOCUS_KEY).length).toBeGreaterThan(playable.length);
        const picked = ["ArrowRight", "ArrowLeft", "ArrowRight"].map((arrow) => {
            key(board, { key: arrow });
            return armedTiles(host);
        });
        expect(picked).toEqual([[playable[0]], [playable.at(-1)], [playable[0]]]);
        expect(messages(effects)).toEqual([]);
    });

    it("picks among the whole hand off the turn, no tile under a call, and among the options of a call's choice", () => {
        const waiting = checkpointState("call_prompt_seat_1", "dealt");
        const { board, effects, host, show } = mountInput(waiting);
        key(board, { key: "ArrowRight" });
        expect(liftedTiles(host)).toEqual([handTileIds(host, HAND_TILE_FOCUS_KEY)[0]]);

        const prompt = checkpointState("call_prompt_seat_1", "prompt");
        show(prompt);
        passTime(2 * NOTICE_MS);
        key(board, { key: "ArrowRight" });
        expect([...liftedTiles(host), ...pickedActions(host)]).toEqual([]);

        letter(board, "KeyD");
        key(board, { key: "ArrowRight" });
        key(board, { key: "ArrowRight" });
        key(board, { key: "Enter" });
        expect(messages(effects)).toEqual([buildChiAction(8, [4, 12], waitId(prompt))]);
    });
});

describe("live board game end keys", () => {
    it.each(["Space", "Enter"])(
        "goes on from the final standings on %s from the board, never on a press meant for the result before them",
        (code) => {
            const state = checkpointState("final_round_seat_1", "game end");
            const { board, host } = mountInput(state);
            const press = { code, key: code === "Space" ? " " : code };
            passTime(HELD_PANEL_DELAY_MS + 2 * PANEL_NOTICE_MS);
            key(board, press);
            const onward = vi.fn((event: Event) => event.preventDefault());
            element(host, '.seating--end a[href="/games/g/continue"]').addEventListener(
                "click",
                onward,
            );
            key(board, press);
            expect(onward).not.toHaveBeenCalled();

            passTime(2 * PANEL_NOTICE_MS);
            keys(board, [press, { ...press, repeat: true }]);
            expect(onward).toHaveBeenCalledOnce();
        },
    );
});

describe("live board new rank", () => {
    it("leaves the certificate on no press meant for the OK that opened it", () => {
        const ended = stepGameClient(checkpointState("final_round_seat_1", "game end"), {
            at: 0,
            intent: { type: "confirm_result" },
            kind: "intent",
        }).state;
        const { board, host } = mountInput({
            ...ended,
            rankedSettled: {
                after: { needed: 800, points: 400, rank: "4d" },
                before: { needed: 600, points: 550, rank: "3d" },
                change: "up",
                type: "ranked_settled",
            },
        });
        const enter = { code: "Enter", key: "Enter" };
        passTime(HELD_PANEL_DELAY_MS + 2 * PANEL_NOTICE_MS);
        key(board, enter);
        const wayOn = element(host, '.new-rank a[href="/games/g/continue"]');
        const onward = vi.fn((event: Event) => event.preventDefault());
        wayOn.addEventListener("click", onward);
        key(board, enter);
        pointerClick(wayOn, "mouse");
        expect(onward).not.toHaveBeenCalled();

        passTime(2 * PANEL_NOTICE_MS);
        pointerClick(wayOn, "mouse");
        expect(onward).toHaveBeenCalledOnce();
    });
});

describe("live board result keys", () => {
    it.each(["Space", "Enter"])(
        "turns a double ron's page and confirms it on %s from the board, never before the result could be seen",
        (code) => {
            const state = checkpointState("double_ron_seat_1", "round end");
            const owed = roundConfirmOf(state);
            assert(owed?.kind === "owed");
            const { board, commands, effects } = mountInput(state);
            const press = { code, key: code === "Space" ? " " : code };
            passTime(HELD_PANEL_DELAY_MS + PANEL_NOTICE_MS / 2);
            key(board, press);
            expect(commands).toEqual([]);

            passTime(PANEL_NOTICE_MS);
            keys(board, [press, { ...press, repeat: true }]);
            expect(messages(effects)).toEqual([]);
            key(board, press);
            expect(messages(effects)).toEqual([buildConfirmRoundAction(owed.waitId)]);
        },
    );

    it("starts a result's wait only once the notices' sheet over it closes", () => {
        const state = checkpointState("own_turn_seat_1", "round end");
        const owed = roundConfirmOf(state);
        assert(owed?.kind === "owed");
        const { board, effects } = mountInput(state, {
            ...NO_PLAY_UI,
            noticeSheet: "tile_sprite",
            tileSprite: "failed",
        });
        passTime(HELD_PANEL_DELAY_MS + 2 * PANEL_NOTICE_MS);
        key(board, { key: "Escape" });
        key(board, { key: "Enter" });
        expect(messages(effects)).toEqual([]);

        passTime(2 * PANEL_NOTICE_MS);
        key(board, { key: "Enter" });
        expect(messages(effects)).toEqual([buildConfirmRoundAction(owed.waitId)]);
    });

    it("confirms a result once from its focused OK and from a hand tile left focused", () => {
        const state = checkpointState("own_turn_seat_1", "round end");
        const owed = roundConfirmOf(state);
        assert(owed?.kind === "owed");
        const sent = [".round-end-result__confirm", ".hand-tile"].map((selector) => {
            const { effects, host } = mountInput(state);
            passTime(HELD_PANEL_DELAY_MS + 2 * PANEL_NOTICE_MS);
            key(element(host, selector), { code: "Enter", key: "Enter" });
            return messages(effects);
        });
        const confirmed = [buildConfirmRoundAction(owed.waitId)];
        expect(sent).toEqual([confirmed, confirmed]);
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

    it("leaves modified shortcuts, field typing, and prevented events alone", () => {
        const state = checkpointState("call_prompt_seat_1", "prompt");
        const { board, effects } = mountInput(state);
        passTime(2 * NOTICE_MS);
        const field = document.createElement("input");
        board.append(field);
        letter(board, "KeyJ");
        key(field, { key: "Escape" });
        key(board, { ctrlKey: true, key: "Escape" });
        letter(field, "KeyL");
        letter(board, "KeyL", { ctrlKey: true });
        pointer(board, "pointerdown", { shiftKey: true });
        pointer(board, "pointerup", { shiftKey: true });
        sendPreventedEscape(board);
        letter(field, "Space");
        expect(messages(effects)).toEqual([]);

        letter(board, "Space");
        expect(messages(effects)).toEqual([buildPassAction(waitId(state))]);
    });

    it("keeps the browser context menu shut but does nothing on a right-click when switched off", () => {
        const { board, effects } = mountInput(checkpointState("call_prompt_seat_1", "prompt"), {
            ...NO_PLAY_UI,
            input: { ...NO_PLAY_UI.input, rightClick: false },
        });
        rightClick(board);
        const menu = new MouseEvent("contextmenu", { bubbles: true, button: 2, cancelable: true });
        board.dispatchEvent(menu);
        expect(menu.defaultPrevented).toBe(true);
        expect(messages(effects)).toEqual([]);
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

describe("live board game info", () => {
    it("closes on a click on the board beside it, the double-click's second playing no tile, not on a selection dragged out of it", () => {
        const state = checkpointState("own_turn_seat_1", "rinshan");
        const { board, effects, host } = mountInput(state);
        passTime(2 * NOTICE_MS);
        element(host, "button.board-dora__tiles").click();
        const overlay = element(host, ".board-overlay");

        pointer(element(host, ".game-info__hash-value"), "pointerdown", { button: 0 });
        pointer(overlay, "pointerup", { button: 0 });
        overlay.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
        expect(host.querySelector(".game-info")).not.toBeNull();

        pointerClick(overlay, "mouse");
        expect(host.querySelector(".game-info")).toBeNull();
        const [tile] = discardableTiles(state);
        pointerClick(tileButton(board, tile), "mouse", 2);
        expect(messages(effects)).toEqual([]);
    });
});

describe("live board double-click", () => {
    it("passes a call once on a double-click on the table, the dora included, not between the call buttons, nor one too soon after the call showed", () => {
        const state = checkpointState("call_prompt_seat_1", "prompt");
        const { board, effects, host } = mountInput(state, DOUBLE_CLICK);
        doubleClick(board);
        expect(messages(effects)).toEqual([]);

        passTime(2 * NOTICE_MS);
        vi.spyOn(element(host, ".decision-controls"), "getBoundingClientRect").mockReturnValue(
            new DOMRect(100, 100, 300, 60),
        );
        doubleClick(board, "mouse", { clientX: 250, clientY: 130 });
        expect(messages(effects)).toEqual([]);

        doubleClick(element(host, ".board-dora__tile"));
        expect(host.querySelector(".game-info")).toBeNull();
        expect(messages(effects)).toEqual([buildPassAction(waitId(state))]);
        doubleClick(board);
        expect(messages(effects)).toEqual([buildPassAction(waitId(state))]);
    });

    it("opens the game's info on the dora's first click, answering nothing, and closes it for a second that finds the call gone", () => {
        const { effects, host, show } = mountInput(
            checkpointState("call_prompt_seat_1", "prompt"),
            DOUBLE_CLICK,
        );
        passTime(2 * NOTICE_MS);
        pointerClick(element(host, ".board-dora__tile"), "mouse");
        expect(host.querySelector(".game-info")).not.toBeNull();
        show(checkpointState("call_prompt_seat_1", "dealt"));
        pointerClick(element(host, ".game-info__close"), "mouse", 2);
        expect(host.querySelector(".game-info")).toBeNull();
        expect(messages(effects)).toEqual([]);
    });

    it("drops a mouse click on a call button that came up under it too soon to be noticed", () => {
        const state = checkpointState("call_prompt_seat_1", "prompt");
        const { effects, host } = mountInput(state);
        pointerClick(element(host, ".decision-controls__action--pass"), "mouse");
        expect(messages(effects)).toEqual([]);

        passTime(2 * NOTICE_MS);
        pointerClick(element(host, ".decision-controls__action--pass"), "mouse");
        expect(messages(effects)).toEqual([buildPassAction(waitId(state))]);
    });

    it("drops a mouse click on the drawn tile that came up under it too soon to be noticed", () => {
        const state = checkpointState("own_turn_seat_1", "rinshan");
        const { effects, host } = mountInput(state);
        pointerClick(element(host, ".hand-drawn-gap"), "mouse");
        expect(messages(effects)).toEqual([]);

        passTime(2 * NOTICE_MS);
        pointerClick(element(host, ".hand-drawn-gap"), "mouse");
        expect(messages(effects)).toEqual([buildDiscardAction(120, waitId(state))]);
    });

    it("discards nothing on a double-click whose action Escape changed between its clicks", () => {
        const { board, effects, host } = mountInput(
            checkpointState("own_turn_seat_1", "rinshan"),
            DOUBLE_CLICK,
        );
        element(host, '[data-focus-key~="riichi-pick"]').click();
        passTime(2 * NOTICE_MS);
        pointerClick(board, "mouse");
        key(board, { key: "Escape" });
        pointerClick(board, "mouse", 2);
        board.dispatchEvent(
            new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2 }),
        );
        expect(messages(effects)).toEqual([]);
    });

    it("passes a call on a double-click on the table under open settings, closing them with its first click", () => {
        const state = checkpointState("call_prompt_seat_1", "prompt");
        const { board, commands, effects } = mountInput(state, {
            ...DOUBLE_CLICK,
            settingsOpen: true,
        });
        passTime(2 * NOTICE_MS);
        doubleClick(board);
        expect(commands[0]).toEqual({ kind: "close_settings" });
        expect(messages(effects)).toEqual([buildPassAction(waitId(state))]);
    });

    it("discards nothing on a double-click whose first click came before the turn opened", () => {
        const { board, effects, show } = mountInput(
            checkpointState("call_prompt_seat_1", "prompt"),
            DOUBLE_CLICK,
        );
        passTime(2 * NOTICE_MS);
        pointerClick(board, "mouse");
        show(checkpointState("own_turn_seat_1", "rinshan"));
        passTime(2 * NOTICE_MS);
        pointerClick(board, "mouse", 2);
        board.dispatchEvent(
            new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2 }),
        );
        expect(messages(effects)).toEqual([]);
    });

    it.each([
        { pointerType: "mouse", ui: NO_PLAY_UI, when: "switched off" },
        { pointerType: "touch", ui: DOUBLE_CLICK, when: "by finger" },
    ] as const)("does nothing on a double-click on the table $when", ({ pointerType, ui }) => {
        const { board, effects } = mountInput(checkpointState("call_prompt_seat_1", "prompt"), ui);
        passTime(2 * NOTICE_MS);
        doubleClick(board, pointerType);
        expect(messages(effects)).toEqual([]);
    });
});

describe("live board right-click settling", () => {
    it("keeps a double right-click from passing a call and discarding the draw that follows", () => {
        const call = checkpointState("call_prompt_seat_1", "prompt");
        const turn = checkpointState("own_turn_seat_1", "rinshan");
        const { board, effects, show } = mountInput(call);
        passTime(NOTICE_MS);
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
