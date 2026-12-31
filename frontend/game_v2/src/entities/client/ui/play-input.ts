import { nothing } from "lit-html";
import { AsyncDirective } from "lit-html/async-directive.js";
import { type ElementPart, type PartInfo, PartType, directive } from "lit-html/directive.js";

import {
    BACK_CODE,
    type LetterKey,
    type RowStep,
    SEND_CODE,
    SWITCH_CODES,
    isLayoutCode,
    neighbourPick,
} from "@/entities/client/model/letter-keys";
import { type KeyPickDisplay, type PlayDisplay } from "@/entities/client/model/play-display";
import { type PlayShortcut, leavesBoardKeys } from "@/entities/client/model/play-shortcuts";
import { type PlayCommand } from "@/entities/client/model/play-ui";
import {
    DECISION_ACTION_FOCUS_KEY,
    GAME_END_CONFIRM_FOCUS_KEY,
    RESULT_CONFIRM_FOCUS_KEY,
    panelHoldMs,
} from "@/entities/table";
import { DRAWN_SLOT_CLASS, HAND_TILE_FOCUS_KEY, PLAYABLE_TILE_FOCUS_KEY } from "@/entities/tile";
import { type Clock } from "@/shared/clock";
import { assertNever, focusByKey, isField, isOthersKey, keyedControls } from "@/shared/lib";

import { GAME_MENU_SELECTOR } from "./game-menu";
import { HandDrag } from "./hand-drag";
import { OpeningNotice, PanelNotice } from "./opening-notice";

type CommandHandler = (command: PlayCommand) => void;

/**
 * How long after a right-click with a shortcut the next is dropped, so a double click cannot close a panel and then
 * discard, or answer a decision and then the one its answer opened. Windows' default double-click time.
 */
export const SHORTCUT_SETTLE_MS = 500;

const DORA_BUTTON_SELECTOR = "button.board-dora__tiles";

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

/** A double-click's first click: when it pressed, what a double-click would have done then, and whether it opened the game's info from the dora. */
interface FirstClick {
    readonly onDora: boolean;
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

function isModified(event: MouseEvent): boolean {
    return event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
}

function inGameMenu(element: Element | null): boolean {
    return (element?.closest(GAME_MENU_SELECTOR) ?? null) !== null;
}

function besidePanel(target: EventTarget | null): boolean {
    return target instanceof Element && target.matches(".board-overlay");
}

function onDora(target: EventTarget | null): boolean {
    return target instanceof Element && target.closest(DORA_BUTTON_SELECTOR) !== null;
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

function onPanelConfirm(target: EventTarget | null): boolean {
    return (
        target instanceof Element &&
        target.closest(
            `[data-focus-key~="${RESULT_CONFIRM_FOCUS_KEY}"], [data-focus-key~="${GAME_END_CONFIRM_FOCUS_KEY}"]`,
        ) !== null
    );
}

function onControl(target: EventTarget | null): boolean {
    return target instanceof Element && target.closest("button, a, summary") !== null;
}

function tileAt(target: EventTarget | null, focusKey: string): HTMLElement | null {
    return target instanceof Element
        ? target.closest<HTMLElement>(`[data-focus-key~="${focusKey}"]`)
        : null;
}

function tileIdOf(tile: HTMLElement | null): number | null {
    return tile === null ? null : Number(tile.dataset.tileId);
}

function arrowStep(event: KeyboardEvent): RowStep | null {
    switch (event.key) {
        case "ArrowLeft": {
            return "left";
        }
        case "ArrowRight": {
            return "right";
        }
        default: {
            return null;
        }
    }
}

/**
 * Whether the board may take a key by its place: never one held with Ctrl, Alt or Meta, typed into a field, or inside
 * an input method's composition. A key an input method reports as `Process` outside a composition still counts, so the
 * keys play the same with a Russian or a Japanese keyboard on as with an English one.
 */
function isLetterLayoutKey(event: KeyboardEvent): boolean {
    return (
        !event.isComposing &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.metaKey &&
        !isField(event.target)
    );
}

/** Whether a key picks again what it picked: the tile it lifted, or the control it marked. */
function picksAgain(letter: LetterKey, display: PlayDisplay): boolean {
    const pick = display.keyPick;
    if (pick === null) {
        return false;
    }
    if (letter.kind === "tile") {
        return pick.tile && display.armedTile === letter.tileId;
    }
    return (
        letter.kind === "pick" &&
        !pick.tile &&
        JSON.stringify(pick.command) === JSON.stringify(letter.command)
    );
}

function switchOfCode(code: string): string | null {
    return Object.entries(SWITCH_CODES).find(([, switchCode]) => switchCode === code)?.[0] ?? null;
}

function sendsOnSpace(
    board: HTMLElement,
    target: EventTarget | null,
    { overlay }: PlayDisplay,
): boolean {
    if (!(target instanceof Element) || target === board || !board.contains(target)) {
        return true;
    }
    return (
        (isPlayControl(target) && !leavesBoardKeys(overlay)) ||
        onPanelConfirm(target) ||
        target.closest("button, a, summary, input, select, textarea, [role=dialog]") === null
    );
}

function neighbourOfPick(
    display: PlayDisplay,
    target: EventTarget | null,
    step: RowStep,
): LetterKey | null {
    const from = display.armedTile ?? tileIdOf(tileAt(target, HAND_TILE_FOCUS_KEY));
    return neighbourPick(
        display.letterKeys,
        {
            isPicked: (key) =>
                key.kind === "tile" ? key.tileId === from : picksAgain(key, display),
            plays: (key) => key.kind !== "tile" || display.tileIntents.has(key.tileId),
        },
        step,
    );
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
        case "close_stickers": {
            return inStickerPicker(focused);
        }
        case "close_plate_menu": {
            return (focused?.closest(".plate-menu") ?? null) !== null;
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

type NoticedPanel = "result" | "game_end" | "new_rank";

function noticedPanel(display: PlayDisplay | null): NoticedPanel | null {
    const kind = display?.overlay?.panel.kind;
    return kind === "result" || kind === "game_end" || kind === "new_rank" ? kind : null;
}

function panelHold({ overlay }: PlayDisplay, before: PlayDisplay | null): number {
    const opensOverBareBoard = (before?.overlay ?? null) === null;
    return opensOverBareBoard && overlay?.panel.kind === "result"
        ? (panelHoldMs(overlay.panel) ?? 0)
        : 0;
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
    private pressTarget: EventTarget | null = null;
    private closedBesidePanel = false;
    private pressedAt = Number.NEGATIVE_INFINITY;
    private firstClick: FirstClick | null = null;
    private openingNotice: OpeningNotice | null = null;
    private panelNotice: PanelNotice | null = null;
    private hoveredTile: HTMLElement | null = null;
    private hoveredTileId: number | null = null;
    private lastRightClickAt = Number.NEGATIVE_INFINITY;
    private lastBackAt = Number.NEGATIVE_INFINITY;
    private sentOnSpace = false;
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
        const panel = noticedPanel(display);
        if (panel !== noticedPanel(this.display)) {
            this.panelNotice =
                panel === null ? null : new PanelNotice(panelHold(display, this.display), clock);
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
        this.board?.addEventListener("keydown", this.onNestedKeydown, {
            signal: this.listeners.signal,
        });
        this.board?.addEventListener("keyup", this.onKeyup, options);
        this.listenPointer(options);
        this.board?.addEventListener("focusin", this.onFocusin, options);
        this.board?.addEventListener("focusout", this.onFocusout, options);
        this.board?.ownerDocument.defaultView?.addEventListener("blur", this.onBlur, {
            signal: this.listeners.signal,
        });
        if (this.board !== null) {
            this.board.tabIndex = -1;
        }
    }

    private listenPointer(options: AddEventListenerOptions): void {
        this.board?.addEventListener("pointerdown", this.onPointerdown, options);
        this.board?.addEventListener("mousedown", this.onMousedown, options);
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

    private readonly onFocusin = (event: FocusEvent): void => {
        if (isPlayControl(event.target) && (this.display?.keyPick ?? null) !== null) {
            this.dropKeyPick();
        }
    };

    private readonly onFocusout = (event: FocusEvent): void => {
        if (event.relatedTarget instanceof Node && !this.board?.contains(event.relatedTarget)) {
            this.onBlur();
        }
    };

    private readonly onBlur = (): void => {
        this.dropKeyPick();
        this.cancelPresses();
    };

    private readonly cancelPresses = (): void => {
        this.sentOnSpace = false;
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
     * Whether a key is none of the board's: before it is set up, already handled, another's (`isOthersKey`), or held
     * with Shift, which only the switches' keys take.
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
        if (event.code === SEND_CODE && !event.repeat) {
            this.sentOnSpace = false;
        }
        if (this.handDrag.dragging) {
            consume(event);
            this.activation = null;
            if (event.key === "Escape") {
                this.handDrag.cancel();
                this.lastBackAt = this.keyTime(event);
            }
            return;
        }
        if (this.routedLetterKey(event)) {
            return;
        }
        if (!this.ignoresKey(event)) {
            this.routeKey(event);
        }
    };

    /**
     * A letter key to what it does, by its place on the keyboard: Shift with a switch's key turns it, L
     * steps back as Escape does, Space sends the pick, and a tile's or a control's key picks it or opens its choice.
     * Another of the layout's keys, mapped to nothing now, puts the pick down, so the next Space sends nothing stale.
     */
    private routedLetterKey(event: KeyboardEvent): boolean {
        const { board, display } = this;
        if (
            board === null ||
            display === null ||
            event.defaultPrevented ||
            !isLetterLayoutKey(event)
        ) {
            return false;
        }
        const { code } = event;
        if (event.shiftKey) {
            return this.toggledSwitch(event);
        }
        if (code === BACK_CODE) {
            this.stepBack(event, display.shortcuts.back);
            return true;
        }
        if (code === SEND_CODE) {
            return this.sentPick(event, board, display);
        }
        return this.pressedLayoutKey(event, display);
    }

    /**
     * A tile's or a control's key picks it or opens its choice, and pressed again on its pick sends it as Space would;
     * one mapped to nothing now puts the pick down.
     */
    private pressedLayoutKey(event: KeyboardEvent, display: PlayDisplay): boolean {
        if (!isLayoutCode(event.code) || !leavesBoardKeys(display.overlay)) {
            return false;
        }
        consume(event);
        if (event.repeat) {
            return true;
        }
        const letter = display.letterKeys.get(event.code);
        if (letter === undefined) {
            this.dropKeyPick();
        } else if (display.keyPick !== null && picksAgain(letter, display)) {
            this.sendPick(display.keyPick, event);
        } else {
            this.pressLetter(letter);
        }
        return true;
    }

    /**
     * A tile's or a control's key, which takes the board's focus from any control first, so neither Space nor Enter
     * presses a control other than the pick.
     */
    private pressLetter(letter: LetterKey): void {
        const { board } = this;
        if (board !== null && board.ownerDocument.activeElement !== board) {
            board.focus({ preventScroll: true });
        }
        switch (letter.kind) {
            case "tile": {
                this.onCommand?.({ kind: "key_pick_tile", tileId: letter.tileId });
                return;
            }
            case "pick": {
                this.onCommand?.({ command: letter.command, kind: "key_pick_action" });
                return;
            }
            case "open": {
                this.onCommand?.(letter.command);
                return;
            }
            default: {
                assertNever(letter);
            }
        }
    }

    /** Shift with a switch's key turns that switch, once per press, while the board shows it. */
    private toggledSwitch(event: KeyboardEvent): boolean {
        const id = switchOfCode(event.code);
        const control = this.display?.switches.find((each) => each.id === id);
        if (
            id === null ||
            control === undefined ||
            !leavesBoardKeys(this.display?.overlay ?? null)
        ) {
            return false;
        }
        consume(event);
        if (!event.repeat) {
            this.onCommand?.(control.command);
        }
        return true;
    }

    /**
     * Space sends what a key picked, once per press and never on its release, unless it came too soon after the
     * decision opened to be meant for it (a tile: before the turn's draw showed); with nothing picked it presses the
     * opening screen's OK, else picks what a Space picks (`spacePick`) once the decision could be seen, so the next
     * Space sends it.
     */
    private sentPick(event: KeyboardEvent, board: HTMLElement, display: PlayDisplay): boolean {
        if (!sendsOnSpace(board, event.target, display)) {
            return false;
        }
        consume(event);
        this.sentOnSpace = true;
        if (event.repeat) {
            return true;
        }
        const pick = leavesBoardKeys(display.overlay) ? display.keyPick : null;
        if (pick !== null) {
            this.sendPick(pick, event);
            return true;
        }
        if (this.pressedGameEnd(board, display, event)) {
            return true;
        }
        const { confirm } = display.shortcuts;
        if (confirm !== null) {
            this.confirm(confirm, event);
            return true;
        }
        const space = leavesBoardKeys(display.overlay) ? display.spacePick : null;
        if (
            space !== null &&
            this.noticedPick({ tile: space.kind === "tile" }, this.keyTime(event))
        ) {
            this.pressLetter(space);
        }
        return true;
    }

    private confirm(shortcut: PlayShortcut, event: KeyboardEvent): void {
        if (this.noticedPanelBy(event)) {
            this.run(shortcut);
        }
    }

    private noticedPanelBy(event: KeyboardEvent): boolean {
        return this.panelNotice?.noticed(this.keyTime(event)) !== false;
    }

    private pressedGameEnd(
        board: HTMLElement,
        display: PlayDisplay,
        event: KeyboardEvent,
    ): boolean {
        const kind = display.overlay?.panel.kind;
        if (kind !== "game_end" && kind !== "new_rank") {
            return false;
        }
        consume(event);
        if (!event.repeat && this.noticedPanelBy(event)) {
            this.blockClick = false;
            keyedControls(board, GAME_END_CONFIRM_FOCUS_KEY).at(0)?.click();
        }
        return true;
    }

    /** Send the pick, unless the key came too soon after its decision opened to be meant for it. */
    private sendPick(pick: KeyPickDisplay, event: KeyboardEvent): void {
        if (this.noticedPick(pick, this.keyTime(event))) {
            this.onCommand?.(pick.command);
        }
    }

    private noticedPick(pick: Pick<KeyPickDisplay, "tile">, pressedAt: number): boolean {
        const notice = this.openingNotice;
        if (notice === null) {
            return true;
        }
        return pick.tile ? notice.turnNoticed(pressedAt) : notice.offerNoticed(pressedAt);
    }

    /** When a key went down on the page's clock, however late a busy page handles it. */
    private keyTime(event: KeyboardEvent): number {
        const handled = this.clock?.now() ?? Number.NEGATIVE_INFINITY;
        return handled - Math.max(0, performance.now() - event.timeStamp);
    }

    /** Put the key's pick down, so a Space after the page or the board lost the focus sends nothing. */
    private dropKeyPick(): void {
        this.onCommand?.({ kind: "drop_key_pick" });
    }

    private routeKey(event: KeyboardEvent): void {
        if (event.key === "Escape") {
            this.stepBack(event, this.display?.shortcuts.escape ?? null);
            return;
        }
        if (event.key === "Enter" || event.key === " ") {
            this.activate(event);
            return;
        }
        this.navigate(event);
    }

    private navigate(event: KeyboardEvent): void {
        const { display } = this;
        const step = arrowStep(event);
        if (display === null || step === null || !leavesBoardKeys(display.overlay)) {
            return;
        }
        const next = neighbourOfPick(display, event.target, step);
        if (next !== null) {
            consume(event);
            this.pressLetter(next);
        }
    }

    private readonly onNestedKeydown = (event: KeyboardEvent): void => {
        if (event.key === "Escape" && event.defaultPrevented) {
            this.lastBackAt = this.keyTime(event);
        }
    };

    private stepBack(event: KeyboardEvent, shortcut: PlayShortcut | null): void {
        consume(event);
        if (event.repeat || shortcut === null) {
            return;
        }
        const pressedAt = this.keyTime(event);
        if (shortcut.command.kind === "intent" && !this.meantAsPass(pressedAt)) {
            return;
        }
        this.lastBackAt = pressedAt;
        this.run(shortcut);
    }

    private meantAsPass(pressedAt: number): boolean {
        return (
            pressedAt - this.lastBackAt >= SHORTCUT_SETTLE_MS &&
            this.noticedPick({ tile: false }, pressedAt)
        );
    }

    private activate(event: KeyboardEvent): void {
        if (this.sentPickOnEnter(event)) {
            return;
        }
        const shortcut = this.display?.shortcuts.confirm;
        if (onControl(event.target) && !this.leavesConfirm(event.target)) {
            this.armKey(event);
            return;
        }
        if (
            this.board !== null &&
            this.display !== null &&
            this.pressedGameEnd(this.board, this.display, event)
        ) {
            return;
        }
        if (shortcut === null || shortcut === undefined) {
            this.armKey(event);
            return;
        }
        consume(event);
        if (!event.repeat) {
            this.confirm(shortcut, event);
        }
    }

    private leavesConfirm(target: EventTarget | null): boolean {
        return (
            onPanelConfirm(target) ||
            (isPlayControl(target) && !leavesBoardKeys(this.display?.overlay ?? null))
        );
    }

    private sentPickOnEnter(event: KeyboardEvent): boolean {
        const { display } = this;
        const pick = display?.keyPick ?? null;
        if (
            event.key !== "Enter" ||
            pick === null ||
            onControl(event.target) ||
            !leavesBoardKeys(display?.overlay ?? null)
        ) {
            return false;
        }
        consume(event);
        if (!event.repeat) {
            this.sendPick(pick, event);
        }
        return true;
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
            this.sentOnSpace = false;
            consume(event);
            return;
        }
        if (event.code === SEND_CODE && this.sentOnSpace) {
            this.sentOnSpace = false;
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
            target.closest("a, .game-info__hash-value") !== null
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
            command === "close_controls" ||
            command === "close_game_info";
        return (
            closing ||
            target.closest(
                `button:not(${DORA_BUTTON_SELECTOR}), nav, .play-switches, summary, .board-sticker-picker`,
            ) === null ||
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
        this.pressTarget = event.target;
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
        const overControl = target.closest("button, a, summary, input, textarea, select") !== null;
        return !overControl || !board.contains(board.ownerDocument.activeElement);
    }

    private readonly onMousedown = (event: MouseEvent): void => {
        const { board, display } = this;
        if (
            board === null ||
            display === null ||
            display.overlay?.blocksBoard === true ||
            !onControl(event.target) ||
            isField(event.target) ||
            (event.target instanceof Element && inGameMenu(event.target))
        ) {
            return;
        }
        event.preventDefault();
        if (board.ownerDocument.activeElement !== board) {
            board.focus({ preventScroll: true });
        }
    };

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
        if (
            shortcut.command.kind === "intent" &&
            this.openingNotice?.shown(this.pressedAt) === false
        ) {
            this.runClosingSettings(null);
            return;
        }
        const now = this.clock.now();
        const settled = now - this.lastRightClickAt >= SHORTCUT_SETTLE_MS;
        this.lastRightClickAt = now;
        if (settled) {
            this.runClosingSettings(shortcut);
        }
    }

    /**
     * Run a pointer's shortcut as if the settings menu, the sticker picker and a plate's sticker control were closed,
     * then close whichever is still open. With no shortcut it only closes them.
     */
    private runClosingSettings(shortcut: PlayShortcut | null): void {
        const closesSettingsToo =
            this.display?.settingsOpen === true && shortcut?.command.kind !== "close_settings";
        const closesStickersToo =
            this.display?.stickerPicker?.open === true &&
            shortcut?.command.kind !== "close_stickers";
        const closesPlateMenuToo =
            this.plateMenuOpen() && shortcut?.command.kind !== "close_plate_menu";
        if (shortcut !== null) {
            this.run(shortcut);
        }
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
            this.closedBesidePanel = false;
        }
        if (this.dropsClick(event)) {
            consume(event);
            return;
        }
        if (this.finishedDoraDoubleClick(event) || this.closedGameInfoBeside(event)) {
            consume(event);
            return;
        }
        if (event.detail === 1 && this.pressPointer === "mouse") {
            this.firstClick = {
                command: JSON.stringify(this.display?.shortcuts.doubleClick?.command ?? null),
                onDora: onDora(event.target),
                pressedAt: this.pressedAt,
            };
        }
        this.closeSettingsOutside(event);
        if (liftingTap) {
            this.armByTap(event);
        }
    };

    /**
     * The dora opens the game's info on its first click at once, so a double-click's second lands on the panel: it
     * closes the panel and does what the double-click would have done on the table, if that still stands.
     */
    private finishedDoraDoubleClick({ detail }: MouseEvent): boolean {
        const first = this.firstClick;
        if (
            detail !== 2 ||
            first?.onDora !== true ||
            first.command === "null" ||
            this.display?.overlay?.panel.kind !== "game_info"
        ) {
            return false;
        }
        this.firstClick = null;
        this.onCommand?.({ kind: "close_game_info" });
        this.runDoubleClick(first);
        return true;
    }

    private runDoubleClick(first: FirstClick): boolean {
        const shortcut = this.display?.shortcuts.doubleClick ?? null;
        if (
            shortcut === null ||
            first.command !== JSON.stringify(shortcut.command) ||
            !this.noticed(shortcut, first.pressedAt)
        ) {
            return false;
        }
        this.run(shortcut);
        return true;
    }

    private dropsClick(event: MouseEvent): boolean {
        if (this.handDrag.dragging || this.closedBesidePanel) {
            return true;
        }
        if (
            this.blockClick ||
            (this.activation !== null && this.activation.revision !== this.revision)
        ) {
            this.blockClick = false;
            return true;
        }
        return this.missesNewControl(event) || this.skipsNewRank(event);
    }

    private skipsNewRank({ detail, target }: MouseEvent): boolean {
        return (
            detail !== 0 &&
            this.display?.overlay?.panel.kind === "new_rank" &&
            onPanelConfirm(target) &&
            this.panelNotice?.noticed(this.pressedAt) === false
        );
    }

    /**
     * Close the game's info on a click whose press began beside the panel, wherever it was released, so
     * selecting the hash past the panel's edge keeps it open, as does the second click of a double-click that opened it.
     */
    private closedGameInfoBeside({ detail, target }: MouseEvent): boolean {
        if (
            this.display?.overlay?.panel.kind !== "game_info" ||
            detail > 1 ||
            !besidePanel(this.pressTarget) ||
            !besidePanel(target)
        ) {
            return false;
        }
        this.closedBesidePanel = true;
        this.onCommand?.({ kind: "close_game_info" });
        return true;
    }

    /**
     * A mouse's double-click on the table runs its shortcut, once, unless it is no longer what the first click would
     * have done (Escape stepped back in between) or the decision it would answer opened too recently for the first
     * click to be meant for it.
     */
    private readonly onDoubleClick = (event: MouseEvent): void => {
        const first = this.firstClick;
        this.firstClick = null;
        if (
            first === null ||
            this.pressPointer !== "mouse" ||
            event.button !== 0 ||
            isModified(event) ||
            !onTable(event.target) ||
            this.overDecisionControls(event)
        ) {
            return;
        }
        if (this.runDoubleClick(first)) {
            consume(event);
        }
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
