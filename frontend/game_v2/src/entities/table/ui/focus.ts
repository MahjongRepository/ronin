import { nothing } from "lit-html";
import { AsyncDirective } from "lit-html/async-directive.js";
import {
    Directive,
    type ElementPart,
    type PartInfo,
    PartType,
    directive,
} from "lit-html/directive.js";

import { HAND_TILE_FOCUS_KEY } from "@/entities/tile";
import { keyedControls } from "@/shared/lib";

import { HELD_OVERLAY_CLASS, PANEL_SHOWN_EVENT } from "./panel-motion-directive";

/** The focus key every button of the panel over the board holds, its own key beside it, in the panel's order. */
export const PANEL_CONTROL_FOCUS_KEY = "panel-control";
export const PANEL_CONTROL_SELECTOR = `[data-focus-key~="${PANEL_CONTROL_FOCUS_KEY}"]`;

export const RESULT_CONFIRM_FOCUS_KEY = "result-confirm";
export const GAME_END_CONFIRM_FOCUS_KEY = "game-end-confirm";

/** The focus key every decision control holds while the decision is still open to an answer. */
export const DECISION_ACTION_FOCUS_KEY = "decision-action";

/** Whether a player can see and reach an element of the board: shown, visible and outside anything inert. */
function isReachable(element: Element, board: Element): boolean {
    const disabled = element.matches(":disabled");
    if (
        disabled ||
        getComputedStyle(element).visibility === "hidden" ||
        element.closest("[inert]") !== null
    ) {
        return false;
    }
    for (
        let node: Element | null = element;
        node !== null && node !== board;
        node = node.parentElement
    ) {
        if (getComputedStyle(node).display === "none") {
            return false;
        }
    }
    return true;
}

/**
 * Give a focus the page lost back to the board: the first reachable, enabled control holding one of the focus `keys`,
 * in their order, that takes it, else the board itself, made focusable for it (never in the Tab order). Lost is on
 * the page's body, or on the board itself, where a page's own guard sends a focus its render took; a focus a control
 * took meanwhile (an end's or the leave question's own) is left alone.
 */
function refocusBoard(board: Element, keys: readonly string[]): void {
    const page = board.ownerDocument;
    const focused = page.activeElement;
    if (!board.isConnected || (focused !== null && focused !== page.body && focused !== board)) {
        return;
    }
    const candidates = keys
        .flatMap((key) => keyedControls(board, key))
        .filter((element) => isReachable(element, board));
    for (const element of candidates) {
        element.focus();
        if (page.activeElement === element) {
            return;
        }
    }
    if (board instanceof HTMLElement) {
        board.tabIndex = -1;
        board.focus();
    }
}

/**
 * On the element of a modal over the board: once it leaves the page (closed by its control, by a key, or by the state
 * moving on), and every other render's focus has settled (a clamp, a panel's own focus), give the focus back to the
 * board's controls if it fell to the page's body or the board itself (`refocusBoard`, with its focus keys).
 */
class FocusBackOnClose extends AsyncDirective {
    private board: Element | null = null;
    private keys: readonly string[] = [];

    constructor(partInfo: PartInfo) {
        super(partInfo);
        if (partInfo.type !== PartType.ELEMENT) {
            throw new Error("focusBackOnClose belongs on an element");
        }
    }

    render(_keys: readonly string[]): typeof nothing {
        return nothing;
    }

    override update(part: ElementPart, [keys]: [readonly string[]]): typeof nothing {
        this.keys = keys;
        const { element } = part;
        queueMicrotask(() => {
            this.board = element.closest(".game-board") ?? this.board;
        });
        return nothing;
    }

    protected override disconnected(): void {
        const { board, keys } = this;
        if (board !== null) {
            queueMicrotask(() => queueMicrotask(() => refocusBoard(board, keys)));
        }
    }
}

export const focusBackOnClose = directive(FocusBackOnClose);

function yieldsFocusToPanel(focused: Element | null, board: Element | null): boolean {
    return (
        focused === null ||
        focused === focused.ownerDocument.body ||
        focused === board ||
        focused.matches(`[data-focus-key~="${HAND_TILE_FOCUS_KEY}"]`)
    );
}

function focusShownControl(control: HTMLElement): void {
    if (
        control.isConnected &&
        yieldsFocusToPanel(control.ownerDocument.activeElement, control.closest(".game-board"))
    ) {
        control.focus();
    }
}

class FocusOncePanelShows extends Directive {
    private decided = false;

    constructor(partInfo: PartInfo) {
        super(partInfo);
        if (partInfo.type !== PartType.ELEMENT) {
            throw new Error("focusOncePanelShows belongs on an element");
        }
    }

    render(): typeof nothing {
        return nothing;
    }

    override update({ element }: ElementPart): typeof nothing {
        if (!this.decided && element instanceof HTMLElement) {
            queueMicrotask(() => {
                const held = element.closest(`.${HELD_OVERLAY_CLASS}`);
                if (held === null) {
                    focusShownControl(element);
                    return;
                }
                held.addEventListener(PANEL_SHOWN_EVENT, () => focusShownControl(element), {
                    once: true,
                });
            });
        }
        this.decided = true;
        return nothing;
    }
}

export const focusOncePanelShows = directive(FocusOncePanelShows);
