import { type Page } from "playwright";

import { isFurnitureOverlap, measureBoard } from "./board-measure.ts";
import { type Box, intersects, sameBox } from "./boxes.ts";
import { compositorShot } from "./compositor.ts";
import { collectContrastTargets } from "./contrast-collect.ts";
import { measureContrast } from "./contrast-measure.ts";
import {
    CONTRAST_MARKS,
    COVER_ATTRIBUTE,
    type ContrastFinding,
    type ContrastKind,
    type ContrastTargets,
    MIN_CONTRAST,
} from "./contrast-model.ts";
import { type PageReport } from "./model.ts";

/**
 * The viewports the contrast check runs at: the spec's three, and the narrow desktop, whose faces are the smallest at one
 * device pixel to a CSS pixel; the other desktops paint the same colours at sizes in between.
 */
export const CONTRAST_VIEWPORTS: ReadonlySet<string> = new Set([
    "phone-se-landscape",
    "phone-notch-landscape",
    "desktop-1440",
    "desktop-narrow",
]);

/** A compositor frame is taken at this many times the device's pixels and read scaled back (`compositorShot`). */
const COMPOSITOR_OVERSAMPLE = 2;

/** Hides every text's fill (a pseudo-element's too, which inherits it) and every face's glyph, nothing else. */
const HIDE_INK = `
    * { -webkit-text-fill-color: transparent !important; text-shadow: none !important;
        text-decoration-color: transparent !important; }
    .tile svg use[href^="#tile-"] { visibility: hidden !important; }
`;

/** Reversing the two fills isolates text coverage in luminance, without the compositor JPEG's colour bleed. */
function textProbe(fill: "black" | "white"): string {
    const pseudo = fill === "white" ? "black" : "white";
    return `${HIDE_INK}
        * { -webkit-text-fill-color: ${fill} !important; }
        *::before, *::after { -webkit-text-fill-color: ${pseudo} !important; }`;
}

/** Hides the text a pseudo-element draws (" han", "✓"), nothing else. */
const HIDE_PSEUDO_TEXT = `
    *::before, *::after { -webkit-text-fill-color: transparent !important; text-shadow: none !important; }
`;

/** The loud colour a probe paints a covered plate's text in. */
const PROBE_INK = "#f0f";

/** The CSS that hides the marks of one batch. */
function hideMarksCss(batch: number): string {
    return CONTRAST_MARKS.flatMap((mark, rule) =>
        mark.hide.map(
            ([suffix, declarations]) =>
                `${mark.selector}[data-contrast-${rule}="${batch}"]${suffix} { ${declarations}; }`,
        ),
    ).join("\n");
}

/** The viewport's pixels with `css` applied (none when null), as base64 PNG, once the page has drawn it. */
async function shootWith(page: Page, css: string | null, compositor: boolean): Promise<string> {
    const style = css === null ? null : await page.addStyleTag({ content: css });
    await page.evaluate(
        () =>
            new Promise<void>((done) => {
                requestAnimationFrame(() => requestAnimationFrame(() => done()));
            }),
    );
    const shot = compositor
        ? await compositorShot(page, COMPOSITOR_OVERSAMPLE)
        : await page.screenshot({ animations: "disabled", caret: "hide" });
    await style?.evaluate((element) => {
        if (element instanceof Element) {
            element.remove();
        }
    });
    return shot.toString("base64");
}

function describeFinding(finding: ContrastFinding): string {
    return `${finding.label} ${finding.ratio.toFixed(2)} (${finding.ink} on ${finding.ground})`;
}

/**
 * The plate texts a part of the board stands over where the overlap check lets it (`isFurnitureOverlap`: anything but
 * the other plates and the centre may cover table furniture), each given a probe batch whose texts' boxes never meet;
 * every other text loses its cover.
 */
async function withCoverProbes(page: Page, targets: ContrastTargets): Promise<ContrastTargets> {
    if (!targets.texts.some(({ cover }) => cover)) {
        return targets;
    }
    const { grouped } = await measureBoard(page);
    const batches: Box[][] = [];
    const texts = targets.texts.map((target) => {
        const { cover } = target;
        const over = cover
            ? grouped.find(({ box }) => cover.over.some((shown) => sameBox(shown, box)))
            : undefined;
        if (
            !cover ||
            over === undefined ||
            !isFurnitureOverlap([cover.furniture, over.group].toSorted().join(" x "))
        ) {
            return { ...target, cover: null };
        }
        const free = batches.findIndex(
            (boxes) => !boxes.some((box) => intersects(box, target.box)),
        );
        const probe = free === -1 ? batches.length : free;
        batches[probe] = [...(batches[probe] ?? []), target.box];
        return { ...target, probe };
    });
    return { ...targets, texts };
}

/** The CSS that hides every ink (`HIDE_INK`) but paints the covered plate texts of one probe batch `PROBE_INK`. */
function probeCss(targets: ContrastTargets, batch: number): string {
    const tagged = targets.texts
        .filter(({ probe }) => probe === batch)
        .map(({ cover }) => `[${COVER_ATTRIBUTE}="${cover?.tag ?? ""}"]`);
    return `${HIDE_INK}\n${tagged.join(", ")} { -webkit-text-fill-color: ${PROBE_INK} !important; }`;
}

/**
 * Every text, mark and face's glyph on the board (a held-back face included) keeps 4.5:1 against what it is painted
 * on (`measureContrast`), every target collected shows its ink (each of a face's inks), and an absent mark paints
 * nothing. A small face's strokes under the floor as drawn are reported in the summary, never counted as passing.
 * The page is left as it was.
 */
/**
 * Every shown text, glyph and mark against what it sits on. `compositor` shoots the compositor's frames (`compositorShot`),
 * for WebKit, whose software shot flattens the table's perspective.
 */
export async function checkContrast(
    page: Page,
    report: PageReport,
    compositor = false,
): Promise<string> {
    const targets = await withCoverProbes(page, await collectContrastTargets(page));
    const drawn = await shootWith(page, null, compositor);
    const ink = await shootWith(page, HIDE_INK, compositor);
    const pseudo = await shootWith(page, HIDE_PSEUDO_TEXT, compositor);
    const whiteText = await shootWith(page, textProbe("white"), compositor);
    const blackText = await shootWith(page, textProbe("black"), compositor);
    const marks: string[] = [];
    for (const batch of targets.marks.keys()) {
        marks.push(await shootWith(page, hideMarksCss(batch), compositor));
    }
    const batches = new Set(
        targets.texts.flatMap(({ probe }) => (probe === undefined ? [] : [probe])),
    );
    const probes: string[] = [];
    for (const batch of [...batches].toSorted((first, second) => first - second)) {
        probes.push(await shootWith(page, probeCss(targets, batch), compositor));
    }
    await page.evaluate(
        ({ cover, rules }) => {
            for (const rule of [
                ...Array.from({ length: rules }, (_unused, index) => `data-contrast-${index}`),
                cover,
            ]) {
                for (const element of document.querySelectorAll(`[${rule}]`)) {
                    element.removeAttribute(rule);
                }
            }
        },
        { cover: COVER_ATTRIBUTE, rules: CONTRAST_MARKS.length },
    );
    const { collected, failures, lowest, missing, reported } = await measureContrast(page, {
        shots: { blackText, drawn, ink, marks, probes, pseudo, whiteText },
        targets,
    });
    report.expect(
        targets.unreadable.length === 0,
        `contrast cannot read: ${targets.unreadable.join("; ")}`,
    );
    report.expect(
        collected.text > 0 && collected.glyph > 0,
        `contrast collected ${collected.text} text(s) and ${collected.glyph} face(s): nothing to read`,
    );
    report.expect(
        missing.length === 0,
        `contrast: ink missing or misplaced: ${missing.join("; ")}`,
    );
    report.expect(
        failures.length === 0,
        `under ${MIN_CONTRAST}:1 contrast: ${failures.map(describeFinding).join("; ")}`,
    );
    const kinds: readonly ContrastKind[] = ["text", "glyph", "mark"];
    const counts = kinds.map((kind) =>
        collected[kind] === 0
            ? `0 ${kind}s`
            : `${collected[kind]} ${kind}s >= ${lowest[kind].toFixed(2)}`,
    );
    const small =
        reported.length === 0
            ? ""
            : `; reported, small faces' strokes under ${MIN_CONTRAST}:1 as drawn: ${reported.map(describeFinding).join("; ")}`;
    return `contrast ${counts.join(", ")}${small}`;
}
