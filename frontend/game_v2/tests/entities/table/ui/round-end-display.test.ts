import { html, render } from "lit-html";
import { afterEach, assert, describe, expect, test, vi } from "vitest";

import { loadEngineReplay } from "#tests/fixtures/replays";
import {
    GameBoard,
    HELD_PANEL_DELAY_MS,
    type TablePanel,
    TablePanelDisplay,
    type TableState,
    panelFade,
    tablePanel,
} from "@/entities/table";
import { resultStages } from "@/entities/table/lib/result-stages";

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
        viewerFuriten: false,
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

async function mountResultOnBoard(table: TableState): Promise<HTMLElement> {
    const panel = tablePanel(table, {
        bottomSeat: 0,
        overGameEnd: false,
        page: 0,
        resultPresentation: "settled",
        viewerFuriten: false,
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

function heldResultPanel(table: TableState, page: number, bottomSeat = 0): TablePanel {
    const panel = tablePanel(table, {
        bottomSeat,
        overGameEnd: false,
        page,
        resultPresentation: "held",
        viewerFuriten: false,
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
 * the dealer-in's and the winner's running changes, and the score before each change.
 */
interface CountSample {
    readonly dealtInDelta: number;
    readonly winnerDelta: number;
    readonly dealtInBefore: number;
    readonly winnerBefore: number;
}

async function countSamples(
    el: HTMLElement,
    table: TableState,
    forMs: number,
): Promise<CountSample[]> {
    const samples: CountSample[] = [];
    for (let left = forMs; left > 0; left -= COUNT_SAMPLE_MS) {
        await vi.advanceTimersByTimeAsync(COUNT_SAMPLE_MS);
        showHeldResult(el, table, { page: 0 });
        const [dealtIn = countedFigures(""), winner = countedFigures("")] =
            shownFigures(el).map(countedFigures);
        samples.push({
            dealtInBefore: dealtIn.after - dealtIn.delta,
            dealtInDelta: dealtIn.delta,
            winnerBefore: winner.after - winner.delta,
            winnerDelta: winner.delta,
        });
    }
    return samples;
}

async function midCountSamples(el: HTMLElement, forMs: number): Promise<CountSample[]> {
    const samples = await countSamples(el, lastRoundEndTable("double_ron"), forMs);
    return samples.filter(({ dealtInDelta }) => dealtInDelta < 0 && dealtInDelta > -12_000);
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
        expect(staged(el)).toBe(true);
        expect(shownFigures(el)).toEqual(["25,000", "24,000", "24,000", "25,000"]);
        expect(texts(el, ".round-end-result__seat").at(0)).toBe(
            "Dealt in East Diana 4th −12,000 13,000",
        );

        const counting = await midCountSamples(el, HELD_PANEL_DELAY_MS + 3000);

        expect(counting.length).toBeGreaterThan(3);
        for (const sample of counting) {
            expect(sample.winnerDelta % 100).toBe(0);
            expect(Math.abs(sample.dealtInDelta) % 100).toBe(0);
            expect(sample.dealtInBefore).toBe(25_000);
            expect(sample.winnerBefore).toBe(24_000);
        }
        expect(shownFigures(el)).toEqual(SETTLED_FIRST_PAGE);
    });

    test("a count to a score off the hundreds steps in hundreds and still ends on it", async () => {
        vi.useFakeTimers({ toFake: ["setTimeout", "requestAnimationFrame", "performance"] });
        const table = lastRoundEndTable("exhaustive_tenpai");
        assert(table.roundEndResult !== null);
        const scoreChanges = { "0": -999, "1": 333, "2": 333, "3": 333 };
        const el = showHeldResult(
            document.createElement("div"),
            { ...table, roundEndResult: { ...table.roundEndResult, scoreChanges } },
            { page: 0 },
        );
        const running = new Set<number>();
        for (let left = HELD_PANEL_DELAY_MS + 3000; left > 0; left -= COUNT_SAMPLE_MS) {
            await vi.advanceTimersByTimeAsync(COUNT_SAMPLE_MS);
            const [payer = ""] = shownFigures(el);
            running.add(Math.abs(countedFigures(payer).delta));
        }

        expect([...running].slice(0, -1).filter((delta) => delta % 100 !== 0)).toEqual([]);
        expect(running.size).toBeGreaterThan(3);
        expect([...running].at(-1)).toBe(999);
    });

    test("a result left mid-count for the next deal fades with its final figures", async () => {
        vi.useFakeTimers({ toFake: ["setTimeout", "requestAnimationFrame", "performance"] });
        const host = document.createElement("div");
        document.body.append(host);
        const panel = heldResultPanel(lastRoundEndTable("double_ron"), 0);
        render(
            GameBoard({
                debug: false,
                overlay: TablePanelDisplay(panel),
                panelFade: panelFade("result", "step"),
                state: null,
            }),
            host,
        );
        const overlay = host.querySelector(".board-overlay");
        assert(overlay !== null);
        const hold = { animationName: "overlay-held", playState: "running", startTime: null };
        vi.spyOn(overlay, "getAnimations").mockReturnValue([hold as unknown as Animation]);
        await vi.advanceTimersByTimeAsync(0);
        const { count, countMs } = resultStages(1);
        await vi.advanceTimersByTimeAsync(count + countMs / 2);
        const midCount = shownFigures(host);
        render(
            GameBoard({ debug: false, panelFade: panelFade(undefined, "step"), state: null }),
            host,
        );
        await Promise.resolve();
        const leaving = host.querySelector<HTMLElement>(".board-overlay--leaving");
        assert(leaving !== null);
        const faded = { figures: shownFigures(leaving), staged: staged(leaving) };
        for (const fade of leaving.getAnimations()) {
            fade.finish();
        }
        render(html``, host);
        host.remove();

        expect(midCount).not.toEqual(SETTLED_FIRST_PAGE);
        expect(faded).toEqual({ figures: SETTLED_FIRST_PAGE, staged: false });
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
        const wasStaged = staged(host);
        const figures = shownFigures(host);
        render(html``, host);
        host.remove();

        expect(wasStaged).toBe(false);
        expect(figures).toEqual(SETTLED_FIRST_PAGE);
    });
});

describe("RoundEndDisplay", () => {
    test("a press beside the result shows the board under it until the press ends, never one on the result", async () => {
        const host = await mountResultOnBoard(lastRoundEndTable("double_ron"));
        const pressedOnResult = peekingAfter(host, ".round-end-result", "pointerdown");
        const pressedBeside = peekingAfter(host, ".board-overlay", "pointerdown");
        const movedBeside = peekingAfter(host, ".board-overlay", "pointermove");
        const released = peekingAfter(host, ".board-overlay", "pointerup");
        render(html``, host);
        host.remove();

        expect(pressedOnResult).toBe(false);
        expect(pressedBeside).toBe(true);
        expect(movedBeside).toBe(true);
        expect(released).toBe(false);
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

    test("a double ron: its buttons name the winner of the page they ask for, none past either end", () => {
        const onPage = vi.fn<(page: number) => void>();
        const table = lastRoundEndTable("double_ron");
        const [first, second] = [0, 1].map((page) => renderResult(table, page, onPage));
        const next = pageButton(first, ".round-end-result__next");
        const previous = pageButton(second, ".round-end-result__prev");
        next.click();
        previous.click();

        expect(first.querySelector(".round-end-result__prev")).toBeNull();
        expect(second.querySelector(".round-end-result__next")).toBeNull();
        expect(
            [next, previous].map((button) => [button.getAttribute("aria-label"), heard(button)]),
        ).toEqual([
            ["Show Charlie's win", "Charlie"],
            ["Show Alice's win", "Alice"],
        ]);
        expect(onPage.mock.calls).toEqual([[1], [0]]);
    });
});
