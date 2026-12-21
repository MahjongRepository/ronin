const WALL_FIGURE = ".board-center__count--wall .board-center__figure:not([data-held])";

export function wallFigure(board: ParentNode): HTMLElement | null {
    return board.querySelector<HTMLElement>(WALL_FIGURE);
}

/** A detached copy of the wall figure as it shows now, its warning state included. */
export function copyWallFigure(board: ParentNode): HTMLElement | null {
    const figure = wallFigure(board);
    const copy = figure?.cloneNode(false);
    if (!(copy instanceof HTMLElement)) {
        return null;
    }
    copy.textContent = figure?.textContent ?? "";
    copy.setAttribute("data-held", "");
    copy.hidden = false;
    return copy;
}

interface HeldCount {
    readonly animation: Animation;
    readonly copy: HTMLElement;
    readonly figure: HTMLElement;
}

export class WallCountHold {
    private held: HeldCount | null = null;

    play(figure: HTMLElement | null, shown: HTMLElement, ms: number): void {
        this.cancel();
        if (figure === null || ms <= 0 || figure.textContent === shown.textContent) {
            return;
        }
        const copy = shown.cloneNode(true);
        if (!(copy instanceof HTMLElement)) {
            return;
        }
        figure.before(copy);
        figure.hidden = true;
        const animation = copy.animate([{ visibility: "visible" }, { visibility: "visible" }], {
            duration: ms,
        });
        this.held = { animation, copy, figure };
        animation.onfinish = () => this.cancel();
    }

    cancel(): void {
        const { held } = this;
        if (held === null) {
            return;
        }
        this.held = null;
        held.animation.onfinish = null;
        held.animation.cancel();
        held.copy.remove();
        held.figure.hidden = false;
    }
}
