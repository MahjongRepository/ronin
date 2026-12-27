import { nothing } from "lit-html";
import { AsyncDirective, directive } from "lit-html/async-directive.js";
import { type ElementPart, type PartInfo, PartType } from "lit-html/directive.js";

const LIFTED_TILES = ".board-local :is(.hand-tile--armed, .hand-tile--lifted)";
const HOVER_TINTING_TILES = ".board-local .hand-tile, .board-waits__tile";

function kindOf(slot: Element): string | undefined {
    const tile = slot.matches("[data-tile-kind]")
        ? slot
        : slot.querySelector(":scope > [data-tile-kind]");
    return tile?.getAttribute("data-tile-kind") ?? undefined;
}

/**
 * On the board's element: keeps the kinds of the tiles the player points at in its `data-match`, which the stylesheet
 * tints. The stylesheet cannot find them itself: Firefox re-checks a `:has()` over the tiles at each one a render adds
 * or removes, which froze a change of viewpoint for half a second.
 */
class MarkPointedKinds extends AsyncDirective {
    private board: Element | null = null;
    private hovered: Element | null = null;
    private listeners = new AbortController();

    constructor(partInfo: PartInfo) {
        super(partInfo);
        if (partInfo.type !== PartType.ELEMENT) {
            throw new Error("markPointedKinds belongs on an element");
        }
    }

    render(): typeof nothing {
        return nothing;
    }

    override update({ element }: ElementPart): typeof nothing {
        if (this.board === null) {
            this.board = element;
            this.listen();
        }
        queueMicrotask(() => this.mark());
        return nothing;
    }

    private listen(): void {
        this.listeners = new AbortController();
        const { signal } = this.listeners;
        this.board?.addEventListener("pointerover", ({ target }) => this.hover(target), {
            signal,
        });
        this.board?.addEventListener("pointerleave", () => this.hover(null), { signal });
    }

    /** Takes the tile from the event: Firefox has not yet moved `:hover` to it. */
    private hover(target: EventTarget | null): void {
        const canHover =
            this.board?.ownerDocument.defaultView?.matchMedia("(hover: hover)").matches === true;
        this.hovered =
            canHover && target instanceof Element ? target.closest(HOVER_TINTING_TILES) : null;
        this.mark();
    }

    private mark(): void {
        const { board, hovered } = this;
        if (board === null) {
            return;
        }
        const slots = [...board.querySelectorAll(LIFTED_TILES)];
        if (hovered !== null && board.contains(hovered)) {
            slots.push(hovered);
        }
        const kinds = [...new Set(slots.map(kindOf))]
            .filter((kind) => kind !== undefined)
            .join(" ");
        if (kinds === "") {
            board.removeAttribute("data-match");
        } else if (board.getAttribute("data-match") !== kinds) {
            board.setAttribute("data-match", kinds);
        }
    }

    protected override disconnected(): void {
        this.listeners.abort();
    }

    protected override reconnected(): void {
        this.listen();
    }
}

export const markPointedKinds = directive(MarkPointedKinds);
