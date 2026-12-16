import { type Box } from "./boxes.ts";

/** WCAG's floor for text and marks against what they are painted on (the spec's Automated checks). */
export const MIN_CONTRAST = 4.5;

/**
 * A mark the contrast check measures: the elements it is drawn on (`selector`), how far past their boxes it reaches
 * (an outline, a notch), and the CSS that hides it alone, each a selector suffix (a pseudo-element, a descendant, or
 * "") and its declarations. Each piece of information is a mark of its own (a stick's body apart from its dots), so
 * one never lends another its pixels. An `absent` mark must paint nothing (a toggle's check while it is off).
 */
interface ContrastMark {
    readonly name: string;
    readonly selector: string;
    readonly reach: number;
    readonly hide: readonly (readonly [suffix: string, declarations: string])[];
    readonly absent?: boolean;
}

const HIDDEN = "visibility: hidden !important";
const SHOWN = "visibility: visible !important";
const STICK_DOTS = " :is(.board-stick-icon__dot, .board-stick-icon__honba)";

/** A stick icon that is lit: the riichi toggle's, faint by design while it is off, is held only while pressed. */
const LIT_STICK_ICON = '.board-stick-icon:not(.decision-controls__action[aria-pressed="false"] *)';

/** The marks on the board that carry information, each measured against what it is painted on. */
export const CONTRAST_MARKS: readonly ContrastMark[] = [
    {
        hide: [["::after", HIDDEN]],
        name: "turn bar",
        reach: 0,
        selector: ".board-center__seat--current",
    },
    {
        hide: [
            ["", HIDDEN],
            ["::after", SHOWN],
        ],
        name: "centre's riichi stick",
        reach: 1,
        selector: ".board-center__riichi:not(.board-center__riichi--none)",
    },
    {
        hide: [["::after", HIDDEN]],
        name: "centre's riichi stick's dot",
        reach: 0,
        selector: ".board-center__riichi:not(.board-center__riichi--none)",
    },
    {
        hide: [[" .board-stick-icon__body", HIDDEN]],
        name: "stick icon's body",
        reach: 1,
        selector: LIT_STICK_ICON,
    },
    {
        hide: [[STICK_DOTS, HIDDEN]],
        name: "stick icon's dots",
        reach: 0,
        selector: LIT_STICK_ICON,
    },
    { hide: [["", HIDDEN]], name: "furiten dot", reach: 0, selector: ".board-furiten__dot" },
    {
        hide: [["", HIDDEN]],
        name: "switch lamp",
        reach: 0,
        selector: ".play-switch--on .play-switch__lamp",
    },
    {
        hide: [["::after", HIDDEN]],
        name: "answered control's check",
        reach: 0,
        selector: ".decision-controls__action--chosen",
    },
];

export type ContrastKind = "glyph" | "mark" | "text";

export type Rgb = readonly [number, number, number];

/** A colour as painted: its RGB and how much of it covers what lies beneath (its alpha times every opacity above it). */
export interface PaintedColour {
    readonly rgb: Rgb;
    readonly alpha: number;
}

/** One ink of a face's sprite symbol: its colour (with the symbol's opacities) and where it comes from. */
export interface GlyphInk extends PaintedColour {
    readonly name: string;
}

/**
 * A plate's text with something outside the plate over its centre: the plate's group, as the overlap check names it, the
 * boxes, in page pixels, of what lies over its centre and its ancestors up to the board, and the value its element is
 * tagged with (`COVER_ATTRIBUTE`) for the probe that paints its text alone.
 */
export interface FurnitureCover {
    readonly furniture: string;
    readonly over: readonly Box[];
    readonly tag: string;
}

/** The attribute a covered plate text's element carries while the contrast check probes it. */
export const COVER_ATTRIBUTE = "data-contrast-cover";

/**
 * A text (an element's own text nodes, or the text its pseudo-elements draw), a face's glyph or a mark, by the part of
 * its box (in viewport pixels) the page shows. A text names its painted colour and the shot that hides it alone
 * (`hiddenIn`), and what covers it if it is a plate's (`cover`, `probe`); a glyph its symbol's inks and whether its face is under
 * `MIN_GLYPH_DEVICE_PX` (`small`); a mark whether it must paint nothing (`absent`).
 */
export interface ContrastTarget {
    readonly label: string;
    readonly cover?: FurnitureCover | null;
    /** The probe shot (`ContrastShots.probes`) that paints this covered plate text alone. */
    readonly probe?: number;
    readonly box: Box;
    readonly kind: ContrastKind;
    readonly colour?: PaintedColour;
    readonly hiddenIn?: "ink" | "pseudo";
    readonly inks?: readonly GlyphInk[];
    readonly small?: boolean;
    readonly absent?: boolean;
}

export interface ContrastTargets {
    readonly texts: readonly ContrastTarget[];
    readonly glyphs: readonly ContrastTarget[];
    /** The marks in batches whose boxes never meet, so each batch hides at once and no mark lends another its pixels. */
    readonly marks: readonly (readonly ContrastTarget[])[];
    /**
     * Targets the check cannot read honestly: a face whose symbol names no ink, anything under a recolouring filter. A
     * face whose symbol is empty (the blank haku) is drawn blank by design and not collected.
     */
    readonly unreadable: readonly string[];
}

/** A target under the floor: the colour measured, what it was measured against, and the ratio. */
export interface ContrastFinding {
    readonly label: string;
    readonly ratio: number;
    readonly ink: string;
    readonly ground: string;
}

export interface ContrastResult {
    readonly failures: readonly ContrastFinding[];
    /** A small face's strokes under the floor as drawn, its inks' colours passing: reported, never called a pass. */
    readonly reported: readonly ContrastFinding[];
    /** Targets whose ink did not show, or whose expected ink was missing, or an absent mark that painted, by label. */
    readonly missing: readonly string[];
    readonly collected: Readonly<Record<ContrastKind, number>>;
    readonly lowest: Readonly<Record<ContrastKind, number>>;
}
