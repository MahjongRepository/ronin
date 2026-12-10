import { type PageCase, type PageRun, SELECTOR_TIMEOUT_MS, type Surface } from "../model.ts";
import { LAPTOP_WINDOW, UPRIGHT_PHONE } from "../viewports.ts";

const WORSE_TOGGLE = ".analysis-group--worse .analysis-group__toggle input";
const WORSE_ROWS = ".analysis-group--worse .analysis-row";

async function checkExpandedPage({ page, report }: PageRun): Promise<string> {
    await page.click(WORSE_TOGGLE);
    await page.waitForSelector(WORSE_ROWS, { state: "visible", timeout: SELECTOR_TIMEOUT_MS });
    const measure = await page.evaluate(
        ({ rows }) => {
            const hand = document.querySelector(".analysis-hand");
            const overflowing = [...document.querySelectorAll(".analysis-page *")].filter(
                (element) => element.getBoundingClientRect().right > window.innerWidth,
            );
            return {
                handFits: hand !== null && hand.scrollWidth <= hand.clientWidth,
                overflowing: overflowing.length,
                rows: document.querySelectorAll(rows).length,
            };
        },
        { rows: WORSE_ROWS },
    );
    report.expect(measure.handFits, "the hand's tiles run past its row");
    report.expect(
        measure.overflowing === 0,
        `${measure.overflowing} elements reach past the screen`,
    );
    return `${measure.rows} worse rows shown`;
}

const PAGES: readonly PageCase[] = [
    {
        at: [UPRIGHT_PHONE, LAPTOP_WINDOW],
        check: checkExpandedPage,
        kind: "own",
        name: "hand-analysis",
        path: "/play/analysis?q=19m19p19s1234567z5m",
        required: { visible: [".analysis-hand .tile", ".analysis-row"] },
    },
];

export const handAnalysisSurface: Surface = { pages: PAGES };
