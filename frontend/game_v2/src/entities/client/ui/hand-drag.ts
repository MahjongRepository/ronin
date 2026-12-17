import { DRAWN_SLOT_CLASS, HAND_TILE_FOCUS_KEY } from "@/entities/tile";

/**
 * How far a press must travel across the row before it drags its tile: this many pixels, or this share of a tile's
 * width where that is more, so a tap's jitter stays a tap.
 */
const DRAG_START_PX = 8;
const DRAG_START_SHARE = 0.25;

/** How long a dropped tile and its parted neighbours settle into their places (ms), and the least step worth it (px). */
const SETTLE_MS = 140;
const SETTLE_LEAST_PX = 0.5;

/** The attribute the hand and its held tile carry while a drag lasts, which `_hand.scss` styles. */
const DRAG_ATTRIBUTE = "data-hand-drag";

interface Press {
    readonly pointerId: number;
    readonly startX: number;
    readonly startY: number;
    readonly slot: HTMLElement;
    readonly threshold: number;
    /** The pointer has travelled past the threshold on either axis, so its release is no press. */
    strayed: boolean;
}

interface Drag extends Press {
    readonly hand: HTMLElement;
    readonly slots: readonly HTMLElement[];
    readonly tileIds: readonly number[];
    readonly centres: readonly number[];
    readonly from: number;
    readonly pitch: number;
    offset: number;
    to: number;
}

function rowSlots(hand: Element): HTMLElement[] {
    return [...hand.children].filter(
        (child): child is HTMLElement =>
            child instanceof HTMLElement &&
            !child.classList.contains(DRAWN_SLOT_CLASS) &&
            (child.dataset.focusKey ?? "").split(" ").includes(HAND_TILE_FOCUS_KEY),
    );
}

function slotTileIds(slots: readonly HTMLElement[]): number[] {
    return slots.map((slot) => Number(slot.dataset.tileId));
}

/**
 * End what still slides a row slot (a reflow, a previous drop's settle), so its centre is measured at its place and no
 * filling animation overrides the drag's own `translate`.
 */
function settleSlot(slot: HTMLElement): void {
    for (const animation of slot.getAnimations?.() ?? []) {
        animation.finish();
    }
}

function centreOf(slot: HTMLElement): number {
    const box = slot.getBoundingClientRect();
    return box.left + box.width / 2;
}

/** The row slot a press landed on: a tile of the player's own hand, never its draw standing apart. */
function pressedSlot(target: EventTarget | null): HTMLElement | null {
    if (!(target instanceof Element)) {
        return null;
    }
    const slot = target.closest<HTMLElement>(`[data-focus-key~="${HAND_TILE_FOCUS_KEY}"]`);
    if (slot === null || slot.classList.contains(DRAWN_SLOT_CLASS)) {
        return null;
    }
    return slot.parentElement !== null && rowSlots(slot.parentElement).includes(slot) ? slot : null;
}

function entryAt(values: readonly number[], index: number): number {
    const value = values.at(index);
    if (value === undefined) {
        throw new Error(`No row slot at ${index}`);
    }
    return value;
}

function nearestIndex(centres: readonly number[], at: number): number {
    return centres.reduce(
        (best, centre, index) =>
            Math.abs(centre - at) < Math.abs(entryAt(centres, best) - at) ? index : best,
        0,
    );
}

function strays(press: Press, clientX: number, clientY: number): boolean {
    return (
        Math.abs(clientX - press.startX) >= press.threshold ||
        Math.abs(clientY - press.startY) >= press.threshold
    );
}

function movesNothing(board: HTMLElement): boolean {
    const view = board.ownerDocument.defaultView;
    return (
        board.closest('[data-motion="off"]') !== null ||
        view?.matchMedia("(prefers-reduced-motion: reduce)").matches === true
    );
}

/**
 * Lays the player's own row by dragging a tile across it. A press starts nothing until it travels far enough sideways;
 * from then the tile follows the pointer along the row while its neighbours part (`onLift` tells the caller, which
 * drops a finger's lift), and the release lays the row in its new order (`onArrange`). A drag never plays a tile: the
 * click that ends it is the caller's to drop (`release` says so), as is that of a press that strayed past the
 * threshold any way without dragging; it reaches no other place than the row, and Escape, a cancelled pointer or a row
 * that changed under it puts the tile back.
 */
export class HandDrag {
    private press: Press | null = null;
    private drag: Drag | null = null;
    /** The pointer whose drag was put back before its release, which still ends a drag rather than a press. */
    private putBack: number | null = null;

    private readonly onArrange: (tileIds: readonly number[]) => void;
    private readonly onLift: () => void;

    constructor({
        onArrange,
        onLift,
    }: {
        readonly onArrange: (tileIds: readonly number[]) => void;
        readonly onLift: () => void;
    }) {
        this.onArrange = onArrange;
        this.onLift = onLift;
    }

    get dragging(): boolean {
        return this.drag !== null;
    }

    begin(event: PointerEvent): void {
        this.cancel();
        this.putBack = null;
        const slot = pressedSlot(event.target);
        if (slot === null) {
            return;
        }
        const { width } = slot.getBoundingClientRect();
        this.press = {
            pointerId: event.pointerId,
            slot,
            startX: event.clientX,
            startY: event.clientY,
            strayed: false,
            threshold: Math.max(DRAG_START_PX, DRAG_START_SHARE * width),
        };
    }

    /** A pointer's move: whether the drag took it. */
    move(event: PointerEvent): boolean {
        const { press } = this;
        if (press === null || press.pointerId !== event.pointerId) {
            return false;
        }
        press.strayed ||= strays(press, event.clientX, event.clientY);
        if (this.drag === null && !this.started(press, event)) {
            return false;
        }
        const { drag } = this;
        if (drag === null || !this.follow(drag, event.clientX)) {
            this.cancel();
            return false;
        }
        event.preventDefault();
        return true;
    }

    /** The pointer's release: whether it ended a drag or a press that strayed, whose click the caller drops. */
    release(event: PointerEvent): boolean {
        if (this.putBack === event.pointerId) {
            this.putBack = null;
            return true;
        }
        const { drag, press } = this;
        if (press === null || press.pointerId !== event.pointerId) {
            return false;
        }
        if (drag !== null && !this.follow(drag, event.clientX)) {
            this.cancel();
            this.putBack = null;
            return true;
        }
        this.press = null;
        this.drag = null;
        if (drag !== null) {
            this.drop(drag);
        }
        return drag !== null || press.strayed || strays(press, event.clientX, event.clientY);
    }

    /** Put a dragged tile back where it was and forget the press. */
    cancel(): void {
        const { drag } = this;
        this.press = null;
        this.drag = null;
        if (drag === null) {
            return;
        }
        this.putBack = drag.pointerId;
        const painted = this.paintedBoxes(drag);
        this.clear(drag);
        this.settle(drag, painted);
    }

    private started(press: Press, event: PointerEvent): boolean {
        const across = event.clientX - press.startX;
        const hand = press.slot.parentElement;
        if (hand === null || !press.slot.isConnected) {
            this.press = null;
            return false;
        }
        const slots = rowSlots(hand);
        if (
            slots.length < 2 ||
            Math.abs(across) < press.threshold ||
            Math.abs(across) < Math.abs(event.clientY - press.startY)
        ) {
            return false;
        }
        slots.forEach(settleSlot);
        const centres = slots.map(centreOf);
        const from = slots.indexOf(press.slot);
        this.drag = {
            ...press,
            centres,
            from,
            hand,
            offset: 0,
            pitch: (entryAt(centres, -1) - entryAt(centres, 0)) / (slots.length - 1),
            slots,
            tileIds: slotTileIds(slots),
            to: from,
        };
        hand.setAttribute(DRAG_ATTRIBUTE, "");
        press.slot.setAttribute(DRAG_ATTRIBUTE, "held");
        if (press.slot.hasPointerCapture?.(press.pointerId) === false) {
            press.slot.setPointerCapture(press.pointerId);
        }
        this.onLift();
        return true;
    }

    /** Move the held tile to the pointer, along the row, and part its neighbours; false once the row changed under it. */
    private follow(drag: Drag, clientX: number): boolean {
        const live = rowSlots(drag.hand);
        const unchanged =
            drag.slot.isConnected &&
            live.length === drag.slots.length &&
            live.every((slot, index) => slot === drag.slots[index]) &&
            slotTileIds(live).every((tileId, index) => tileId === drag.tileIds[index]);
        if (!unchanged) {
            return false;
        }
        const { centres, from, pitch } = drag;
        const home = entryAt(centres, from);
        const least = entryAt(centres, 0) - home;
        const most = entryAt(centres, -1) - home;
        drag.offset = Math.min(most, Math.max(least, clientX - drag.startX));
        drag.to = nearestIndex(centres, home + drag.offset);
        drag.slot.style.translate = `${drag.offset}px 0px`;
        drag.slots.forEach((slot, index) => {
            if (index === from) {
                return;
            }
            const shift =
                (index > from && index <= drag.to ? -pitch : 0) +
                (index < from && index >= drag.to ? pitch : 0);
            slot.style.translate = shift === 0 ? "" : `${shift}px 0px`;
        });
        return true;
    }

    private drop(drag: Drag): void {
        const { from, tileIds, to } = drag;
        const painted = this.paintedBoxes(drag);
        const focused = drag.slot.ownerDocument.activeElement;
        this.clear(drag);
        if (from !== to) {
            const moved = entryAt(tileIds, from);
            const order = tileIds.filter((_tileId, index) => index !== from);
            order.splice(to, 0, moved);
            this.onArrange(order);
        }
        this.keepFocus(drag, focused);
        this.settle(drag, painted);
    }

    /** Give the focus back to the row slot that held it, which moving its node in the row takes away. */
    private keepFocus(drag: Drag, focused: Element | null): void {
        if (
            focused instanceof HTMLElement &&
            drag.slots.includes(focused) &&
            focused.isConnected &&
            focused.ownerDocument.activeElement !== focused
        ) {
            focused.focus({ preventScroll: true });
        }
    }

    /** Where each slot of the row is painted now, mid-slide included. */
    private paintedBoxes(drag: Drag): ReadonlyMap<HTMLElement, DOMRect> {
        return new Map(drag.slots.map((slot) => [slot, slot.getBoundingClientRect()]));
    }

    private clear(drag: Drag): void {
        drag.hand.removeAttribute(DRAG_ATTRIBUTE);
        for (const slot of drag.slots) {
            slot.removeAttribute(DRAG_ATTRIBUTE);
            slot.style.translate = "";
        }
        if (drag.slot.hasPointerCapture?.(drag.pointerId) === true) {
            drag.slot.releasePointerCapture(drag.pointerId);
        }
    }

    /**
     * Slide every slot of the row from where it was painted into its place: the dropped tile from under the pointer
     * and down from its lift, a neighbour from wherever its parting had got to.
     */
    private settle(drag: Drag, painted: ReadonlyMap<HTMLElement, DOMRect>): void {
        if (movesNothing(drag.hand)) {
            return;
        }
        for (const [slot, was] of painted) {
            const now = slot.getBoundingClientRect();
            const across = was.left - now.left;
            const down = was.top - now.top;
            if (
                slot.isConnected &&
                typeof slot.animate === "function" &&
                Math.max(Math.abs(across), Math.abs(down)) >= SETTLE_LEAST_PX
            ) {
                slot.animate([{ translate: `${across}px ${down}px` }, { translate: "0px 0px" }], {
                    duration: SETTLE_MS,
                    easing: "cubic-bezier(0.2, 0.8, 0.3, 1)",
                });
            }
        }
    }
}
