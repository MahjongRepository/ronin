import { html, render } from "lit-html";
import { afterEach, assert, describe, expect, test, vi } from "vitest";

import { loadEngineReplay } from "#tests/fixtures/replays";
import {
    GameBoard,
    HELD_PANEL_DELAY_MS,
    type TablePanel,
    TablePanelDisplay,
    type TableState,
    tablePanel,
} from "@/entities/table";

function lastRoundEndTable(name: string): TableState {
    const table = loadEngineReplay(name).tables.findLast(
        (candidate) => candidate.phase === "round_ended",
    );
    assert(table !== undefined, `${name} has no round end`);
    return table;
}

function renderResult(table: TableState, page = 0, onPage?: (page: number) => void): HTMLElement {
    const panel = tablePanel(table, {
        bottomSeat: 0,
        overGameEnd: false,
        page,
        resultPresentation: "settled",
        viewerSeat: null,
    });
    assert(panel !== null);
    const el = document.createElement("div");
    render(TablePanelDisplay(panel, { onPage }), el);
    return el;
}

function pageButton(el: HTMLElement, selector: string): HTMLButtonElement {
    const button = el.querySelector<HTMLButtonElement>(selector);
    assert(button !== null, `no ${selector}`);
    return button;
}

function heard(node: Element): string {
    const copy = node.cloneNode(true);
    if (!(copy instanceof Element)) {
        return "";
    }
    for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) {
        hidden.remove();
    }
    return copy.textContent?.replaceAll(/\s+/g, " ").trim() ?? "";
}

function texts(el: HTMLElement, selector: string): string[] {
    return [...el.querySelectorAll(selector)].map(heard);
}

function seatMarks(table: TableState, page = 0): string[][] {
    const el = renderResult(table, page);
    return [...el.querySelectorAll(".round-end-result__seat-mark")].map((mark) => [
        mark.parentElement?.querySelector(".round-end-result__score-name")?.textContent ?? "",
        heard(mark),
    ]);
}

async function mountResultOnBoard(table: TableState): Promise<HTMLElement> {
    const panel = tablePanel(table, {
        bottomSeat: 0,
        overGameEnd: false,
        page: 0,
        resultPresentation: "settled",
        viewerSeat: null,
    });
    assert(panel !== null);
    const host = document.createElement("div");
    document.body.append(host);
    render(GameBoard({ debug: false, overlay: TablePanelDisplay(panel), state: null }), host);
    await Promise.resolve();
    return host;
}

function peekingAfter(host: HTMLElement, selector: string, type: string): boolean | undefined {
    const press = { bubbles: true, button: 0, isPrimary: true, pointerId: 1 };
    host.querySelector(selector)?.dispatchEvent(new PointerEvent(type, press));
    return host.querySelector(".board-overlay")?.classList.contains("board-overlay--peeking");
}

afterEach(() => {
    document.documentElement.lang = "";
});

function heldResultPanel(table: TableState, page: number, bottomSeat = 0): TablePanel {
    const panel = tablePanel(table, {
        bottomSeat,
        overGameEnd: false,
        page,
        resultPresentation: "held",
        viewerSeat: null,
    });
    assert(panel !== null);
    return panel;
}

function showHeldResult(
    host: HTMLElement,
    table: TableState,
    {
        animationsOn = true,
        bottomSeat = 0,
        page,
    }: { readonly animationsOn?: boolean; readonly bottomSeat?: number; readonly page: number },
): HTMLElement {
    render(TablePanelDisplay(heldResultPanel(table, page, bottomSeat), { animationsOn }), host);
    return host;
}

function shownFigures(el: HTMLElement): string[] {
    return [...el.querySelectorAll(".round-end-result__seat-figures")].map((figures) =>
        [...figures.querySelectorAll(":scope > * > :not(.round-end-result__figure-room)")]
            .map((figure) => figure.textContent ?? "")
            .filter((text) => text !== "")
            .join(" "),
    );
}

function staged(el: HTMLElement): boolean {
    return (
        el.querySelector(".round-end-result")?.classList.contains("round-end-result--staged") ===
        true
    );
}

const SETTLED_FIRST_PAGE = ["−12,000 13,000", "+14,000 38,000", "24,000", "25,000"];

function pointsOf(text: string): number {
    return Number(text.replace("−", "-").replaceAll(",", ""));
}

function countedFigures(card: string): { readonly delta: number; readonly after: number } {
    const [first = "", second] = card.split(" ");
    return second === undefined
        ? { after: pointsOf(first), delta: 0 }
        : { after: pointsOf(second), delta: pointsOf(first) };
}

const COUNT_SAMPLE_MS = 40;

/**
 * The double ron's first page sampled every `COUNT_SAMPLE_MS` for `forMs`, redrawn each time as a live page redraws:
 * the dealer-in's and the winner's share of their changes, and the score before each change.
 */
async function countSamples(
    el: HTMLElement,
    table: TableState,
    forMs: number,
): Promise<number[][]> {
    if (forMs <= 0) {
        return [];
    }
    await vi.advanceTimersByTimeAsync(COUNT_SAMPLE_MS);
    showHeldResult(el, table, { page: 0 });
    const [dealtIn = countedFigures(""), winner = countedFigures("")] =
        shownFigures(el).map(countedFigures);
    const sample = [
        dealtIn.delta / -12_000,
        winner.delta / 14_000,
        dealtIn.after - dealtIn.delta,
        winner.after - winner.delta,
    ];
    return [sample, ...(await countSamples(el, table, forMs - COUNT_SAMPLE_MS))];
}

async function midCountSamples(el: HTMLElement, forMs: number): Promise<number[][]> {
    const samples = await countSamples(el, lastRoundEndTable("double_ron"), forMs);
    return samples.filter(([share = 1]) => share > 0 && share < 1);
}

async function heldResultsShown(table: TableState, count: number): Promise<HTMLElement[]> {
    const hosts = Array.from({ length: count }, () =>
        showHeldResult(document.createElement("div"), table, { page: 0 }),
    );
    await vi.advanceTimersByTimeAsync(0);
    return hosts;
}

describe("RoundEndDisplay - the staged first showing", () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    test("a held result counts each change from 0 and its total from the score before it, ending at the settled figures", async () => {
        vi.useFakeTimers({ toFake: ["setTimeout", "requestAnimationFrame", "performance"] });
        const el = showHeldResult(document.createElement("div"), lastRoundEndTable("double_ron"), {
            page: 0,
        });
        await vi.advanceTimersByTimeAsync(0);
        const before = [staged(el), shownFigures(el), texts(el, ".round-end-result__seat").at(0)];
        const counting = await midCountSamples(el, HELD_PANEL_DELAY_MS + 3000);

        expect(before).toEqual([
            true,
            ["25,000", "24,000", "24,000", "25,000"],
            "Dealt in East Diana 4th −12,000 13,000",
        ]);
        expect(counting.length).toBeGreaterThan(3);
        expect(counting.map(([dealtIn, winner, ...rest]) => [dealtIn === winner, ...rest])).toEqual(
            counting.map(() => [true, 25_000, 24_000]),
        );
        expect(shownFigures(el)).toEqual(SETTLED_FIRST_PAGE);
    });

    test("a page or viewpoint turned or motion switched off settles the staging for good, figures and stages alike", async () => {
        vi.useFakeTimers({ toFake: ["setTimeout", "requestAnimationFrame", "performance"] });
        const table = lastRoundEndTable("double_ron");
        const [paged, turned, stopped] = await heldResultsShown(table, 3);
        showHeldResult(paged, table, { page: 1 });
        showHeldResult(turned, table, { bottomSeat: 1, page: 0 });
        showHeldResult(stopped, table, { animationsOn: false, page: 0 });
        showHeldResult(stopped, table, { page: 0 });

        expect([paged, turned, stopped].map((el) => [staged(el), shownFigures(el)])).toEqual([
            [false, ["−7,700 5,300", "38,000", "+7,700 31,700", "25,000"]],
            [false, ["+14,000 38,000", "24,000", "25,000", "−12,000 13,000"]],
            [false, SETTLED_FIRST_PAGE],
        ]);
    });

    test("a result on an overlay whose hold is not running, as one shown again over the game's end, never stages", async () => {
        const overlay = TablePanelDisplay(heldResultPanel(lastRoundEndTable("double_ron"), 0));
        const host = document.createElement("div");
        document.body.append(host);
        render(
            GameBoard({ debug: false, overlay, overlayHoldMs: HELD_PANEL_DELAY_MS, state: null }),
            host,
        );
        await Promise.resolve();
        const seen = [staged(host), shownFigures(host)];
        render(html``, host);
        host.remove();

        expect(seen).toEqual([false, SETTLED_FIRST_PAGE]);
    });
});

describe("RoundEndDisplay", () => {
    test("a win: the closed hand, then the winning tile with its label for a screen reader, then the melds", () => {
        const el = renderResult(lastRoundEndTable("pao"));
        const hand = el.querySelector(".round-end-result__hand");
        assert(hand !== null);

        expect([...hand.children].map((child) => child.className)).toEqual([
            "hand",
            "round-end-result__win-tile",
            "round-end-result__melds",
        ]);
        expect(hand.querySelector(".round-end-result__win-tile")?.getAttribute("aria-label")).toBe(
            "Tsumo",
        );
        expect(el.querySelectorAll(".round-end-result__win-tile .hand-tile")).toHaveLength(1);
        expect(el.querySelectorAll(".round-end-result__melds .meld")).toHaveLength(3);
        expect(el.querySelectorAll(".tile--standing")).toHaveLength(0);
    });

    test("a press beside the result shows the board under it until the press ends, never one on the result", async () => {
        const host = await mountResultOnBoard(lastRoundEndTable("double_ron"));
        const seen = [
            peekingAfter(host, ".round-end-result", "pointerdown"),
            peekingAfter(host, ".board-overlay", "pointerdown"),
            peekingAfter(host, ".board-overlay", "pointermove"),
            peekingAfter(host, ".board-overlay", "pointerup"),
        ];
        render(html``, host);
        host.remove();

        expect(seen).toEqual([false, true, true, false]);
    });

    test("a double ron: one layer per winner, only the shown one heard", () => {
        const second = renderResult(lastRoundEndTable("double_ron"), 1);

        expect(
            [
                ...second.querySelectorAll(
                    ".round-end-result__stack--hand > .round-end-result__layer",
                ),
            ].map((layer) => layer.getAttribute("aria-hidden")),
        ).toEqual(["true", "false"]);
        expect(texts(second, ".round-end-result__winner")).toEqual(["Charlie"]);
    });

    test("a win tags the winner's card with how it won and the card of the seat that dealt in", () => {
        expect(seatMarks(lastRoundEndTable("double_ron"), 1)).toEqual([
            ["Diana", "Dealt in"],
            ["Charlie", "Ron"],
        ]);
        expect(seatMarks(lastRoundEndTable("pao"))).toEqual([[expect.any(String), "Tsumo"]]);
        expect(seatMarks(lastRoundEndTable("exhaustive_tenpai"))).toEqual([]);
    });

    test("a double ron: its buttons name the winner of the page they ask for, none past either end", () => {
        const onPage = vi.fn<(page: number) => void>();
        const table = lastRoundEndTable("double_ron");
        const [first, second] = [0, 1].map((page) => renderResult(table, page, onPage));
        const next = pageButton(first, ".round-end-result__next");
        const previous = pageButton(second, ".round-end-result__prev");
        next.click();
        previous.click();

        expect([
            first.querySelector(".round-end-result__prev"),
            second.querySelector(".round-end-result__next"),
        ]).toEqual([null, null]);
        expect(
            [next, previous].map((button) => [button.getAttribute("aria-label"), heard(button)]),
        ).toEqual([
            ["Show Charlie's win", "Charlie"],
            ["Show Alice's win", "Alice"],
        ]);
        expect(onPage.mock.calls).toEqual([[1], [0]]);
    });

    test("a page count without paging only says which page shows; a single win offers no other page", () => {
        const unpaged = renderResult(lastRoundEndTable("double_ron"), 0);
        const single = renderResult(lastRoundEndTable("riichi"), 0, vi.fn());

        expect(texts(unpaged, ".round-end-result__page")).toEqual(["1 / 2"]);
        expect(unpaged.querySelector("button")).toBeNull();
        expect(
            single.querySelector(
                ".round-end-result__prev, .round-end-result__next, .round-end-result__page",
            ),
        ).toBeNull();
    });

    test("a draw: each tenpai hand under its player's name; each seat where it sits with its placement and payment", () => {
        const table = lastRoundEndTable("exhaustive_tenpai");
        const el = renderResult(table);

        expect(texts(el, ".round-end-result__tenpai-hand .round-end-result__label")).toEqual([
            "Alice",
            "Charlie",
        ]);
        expect(
            [...el.querySelectorAll(".round-end-result__seat")].map((seat) => [
                seat.className,
                heard(seat),
            ]),
        ).toEqual([
            [
                "round-end-result__seat round-end-result__seat--bottom round-end-result__seat--loss round-end-result__seat--moved",
                "East Diana 3rd −1,500 23,500",
            ],
            [
                "round-end-result__seat round-end-result__seat--right round-end-result__seat--gain round-end-result__seat--moved",
                "South Alice 2nd +1,500 25,500",
            ],
            [
                "round-end-result__seat round-end-result__seat--top round-end-result__seat--gain round-end-result__seat--moved",
                "West Charlie 1st +1,500 26,500",
            ],
            [
                "round-end-result__seat round-end-result__seat--left round-end-result__seat--loss round-end-result__seat--moved",
                "North Bob 4th −1,500 23,500",
            ],
        ]);
        expect(texts(el, ".round-end-result__title")).toEqual(["Exhaustive draw"]);
        document.documentElement.lang = "ru";
        expect(texts(renderResult(table), ".round-end-result__title")).toEqual(["Ничья"]);
    });

    test("a nagashi mangan: its name, limit and value, and the seats that paid it", () => {
        const el = renderResult(lastRoundEndTable("nagashi"));

        expect(heard(el)).toBe(
            "Nagashi Mangan Mangan 8,000 East Diana 4th −4,000 21,000 South Alice 1st +8,000 33,000 West Charlie 2nd −2,000 23,000 North Bob 3rd −2,000 23,000 East 1",
        );
    });
});
