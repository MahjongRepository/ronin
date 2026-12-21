import { nothing } from "lit-html";
import { AsyncDirective } from "lit-html/async-directive.js";
import { type ElementPart, type PartInfo, PartType, directive } from "lit-html/directive.js";

import { type PlayDisplay } from "@/entities/client/model/play-display";
import { type PlayShortcut, leavesBoardKeys } from "@/entities/client/model/play-shortcuts";
import { type PlayCommand } from "@/entities/client/model/play-ui";
import { DECISION_ACTION_FOCUS_KEY } from "@/entities/table";
import { DRAWN_SLOT_CLASS, HAND_TILE_FOCUS_KEY, PLAYABLE_TILE_FOCUS_KEY } from "@/entities/tile";
import { type Clock } from "@/shared/clock";
import { focusByKey, isField, isOthersKey, keyedControls } from "@/shared/lib";

import { GAME_MENU_SELECTOR } from "./game-menu";
import { HandDrag } from "./hand-drag";
import { OpeningNotice } from "./opening-notice";

type CommandHandler = (command: PlayCommand) => void;

/**
 * How long after an Escape or a right-click with a shortcut the next of its kind is dropped, so a double press cannot
 * close a panel and then discard, or answer a decision and then the one its answer opened. Windows' default
 * double-click time.
 */
export const SHORTCUT_SETTLE_MS = 500;

/**
 * How long after a digit key acted the same digit is dropped once the controls it presses changed (a call's choice of
 * tiles opening under it, the next decision), so a double tap cannot open a choice and take its first option unseen.
 * Another digit acts at once.
 */
export const DIGIT_SETTLE_MS = 500;

interface PointerPress {
    readonly revision: number;
    readonly pointerId: number;
    readonly target: EventTarget | null;
    readonly button: number;
}

interface KeyPress {
    readonly key: string;
    readonly revision: number;
}

interface DigitPress {
    readonly digit: number;
    readonly at: number;
    readonly scope: string;
}

/** A double-click's first click: when it pressed, and what a double-click would have done then. */
interface FirstClick {
    readonly pressedAt: number;
    readonly command: string;
}

/** What a double-click on it leaves alone: a control, a hand tile, a seat's plate, a popup or a panel. */
const OFF_TABLE_SELECTOR = [
    "button",
    "a",
    "summary",
    "input",
    "textarea",
    "select",
    "label",
    "nav",
    "[role=dialog]",
    ".play-switches",
    ".board-sticker-picker",
    ".nameplate",
    ".plate-menu",
    GAME_MENU_SELECTOR,
    `[data-focus-key~="${HAND_TILE_FOCUS_KEY}"]`,
].join(", ");

function onTable(target: EventTarget | null): boolean {
    return target instanceof Element && target.closest(OFF_TABLE_SELECTOR) === null;
}

/** A digit key as the decision controls take it: the number row by position, the numpad only while it types digits. */
function actionDigit(event: KeyboardEvent): number | null {
    const row = /^Digit(?<digit>[1-9])$/u.exec(event.code)?.groups?.digit;
    if (row !== undefined) {
        return Number(row);
    }
    const pad = /^Numpad(?<digit>[1-9])$/u.exec(event.code)?.groups?.digit;
    return pad !== undefined && event.key === pad ? Number(pad) : null;
}

function isModified(event: MouseEvent): boolean {
    return event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
}

function inGameMenu(element: Element | null): boolean {
    return (element?.closest(GAME_MENU_SELECTOR) ?? null) !== null;
}

function consume(event: Event): void {
    event.preventDefault();
    event.stopImmediatePropagation();
}

function isPlayControl(target: EventTarget | null): boolean {
    return (
        target instanceof Element &&
        target.closest(
            `[data-focus-key~="${HAND_TILE_FOCUS_KEY}"], [data-focus-key~="${DECISION_ACTION_FOCUS_KEY}"]`,
        ) !== null
    );
}

function tileAt(target: EventTarget | null, focusKey: string): HTMLElement | null {
    return target instanceof Element
        ? target.closest<HTMLElement>(`[data-focus-key~="${focusKey}"]`)
        : null;
}

function tileIdOf(tile: HTMLElement | null): number | null {
    return tile === null ? null : Number(tile.dataset.tileId);
}

/** The way a key steps through the hand: an arrow, or A and D by position (ф and в on a Russian layout). */
function tileStep(event: KeyboardEvent): "ArrowLeft" | "ArrowRight" | null {
    if (event.key === "ArrowLeft" || event.code === "KeyA") {
        return "ArrowLeft";
    }
    return event.key === "ArrowRight" || event.code === "KeyD" ? "ArrowRight" : null;
}

/**
 * Move the focus to the next tile an arrow names, wrapping round the hand's edges: among the playable tiles, or every
 * tile of the hand while none plays (another's turn), so the focus waits on a tile for the turn to come.
 */
function moveTileFocus(board: HTMLElement, target: EventTarget | null, key: string): boolean {
    const tiles = keyedControls(board, HAND_TILE_FOCUS_KEY);
    if (!(target instanceof HTMLElement) || !board.contains(target)) {
        return false;
    }
    const playable = keyedControls(board, PLAYABLE_TILE_FOCUS_KEY);
    const stops = playable.length > 0 ? playable : tiles;
    const index = tiles.indexOf(target);
    const next =
        key === "ArrowRight"
            ? (stops.find((tile) => tiles.indexOf(tile) > index) ?? stops.at(0))
            : (stops.findLast((tile) => index === -1 || tiles.indexOf(tile) < index) ??
              stops.at(-1));
    next?.focus();
    return stops.length > 0;
}

/**
 * Whether a shortcut gives the focus to its control: a popup's close always does, the settings menu's only from inside
 * the menu, which never takes the focus from the board otherwise, and any other only from a hand tile or a decision
 * control.
 */
function restoresFocus(shortcut: PlayShortcut, focused: Element | null): boolean {
    switch (shortcut.command.kind) {
        case "close_settings": {
            return inGameMenu(focused);
        }
        case "close_stickers":
        case "close_plate_menu": {
            return true;
        }
        default: {
            return isPlayControl(focused);
        }
    }
}

/** Whether a click landed on the sticker button or its picker, which leave an armed tile and the picker as they are. */
function inStickerPicker(target: EventTarget | null): boolean {
    return target instanceof Element && target.closest(".board-sticker-picker") !== null;
}

class PlayInput extends AsyncDirective {
    private board: HTMLElement | null = null;
    private display: PlayDisplay | null = null;
    private onCommand: CommandHandler | null = null;
    private clock: Clock | null = null;
    private listeners: AbortController | null = null;
    private revision = 0;
    private pointer: PointerPress | null = null;
    private activation: KeyPress | null = null;
    private blockClick = false;
    private liftingTap = false;
    private pressPointer = "";
    private pressedAt = Number.NEGATIVE_INFINITY;
    private firstClick: FirstClick | null = null;
    private openingNotice: OpeningNotice | null = null;
    private hoveredTile: HTMLElement | null = null;
    private hoveredTileId: number | null = null;
    private lastRightClickAt = Number.NEGATIVE_INFINITY;
    private lastEscapeAt = Number.NEGATIVE_INFINITY;
    private lastDigit: DigitPress | null = null;
    private readonly handDrag = new HandDrag({
        onArrange: (tileIds) => this.onCommand?.({ kind: "arrange_hand", tileIds }),
        onLift: () => {
            this.dropLift();
        },
    });

    constructor(partInfo: PartInfo) {
        super(partInfo);
        if (partInfo.type !== PartType.ELEMENT) {
            throw new Error("playInput belongs on an element");
        }
    }

    render(_display: PlayDisplay, _onCommand: CommandHandler, _clock: Clock): typeof nothing {
        return nothing;
    }

    override update(
        part: ElementPart,
        [display, onCommand, clock]: [PlayDisplay, CommandHandler, Clock],
    ): typeof nothing {
        if (display.shortcuts.scope !== this.display?.shortcuts.scope) {
            this.revision += 1;
        }
        if (
            display.openWaitId !== (this.display?.openWaitId ?? null) &&
            part.element instanceof HTMLElement
        ) {
            this.openingNotice =
                display.openWaitId === null ? null : new OpeningNotice(part.element, clock);
        }
        this.display = display;
        this.onCommand = onCommand;
        this.clock = clock;
        if (part.element instanceof HTMLElement && this.board !== part.element) {
            this.board = part.element;
            this.listen();
        }
        queueMicrotask(this.followHover);
        return nothing;
    }

    private listen(): void {
        this.listeners?.abort();
        this.listeners = new AbortController();
        const options = { capture: true, signal: this.listeners.signal };
        this.board?.addEventListener("keydown", this.onKeydown, options);
        this.board?.addEventListener("keyup", this.onKeyup, options);
        this.listenPointer(options);
        this.board?.addEventListener("focusout", this.onFocusout, options);
        this.board?.ownerDocument.defaultView?.addEventListener("blur", this.cancelPresses, {
            signal: this.listeners.signal,
        });
        if (this.board !== null) {
            this.board.tabIndex = -1;
        }
    }

    private listenPointer(options: AddEventListenerOptions): void {
        this.board?.addEventListener("pointerdown", this.onPointerdown, options);
        this.board?.addEventListener("pointerup", this.onPointerup, options);
        this.board?.addEventListener("pointercancel", this.cancelPointer, options);
        this.board?.addEventListener("pointerleave", this.cancelPointer, options);
        this.board?.addEventListener("pointerover", this.onMouseOver, options);
        this.board?.addEventListener("pointermove", this.onPointermove, options);
        this.board?.addEventListener("contextmenu", this.onContextmenu, options);
        this.board?.addEventListener("click", this.onClick, options);
        this.board?.addEventListener("dblclick", this.onDoubleClick, options);
    }

    protected override disconnected(): void {
        this.listeners?.abort();
        this.cancelPresses();
    }

    protected override reconnected(): void {
        this.listen();
    }

    private readonly cancelPointer = (event: PointerEvent): void => {
        if (
            (event.type === "pointerleave" && event.target !== this.board) ||
            (event.type === "pointercancel" && !event.isPrimary)
        ) {
            return;
        }
        if (event.type === "pointercancel" || !this.handDrag.dragging) {
            this.handDrag.cancel();
        }
        this.blockClick ||= this.pointer !== null;
        this.pointer = null;
        this.hover(null);
    };

    /** A move drags a row tile once it travels far enough; otherwise a mouse points at the tile under it. */
    private readonly onPointermove = (event: PointerEvent): void => {
        if (this.handDrag.move(event)) {
            this.hover(null);
            return;
        }
        this.onMouseOver(event);
    };

    private readonly onMouseOver = (event: PointerEvent): void => {
        if (event.pointerType === "mouse" && !this.handDrag.dragging) {
            this.hover(tileAt(event.target, HAND_TILE_FOCUS_KEY));
        }
    };

    private hover(tile: HTMLElement | null): void {
        this.hoveredTile = tile;
        this.followHover();
    }

    private readonly followHover = (): void => {
        if (!this.isConnected) {
            return;
        }
        const shows = this.display?.hints === true && this.board?.contains(this.hoveredTile);
        const tileId = shows === true ? tileIdOf(this.hoveredTile) : null;
        if (tileId !== this.hoveredTileId) {
            this.hoveredTileId = tileId;
            this.onCommand?.({ kind: "hover_tile", tileId });
        }
    };

    private readonly onFocusout = (event: FocusEvent): void => {
        if (event.relatedTarget instanceof Node && !this.board?.contains(event.relatedTarget)) {
            this.cancelPresses();
        }
    };

    private readonly cancelPresses = (): void => {
        this.handDrag.cancel();
        this.blockClick ||= this.pointer !== null || this.activation !== null;
        this.pointer = null;
        this.activation = null;
    };

    private run(shortcut: PlayShortcut): void {
        const { board } = this;
        if (board === null) {
            return;
        }
        const restore = restoresFocus(shortcut, board.ownerDocument.activeElement);
        this.onCommand?.(shortcut.command);
        if (restore && shortcut.focusKey !== null) {
            focusByKey(board, shortcut.focusKey);
        }
    }

    /**
     * Whether a key is none of the board's: before it is set up, already handled, or another's (`isOthersKey`), and
     * held with Shift too, which would turn a digit into its symbol.
     */
    private ignoresKey(event: KeyboardEvent): boolean {
        return (
            this.board === null ||
            this.display === null ||
            event.defaultPrevented ||
            isOthersKey(event) ||
            event.shiftKey
        );
    }

    /**
     * While a tile is dragged no key acts, modified or not, so none presses the tile held under the pointer; Escape puts
     * it back. Otherwise a key of the board's goes to what it does.
     */
    private readonly onKeydown = (event: KeyboardEvent): void => {
        if (this.handDrag.dragging) {
            consume(event);
            this.activation = null;
            if (event.key === "Escape") {
                this.handDrag.cancel();
            }
            return;
        }
        if (!this.ignoresKey(event)) {
            this.routeKey(event);
        }
    };

    /** A key of the board's to what it does: Escape, Enter or Space, a digit, else the arrows' navigation. */
    private routeKey(event: KeyboardEvent): void {
        if (event.key === "Escape") {
            this.escape(event);
            return;
        }
        if (event.key === "Enter" || event.key === " ") {
            this.activate(event);
            return;
        }
        if (!this.pressedDigit(event)) {
            this.navigate(event);
        }
    }

    /** Whether the key was a digit, pressing its decision control if one has it. */
    private pressedDigit(event: KeyboardEvent): boolean {
        const digit = actionDigit(event);
        if (digit === null) {
            return false;
        }
        this.pressDigit(event, digit);
        return true;
    }

    /** A digit key presses its decision control once per press, never the control a quick second tap would remap to. */
    private pressDigit(event: KeyboardEvent, digit: number): void {
        const { clock, display } = this;
        const shortcut = display?.shortcuts.digits.get(digit);
        if (shortcut === undefined || display === null || clock === null) {
            return;
        }
        consume(event);
        const press: DigitPress = { at: clock.now(), digit, scope: display.shortcuts.scope };
        if (event.repeat || this.remapsDigit(press)) {
            return;
        }
        this.lastDigit = press;
        this.run(shortcut);
    }

    /** Whether the same digit acted moments ago on controls that have since changed under it. */
    private remapsDigit(press: DigitPress): boolean {
        const last = this.lastDigit;
        return (
            last?.digit === press.digit &&
            last.scope !== press.scope &&
            press.at - last.at < DIGIT_SETTLE_MS
        );
    }

    private navigate(event: KeyboardEvent): void {
        const { board, display } = this;
        if (board === null || display === null || !leavesBoardKeys(display.overlay)) {
            return;
        }
        const step = tileStep(event);
        if (step !== null && moveTileFocus(board, event.target, step)) {
            consume(event);
        }
    }

    /** Escape runs its shortcut once per press, never again within `SHORTCUT_SETTLE_MS` of the last one that had one. */
    private escape(event: KeyboardEvent): void {
        const shortcut = this.display?.shortcuts.escape;
        consume(event);
        if (event.repeat || shortcut === null || shortcut === undefined || this.clock === null) {
            return;
        }
        const now = this.clock.now();
        const settled = now - this.lastEscapeAt >= SHORTCUT_SETTLE_MS;
        this.lastEscapeAt = now;
        if (settled) {
            this.run(shortcut);
        }
    }

    /** Enter or Space: a focused control's own press, else the display's confirm shortcut, once per press. */
    private activate(event: KeyboardEvent): void {
        const shortcut = this.display?.shortcuts.confirm;
        const onControl =
            event.target instanceof Element && event.target.closest("button, a, summary") !== null;
        if (onControl || shortcut === null || shortcut === undefined) {
            this.armKey(event);
            return;
        }
        consume(event);
        if (!event.repeat) {
            this.run(shortcut);
        }
    }

    private armKey(event: KeyboardEvent): void {
        if (
            !(event.target instanceof Element) ||
            event.target.closest("button, a, summary") === null
        ) {
            return;
        }
        if (event.repeat) {
            consume(event);
            return;
        }
        this.activation = { key: event.key, revision: this.revision };
        this.blockClick = false;
        this.liftingTap = false;
    }

    private readonly onKeyup = (event: KeyboardEvent): void => {
        if (this.handDrag.dragging) {
            consume(event);
            return;
        }
        const press = this.activation;
        if (press === null || press.key !== event.key) {
            return;
        }
        this.activation = null;
        this.blockClick = event.key === " " && press.revision !== this.revision;
        if (this.blockClick) {
            consume(event);
        }
    };

    private acceptsRightClick(event: MouseEvent): boolean {
        return this.display?.input.rightClick === true && this.ownsRightClick(event);
    }

    /**
     * Whether a right-click there is the board's, shortcuts on or off: anywhere a shortcut would act, or a panel would
     * close, never a field, a link, a modified click or the board's other buttons, which keep the browser's menu.
     */
    private ownsRightClick(event: MouseEvent): boolean {
        const { display } = this;
        const { target } = event;
        if (
            display === null ||
            isModified(event) ||
            isField(target) ||
            !(target instanceof Element) ||
            target.closest("a") !== null
        ) {
            return false;
        }
        const command = display.shortcuts.rightClick?.command.kind;
        const closing =
            command === "close_settings" ||
            command === "close_stickers" ||
            command === "close_plate_menu" ||
            command === "cancel_leave" ||
            command === "close_notice" ||
            command === "close_controls";
        return (
            closing ||
            target.closest("button, nav, .play-switches, summary, .board-sticker-picker") ===
                null ||
            isPlayControl(target)
        );
    }

    /** When a press touched the screen on the page's clock, however late a busy page handles it. */
    private pressTime(event: PointerEvent): number {
        const handled = this.clock?.now() ?? Number.NEGATIVE_INFINITY;
        return handled - Math.max(0, performance.now() - event.timeStamp);
    }

    /** A primary press; another finger's touches leave the one in progress, and any drag, alone. */
    private readonly onPointerdown = (event: PointerEvent): void => {
        if (!event.isPrimary) {
            return;
        }
        this.blockClick = false;
        this.liftingTap = this.liftsOnTap(event.pointerType);
        this.pressPointer = event.pointerType;
        this.pressedAt = this.pressTime(event);
        this.pointer = null;
        this.handDrag.cancel();
        if (event.defaultPrevented || isModified(event) || isField(event.target)) {
            return;
        }
        if (event.button === 0) {
            this.handDrag.begin(event);
        }
        if (
            event.button !== 0 &&
            (event.button !== 2 || event.pointerType !== "mouse" || !this.acceptsRightClick(event))
        ) {
            return;
        }
        this.pointer = {
            button: event.button,
            pointerId: event.pointerId,
            revision: this.revision,
            target: event.target,
        };
        if (event.button === 0 && this.takesFocusOnPress(event.target)) {
            this.board?.focus();
        }
    };

    /**
     * Whether a primary press gives the board the focus, so its keys work after a mouse plays: off its controls, and on
     * one too while the focus is outside the board (Safari focuses no button a click presses).
     */
    private takesFocusOnPress(target: EventTarget | null): boolean {
        const { board } = this;
        if (board === null || !(target instanceof Element)) {
            return false;
        }
        const onControl = target.closest("button, a, summary, input, textarea, select") !== null;
        return !onControl || !board.contains(board.ownerDocument.activeElement);
    }

    private readonly onPointerup = (event: PointerEvent): void => {
        if (!event.isPrimary) {
            return;
        }
        if (this.handDrag.release(event)) {
            this.pointer = null;
            this.blockClick = true;
            this.liftingTap = false;
            consume(event);
            return;
        }
        const press = this.pointer;
        this.pointer = null;
        if (
            press === null ||
            press.pointerId !== event.pointerId ||
            press.button !== event.button
        ) {
            return;
        }
        this.blockClick = press.revision !== this.revision;
        if (
            event.button !== 2 ||
            this.blockClick ||
            event.defaultPrevented ||
            !this.acceptsRightClick(event) ||
            press.target !== event.target
        ) {
            return;
        }
        this.rightClick(event);
    };

    private rightClick(event: PointerEvent): void {
        const shortcut = this.display?.shortcuts.rightClick;
        if (shortcut === null || shortcut === undefined || this.clock === null) {
            return;
        }
        consume(event);
        const now = this.clock.now();
        const settled = now - this.lastRightClickAt >= SHORTCUT_SETTLE_MS;
        this.lastRightClickAt = now;
        if (settled) {
            this.runClosingSettings(shortcut);
        }
    }

    /**
     * Run a pointer's shortcut as if the settings menu, the sticker picker and a plate's sticker control were closed,
     * then close whichever is still open.
     */
    private runClosingSettings(shortcut: PlayShortcut): void {
        const closesSettingsToo =
            this.display?.settingsOpen === true && shortcut.command.kind !== "close_settings";
        const closesStickersToo =
            this.display?.stickerPicker?.open === true &&
            shortcut.command.kind !== "close_stickers";
        const closesPlateMenuToo =
            this.plateMenuOpen() && shortcut.command.kind !== "close_plate_menu";
        this.run(shortcut);
        if (closesSettingsToo) {
            this.onCommand?.({ kind: "close_settings" });
        }
        if (closesStickersToo) {
            this.onCommand?.({ kind: "close_stickers" });
        }
        if (closesPlateMenuToo) {
            this.onCommand?.({ kind: "close_plate_menu" });
        }
    }

    private plateMenuOpen(): boolean {
        return this.display?.stickerMutes.some(({ open }) => open) === true;
    }

    private readonly onContextmenu = (event: MouseEvent): void => {
        if (event.button === 2 && this.ownsRightClick(event)) {
            event.preventDefault();
        }
    };

    private readonly onClick = (event: MouseEvent): void => {
        const { liftingTap } = this;
        this.liftingTap = false;
        if (event.detail <= 1) {
            this.firstClick = null;
        }
        if (this.handDrag.dragging) {
            consume(event);
            return;
        }
        if (
            this.blockClick ||
            (this.activation !== null && this.activation.revision !== this.revision)
        ) {
            consume(event);
            this.blockClick = false;
            return;
        }
        if (this.missesNewControl(event)) {
            consume(event);
            return;
        }
        if (event.detail === 1 && this.pressPointer === "mouse") {
            this.firstClick = {
                command: JSON.stringify(this.display?.shortcuts.doubleClick?.command ?? null),
                pressedAt: this.pressedAt,
            };
        }
        this.closeSettingsOutside(event);
        if (liftingTap) {
            this.armByTap(event);
        }
    };

    /**
     * A mouse's double-click on the table runs its shortcut, once, unless it is no longer what the first click would
     * have done (Escape stepped back in between) or the decision it would answer opened too recently for the first
     * click to be meant for it.
     */
    private readonly onDoubleClick = (event: MouseEvent): void => {
        const first = this.firstClick;
        this.firstClick = null;
        const shortcut = this.display?.shortcuts.doubleClick ?? null;
        if (
            shortcut === null ||
            first?.command !== JSON.stringify(shortcut.command) ||
            this.pressPointer !== "mouse" ||
            event.button !== 0 ||
            isModified(event) ||
            !onTable(event.target) ||
            this.overDecisionControls(event) ||
            !this.noticed(shortcut, first.pressedAt)
        ) {
            return;
        }
        consume(event);
        this.run(shortcut);
    };

    /** Whether a press tapped a tile's first time only to lift it: a finger's, or a mouse's set to two clicks. */
    private liftsOnTap(pointerType: string): boolean {
        return (
            pointerType === "touch" ||
            (pointerType === "mouse" && this.display?.input.discardClicks === "two")
        );
    }

    /**
     * Whether a mouse's click landed on a decision control or the drawn tile pressed too soon after it showed to be
     * meant for it: one that came up under a pointer already on its way down, as the second click of a double-click on
     * the table.
     */
    private missesNewControl({ detail, target }: MouseEvent): boolean {
        const notice = this.openingNotice;
        if (detail === 0 || this.pressPointer !== "mouse" || notice === null) {
            return false;
        }
        if (tileAt(target, DECISION_ACTION_FOCUS_KEY) !== null) {
            return !notice.offerNoticed(this.pressedAt);
        }
        const onDraw = target instanceof Element && target.closest(`.${DRAWN_SLOT_CLASS}`) !== null;
        return onDraw && !notice.turnNoticed(this.pressedAt);
    }

    /**
     * Whether a point lies inside the decision controls' box, whose gaps between buttons let a press through to the
     * table, so a double-click aimed at a call button and landing beside it answers nothing.
     */
    private overDecisionControls({ clientX, clientY }: MouseEvent): boolean {
        const box = this.board?.querySelector(".decision-controls")?.getBoundingClientRect();
        return (
            box !== undefined &&
            clientX > box.left &&
            clientX < box.right &&
            clientY > box.top &&
            clientY < box.bottom
        );
    }

    /** Whether a press was late enough after the open decision showed to be meant for what the shortcut answers. */
    private noticed({ command }: PlayShortcut, pressedAt: number): boolean {
        const notice = this.openingNotice;
        if (notice === null) {
            return true;
        }
        return command.kind === "intent" && command.intent.type === "discard"
            ? notice.turnNoticed(pressedAt)
            : notice.offerNoticed(pressedAt);
    }

    /**
     * A pointer's click outside the open settings menu, sticker picker or plate's sticker control (any plate's press
     * being the plates' own) closes it and goes on to what it clicked, as if it were closed. A keyboard's or assistive technology's activation (no click count) leaves either alone.
     */
    private closeSettingsOutside(event: MouseEvent): void {
        const { target } = event;
        if (event.detail === 0 || !(target instanceof Element)) {
            return;
        }
        if (this.display?.settingsOpen === true && !inGameMenu(target)) {
            this.onCommand?.({ kind: "close_settings" });
        }
        if (this.display?.stickerPicker?.open === true && !inStickerPicker(target)) {
            this.onCommand?.({ kind: "close_stickers" });
        }
        if (this.plateMenuOpen() && target.closest(".nameplate, .plate-menu") === null) {
            this.onCommand?.({ kind: "close_plate_menu" });
        }
    }

    /**
     * A finger has no hover, so its first tap on a playable tile (a discard, or riichi's while it is picked) only lifts
     * it, as a mouse's first click does while tiles discard with two clicks; the tap that follows on that tile is left
     * to play it, a tap on another moves the lift there, and one anywhere else but the sticker button and its picker
     * drops it. A tile waiting for a decision lifts too, and a second tap puts it down, unless the turn has come, which
     * plays it.
     */
    private armByTap(event: MouseEvent): void {
        if (this.missesOpening(event)) {
            consume(event);
            this.dropLift();
            return;
        }
        const tileId = tileIdOf(tileAt(event.target, HAND_TILE_FOCUS_KEY));
        if (tileId === null) {
            if (!inStickerPicker(event.target)) {
                this.dropLift();
            }
            return;
        }
        const plays = this.display?.tileIntents.has(tileId) === true;
        if (plays && tileId === this.display?.armedTile) {
            return;
        }
        if (plays) {
            consume(event);
        }
        this.onCommand?.({ kind: "arm_tile", tileId });
    }

    /**
     * Whether a press aimed at a lifted tile would answer a turn or an offer too new to have been noticed: on the tile
     * itself, or on a control that came up over it.
     */
    private missesOpening({ clientX, target }: MouseEvent): boolean {
        const { board, display, openingNotice, pressedAt } = this;
        const armed = display?.armedTile ?? null;
        if (armed === null || board === null || openingNotice === null) {
            return false;
        }
        if (tileIdOf(tileAt(target, PLAYABLE_TILE_FOCUS_KEY)) === armed) {
            return !openingNotice.turnNoticed(pressedAt);
        }
        const tile = keyedControls(board, HAND_TILE_FOCUS_KEY).find(
            (slot) => tileIdOf(slot) === armed,
        );
        const box = tile?.getBoundingClientRect();
        return (
            tileAt(target, DECISION_ACTION_FOCUS_KEY) !== null &&
            box !== undefined &&
            clientX >= box.left &&
            clientX <= box.right &&
            !openingNotice.offerNoticed(pressedAt)
        );
    }

    private dropLift(): void {
        if ((this.display?.armedTile ?? null) !== null) {
            this.onCommand?.({ kind: "arm_tile", tileId: null });
        }
    }
}

export const playInput = directive(PlayInput);
