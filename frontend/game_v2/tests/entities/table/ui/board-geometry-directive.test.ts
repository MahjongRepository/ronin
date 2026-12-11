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
): TemplateResult {
    return GameBoard({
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
        rw: element.style.getPropertyValue("--geo-rw"),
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
    it("writes the board's family, chrome, switches' form and sizes once its first render is in the document", async () => {
        box = { height: 880, width: 1420 };

        const { element } = await renderBoard();

        expect(element.dataset).toMatchObject({
            boardChrome: "regular",
            boardFamily: "desktop",
            boardSwitches: "names",
        });
        expect(element.style.getPropertyValue("--geo-rw")).toBe("50px");
    });

    it("writes nothing for an empty box and sizes the board once it shows", async () => {
        box = { height: 0, width: 0 };
        const { element } = await renderBoard();
        const observer = latestObserver();

        observer.resize(0, 0);

        expect(element.dataset.boardFamily).toBeUndefined();
        expect([element.style.getPropertyValue("--geo-rw"), observer.disconnected]).toEqual([
            "",
            false,
        ]);

        observer.resize(1420, 880);

        expect(element.dataset.boardFamily).toBe("desktop");
        expect(element.style.getPropertyValue("--geo-rw")).toBe("50px");
    });

    it("writes a change keeping the gutter at once and one moving it in the next frame, dropping sizes it lost, every sticker card on its plate's field side clear of every pill", async () => {
        box = { height: 880, width: 1420 };
        const { element } = await renderBoard();

        latestObserver().resize(647, 355);

        expect({
            ...written(element),
            stickerSide: element.style.getPropertyValue("--geo-sticker-side"),
            stickers: stickerCardPlacement(lengthOn(element)),
        }).toEqual({
            chrome: "regular",
            family: "desktop",
            rw: "50px",
            stickerSide: "160px",
            stickers: EVERY_CARD_PLACED,
        });

        nextFrame();

        expect({
            ...written(element),
            ownEnd: element.style.getPropertyValue("--geo-own-end"),
            stickerSide: element.style.getPropertyValue("--geo-sticker-side"),
            stickers: stickerCardPlacement(lengthOn(element)),
        }).toEqual({
            chrome: "small",
            family: "phone",
            ownEnd: "609px",
            rw: "19px",
            stickerSide: "95px",
            stickers: EVERY_CARD_PLACED,
        });

        latestObserver().resize(526, 520);

        expect({
            ...written(element),
            ownEnd: element.style.getPropertyValue("--geo-own-end"),
            stickers: stickerCardPlacement(lengthOn(element)),
        }).toEqual({
            chrome: "small",
            family: "desktop",
            ownEnd: "",
            rw: "14px",
            stickers: EVERY_CARD_PLACED,
        });
    });

    it("keeps a notched phone's family and sizes through the page baring the board's bottom edge", async () => {
        const safe = { bottom: 21, left: 47, right: 47 };
        setPage({ gutter: 10, padding: { bottom: 21, left: 47, right: 47, top: 10 }, safe });
        box = { height: 359, width: 750 };
        const { element } = await renderBoard();
        const settled = { chrome: "small", family: "phone", rw: "21px" };

        expect(written(element)).toEqual(settled);

        setPage({ gutter: 0, padding: { bottom: 0, left: 47, right: 47, top: 0 }, safe });
        latestObserver().resize(750, 390);

        expect(written(element)).toEqual(settled);
        expect(frames.size).toBe(0);
    });

    it("keeps the written sizes through a re-render that adds the overlay, and makes the sticker slot as one adds the button", async () => {
        box = { height: 880, width: 1420 };
        const { element } = await renderBoard();
        const slotBefore = element.dataset.boardStickers;

        await renderBoard(html`<p>Panel</p>`, null, html`<button>Stickers</button>`);

        expect(host.querySelector(".board-overlay")).not.toBeNull();
        expect(host.querySelector(".game-board")).toBe(element);
        expect(element.dataset.boardFamily).toBe("desktop");
        expect(element.style.getPropertyValue("--geo-rw")).toBe("50px");
        expect([slotBefore, element.dataset.boardStickers]).toEqual([undefined, ""]);
    });

    it("lays a strip's melds out again when what it holds changes, without a resize", async () => {
        box = { height: 880, width: 1420 };
        const { element } = await renderBoard(undefined, rightMelds(1));
        function along(index: number): string {
            return element.style.getPropertyValue(`--right-meld-${index}-along`);
        }
        const first = along(0);

        await renderBoard(undefined, rightMelds(2));

        expect([first, along(1)].every((length) => length.endsWith("px"))).toBe(true);
        expect(along(0)).not.toBe(first);
    });

    it("stops observing a removed board, even through a re-render, and measures it again once it is back", async () => {
        box = { height: 880, width: 1420 };
        const { element, part } = await renderBoard();
        const first = latestObserver();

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
        expect(element.style.getPropertyValue("--geo-rw")).toBe("44px");
    });
});
