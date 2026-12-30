import { nothing } from "lit-html";
import { AsyncDirective } from "lit-html/async-directive.js";
import { type ElementPart, type PartInfo, PartType, directive } from "lit-html/directive.js";

import { TILE_EDGE_SHARE } from "@/entities/table/lib/board-constants";
import { type BoardGeometry, boardGeometry } from "@/entities/table/lib/board-geometry";
import { isDecisionLength } from "@/entities/table/lib/board-geometry-decisions";
import {
    type BoardBox,
    type BoardInput,
    type BoardSlots,
} from "@/entities/table/lib/board-geometry-frame";
import { placeFullscreen } from "@/entities/table/lib/board-geometry-fullscreen";
import { northRacks } from "@/entities/table/lib/board-geometry-north-racks";
import { norths } from "@/entities/table/lib/board-geometry-norths";
import {
    type StripContent,
    type StripSeat,
    handLength,
    ownMeldTile,
    stripLengths,
} from "@/entities/table/lib/strip-layout";
import {
    type TableView,
    boardViewValues,
    surfaceViewValues,
    tableView,
} from "@/entities/table/lib/table-view";
import { type NorthsPlace } from "@/entities/table/model/board-types";
import { STANDING_BODY } from "@/entities/tile";

/** What the opponents' strips hold, by seat. */
type StripContents = Readonly<Record<StripSeat, StripContent>>;

const NO_EDGES = { bottom: 0, left: 0, right: 0, top: 0 };

/** What the page holds around the board: its raw safe-area insets, the padding it applies and its gutter. */
interface PageEdges extends Pick<BoardInput, "appliedEdges" | "safeInsets"> {
    readonly gutter: number;
}

/** The page's edges around the board, or null without a page. */
function pageEdges(board: HTMLElement): PageEdges | null {
    const page = board.closest(".board-page");
    if (page === null) {
        return null;
    }
    const style = getComputedStyle(page);
    function px(name: string): number {
        const length = Number.parseFloat(style.getPropertyValue(name));
        return Number.isFinite(length) ? length : 0;
    }
    return {
        appliedEdges: {
            bottom: px("padding-bottom"),
            left: px("padding-left"),
            right: px("padding-right"),
            top: px("padding-top"),
        },
        gutter: px("--page-gutter"),
        safeInsets: {
            bottom: px("--ronin-safe-bottom"),
            left: px("--ronin-safe-left"),
            right: px("--ronin-safe-right"),
            top: px("--ronin-safe-top"),
        },
    };
}

/**
 * Development only (zones overlay): the opponents' strip lines and the hand a four-meld seat keeps, for
 * `zones-overlay.ts`.
 */
function zoneLengths({ strips }: BoardGeometry): (readonly [string, string])[] {
    if (strips === null) {
        return [];
    }
    const { rw } = strips;
    const lengths = {
        "left-line": strips.left.line,
        "meld-gap": strips.gap,
        "right-line": strips.right.line,
        "side-hand2": handLength({ drawn: true, rw, seat: "left", tiles: 2 }),
        "top-hand2": handLength({ drawn: true, rw, seat: "top", tiles: 2 }),
        "top-line": strips.top.anchor - strips.top.start,
    };
    return Object.entries(lengths).map(
        ([name, length]) => [`--zone-${name}`, `${length}px`] as const,
    );
}

function decisionValues({ lengths }: BoardGeometry): ReadonlyMap<string, string> {
    return new Map(
        Object.entries(lengths)
            .filter(([name]) => isDecisionLength(name))
            .map(([name, length]) => [`--geo-${name}`, `${length}px`] as const),
    );
}

/** Write each of the board's data attributes that changed. */
function writeData(board: HTMLElement, data: Readonly<Record<string, string | null>>): void {
    for (const [name, value] of Object.entries(data)) {
        if (value === null) {
            delete board.dataset[name];
        } else if (board.dataset[name] !== value) {
            board.dataset[name] = value;
        }
    }
}

/**
 * Size the board from its own box and the slots its page fills (`boardGeometry`): its family, chrome and play switches'
 * form, a replay's controls' and a desktop's arrangement as `data-board-family` / `data-board-chrome` /
 * `data-board-switches` / `data-board-replay` / `data-board-arrangement` (none on a phone), whether its leave
 * button stands on the left as `data-board-leave`, whether it has places for the full screen and the sticker buttons as `data-board-fullscreen` and `data-board-stickers`, and its sizes as
 * `--geo-<name>` on the board, measured once its first render is in the document and again as its box or its slots change, until it leaves; and
 * lay out the opponents' strips in the rooms it leaves them (`stripLayout`) as `--<seat>-meld-<n>-*` lengths and the
 * own melds in their row (`ownMeldTile`) as `--own-meld-w`; the strips again as what they hold changes. An empty box (a hidden board) changes nothing and the board stays watched.
 */
class SizeBoard extends AsyncDirective {
    private board: HTMLElement | null = null;
    private observer: ResizeObserver | null = null;
    private frame: number | null = null;
    private slots: BoardSlots | null = null;
    private strips: StripContents | null = null;
    private northsPlace: NorthsPlace | null = null;
    private geometry: BoardGeometry | null = null;
    private view: TableView | null = null;
    private readonly written = new Map<string, string>();
    private readonly writtenOnSurface = new Map<string, string>();
    private actions: HTMLElement | null = null;
    private readonly writtenOnActions = new Map<string, string>();

    constructor(partInfo: PartInfo) {
        super(partInfo);
        if (partInfo.type !== PartType.ELEMENT) {
            throw new Error("sizeBoard belongs on an element");
        }
    }

    render(
        _slots: BoardSlots,
        _strips: StripContents,
        _northsPlace: NorthsPlace | null,
    ): typeof nothing {
        return nothing;
    }

    override update(
        part: ElementPart,
        [slots, strips, northsPlace]: [BoardSlots, StripContents, NorthsPlace | null],
    ): typeof nothing {
        if (part.element instanceof HTMLElement) {
            this.board = part.element;
        }
        const moved =
            this.slots?.band !== slots.band ||
            this.slots?.decisionCapacity !== slots.decisionCapacity ||
            this.slots?.stickers !== slots.stickers ||
            this.northsPlace !== northsPlace;
        const changed = JSON.stringify(this.strips) !== JSON.stringify(strips);
        this.slots = slots;
        this.strips = strips;
        this.northsPlace = northsPlace;
        this.schedule(moved, changed);
        return nothing;
    }

    private schedule(moved: boolean, changed: boolean): void {
        if (this.observer === null) {
            queueMicrotask(() => this.observe());
        } else if (moved) {
            queueMicrotask(() => this.resize());
        } else if (changed) {
            queueMicrotask(() => this.relayout());
        } else {
            queueMicrotask(() => this.writeActions());
        }
    }

    protected override disconnected(): void {
        this.observer?.disconnect();
        this.observer = null;
        this.cancelFrame();
    }

    protected override reconnected(): void {
        this.observe();
    }

    private resize(): void {
        const { board } = this;
        if (this.observer !== null && board !== null) {
            this.size(board, board.getBoundingClientRect(), false);
        }
    }

    private relayout(): void {
        const { board, geometry, view } = this;
        if (this.observer !== null && board !== null && geometry !== null && view !== null) {
            this.write(board, geometry, view);
        }
    }

    private observe(): void {
        const { board } = this;
        const watching = this.observer !== null || typeof ResizeObserver === "undefined";
        if (!this.isConnected || board?.isConnected !== true || watching) {
            return;
        }
        this.observer = new ResizeObserver((entries) => {
            const entry = entries.at(-1);
            if (entry !== undefined) {
                this.size(board, entry.contentRect, true);
            }
        });
        this.observer.observe(board);
        this.size(board, board.getBoundingClientRect(), false);
    }

    /** A gutter change resizes the observed board, so one found while the observer delivers waits for the next frame. */
    private size(board: HTMLElement, { width, height }: BoardBox, delivering: boolean): void {
        const { slots } = this;
        if (width <= 0 || height <= 0 || slots === null) {
            return;
        }
        this.cancelFrame();
        const edges = pageEdges(board);
        const { geometry, view } = solveBoard(
            {
                appliedEdges: edges?.appliedEdges ?? NO_EDGES,
                box: { height, width },
                safeInsets: edges?.safeInsets ?? NO_EDGES,
                slots,
            },
            this.northsPlace,
        );
        if (delivering && edges !== null && geometry.gutter !== edges.gutter) {
            this.frame = requestAnimationFrame(() => {
                this.frame = null;
                this.write(board, geometry, view);
            });
            return;
        }
        this.write(board, geometry, view);
    }

    private cancelFrame(): void {
        if (this.frame !== null) {
            cancelAnimationFrame(this.frame);
            this.frame = null;
        }
    }

    private write(board: HTMLElement, geometry: BoardGeometry, view: TableView): void {
        const { arrangement, chrome, family, lengths, replay, strips, switches, tracks } = geometry;
        this.geometry = geometry;
        this.view = view;
        const laid =
            strips === null || this.strips === null ? {} : stripLengths(strips, this.strips);
        const ownTile = ownMeldTile({
            cap: lengths["own-meld-tile"] ?? 0,
            gap: lengths["g"] ?? 0,
            keepsNorth: this.northsPlace === "corner",
            ow: lengths["ow"] ?? 0,
            width: lengths["own-row-w"] ?? 0,
        });
        writeData(board, {
            boardArrangement: arrangement,
            boardChrome: chrome,
            boardFamily: family,
            boardFullscreen: lengths["fullscreen-top"] === undefined ? null : "",
            boardLeave: (lengths["leave-left"] ?? 0) < geometry.box.width / 2 ? "left" : null,
            boardReplay: replay,
            boardStickers: lengths["stickers-top"] === undefined ? null : "",
            boardSwitches: switches,
        });
        writeValues(
            board,
            new Map([
                ...Object.entries(lengths)
                    .filter(([name]) => !isDecisionLength(name))
                    .map(([name, length]) => [`--geo-${name}`, `${length}px`] as const),
                ["--geo-shell-columns", tracks.columns],
                ["--geo-shell-rows", tracks.rows],
                ["--own-meld-w", `${ownTile}px`],
                ["--tile-edge-share", String(TILE_EDGE_SHARE)],
                ["--standing-body-corner", String(STANDING_BODY.cornerRadius)],
                ...(import.meta.env.DEV ? zoneLengths(geometry) : []),
                ...Object.entries(laid).map(
                    ([name, length]) => [`--${name}`, `${length}px`] as const,
                ),
                ...boardViewValues(view),
            ]),
            this.written,
        );
        this.writeSurface(board, view);
        this.writeActions();
    }

    private writeActions(): void {
        const { board, geometry } = this;
        const actions = board?.querySelector<HTMLElement>(":scope .board-actions") ?? null;
        if (actions !== this.actions) {
            this.actions = actions;
            this.writtenOnActions.clear();
        }
        if (actions !== null && geometry !== null) {
            writeValues(actions, decisionValues(geometry), this.writtenOnActions);
        }
    }

    private writeSurface(board: HTMLElement, view: TableView): void {
        const surface = board.querySelector<HTMLElement>(":scope .board-surface");
        if (surface === null) {
            return;
        }
        const { strips } = view.plane;
        const laid =
            strips === null || this.strips === null ? {} : stripLengths(strips, this.strips);
        writeValues(
            surface,
            new Map([
                ...surfaceViewValues(view),
                ...Object.entries(laid).map(
                    ([name, length]) => [`--${name}`, `${length}px`] as const,
                ),
            ]),
            this.writtenOnSurface,
        );
    }
}

function solveBoard(
    input: BoardInput,
    northsPlace: NorthsPlace | null,
): { geometry: BoardGeometry; view: TableView } {
    const board = boardGeometry(input);
    const geometry = placeFullscreen(placeNorths(board, input.slots, northsPlace));
    return { geometry, view: tableView(geometry) };
}

function placeNorths(
    board: BoardGeometry,
    slots: BoardSlots,
    place: NorthsPlace | null,
): BoardGeometry {
    switch (place) {
        case "corner": {
            return norths(board, slots);
        }
        case "plate": {
            return northRacks(board, slots);
        }
        default: {
            return board;
        }
    }
}

function writeValues(
    element: HTMLElement,
    values: ReadonlyMap<string, string>,
    written: Map<string, string>,
): void {
    for (const name of written.keys()) {
        if (!values.has(name)) {
            element.style.removeProperty(name);
            written.delete(name);
        }
    }
    for (const [name, value] of values) {
        if (written.get(name) !== value) {
            element.style.setProperty(name, value);
            written.set(name, value);
        }
    }
}

export const sizeBoard = directive(SizeBoard);
export type { StripContents };
