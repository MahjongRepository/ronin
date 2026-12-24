import { GAME_MENU_SELECTOR, SETTINGS_PANEL_SELECTOR } from "@/entities/client";
import {
    type PressPoint,
    REPLAY_CONTROLS_SELECTOR,
    REPLAY_COPY_KEY,
    ROUND_LIST_SELECTOR,
    ROUND_LIST_TOGGLE_SELECTOR,
    type ReplayKeyCommand,
    STEP_BUTTON_ATTRIBUTE,
    type StepDirection,
    TOOLS_SELECTOR,
    TOOLS_TOGGLE_SELECTOR,
    WALL_PANEL_SELECTOR,
    replayKeyCommand,
} from "@/entities/replay";
import {
    BOARD_NOTICES_SELECTOR,
    BOARD_OVERLAY_SELECTOR,
    BOARD_PANEL_SELECTOR,
    BOARD_SELECTOR,
    BOTTOM_HAND_TILE_SELECTOR,
    PANEL_CONTROL_SELECTOR,
    SEAT_PARTS_SELECTOR,
    SEAT_VIEW_SELECTOR,
    WALL_OPENER_SELECTOR,
} from "@/entities/table";
import { isField, isInputMethodKey, isOthersKey, wheelPixels } from "@/shared/lib";

/** The moves a scrolling round result keeps for itself: they would scroll it. */
const SCROLL_COMMANDS: ReadonlySet<ReplayKeyCommand> = new Set([
    "first",
    "last",
    "nextRound",
    "nextTurn",
    "prevRound",
    "prevTurn",
]);

/** Where Space and Enter activate the focused control itself, which the page must not repeat. */
const ACTIVATED_SELECTOR = "button, a[href], summary, [role='button']";
/** Where a click leaves the round list open: the list itself and its toggle. */
const ROUND_LIST_KEEPER_SELECTOR = `${ROUND_LIST_SELECTOR}, ${ROUND_LIST_TOGGLE_SELECTOR}`;
/** Where a click leaves the tools' menu open: the menu itself and its toggle. */
const TOOLS_KEEPER_SELECTOR = `${TOOLS_SELECTOR}, ${TOOLS_TOGGLE_SELECTOR}`;
const WALL_KEEPER_SELECTOR = `${WALL_PANEL_SELECTOR}, ${WALL_OPENER_SELECTOR}, ${REPLAY_CONTROLS_SELECTOR}, ${SEAT_VIEW_SELECTOR}, ${PANEL_CONTROL_SELECTOR}`;
/** Where the wheel is not the page's over the board: the round list, the tools' menu, the wall's panel and the notices' place. */
const WHEEL_OWNER_SELECTOR = `${ROUND_LIST_SELECTOR}, ${TOOLS_SELECTOR}, ${WALL_PANEL_SELECTOR}, ${BOARD_NOTICES_SELECTOR}, ${SETTINGS_PANEL_SELECTOR}`;

/** What takes a click on the board itself: a control, a seat's part, a panel or menu, the notices' place. */
const OFF_TABLE_SELECTOR = `${ACTIVATED_SELECTOR}, ${SEAT_PARTS_SELECTOR}, ${BOARD_OVERLAY_SELECTOR}, ${WHEEL_OWNER_SELECTOR}, ${GAME_MENU_SELECTOR}`;

/** A primary button's bit in a pointer event's `buttons`. */
const PRIMARY_BUTTON = 1;

/** The events a held step button follows its pointer by. */
export const HOLD_EVENTS = [
    "pointerup",
    "lostpointercapture",
    "pointercancel",
    "pointerleave",
    "pointermove",
] as const;

/** What a held step button's pointer did: its press ended (or was cancelled), or it moved on or off the button. */
export type HoldInput =
    | { readonly kind: "hold_end"; readonly cancelled: boolean }
    | { readonly kind: "hold_pointer"; readonly over: boolean };

function elementOf(target: EventTarget | null): Element | null {
    return target instanceof Element ? target : null;
}

function inRoundList(target: EventTarget | null): boolean {
    return (elementOf(target)?.closest(ROUND_LIST_SELECTOR) ?? null) !== null;
}

/** Whether the key is another's (`isOthersKey`) or the round list's own; Shift leaves a key the page's. */
function isNotPagesKey(event: KeyboardEvent): boolean {
    return isOthersKey(event) || inRoundList(event.target);
}

/**
 * The step a key activating a step button takes (Enter or Space on it), or null. The page takes it as that step, so a
 * held key pauses where a result shows, as an arrow key does, rather than repeating the button's clicks past it.
 */
export function stepKeyDirection(event: KeyboardEvent): StepDirection | null {
    if (isOthersKey(event) || (event.key !== "Enter" && event.key !== " ")) {
        return null;
    }
    const step = elementOf(event.target)
        ?.closest(`[${STEP_BUTTON_ATTRIBUTE}]`)
        ?.getAttribute(STEP_BUTTON_ATTRIBUTE);
    return step === "next" || step === "prev" ? step : null;
}

/**
 * Whether `element` is inside the panel over the board a round's result shows in while that panel, or a part of it
 * between the element and the panel (a round result's yaku, value or score rows), scrolls.
 */
function inScrollingPanel(element: Element): boolean {
    const panel = element.closest(BOARD_PANEL_SELECTOR);
    if (panel === null) {
        return false;
    }
    for (let node: Element | null = element; node !== panel; node = node.parentElement) {
        if (node === null) {
            return false;
        }
        if (node.scrollHeight > node.clientHeight && scrollsVertically(node)) {
            return true;
        }
    }
    return panel.scrollHeight > panel.clientHeight;
}

function scrollsVertically(element: Element): boolean {
    const { overflowY } = getComputedStyle(element);
    return overflowY === "auto" || overflowY === "scroll";
}

/**
 * Whether the key is Ctrl+C or Cmd+C (by `code`, whatever letter the layout types), outside a field and the round
 * list, which copies the hand shown where no text is selected.
 */
export function isCopyKey(event: KeyboardEvent): boolean {
    return (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        !isInputMethodKey(event) &&
        event.code === REPLAY_COPY_KEY.code &&
        !isField(event.target) &&
        !inRoundList(event.target)
    );
}

/** Whether the key is an Escape of the page's: none a nested control (the round list, the tools' menu) took. */
export function isEscapeKey(event: KeyboardEvent): boolean {
    return event.key === "Escape" && !event.defaultPrevented && !isNotPagesKey(event);
}

/**
 * The page's command for a key, or null where the key is not the page's: typed into a field or composed by an input
 * method, held with a modifier, inside the round list, Space and Enter on a control they activate
 * (a step button's are its step), or a key that would scroll a round's result scrolling inside its panel.
 */
export function keyCommand(event: KeyboardEvent): ReplayKeyCommand | null {
    const step = stepKeyDirection(event);
    if (step !== null) {
        return step;
    }
    if (isNotPagesKey(event)) {
        return null;
    }
    const target = elementOf(event.target);
    const command = replayKeyCommand(event);
    if (command === "play" && target?.closest(ACTIVATED_SELECTOR)) {
        return null;
    }
    return command !== null &&
        SCROLL_COMMANDS.has(command) &&
        target !== null &&
        inScrollingPanel(target)
        ? null
        : command;
}

/**
 * A wheel turned up or down over the board, outside the round list, the tools' menu, the wall's panel, the notices'
 * place (the position) and a round's result scrolling in its panel, and not a pinch: its distance in pixels, the
 * step it asks for, or null where the wheel is not the page's.
 */
export function boardWheel(
    event: WheelEvent,
): { readonly deltaPx: number; readonly direction: StepDirection } | null {
    const over = elementOf(event.target);
    const taken =
        event.deltaY !== 0 &&
        !event.ctrlKey &&
        over !== null &&
        over.closest(".board-page__board") !== null &&
        over.closest(WHEEL_OWNER_SELECTOR) === null &&
        !inScrollingPanel(over);
    return taken
        ? { deltaPx: wheelPixels(event), direction: event.deltaY > 0 ? "next" : "prev" }
        : null;
}

/** Whether a mouse event stands on the board's felt, not on a bar or a rail beside it. */
function isOverFelt(board: HTMLElement, { clientX, clientY }: MouseEvent): boolean {
    const box = board.getBoundingClientRect();
    function geometry(name: string): number {
        return Number.parseFloat(board.style.getPropertyValue(`--geo-${name}`));
    }
    const across = clientX - box.left;
    const down = clientY - box.top - (geometry("table-top") || 0);
    return (
        across >= geometry("felt-left") &&
        across <= geometry("felt-right") &&
        down >= 0 &&
        down <= (geometry("table-h") || box.height)
    );
}

/**
 * Whether a mouse event landed on the table itself, its discards, melds and opponents' hands included: on the felt, on
 * nothing that takes a press of its own (`OFF_TABLE_SELECTOR`) and in no gap between the controls standing over it. A
 * barless board's felt runs on over the page's gutter around it.
 */
function isOnTable(event: MouseEvent): boolean {
    const over = elementOf(event.target);
    const board =
        over?.closest<HTMLElement>(BOARD_SELECTOR) ??
        over?.querySelector<HTMLElement>(BOARD_SELECTOR) ??
        null;
    if (
        over === null ||
        board === null ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        over.closest(OFF_TABLE_SELECTOR) !== null
    ) {
        return false;
    }
    const controls = board.querySelector(REPLAY_CONTROLS_SELECTOR);
    return isOverFelt(board, event) && (controls === null || !isOver(controls, event));
}

/** A primary pointer's press of its main button on the page, and whether it landed on the table itself. */
export interface PagePress {
    readonly onTable: boolean;
    readonly inWallPanel: boolean;
    readonly point: PressPoint;
}

export function pagePress(event: PointerEvent): PagePress | null {
    return event.button === 0 && event.isPrimary
        ? {
              inWallPanel: (elementOf(event.target)?.closest(WALL_PANEL_SELECTOR) ?? null) !== null,
              onTable: isOnTable(event),
              point: { clientX: event.clientX, clientY: event.clientY },
          }
        : null;
}

/** How far a press may wander and still be a click on the table, not a drag (px). */
const CLICK_SLOP = 10;

/**
 * Whether a click ends `press` where it started on the table. A browser gives a drag's click to what its two ends share,
 * so one from a control onto the felt, or across the felt, would pass for a click on the table.
 */
export function isTableClick(event: MouseEvent, { onTable, point }: PagePress): boolean {
    return (
        onTable &&
        Math.hypot(event.clientX - point.clientX, event.clientY - point.clientY) <= CLICK_SLOP &&
        isOnTable(event)
    );
}

export function bottomHandTileId(event: Event): number | null {
    const tile = elementOf(event.target)?.closest<HTMLElement>(BOTTOM_HAND_TILE_SELECTOR);
    return tile ? Number(tile.dataset.tileId) : null;
}

/** The step button a primary pointer pressed with its main button, else null. */
export function pressedStepButton(event: PointerEvent): HTMLElement | null {
    const button = event.currentTarget;
    return event.button === 0 && event.isPrimary && button instanceof HTMLElement ? button : null;
}

/** Whether a pointer event stands over `element`'s box. */
function isOver(element: Element, event: MouseEvent): boolean {
    const { bottom, left, right, top } = element.getBoundingClientRect();
    return (
        event.clientX >= left &&
        event.clientX <= right &&
        event.clientY >= top &&
        event.clientY <= bottom
    );
}

/**
 * What one of `HOLD_EVENTS` on the held `button` says: a release or a lost capture ends the hold, a cancel ends it
 * cancelled, leaving or moving off the button pauses it, and a pointer back with its button released ends it, as a
 * release off the button may never reach it.
 */
export function holdInput(event: Event, button: Element): HoldInput | null {
    if (event.type === "pointerup" || event.type === "lostpointercapture") {
        return { cancelled: false, kind: "hold_end" };
    }
    if (event.type === "pointercancel") {
        return { cancelled: true, kind: "hold_end" };
    }
    if (event.type === "pointerleave") {
        return { kind: "hold_pointer", over: false };
    }
    if (!(event instanceof MouseEvent)) {
        return null;
    }
    return (event.buttons & PRIMARY_BUTTON) === 0
        ? { cancelled: false, kind: "hold_end" }
        : { kind: "hold_pointer", over: isOver(button, event) };
}

function isOutside(event: MouseEvent, host: HTMLElement, keeper: string): boolean {
    const inside = elementOf(event.target)?.closest(keeper);
    return !inside || !host.contains(inside);
}

/** Whether a click landed outside `host`'s round list and its toggle, which closes the list. */
export function isOutsideRoundList(event: MouseEvent, host: HTMLElement): boolean {
    return isOutside(event, host, ROUND_LIST_KEEPER_SELECTOR);
}

/** Whether a click landed outside `host`'s tools' menu and its toggle, which closes the menu. */
export function isOutsideTools(event: MouseEvent, host: HTMLElement): boolean {
    return isOutside(event, host, TOOLS_KEEPER_SELECTOR);
}

export function isOutsideWall(event: MouseEvent, press: PagePress | null): boolean {
    const pathBeforeRedraw = event.composedPath();
    return (
        press?.inWallPanel !== true &&
        !pathBeforeRedraw.some(
            (node) => node instanceof Element && node.matches(WALL_KEEPER_SELECTOR),
        )
    );
}
