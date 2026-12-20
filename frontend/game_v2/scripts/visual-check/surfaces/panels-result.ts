import { type Page } from "playwright";

import {
    type Box,
    EPSILON,
    type Size,
    contains,
    describeBox,
    describeSize,
    intersects,
} from "../boxes.ts";
import { type PageReport, SELECTOR_TIMEOUT_MS } from "../model.ts";

/** The least room between two names on a line of a result's scores, so each name and its end read as one. */
const MIN_RESULT_NAME_GAP = 12;

/** What a round result's panel shows. */
interface ResultPanelView {
    /** The panel's visible area, inside its border. */
    readonly shown: Box;
    /** The primary button and its countdown, which stay in view. */
    readonly kept: readonly { readonly name: string; readonly box: Box }[];
    readonly pager: readonly Box[];
    /** The winner's hand row, or a draw's tenpai hands and a nagashi's river: what the result is about, never cut. */
    readonly hands: readonly { readonly box: Box; readonly cut: boolean }[];
    /** The result's other parts (its yaku, value, scores and controls), which a hand row never lies under. */
    readonly parts: readonly Box[];
}

/** A part of the result that scrolls in place: how much it holds against what it shows. */
interface ResultScroller {
    readonly name: string;
    readonly scroll: number;
    readonly client: number;
}

/** A round result's panel as it stands: what it holds against what it shows, and what it shows. */
interface ResultPanelMeasure {
    readonly scroll: Size;
    readonly client: Size;
    readonly scrollers: readonly ResultScroller[];
    readonly view: ResultPanelView;
    /** The seat cards whose change, total or rank runs past the card's border, by the seat's name. */
    readonly spilledSeats: readonly string[];
}

export function measureResultPanel(page: Page): Promise<ResultPanelMeasure | null> {
    return page.evaluate(() => {
        const panel = document.querySelector(".board-overlay__panel:has(> .round-end-result)");
        if (!(panel instanceof HTMLElement)) {
            return null;
        }
        // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
        function box(element: Element): Box {
            const rect = element.getBoundingClientRect();
            return {
                height: rect.height,
                left: rect.left + window.scrollX,
                top: rect.top + window.scrollY,
                width: rect.width,
            };
        }
        function view(shownPanel: HTMLElement): ResultPanelView {
            const outer = box(shownPanel);
            const hands = [
                ...shownPanel.querySelectorAll(
                    ".round-end-result__layer[aria-hidden='false'] .round-end-result__hand, .round-end-result__tenpai-hand",
                ),
            ];
            return {
                hands: hands.map((hand) => ({
                    box: box(hand),
                    cut: hand.scrollHeight > hand.clientHeight + 1,
                })),
                kept: [
                    ...shownPanel.querySelectorAll(
                        ".round-end-result__confirm:not(.round-end-result__ghost), .round-end-result__countdown:not(.round-end-result__ghost *)",
                    ),
                ].map((element) => ({ box: box(element), name: element.className.split(" ")[0] })),
                pager: [
                    ...shownPanel.querySelectorAll(
                        ".round-end-result__prev, .round-end-result__next",
                    ),
                ].map(box),
                parts: [
                    ...shownPanel.querySelectorAll(
                        ".round-end-result > :is(.round-end-result__stack--scoring, .round-end-result__stack--dora, .round-end-result__scoring, .round-end-result__settle)",
                    ),
                ].map(box),
                shown: {
                    height: shownPanel.clientHeight,
                    left: outer.left + shownPanel.clientLeft,
                    top: outer.top + shownPanel.clientTop,
                    width: shownPanel.clientWidth,
                },
            };
        }
        const scrollers = [
            ...panel.querySelectorAll(
                ".round-end-result > :not(.round-end-result__head--hidden), .round-end-result__layer[aria-hidden='false'] .round-end-result__yaku-scroll, .round-end-result > .round-end-result__scoring .round-end-result__yaku-scroll",
            ),
        ]
            .filter((part) => part.scrollHeight > part.clientHeight + 1)
            .map((part) => ({
                client: part.clientHeight,
                name: part.className.split(" ")[0] ?? "",
                scroll: part.scrollHeight,
            }));
        const spilledSeats = [...panel.querySelectorAll(".round-end-result__seat")]
            .filter((seat) => {
                const card = seat.getBoundingClientRect();
                return [
                    ...seat.querySelectorAll(
                        ".round-end-result__delta, .round-end-result__score-after, .round-end-result__rank",
                    ),
                ].some((figure) => {
                    const shown = figure.getBoundingClientRect();
                    return (
                        shown.width > 0 &&
                        (shown.left < card.left - 0.5 || shown.right > card.right + 0.5)
                    );
                });
            })
            .map(
                (seat) =>
                    seat.querySelector(".round-end-result__score-name")?.textContent?.trim() ?? "",
            );
        return {
            client: { height: panel.clientHeight, width: panel.clientWidth },
            scroll: { height: panel.scrollHeight, width: panel.scrollWidth },
            scrollers,
            spilledSeats,
            view: view(panel),
        };
    });
}

/**
 * A round result fits its panel whole at every supported size, none of its parts (its yaku list included) scrolling in
 * place, every seat's figures inside its card, its page buttons and its primary button and countdown in view; the hand
 * row (a draw's tenpai hands) lies whole in view under no other part.
 */
export function checkResultPanel(panel: ResultPanelMeasure | null, report: PageReport): void {
    if (panel === null) {
        return;
    }
    const panelOverflows = panel.scroll.height > panel.client.height + EPSILON;
    const { scrollers } = panel;
    const held = `${describeSize(panel.scroll)} in ${describeSize(panel.client)}${scrollers.map(({ client, name, scroll }) => `, ${name} ${scroll}px in ${client}px`).join("")}`;
    report.expect(
        !panelOverflows && scrollers.length === 0,
        `a result does not fit its panel: ${held}`,
    );
    report.expect(
        panel.spilledSeats.length === 0,
        `a result's seat figures run past their card: ${panel.spilledSeats.join(", ")}`,
    );
    const { view } = panel;
    const hidden = view.kept.filter(({ box }) => !contains(view.shown, box));
    report.expect(
        hidden.length === 0,
        `the result's ${hidden.map(({ name }) => name).join(", ")} leave(s) its panel's view`,
    );
    const hiddenPager = view.pager.filter((button) => !contains(view.shown, button));
    report.expect(
        hiddenPager.length === 0,
        `a result's page button leaves the panel's view: ${hiddenPager.map(describeBox).join(", ")}`,
    );
    const clipped = view.hands.filter(
        ({ box, cut }) =>
            cut || !contains(view.shown, box) || view.parts.some((part) => intersects(part, box)),
    );
    report.expect(
        clipped.length === 0,
        `the result's hand row is clipped: ${clipped.map(({ box }) => describeBox(box)).join(", ")}`,
    );
}

const SHOWN_LAYERS = ".board-overlay .round-end-result__stack--hand > .round-end-result__layer";

/** The page a result shows, from 1, by its hand's visible layer; 0 without one. */
function shownResultPage(page: Page): Promise<number> {
    return page.evaluate(
        (selector) =>
            [...document.querySelectorAll(selector)].findIndex(
                (layer) => layer.getAttribute("aria-hidden") === "false",
            ) + 1,
        SHOWN_LAYERS,
    );
}

function waitForResultPage(page: Page, expected: number): Promise<boolean> {
    return page
        .waitForFunction(
            ({ selector, wanted }) =>
                [...document.querySelectorAll(selector)].findIndex(
                    (layer) => layer.getAttribute("aria-hidden") === "false",
                ) +
                    1 ===
                wanted,
            { selector: SHOWN_LAYERS, wanted: expected },
            { timeout: SELECTOR_TIMEOUT_MS },
        )
        .then(() => true)
        .catch(() => false);
}

/**
 * A double ron's result pages and confirms by a player's click (Playwright's, which fails on a control another covers):
 * its previous-winner button moves back a page, or its own Next on; and where the live game's primary button shows, it
 * turns the pages to the last, whose press confirms, after which the seat waits for the others.
 */
export async function checkResultPaging(page: Page, report: PageReport): Promise<void> {
    const count = await page.locator(SHOWN_LAYERS).count();
    if (count < 2) {
        return;
    }
    const previous = page.locator(".board-overlay .round-end-result__prev");
    const next = page.locator(".board-overlay .round-end-result__next");
    const pageButton = (await previous.count()) > 0 ? previous : next;
    if ((await pageButton.count()) > 0) {
        const before = await shownResultPage(page);
        const step = pageButton === previous ? -1 : 1;
        await pageButton.click();
        report.expect(
            await waitForResultPage(page, before + step),
            `the result's page button did not move from page ${before} to ${before + step}`,
        );
    }
    const confirm = page.locator(".board-overlay .round-end-result__confirm");
    if ((await confirm.count()) === 0) {
        return;
    }
    for (let shown = await shownResultPage(page); shown < count; shown += 1) {
        await confirm.click();
        report.expect(
            await waitForResultPage(page, shown + 1),
            `the result's primary button did not turn page ${shown} on`,
        );
    }
    await confirm.click();
    const waits = await page
        .waitForSelector(".board-overlay .round-end-result__waiting", {
            timeout: SELECTOR_TIMEOUT_MS,
        })
        .then(() => true)
        .catch(() => false);
    report.expect(waits, "confirming the last page of the result did not leave the seat waiting");
}

/** The figures of a result's scores (each change and score) that wrap past one line, by their text. */
export function measureWrappedFigures(page: Page): Promise<readonly string[]> {
    return page.evaluate(() =>
        [
            ...document.querySelectorAll(
                ".board-overlay .round-end-result__delta, .board-overlay .round-end-result__score-after",
            ),
        ]
            .filter((figure) => {
                const style = getComputedStyle(figure);
                const line =
                    Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.2;
                return figure.getBoundingClientRect().height > line * 1.5;
            })
            .map((figure) => figure.textContent ?? ""),
    );
}

/** Each name in a result's scores reads as one, standing clear of the next name on its line. */
export function checkResultNames(names: readonly Box[], report: PageReport): void {
    const crowded = names.flatMap((name) => {
        const gaps = names
            .filter(
                (other) =>
                    other.left > name.left && Math.abs(other.top - name.top) < name.height / 2,
            )
            .map((other) => other.left - (name.left + name.width));
        const gap = Math.min(Infinity, ...gaps);
        return gap < MIN_RESULT_NAME_GAP ? [`${describeBox(name)} ${gap.toFixed(1)}px`] : [];
    });
    report.expect(
        crowded.length === 0,
        `result name(s) under ${MIN_RESULT_NAME_GAP}px from the next: ${crowded.join(", ")}`,
    );
}
