const HELD_COUNTS = "[data-count-hold]:not([data-held])";

/** The board's figures a held draw keeps (the wall count, each wait's copies left), by their `data-count-hold` key. */
function heldCountFigures(board: ParentNode): Map<string, HTMLElement> {
    const figures = new Map<string, HTMLElement>();
    for (const figure of board.querySelectorAll<HTMLElement>(HELD_COUNTS)) {
        const key = figure.dataset.countHold;
        if (key !== undefined) {
            figures.set(key, figure);
        }
    }
    return figures;
}

/** Detached copies of the held figures as they show now, their warning state included, by key. */
export function copyHeldCounts(board: ParentNode): ReadonlyMap<string, HTMLElement> {
    const copies = new Map<string, HTMLElement>();
    for (const [key, figure] of heldCountFigures(board)) {
        const copy = figure.cloneNode(false);
        if (copy instanceof HTMLElement) {
            copy.textContent = figure.textContent;
            copy.setAttribute("data-held", "");
            copy.hidden = false;
            copies.set(key, copy);
        }
    }
    return copies;
}

export function wallCountShowing(
    board: ParentNode,
    tilesRemaining: number,
): ReadonlyMap<string, HTMLElement> {
    const wall = copyHeldCounts(board).get("wall");
    if (wall === undefined) {
        return new Map();
    }
    wall.textContent = String(tilesRemaining);
    return new Map([["wall", wall]]);
}

interface HeldCount {
    readonly animation: Animation;
    readonly copy: HTMLElement;
    readonly figure: HTMLElement;
    readonly ms: number;
}

/** Shows each figure as it was (`shown`) until a held draw shows (`ms`), wherever the board's own figure changed. */
export class CountHold {
    private held: HeldCount[] = [];

    play(board: ParentNode, shown: ReadonlyMap<string, HTMLElement>, ms: number): void {
        this.cancel();
        if (ms <= 0) {
            return;
        }
        for (const [key, figure] of heldCountFigures(board)) {
            const was = shown.get(key);
            if (was !== undefined && figure.textContent !== was.textContent) {
                this.hold(figure, was, ms);
            }
        }
    }

    extend(left: number): void {
        for (const { animation, ms } of this.held) {
            if (ms - Number(animation.currentTime ?? 0) < left) {
                animation.currentTime = ms - left;
            }
        }
    }

    cancel(): void {
        const { held } = this;
        this.held = [];
        for (const { animation, copy, figure } of held) {
            animation.onfinish = null;
            animation.cancel();
            copy.remove();
            figure.hidden = false;
        }
    }

    private hold(figure: HTMLElement, shown: HTMLElement, ms: number): void {
        const copy = shown.cloneNode(true);
        if (!(copy instanceof HTMLElement)) {
            return;
        }
        figure.after(copy);
        figure.hidden = true;
        const animation = copy.animate([{ visibility: "visible" }, { visibility: "visible" }], {
            duration: ms,
        });
        this.held.push({ animation, copy, figure, ms });
        animation.onfinish = () => this.cancel();
    }
}
