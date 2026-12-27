import { LYING_Y_SHARE, MENU_MIN, TILE_EDGE_SHARE, type TierChrome } from "./board-constants";
import {
    type BoardLengths,
    type BoardRect,
    PHONE_CALL_W,
    type ShellRoom,
} from "./board-geometry-frame";
import { ROW_BEFORE_SIDEWAYS, STRIP_CONTROL_CLEAR, sideLane } from "./board-geometry-table";
import { HAND_TILES, ownTilesWidth, wholePixelGaps } from "./own-hand";

/**
 * A desktop tier with its decision control’s width set from its height;
 * the play switches stay the tier's, so the bar holds them named and no chip goes under the control floor.
 */
function atDecisionScale(tier: TierChrome, decisionH: number): TierChrome {
    return {
        ...tier,
        actionMinW: DECISION_WIDTH_SHARE * decisionH,
    };
}

/**
 * The decisions stand this far off the right strip's lane, the centre and the own melds' rise, a phone's under the
 * right badge (px).
 */
const ACTIONS_GAP = 6;

/**
 * A desktop's decision control's height in river tiles, never under `DECISION_FLOOR` (px); its gap to its height; a
 * control's least width to its height.
 */
const DECISION_BY_RIVER = 0.95;
const DECISION_FLOOR = 52;
const DECISION_GAP_SHARE = 1 / 5;
const DECISION_WIDTH_SHARE = 2;

function actionText(height: number, width: number): number {
    return Math.min(height / 2, width / 4);
}

const PHONE_DECISION_GAP = 8;

const MAX_CALL_KINDS = 4;

function phoneDecisionHeight(height: number): number {
    return Math.min(48, Math.max(42, Math.floor(height / 9)));
}

/**
 * The height a phone's band keeps for its widest prompt at this width, wrapping up in rows (px): all four call kinds,
 * Pass and one slot spare, the room the phone's layouts are solved with; the timer stands in the right rail.
 */
function phonePromptHeight(bandWidth: number, rowHeight: number): number {
    const slotWidth = PHONE_CALL_W * CALL_BUTTON_SCALE * COMPACT_CALL_SCALE.size;
    const perRow = Math.max(
        1,
        Math.floor((bandWidth + PHONE_DECISION_GAP) / (slotWidth + PHONE_DECISION_GAP)),
    );
    const rows = Math.ceil((MAX_CALL_KINDS + 2) / perRow);
    return rows * rowHeight + (rows - 1) * PHONE_DECISION_GAP;
}

function bandHoldsPrompt(band: BoardRect, rowHeight: number): boolean {
    return band.bottom - band.top >= phonePromptHeight(band.right - band.left, rowHeight) - 0.001;
}

/** Whether a phone laid at these lengths holds its widest prompt in the band its layout is solved with (`phoneActions`). */
function phoneBandHoldsPrompt(lengths: BoardLengths): boolean {
    function at(name: string): number {
        return lengths[name] ?? 0;
    }
    return bandHoldsPrompt(phoneActions(at), at("decision-h"));
}

/**
 * A desktop's decisions' place, a band along the own row's top: from the bottom river's start (the centre's left edge,
 * right of the notices' toasts) to short of the right strip's lane, under the centre and the right river's first tile
 * and over the own row's melds' rise. Its controls wrap up from its bottom right and stand over the own river and the
 * plates there, which no decision's source lies in.
 */
function desktopActions({ at }: ShellRoom): { readonly rect: BoardRect } {
    const rw = at("rw");
    return {
        rect: {
            bottom: at("hand-top") - at("own-meld-rise") - ACTIONS_GAP,
            left: at("cx") - at("hx"),
            right: at("col-right") - sideLane(rw) - ACTIONS_GAP,
            top: at("cy") + at("h") + TILE_EDGE_SHARE * rw + ACTIONS_GAP,
        },
    };
}

const PHONE_BAND_OVER_OWN_ROW = 4;
const PHONE_BAND_UNDER_CENTRE = 4;

function phoneLeftRiverEnd(at: (name: string) => number): number {
    return (
        at("cy") -
        at("h") +
        ROW_BEFORE_SIDEWAYS * LYING_Y_SHARE * at("rw") +
        at("rh") * LYING_Y_SHARE +
        at("latest-drop-gap")
    );
}

function phoneActions(at: (name: string) => number): BoardRect {
    const rw = at("rw");
    const lane = sideLane(rw);
    const bottom = at("hand-top") - at("own-meld-rise") - PHONE_BAND_OVER_OWN_ROW;
    const leftRiverEnd = phoneLeftRiverEnd(at);
    return {
        bottom,
        left:
            bottom - at("decision-h") >= leftRiverEnd
                ? at("col-left") + lane + ACTIONS_GAP
                : at("cx") - at("hx"),
        right: at("col-right") - lane - ACTIONS_GAP,
        top: at("cy") + at("h") + PHONE_BAND_UNDER_CENTRE,
    };
}

/** The own hand's thirteenth tile's right edge: their hairlines between them, the drawn tile's gap aside (px). */
function ownThirteenthEnd(at: (name: string) => number): number {
    return at("own-start") + ownTilesWidth(at("ow"), HAND_TILES - 1);
}

/** A phone's timer's column: over the own drawn tile, centred on it, never narrower than the cog (px). */
function phoneTimer(at: (name: string) => number): Readonly<Record<"left" | "right", number>> {
    const ow = at("ow");
    const { drawn, tile } = wholePixelGaps(ow);
    const drawnLeft = ownThirteenthEnd(at) + tile + drawn;
    const centre = drawnLeft + ow / 2;
    const width = Math.max(ow, MENU_MIN);
    return { left: centre - width / 2, right: centre + width / 2 };
}

const PASS_TO_TIMER = 4;

function phoneCallsEnd(at: (name: string) => number): number {
    return Math.min(ownThirteenthEnd(at), phoneTimer(at).left - PASS_TO_TIMER);
}

const BASE_CALL_SCALE = { gap: 1, size: 1 };
const COMPACT_CALL_SCALE = { gap: 1.5, size: 1.2 };
const FULL_CALL_SCALE = { gap: 3, size: 1.32 };
const CALL_FIT_STEPS = 20;
const CALL_BUTTON_SCALE = 0.8;
const CALL_MIN_HEIGHT = 40;
/** A phone's call buttons stand at most this far apart in a row, the group close to the right thumb (px). */
const PHONE_CALL_GAP_MOST = 16;

/** The tallest a call button grows at this decision height, whatever the decision (px). */
function tallestCallButton(decisionHeight: number): number {
    return Math.max(CALL_MIN_HEIGHT, decisionHeight * CALL_BUTTON_SCALE * FULL_CALL_SCALE.size);
}

/** What a decision's buttons are fitted from: the board's lengths, its family and what its page holds. */
interface DecisionRoom extends Pick<ShellRoom, "at"> {
    readonly frame: Pick<ShellRoom["frame"], "family" | "slots">;
}

/** Fit the same buttons throughout a decision, including its widest tile picker. */
function fitCallButtons({ at, frame }: DecisionRoom, band: BoardRect): [string, number][] {
    const count = frame.slots.decisionCapacity ?? 0;
    if (count === 0) {
        return [];
    }
    const baseWidth = at("action-min-w") * CALL_BUTTON_SCALE;
    const baseHeight = at("decision-h") * CALL_BUTTON_SCALE;
    const minHeight = Math.max(CALL_MIN_HEIGHT, baseHeight);
    const baseGap = at("decision-gap");
    const phone = frame.family === "phone";
    const slots = phone ? count : count + 1;
    const availableWidth = band.right - band.left;
    const availableHeight = band.bottom - band.top;
    const targetHeight = baseHeight * FULL_CALL_SCALE.size;
    const widthBesideRiver = band.right - (at("cx") - at("hx"));
    const roomUnderRiver = phone
        ? band.bottom - phoneLeftRiverEnd(at) - STRIP_CONTROL_CLEAR
        : availableHeight;
    let best = {
        gap: baseGap,
        height: minHeight,
        rowGap: baseGap,
        width: baseWidth,
    };
    for (let step = 0; step <= 2 * CALL_FIT_STEPS; step++) {
        const compact = step <= CALL_FIT_STEPS;
        const from = compact ? BASE_CALL_SCALE : COMPACT_CALL_SCALE;
        const to = compact ? COMPACT_CALL_SCALE : FULL_CALL_SCALE;
        const progress = (compact ? step : step - CALL_FIT_STEPS) / CALL_FIT_STEPS;
        const width = baseWidth * (from.size + (to.size - from.size) * progress);
        const spread = baseGap * (from.gap + (to.gap - from.gap) * progress);
        const gap = phone ? Math.min(spread, PHONE_CALL_GAP_MOST) : spread;
        const perRow = Math.floor((availableWidth + gap) / (width + gap));
        if (perRow < 2) {
            break;
        }
        const rows = Math.ceil(slots / perRow);
        const bottomWidth = Math.min(slots, perRow) * (width + gap) - gap;
        const upperWidth = Math.min(Math.max(0, slots - perRow), perRow) * (width + gap) - gap;
        const rowRoom =
            upperWidth > widthBesideRiver
                ? Math.min(availableHeight, roomUnderRiver)
                : availableHeight;
        const bottomRoom = bottomWidth > widthBesideRiver ? roomUnderRiver : availableHeight;
        const height = Math.min(targetHeight, bottomRoom, (rowRoom - (rows - 1) * baseGap) / rows);
        if (height >= minHeight - 0.01 && height * width >= best.height * best.width) {
            const rowGap =
                rows === 1 ? spread : Math.min(spread, (rowRoom - rows * height) / (rows - 1));
            best = {
                gap,
                height,
                rowGap,
                width,
            };
        }
    }
    const { width, height } = best;
    return [
        ["call-w", width],
        ["call-h", height],
        ["call-gap", best.gap],
        ["call-row-gap", best.rowGap],
        ["call-text", actionText(height, width)],
    ];
}

const DECISION_LENGTH = /^call-/u;

function isDecisionLength(name: string): boolean {
    return DECISION_LENGTH.test(name);
}

export {
    ACTIONS_GAP,
    DECISION_BY_RIVER,
    DECISION_FLOOR,
    DECISION_GAP_SHARE,
    PHONE_DECISION_GAP,
    actionText,
    atDecisionScale,
    bandHoldsPrompt,
    desktopActions,
    fitCallButtons,
    isDecisionLength,
    phoneActions,
    phoneBandHoldsPrompt,
    phoneCallsEnd,
    phoneDecisionHeight,
    phonePromptHeight,
    phoneTimer,
    tallestCallButton,
};
