import { type RootPart, type TemplateResult, html, render } from "lit-html";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EVERY_CARD_PLACED, stickerCardPlacement } from "#tests/fixtures/sticker-placement";
import { tableStateToDisplayState } from "@/entities/table/lib/board-mapper";
import { type BoardDisplayState } from "@/entities/table/model/board-types";
import {
    createInitialPlayerState,
    createInitialTableState,
} from "@/entities/table/model/initial-state";
import { GameBoard } from "@/entities/table/ui/game-board";
import { type MeldTile } from "@/entities/tile";
import { SANMA } from "@/shared/game-mode";

class FakeObserver implements ResizeObserver {
    static readonly all: FakeObserver[] = [];
    readonly observed: Element[] = [];
    disconnected = false;

    constructor(private readonly callback: ResizeObserverCallback) {
        FakeObserver.all.push(this);
    }

    observe(target: Element): void {
        this.observed.push(target);
    }

    unobserve(): void {
        throw new Error("the board is never unobserved");
    }

    disconnect(): void {
        this.disconnected = true;
    }

    resize(width: number, height: number): void {
        const [target] = this.observed;
        if (target === undefined) {
            throw new Error("nothing is observed");
        }
        const entry: ResizeObserverEntry = {
            borderBoxSize: [],
            contentBoxSize: [],
            contentRect: DOMRect.fromRect({ height, width }),
            devicePixelContentBoxSize: [],
            target,
        };
        this.callback([entry], this);
    }
}

let box = { height: 0, width: 0 };
const frames = new Map<number, FrameRequestCallback>();
let lastFrame = 0;
let host = document.createElement("div");

const PON: readonly MeldTile[] = [
    { face: "1m", kind: "sideways" },
    { face: "1m", kind: "upright" },
    { face: "1m", kind: "upright" },
];

function rightMelds(count: number): BoardDisplayState {
    const players = [0, 1, 2, 3].map((seat) =>
        createInitialPlayerState({ isAiPlayer: false, name: `P${seat}`, score: 25_000, seat }),
    );
    const state = tableStateToDisplayState(
        { ...createInitialTableState(), players },
        { bottomSeat: 0, reveal: "bottom" },
    );
    if (state === null) {
        throw new Error("no board state");
    }
    const [bottom, right, top, left] = state.players;
    return {
        ...state,
        players: [bottom, { ...right, melds: Array.from({ length: count }, () => PON) }, top, left],
    };
}

function board(
    overlay?: TemplateResult,
    state: BoardDisplayState | null = null,
    stickerPicker?: TemplateResult,
    decision?: { actions?: TemplateResult; decisionCapacity: number },
): TemplateResult {
    return GameBoard({
        ...decision,
        debug: false,
        overlay,
        state,
        stickerPicker,
    });
}

async function renderBoard(
    overlay?: TemplateResult,
    state: BoardDisplayState | null = null,
    stickerPicker?: TemplateResult,
): Promise<{ element: HTMLElement; part: RootPart }> {
    const part = render(board(overlay, state, stickerPicker), host);
    const element = host.querySelector<HTMLElement>(".game-board");
    if (element === null) {
        throw new Error("no board rendered");
    }
    element.getBoundingClientRect = () => DOMRect.fromRect(box);
    await Promise.resolve();
    return { element, part };
}

function written(element: HTMLElement): Record<string, string | undefined> {
    return {
        chrome: element.dataset.boardChrome,
        family: element.dataset.boardFamily,
    };
}

/** The board's written lengths by their geometry names, a length it does not write read as none. */
function lengthOn(element: HTMLElement): (name: string) => number {
    return (name) => Number.parseFloat(element.style.getPropertyValue(`--geo-${name}`)) || 0;
}

function nextFrame(): void {
    const due = [...frames.values()];
    frames.clear();
    for (const frame of due) {
        frame(0);
    }
}

function setPage({
    gutter,
    padding,
    safe = { bottom: 0, left: 0, right: 0 },
}: {
    gutter: number;
    padding: { bottom: number; left: number; right: number; top: number };
    safe?: { bottom: number; left: number; right: number };
}): void {
    const lengths = {
        "--page-gutter": gutter,
        "--ronin-safe-bottom": safe.bottom,
        "--ronin-safe-left": safe.left,
        "--ronin-safe-right": safe.right,
        "padding-bottom": padding.bottom,
        "padding-left": padding.left,
        "padding-right": padding.right,
        "padding-top": padding.top,
    };
    for (const [name, length] of Object.entries(lengths)) {
        host.style.setProperty(name, `${length}px`);
    }
}

function latestObserver(): FakeObserver {
    const observer = FakeObserver.all.at(-1);
    if (observer === undefined) {
        throw new Error("nothing observes the board");
    }
    return observer;
}

beforeEach(() => {
    FakeObserver.all.length = 0;
    vi.stubGlobal("ResizeObserver", FakeObserver);
    frames.clear();
    vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => {
        lastFrame += 1;
        frames.set(lastFrame, frame);
        return lastFrame;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
    host = document.createElement("div");
    host.className = "board-page";
    setPage({ gutter: 10, padding: { bottom: 10, left: 10, right: 10, top: 10 } });
    document.body.append(host);
});

afterEach(() => {
    render(html``, host);
    host.remove();
    vi.unstubAllGlobals();
});

describe("sizeBoard", () => {
    it("writes nothing for an empty box and sizes the board once it shows", async () => {
        box = { height: 0, width: 0 };
        const { element } = await renderBoard();
        const observer = latestObserver();

        observer.resize(0, 0);

        expect(element.dataset.boardFamily).toBeUndefined();
        expect(element.style.getPropertyValue("--geo-rw")).toBe("");
        expect(observer.disconnected).toBe(false);

        observer.resize(1420, 880);

        expect(element.dataset).toMatchObject({
            boardChrome: "regular",
            boardFamily: "desktop",
            boardSwitches: "letters",
        });
        expect(element.style.getPropertyValue("--geo-rw")).not.toBe("");
    });

    it("writes a change keeping the gutter at once and one moving it in the next frame, dropping sizes it lost, every sticker card on its plate's field side clear of every pill", async () => {
        box = { height: 880, width: 1420 };
        const { element } = await renderBoard();

        const rw = element.style.getPropertyValue("--geo-rw");

        latestObserver().resize(647, 355);

        expect(written(element)).toEqual({ chrome: "regular", family: "desktop" });
        expect(element.style.getPropertyValue("--geo-rw")).toBe(rw);
        expect(stickerCardPlacement(lengthOn(element))).toEqual(EVERY_CARD_PLACED);

        nextFrame();

        expect(written(element)).toEqual({ chrome: "small", family: "phone" });
        expect(element.style.getPropertyValue("--geo-own-end")).not.toBe("");
        expect(stickerCardPlacement(lengthOn(element))).toEqual(EVERY_CARD_PLACED);

        latestObserver().resize(526, 520);

        expect(written(element)).toEqual({ chrome: "small", family: "desktop" });
        expect(element.style.getPropertyValue("--geo-own-end")).toBe("");
        expect(stickerCardPlacement(lengthOn(element))).toEqual(EVERY_CARD_PLACED);
    });

    it("keeps a notched phone's family and sizes through the page baring the board's bottom edge", async () => {
        const safe = { bottom: 21, left: 47, right: 47 };
        setPage({ gutter: 10, padding: { bottom: 21, left: 47, right: 47, top: 10 }, safe });
        box = { height: 359, width: 750 };
        const { element } = await renderBoard();
        function settled(): Record<string, string | undefined> {
            return { ...written(element), rw: element.style.getPropertyValue("--geo-rw") };
        }
        const before = settled();

        expect(before.family).toBe("phone");

        setPage({ gutter: 0, padding: { bottom: 0, left: 47, right: 47, top: 0 }, safe });
        latestObserver().resize(750, 390);

        expect(settled()).toEqual(before);
        expect(frames.size).toBe(0);
    });

    it("keeps the written sizes through a re-render that adds the overlay, and makes the sticker slot as one adds the button", async () => {
        box = { height: 880, width: 1420 };
        const { element } = await renderBoard();
        expect(element.dataset.boardStickers).toBeUndefined();
        const rw = element.style.getPropertyValue("--geo-rw");

        await renderBoard(html`<p>Panel</p>`, null, html`<button>Stickers</button>`);

        expect(host.querySelector(".board-overlay")).not.toBeNull();
        expect(host.querySelector(".game-board")).toBe(element);
        expect(element.dataset.boardFamily).toBe("desktop");
        expect(element.style.getPropertyValue("--geo-rw")).toBe(rw);
        expect(element.dataset.boardStickers).toBe("");
    });

    it("keeps the leave button in its place as a sanma game's countdown gives way to its table", async () => {
        box = { height: 980, width: 1400 };
        const players = [0, 1, 2].map((seat) =>
            createInitialPlayerState({ isAiPlayer: false, name: `P${seat}`, score: 35_000, seat }),
        );
        const table = tableStateToDisplayState(
            { ...createInitialTableState(), mode: SANMA, players },
            { bottomSeat: 0, reveal: "bottom" },
        );
        async function leaveLeft(state: BoardDisplayState | null): Promise<number> {
            render(GameBoard({ debug: false, modeWithoutState: SANMA, state }), host);
            const element = host.querySelector<HTMLElement>(".game-board");
            if (element === null) {
                throw new Error("no board rendered");
            }
            element.getBoundingClientRect = () => DOMRect.fromRect(box);
            await Promise.resolve();
            return lengthOn(element)("leave-left");
        }

        const waiting = await leaveLeft(null);
        expect(waiting).toBeGreaterThan(0);
        expect(await leaveLeft(table)).toBe(waiting);
    });

    it("sizes the buttons of a row that comes back at the same capacity, and never restyles the board for a decision", async () => {
        box = { height: 880, width: 1420 };
        const { element } = await renderBoard();
        function tableStyles(): (string | undefined)[] {
            const surface = host.querySelector<HTMLElement>(".board-surface");
            return [element, surface].map((table) => table?.style.cssText);
        }
        const closed = tableStyles();
        async function buttonWidth(actions?: TemplateResult): Promise<string | undefined> {
            render(board(undefined, null, undefined, { actions, decisionCapacity: 2 }), host);
            await Promise.resolve();
            const row = host.querySelector<HTMLElement>(".board-actions");
            return row?.style.getPropertyValue("--geo-call-w");
        }

        const opened = await buttonWidth(html`<button>Pass</button>`);
        const sent = await buttonWidth();
        const reopened = await buttonWidth(html`<button>Pass</button>`);

        expect(opened).toMatch(/px$/u);
        expect(sent).toBeUndefined();
        expect(reopened).toBe(opened);
        expect(tableStyles()).toEqual(closed);
    });

    it("lays a strip's melds out again when what it holds changes, without a resize", async () => {
        box = { height: 880, width: 1420 };
        const { element } = await renderBoard(undefined, rightMelds(1));
        function along(index: number): string {
            return element.style.getPropertyValue(`--right-meld-${index}-along`);
        }
        const first = along(0);

        await renderBoard(undefined, rightMelds(2));

        expect(first).toMatch(/px$/u);
        expect(along(1)).toMatch(/px$/u);
        expect(along(0)).not.toBe(first);
    });

    it("stops observing a removed board, even through a re-render, and measures it again once it is back", async () => {
        box = { height: 880, width: 1420 };
        const { element, part } = await renderBoard();
        const first = latestObserver();
        const rw = element.style.getPropertyValue("--geo-rw");

        part.setConnected(false);
        box = { height: 780, width: 1420 };
        await renderBoard();

        expect(FakeObserver.all).toEqual([first]);

        part.setConnected(true);

        expect(
            FakeObserver.all.map(({ disconnected, observed }) => ({ disconnected, observed })),
        ).toEqual([
            { disconnected: true, observed: [element] },
            { disconnected: false, observed: [element] },
        ]);
        expect(element.style.getPropertyValue("--geo-rw")).not.toBe(rw);
    });
});
