import { STANDING_OVERHANG } from "@/entities/tile";

import {
    CORE_TILES,
    type ChromeTier,
    DESKTOP_CENTRE_TILES,
    DESKTOP_RIVER_GAP_SHARE,
    LARGE_CHROME_HEIGHT,
    LARGE_CHROME_WIDTH,
    LYING_Y_SHARE,
    MENU_MAX,
    MENU_MIN,
    MENU_RIVER_SHARE,
    OWN_BY_RIVER_OFF_PHONE,
    OWN_MELD_SCALE,
    OWN_ROW_GAP,
    PAGE_GUTTER,
    PHONE_CHROME,
    PHONE_CHROME_RIVER,
    PHONE_HEIGHT,
    type PhoneChrome,
    REGULAR_CHROME_HEIGHT,
    RIVER_GAP_SHARE,
    SMALL_CHROME_WIDTH,
    STACKED_DEPTH,
    TIER_CHROME,
    TILE_ASPECT,
    TILE_EDGE_SHARE,
    TOP_HAND_BACK_EDGE_SHARE,
    TOP_HAND_GAP,
    type TierChrome,
} from "./board-constants";
import { type StripRooms } from "./strip-layout";

type BoardFamily = "phone" | "desktop";

interface BoardBox {
    readonly width: number;
    readonly height: number;
}

interface BoardEdges {
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
    readonly left: number;
}

/**
 * The slots the board's page fills: whose controls hold the band (live play's or a replay's), and whether a seated
 * player's stickers' button stands in the board's bottom right corner.
 */
interface BoardSlots {
    readonly band: "play" | "replay";
    readonly decisionCapacity?: number;
    readonly stickers?: boolean;
}

/** The board's box as measured, the page's raw safe-area insets, the edges the page applies around the box now (px), and its slots. */
interface BoardInput {
    readonly box: BoardBox;
    readonly safeInsets: BoardEdges;
    readonly appliedEdges: BoardEdges;
    readonly slots: BoardSlots;
}

/** The board's sizes in px, by the stylesheet's length names (`rw` for `--rw`). */
type BoardLengths = Readonly<Record<string, number>>;

/**
 * A desktop's vertical stack in river tiles, past the latest discards' gaps across the light: the top hand and its edge,
 * a gap, the core (a top and bottom river's rows with their edges in the latest discards' gaps, around the centre, the
 * top river's gap past the edge its rows drop toward the centre), a gap, the own melds' rise and the own row with its
 * edge. Its px are a little under this, their roundings down.
 */
const DESKTOP_STACK_TILES =
    TILE_ASPECT +
    TOP_HAND_BACK_EDGE_SHARE +
    TOP_HAND_GAP +
    CORE_TILES +
    2 * (DESKTOP_RIVER_GAP_SHARE - RIVER_GAP_SHARE) +
    3 * TILE_EDGE_SHARE +
    DESKTOP_CENTRE_TILES +
    OWN_ROW_GAP +
    Math.max(
        0,
        STACKED_DEPTH * LYING_Y_SHARE * OWN_MELD_SCALE - OWN_BY_RIVER_OFF_PHONE * TILE_ASPECT,
    ) +
    OWN_BY_RIVER_OFF_PHONE * TILE_ASPECT +
    Math.max(OWN_BY_RIVER_OFF_PHONE * STANDING_OVERHANG, OWN_MELD_SCALE * TILE_EDGE_SHARE);

/** A panel keeps this far off the board's edges where nothing else is reserved there (px). */
const PANEL_GAP = 8;

function classifyFamily({ height }: BoardBox): BoardFamily {
    return height < PHONE_HEIGHT ? "phone" : "desktop";
}

function classifyChrome({ width, height }: BoardBox): ChromeTier {
    if (width < SMALL_CHROME_WIDTH || height < PHONE_HEIGHT) {
        return "small";
    }
    if (width >= LARGE_CHROME_WIDTH && height >= LARGE_CHROME_HEIGHT) {
        return "large";
    }
    return "regular";
}

/**
 * How far a box's chrome stands from the regular record to the large one, within 0..1: the lesser of its width's share
 * of the way from `SMALL_CHROME_WIDTH` to `LARGE_CHROME_WIDTH` and its height's from `REGULAR_CHROME_HEIGHT` to
 * `LARGE_CHROME_HEIGHT`.
 */
function chromeShare({ width, height }: BoardBox): number {
    const across = (width - SMALL_CHROME_WIDTH) / (LARGE_CHROME_WIDTH - SMALL_CHROME_WIDTH);
    const down = (height - REGULAR_CHROME_HEIGHT) / (LARGE_CHROME_HEIGHT - REGULAR_CHROME_HEIGHT);
    return Math.min(1, Math.max(0, Math.min(across, down)));
}

/** A tier's chrome px: the small record, or past it each field from the regular record to the large one by `share`. */
function tierChrome(chrome: ChromeTier, share: number): TierChrome {
    if (chrome === "small") {
        return TIER_CHROME.small;
    }
    const { large, regular } = TIER_CHROME;
    return mapChrome(regular, (field) => regular[field] + (large[field] - regular[field]) * share);
}

/** The river tile of a desktop board as tall as the large record, past which a large board's chrome grows with it. */
const LARGE_RIVER = Math.floor(LARGE_CHROME_HEIGHT / DESKTOP_STACK_TILES);

/** How far a board's chrome grows past its tier's px: a large one's with its river tile past `LARGE_RIVER`. */
function chromeGrowth(chrome: ChromeTier, rw: number): number {
    return chrome === "large" ? Math.max(1, rw / LARGE_RIVER) : 1;
}

/** A tier's chrome px grown by `growth`. */
function grownChrome(tier: TierChrome, growth: number): TierChrome {
    return mapChrome(tier, (field) => tier[field] * growth);
}

/** `tier` with its every field `at`'s. */
function mapChrome(tier: TierChrome, at: (field: keyof TierChrome) => number): TierChrome {
    const mapped: Record<keyof TierChrome, number> = { ...tier };
    for (const field of Object.keys(tier).filter((key): key is keyof TierChrome => key in tier)) {
        mapped[field] = at(field);
    }
    return mapped;
}

/** The page's cog's side, from the river tile within its floor and cap. */
function menuSize(rw: number, cap = MENU_MAX): number {
    return Math.min(cap, Math.max(MENU_MIN, MENU_RIVER_SHARE * rw));
}

/** The cog's side, its cap grown with the chrome; it reserves no room, standing over whatever lies under it. */
function cornerLengths(rw: number, growth = 1): [string, number][] {
    return [["menu-size", menuSize(rw, MENU_MAX * growth)]];
}

/** The panel's free box, as the overlay's insets from the board's edges. */
function panelLengths({ bottom, left, right, top }: BoardEdges): [string, number][] {
    return [
        ["overlay-bottom", bottom],
        ["overlay-left", left],
        ["overlay-right", right],
        ["overlay-top", top],
    ];
}

/**
 * What a family's sizes are solved for: the board's settled box, its family, its chrome's tier and px (`tierChrome`'s,
 * which a phone grows on its own path) and its page's slots.
 */
interface BoardFrame {
    readonly box: BoardBox;
    readonly chrome: ChromeTier;
    readonly tier: TierChrome;
    readonly family: BoardFamily;
    readonly slots: BoardSlots;
    readonly faceFloor?: number;
    /** How much wider a phone plane's gap under the top strip is than the chrome's, so the camera shows the chrome's. */
    readonly topGap?: number;
    /** A phone plane's side strips beside the own row or above it, as the flat board's stand. */
    readonly beside?: boolean;
    /** How much higher a phone plane's centre ends, so the camera shows it clear of the flat decisions' band (px). */
    readonly coreLift?: number;
    /** Whether a phone's centre gives the top river's centre-facing edge room off its top, from its spare height. */
    readonly topEdgeRoom?: boolean;
    /** A desktop plane's arrangement as its flat board's; every arrangement where not given. */
    readonly arrangement?: DesktopArrangement;
}

/** A family's laid sizes and, off a phone, where its controls stand. */
interface LaidBoard {
    readonly lengths: BoardLengths;
    readonly arrangement: DesktopArrangement | null;
}

function frameAtHeight(frame: BoardFrame, height: number): BoardFrame {
    return { ...frame, box: { height, width: frame.box.width } };
}

/**
 * Where a desktop's controls stand: in the bars beside the table (`bars`); or with no bars, the felt edge to edge, the
 * counters at the table's top-left corner and the cog at the right lane's top, the play switches and the furiten mark
 * at the left lane's foot (`corner`) or in the free pocket over the left river (`pocket`, `pocketRect`), the side lines
 * then running to the own row as a barred board's.
 */
type DesktopArrangement = "bars" | "corner" | "pocket";

/**
 * A phone's chrome at its river tile: the small tier's px, growing with the river tile past `PHONE_CHROME_RIVER`; its
 * dora as large as a river tile, never under the chrome's.
 */
function phoneChrome(rw: number): PhoneChrome {
    const scale = Math.max(1, rw / PHONE_CHROME_RIVER);
    const control = PHONE_CHROME.controlH * scale;
    return {
        ...PHONE_CHROME,
        actionMinW: PHONE_CALL_W,
        controlH: control,
        doraW: Math.max(PHONE_CHROME.doraW, rw),
        movesH: control,
        pillH: PHONE_CHROME.pillH * scale,
        switchH: control,
    };
}

/** The chrome px the stylesheet draws with, by its names. */
function chromeLengths(tier: TierChrome): [string, number][] {
    return [
        ["action-min-w", tier.actionMinW],
        ["callout-cap", tier.calloutCap],
        ["chip-gap", tier.chipGap],
        ["switch-label-w", tier.switchLabelW],
        ["cue-w", tier.cueW],
        ["moves-h", tier.movesH],
        ["pill-h", tier.pillH],
        ["switch-h", tier.switchH],
        ["switch-text", tier.switchText],
        ["text", tier.text],
    ];
}

/** A slot's box on the board, px from its top-left corner. */
interface BoardRect {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
}

/** The slots GameBoard places on the shell's grid, by their areas' names; the toasts' where a board has them. */
type ShellSlot =
    | "actions"
    | "corner"
    | "field"
    | "furiten"
    | "hand"
    | "switches"
    | "strip-left"
    | "strip-right"
    | "strip-top";

/**
 * A family's slots: their areas on the board, the lengths the stylesheet places their contents from, and the rooms the
 * opponents' strips lay their melds out in.
 */
interface BoardShell {
    readonly sideNameRail: BoardRect | null;
    readonly areas: Readonly<Record<ShellSlot, BoardRect> & Partial<Record<"toasts", BoardRect>>>;
    readonly lengths: readonly [string, number][];
    readonly strips: StripRooms;
    readonly switches: SwitchesForm;
    readonly replay: ReplayForm;
}

/**
 * What the slots are placed from: the board's frame, its family's lengths by name and its chrome.
 */
interface ShellRoom {
    readonly frame: BoardFrame;
    readonly at: (name: string) => number;
    readonly tier: TierChrome;
}

const PHONE_CALL_W = 78;

/**
 * The play switches' form: each switch showing its name, the letters' joined column, a block of two or, wide, three
 * columns, or a short phone's two by two without the locked sorting.
 */
type SwitchesForm = "names" | "letters" | "block" | "wide-block" | "short-block";

/**
 * A replay's controls' form: one row over the own row, or in the right bar one column or two, the moves there paired
 * back and forward with autoplay under them.
 */
type ReplayForm = "row" | "column" | "pairs";

/** The edges a page holds around any family's board before it is known: each the larger of its safe inset and the gutter. */
function gutteredEdges({ bottom, left, right, top }: BoardEdges): BoardEdges {
    return {
        bottom: Math.max(bottom, PAGE_GUTTER),
        left: Math.max(left, PAGE_GUTTER),
        right: Math.max(right, PAGE_GUTTER),
        top: Math.max(top, PAGE_GUTTER),
    };
}

/** The edges a page holds around a phone's board: the side and top safe insets, the bottom bare to the screen's edge. */
function phoneEdges(safeInsets: BoardEdges): BoardEdges {
    return { ...safeInsets, bottom: 0 };
}

/** The measured box once the page holds `edges` in place of the ones it applies now. */
function boxUnderEdges({ appliedEdges: now, box }: BoardInput, edges: BoardEdges): BoardBox {
    return {
        height: box.height + (now.top - edges.top) + (now.bottom - edges.bottom),
        width: box.width + (now.left - edges.left) + (now.right - edges.right),
    };
}

function boardFrame(input: BoardInput): BoardFrame {
    const candidate = boxUnderEdges(input, gutteredEdges(input.safeInsets));
    const family = classifyFamily(candidate);
    const chrome = classifyChrome(candidate);
    return {
        box: family === "phone" ? boxUnderEdges(input, phoneEdges(input.safeInsets)) : candidate,
        chrome,
        family,
        slots: input.slots,
        tier: tierChrome(chrome, chromeShare(candidate)),
    };
}

export {
    DESKTOP_STACK_TILES,
    PANEL_GAP,
    PHONE_CALL_W,
    boardFrame,
    chromeGrowth,
    chromeLengths,
    cornerLengths,
    frameAtHeight,
    grownChrome,
    menuSize,
    panelLengths,
    phoneChrome,
};
export type {
    BoardBox,
    BoardEdges,
    BoardFamily,
    BoardFrame,
    BoardInput,
    BoardLengths,
    BoardRect,
    BoardShell,
    BoardSlots,
    DesktopArrangement,
    LaidBoard,
    ReplayForm,
    ShellRoom,
    SwitchesForm,
};
