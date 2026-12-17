import {
    LYING_Y_SHARE,
    STACKED_DEPTH,
    TILE_ASPECT,
    TILE_EDGE_SHARE,
    TOP_HAND_EDGE_SHARE,
    type TierChrome,
} from "./board-constants";
import {
    type BoardRect,
    type BoardShell,
    type DesktopArrangement,
    type ReplayForm,
    type ShellRoom,
    type SwitchesForm,
} from "./board-geometry-frame";
import { sideLane } from "./board-geometry-table";

/** The play switches' strip: four square chips and the names' button. */
const SWITCH_CHIPS = 5;

/** The play switches where they show their whole names, with no names' button. */
const LABELLED_SWITCHES = 4;

/** The furiten mark's reserve, its gap to what it stands past and its height (px). */
const FURITEN_RESERVE = 88;
const FURITEN_GAP = 8;
const FURITEN_H = 18;

/** A row of controls this many and this large, this far apart. */
function rowWidth(count: number, size: number, gap: number): number {
    return count * size + (count - 1) * gap;
}

/**
 * The stickers' button's place, where the board has one: the cog's square at its top left corner, and the room over it
 * up to the board's top, which its picker's popup may take; it reserves no room, standing over whatever lies there (px).
 */
function stickersLengths(
    { at, frame }: ShellRoom,
    { left, top }: Readonly<Record<"left" | "top", number>>,
): [string, number][] {
    return frame.slots.stickers === true
        ? [
              ["stickers-left", left],
              ["stickers-room", top + at("table-top")],
              ["stickers-top", top],
          ]
        : [];
}

/**
 * Where a desktop's counters stand: in the left bar; over the left strip's lane with the side strips' lines starting
 * below them; shrunk below their least where neither holds their one row; or, on a barless board, in the table's top-left corner
 * over the lane and the top line's far end, the side strips' lines starting below them and the cog.
 */
type CountersPlace = "bar" | "lane" | "shrunk" | "corner";

/** The px the left bar takes to hold the counters' one row at their least indicator, their gaps counted. */
function countersBar(rw: number): number {
    return BAR_GAP + countersAt(leastDora(rw)).width + FIELD_STRIP_GAP;
}

/** Whether the counters' one row at their least indicator stands where `place` puts it. */
function countersHold({
    colLeft,
    place,
    rw,
}: {
    readonly colLeft: number;
    readonly place: CountersPlace;
    readonly rw: number;
}): boolean {
    const row = countersAt(leastDora(rw)).width;
    const holds: Readonly<Record<CountersPlace, boolean>> = {
        bar: row <= fieldRight(colLeft) - BAR_GAP,
        corner: true,
        lane: row <= laneEdge(colLeft, rw) - BAR_GAP,
        shrunk: false,
    };
    return holds[place];
}

/** A desktop's least dora indicator (px). */
function leastDora(rw: number): number {
    return Math.ceil(DORA_BY_RIVER_LEAST * rw);
}

/**
 * Where a desktop's counters end over the left strip's lane: `COUNTERS_AIR_BY_RIVER` of a river tile short of the
 * lane's inner edge, so the card never reads as one of the top strip's melds (px).
 */
function laneEdge(colLeft: number, rw: number): number {
    return colLeft + sideLane(rw) - COUNTERS_AIR_BY_RIVER * rw;
}

/** A phone's left bar's fields keep this far off what they stand past (px). */
const FIELD_GAP = 6;

/** A phone's play switches stand in rows of this many chips, a block short enough to leave the notices their field. */
const PHONE_SWITCH_COLUMNS = 2;

/** The play switches' block's columns, widest first: two rows of three where the room holds them, else three of two. */
const SWITCH_BLOCK_COLUMNS = [3, PHONE_SWITCH_COLUMNS] as const;

/** The rows of a phone's short block: its two columns without the locked sorting, the names' button in the last cell. */
const SHORT_BLOCK_ROWS = Math.ceil((SWITCH_CHIPS - 1) / PHONE_SWITCH_COLUMNS);

/** The rows of the play switches in so many columns, the names' button across what the last row leaves. */
function switchRows(columns: number): number {
    return Math.ceil(SWITCH_CHIPS / columns);
}

/** The form of the play switches standing in so many columns. */
function switchesForm(columns: number): SwitchesForm {
    if (columns === 1) {
        return "letters";
    }
    return columns === PHONE_SWITCH_COLUMNS ? "block" : "wide-block";
}

/** The most columns of the play switches' block a room `width` wide holds; null where it holds none (px). */
function switchBlockColumns(width: number, switchH: number): number | null {
    return SWITCH_BLOCK_COLUMNS.find((columns) => columns * switchH <= width) ?? null;
}

/**
 * A bar's contents keep this far off its edges and each other; the counters and the field under them this far off the
 * left strip, never narrower than the counters' least row there (px).
 */
const BAR_GAP = 6;
const FIELD_STRIP_GAP = 12;
const FIELD_LEAST = 84;

/** Where a desktop's counters and the field under them end, off the left strip at the table's edge `colLeft` (px). */
function fieldRight(colLeft: number): number {
    return Math.max(colLeft - FIELD_STRIP_GAP, Math.min(colLeft - BAR_GAP, BAR_GAP + FIELD_LEAST));
}

/** The furiten mark's height in its text's ems, and its text's least size (px); `.board-furiten` mirrors both. */
const FURITEN_EMS = 1.5;
const FURITEN_TEXT_MIN = 12;

/** What a family places in its controls' slots: their areas, the lengths their contents read, the switches' form. */
interface ControlSlots {
    readonly sideNameRail: BoardRect | null;
    readonly areas: Readonly<
        Record<"actions" | "corner" | "field" | "furiten" | "switches", BoardRect>
    >;
    readonly lengths: readonly [string, number][];
    readonly switches: SwitchesForm;
    readonly replay: ReplayForm;
}

/** The furiten mark's height at a tier's text (px). */
function furitenHeight({ text }: TierChrome): number {
    return FURITEN_EMS * Math.max(FURITEN_TEXT_MIN, text);
}

/**
 * A tier's named play switch is as wide as its label at this share of its switch's text, its width in the label's ems
 * fixed by that pair; a label shows only at `SWITCH_NAME_FLOOR` (px) and `SWITCH_NAME_LEAST_SHARE` of the board's text
 * or larger, and the bars are held wide enough for it where the own tile keeps its share.
 */
const SWITCH_NAME_SHARE = 0.64;
const SWITCH_NAME_FLOOR = 14;
const SWITCH_NAME_LEAST_SHARE = 0.75;

/** A notice's text is this share of the board's, never under this size (px); a phone's field is at least this many ems wide. */
const NOTICE_TEXT_SHARE = 0.92;
const NOTICE_TEXT_MIN = 11;
const NOTICE_FIELD_EMS = 7.5;

/**
 * The least bar the table column leaves a tier that names its switches: their width at the least label `namedSwitches`
 * shows and a bar's gaps, to a whole pixel; 0 off a tier that names none (px).
 */
function namedSwitchesBar({ switchLabelW, switchText, text }: TierChrome): number {
    if (switchLabelW <= 0) {
        return 0;
    }
    const label = Math.max(SWITCH_NAME_FLOOR, SWITCH_NAME_LEAST_SHARE * text);
    return Math.ceil((switchLabelW * label) / (SWITCH_NAME_SHARE * switchText)) + 2 * BAR_GAP;
}

/**
 * The play switches named where the bar holds one: the label at the board's text (the plates'), smaller to fit the bar,
 * never under `SWITCH_NAME_FLOOR` nor `SWITCH_NAME_LEAST_SHARE` of that text, so a larger board never names them
 * smaller; null where the tier shows letters or the bar holds no label that large.
 */
function namedSwitches(
    tier: TierChrome,
    barWidth: number,
): Readonly<Record<"text" | "width", number>> | null {
    if (tier.switchLabelW <= 0) {
        return null;
    }
    const ems = tier.switchLabelW / (SWITCH_NAME_SHARE * tier.switchText);
    const text = Math.min(tier.text, barWidth / ems);
    const least = Math.max(SWITCH_NAME_FLOOR, SWITCH_NAME_LEAST_SHARE * tier.text);
    return text >= least ? { text, width: text * ems } : null;
}

/** A notice's text: the board's share, small enough that the field is `ems` wide, never under the floor. */
function noticeText(text: number, fieldWidth: number, ems = NOTICE_FIELD_EMS): number {
    return Math.max(NOTICE_TEXT_MIN, Math.min(NOTICE_TEXT_SHARE * text, fieldWidth / ems));
}

/**
 * A plate keeps this far off the centre, a river's reserve and a side strip's lane (px).
 */
const PLATE_GAP = 6;

/** A plate's box is at least the control floor tall so a replay's plate is a whole target (px). */
const PLATE_TAP_FLOOR = 40;

/** A plate's box: its pill, at least `PLATE_TAP_FLOOR` tall. */
function plateBoxHeight({ pillH }: Pick<TierChrome, "pillH">): number {
    return Math.max(pillH, PLATE_TAP_FLOOR);
}

/**
 * A desktop's dora tile is this share of the river tile where its place holds it, never under the least; the counters
 * hold five indicators edge to edge in one row.
 */
const DORA_BY_RIVER_WANTED = 0.8;
const DORA_BY_RIVER_LEAST = 0.6;
const DORA_SLOTS = 5;

/** The air a desktop's counters keep off the top strip's line over the left strip's lane, in river tiles. */
const COUNTERS_AIR_BY_RIVER = 0.8;

/** The counters' padding, in dora tiles. */
const COUNTERS_PAD_BY_DORA = 0.2;

/** The counters at a dora tile: the indicators' rows on a padded card (px). */
interface Counters {
    readonly dora: number;
    readonly height: number;
    readonly pad: number;
    readonly width: number;
}

/** The counters at a dora tile, their one row's edge inside the padding (px). */
function countersAt(dora: number): Counters {
    const pad = COUNTERS_PAD_BY_DORA * dora;
    return {
        dora,
        height: 2 * pad + dora * TILE_ASPECT * LYING_Y_SHARE + TILE_EDGE_SHARE * dora,
        pad,
        width: 2 * pad + DORA_SLOTS * dora,
    };
}

/** The largest whole indicator, at most `wanted`, whose counters stand `room` wide (px). */
function doraFitting({ room, wanted }: Readonly<Record<"room" | "wanted", number>>): number {
    return Math.min(wanted, Math.floor(room / (DORA_SLOTS + 2 * COUNTERS_PAD_BY_DORA)));
}

/** The counters' lengths the stylesheet draws them with, their box's top left corner at `left` and `top` (px). */
function countersLengths(
    counters: Counters,
    { left, top }: Readonly<Record<"left" | "top", number>>,
): [string, number][] {
    return [
        ["counters-h", counters.height],
        ["counters-top", top],
        ["counters-w", counters.width],
        ["counters-x", left],
        ["dora-pad", counters.pad],
        ["dora-w", counters.dora],
    ];
}

/** The counters' lengths, the field's top under them and the floor the side strips' lines start at (px). */
interface DesktopCounters {
    readonly counters: readonly [string, number][];
    readonly fieldTop: number;
    readonly linesFloor: number;
    readonly right: number;
}

/**
 * A desktop's counters at the table's top-left corner, level with the top hand's top (px). Over the left strip's lane
 * (`place`) they end a plate's gap short of the lane's inner edge, beside the top strip's line, in one row of five
 * indicators `DORA_BY_RIVER_WANTED` of a river tile, smaller to fit the room from the bar's edge, never under
 * `DORA_BY_RIVER_LEAST`, the side strips' lines starting under them (`linesFloor`); in the bar they end at its edge by
 * the left strip. Shrunk, where neither holds the row at the least (`linesStart` where the side lines start), they keep
 * one row over the lane above that start where it holds the least, else in the bar at whatever indicator it holds.
 */
function desktopCounters({
    cog = 0,
    colLeft,
    linesStart = 0,
    place,
    rw,
}: {
    readonly cog?: number;
    readonly colLeft: number;
    readonly linesStart?: number;
    readonly place: CountersPlace;
    readonly rw: number;
}): DesktopCounters {
    const least = leastDora(rw);
    const wanted = Math.max(least, Math.floor(DORA_BY_RIVER_WANTED * rw));
    if (place === "corner") {
        const counters = countersAt(wanted);
        return {
            counters: countersLengths(counters, { left: colLeft + BAR_GAP, top: 0 }),
            fieldTop: counters.height + BAR_GAP,
            linesFloor: Math.max(counters.height, BAR_GAP + cog) + PLATE_GAP,
            right: colLeft + BAR_GAP + counters.width,
        };
    }
    const barEdge = fieldRight(colLeft);
    const overLane = laneEdge(colLeft, rw);
    const edgesByPlace: Readonly<Record<Exclude<CountersPlace, "corner">, readonly number[]>> = {
        bar: [barEdge],
        lane: [overLane],
        shrunk: [barEdge, overLane],
    };
    const places = edgesByPlace[place].map((edge) => ({
        counters: countersAt(doraFitting({ room: edge - BAR_GAP, wanted })),
        edge,
    }));
    const { counters, edge } =
        places.find(
            (candidate) =>
                candidate.counters.dora >= least &&
                (place !== "shrunk" ||
                    candidate.edge <= barEdge ||
                    candidate.counters.height + PLATE_GAP <= linesStart),
        ) ?? places[0];
    const left = Math.max(BAR_GAP, edge - counters.width);
    return {
        counters: countersLengths(counters, { left, top: 0 }),
        fieldTop: counters.height + BAR_GAP,
        linesFloor: place === "lane" ? counters.height + PLATE_GAP : 0,
        right: left + counters.width,
    };
}

/**
 * Where a desktop's counters stand, from its arrangement and lengths: at the corner on a barless board, whichever its
 * arrangement; else over the lane where the side strips' lines start below them, else in the bar where it holds their
 * one row, else shrunk.
 */
function desktopCountersPlace({ at }: ShellRoom, arrangement: DesktopArrangement): CountersPlace {
    const rw = at("rw");
    const colLeft = at("col-left");
    if (arrangement !== "bars") {
        return "corner";
    }
    if (
        countersHold({ colLeft, place: "lane", rw }) &&
        at("lines-start") >= desktopCounters({ colLeft, place: "lane", rw }).linesFloor - 0.001
    ) {
        return "lane";
    }
    return countersHold({ colLeft, place: "bar", rw }) ? "bar" : "shrunk";
}

/** Where a plate's box would stand with its pill's foot level with the own tiles', within the table (px). */
function rowFootPlateTop({ at, frame, tier }: ShellRoom): number {
    return plateTopAtRowFoot({
        handTop: at("hand-top"),
        height: frame.box.height,
        oh: at("oh"),
        tier,
    });
}

function plateTopAtRowFoot({
    handTop,
    height,
    oh,
    tier,
}: Readonly<Record<"handTop" | "height" | "oh", number>> & { readonly tier: TierChrome }): number {
    const pad = (plateBoxHeight(tier) - tier.pillH) / 2;
    return Math.min(handTop + oh - tier.pillH - pad, height - plateBoxHeight(tier));
}

/**
 * The play switches in a barless desktop's room `width` wide (the left lane's within its gaps, or the pocket's): the
 * widest block it holds, else the letters' column.
 */
function barlessSwitches(
    tier: TierChrome,
    width: number,
): Readonly<{ form: SwitchesForm; height: number; width: number }> {
    const columns = switchBlockColumns(width, tier.switchH) ?? 1;
    return {
        form: switchesForm(columns),
        height: switchRows(columns) * tier.switchH,
        width: columns * tier.switchH,
    };
}

/** The left lane's room for a barless desktop's play switches: the lane within a bar's gap on each side (px). */
function laneSwitchesRoom(rw: number): number {
    return sideLane(rw) - 2 * BAR_GAP;
}

/**
 * A pocket desktop's free upper-left pocket: past the left strip's lane, short of the top river's run-on third row and
 * the centre, below the top strip's painted foot (its edge included) and above the left river, a plate's gap off each
 * (px).
 */
function pocketRect(at: (name: string) => number): BoardRect {
    const rw = at("rw");
    return {
        bottom: at("cy") - at("h") - PLATE_GAP,
        left: at("col-left") + sideLane(rw) + PLATE_GAP,
        right: Math.min(at("reach-top-left"), at("cx") - at("hx")) - PLATE_GAP,
        top: at("m") + (STACKED_DEPTH * LYING_Y_SHARE + TILE_EDGE_SHARE) * rw + PLATE_GAP,
    };
}

/**
 * Whether a pocket holds its stack: the play switches as wide as it lets them (`barlessSwitches`) within its width, and
 * they, the furiten mark and its gaps short of its height, so the field above them keeps some.
 */
function pocketHolds(tier: TierChrome, pocket: BoardRect): boolean {
    const width = pocket.right - pocket.left;
    const switches = barlessSwitches(tier, width);
    return (
        switches.width <= width &&
        switches.height + 2 * FURITEN_GAP + furitenHeight(tier) < pocket.bottom - pocket.top
    );
}

/**
 * Where a barless desktop's left lane foot starts: the play switches ending a gap over the own row's plate foot, the
 * furiten mark over them; the side strips' lines end above it (px).
 */
function laneFootTop({
    handTop,
    height,
    oh,
    rw,
    tier,
}: Readonly<Record<"handTop" | "height" | "oh" | "rw", number>> & {
    readonly tier: TierChrome;
}): number {
    const switchesFoot = plateTopAtRowFoot({ handTop, height, oh, tier }) - BAR_GAP;
    return (
        switchesFoot -
        barlessSwitches(tier, laneSwitchesRoom(rw)).height -
        FURITEN_GAP -
        furitenHeight(tier) -
        FURITEN_GAP
    );
}

const PHONE_PLATE_TEXT = 10;
const PLATE_EMS = 8;
/** A phone's plate is an em longer, the room its pill's wider padding takes. */
const PHONE_PLATE_EMS = 9;
const HAND_PLATE_AIR = 0.2;

/** A plate's pill's height, its foot under its box's top, and how far over its hand that box starts (px). */
function plateHeights({
    frame,
    tier,
}: Pick<ShellRoom, "frame" | "tier">): Readonly<
    Record<"clearance" | "pillFoot" | "pillHeight", number>
> {
    const pillHeight = frame.family === "phone" ? tier.pillH * 0.7 * 0.7 : tier.pillH;
    const pillFoot = (plateBoxHeight(tier) + pillHeight) / 2;
    return { clearance: Math.ceil(pillFoot + PLATE_GAP), pillFoot, pillHeight };
}

/** The right plate's box's edge toward the centre (px). */
function sidePlateReach({ at, frame, tier }: ShellRoom): number {
    return at("col-right") - STACKED_DEPTH * at("rw") - plateHeights({ frame, tier }).clearance;
}

/**
 * Every seat's plate stands by its own hand: a side seat's a plate's gap along from the hand's start and a gap short
 * of its lane's inner edge, where a stacked added kan reaches, the own one centred on the hand's first tile, moved off it
 * only as far as clears the left strip's reach, the top one ending in line with the right one's outer edge; both with
 * more air under them.
 * An opponent's plate is the own one turned with its seat, from the inner corner where its hand starts
 * (`plate-<seat>-x/y`); `plate-<seat>-along` and `plate-<seat>-rise` place it in that turned frame, the left one further
 * along where the top strip's corner would cover it, the right one where the own row would.
 */
function handPlateLengths(
    { at, frame, tier }: ShellRoom,
    { areas, lengths }: BoardShell,
): [string, number][] {
    const { hand, "strip-left": left, "strip-right": right, "strip-top": top } = areas;
    const phone = frame.family === "phone";
    const text = phone ? PHONE_PLATE_TEXT : tier.text;
    const wanted = (phone ? PHONE_PLATE_EMS : PLATE_EMS) * text;
    const { clearance, pillFoot, pillHeight } = plateHeights({ frame, tier });

    const air = Math.max(PLATE_GAP, Math.round(HAND_PLATE_AIR * at("rw")));
    const ownRowTop = Math.floor(hand.top - at("own-meld-rise"));
    const ownStart = lengths.find(([name]) => name === "own-start")?.[1] ?? hand.left;
    const ownX = Math.max(ownStart + (at("ow") - wanted) / 2, left.right + PLATE_GAP);
    const ownY = ownRowTop - clearance - air;
    const sideDepth = STACKED_DEPTH * at("rw");
    const topFoot = (TILE_ASPECT + TOP_HAND_EDGE_SHARE) * at("rw");
    const topStart = at("cx") + at("hx") + PLATE_GAP;
    const topEnd = right.right - sideDepth - (clearance - pillFoot);
    const topWidth = Math.min(wanted, topEnd - topStart);
    const leftReach = left.left + sideDepth + clearance;
    const leftAlong =
        leftReach > top.left ? Math.max(PLATE_GAP, top.bottom + PLATE_GAP - left.top) : PLATE_GAP;
    const rightReach = sidePlateReach({ at, frame, tier });
    const rightAlong =
        rightReach < hand.right
            ? Math.max(PLATE_GAP, right.bottom + PLATE_GAP - ownRowTop)
            : PLATE_GAP;

    const positions = {
        bottom: [ownX, ownY, wanted],
        left: [left.left + sideDepth, left.top, wanted],
        right: [right.right - sideDepth, right.bottom, wanted],
        top: [top.right, top.top + topFoot, topWidth],
    } as const;
    const places: [string, number][] = Object.entries(positions).flatMap(
        ([seat, [leftEdge, topEdge, width]]) => [
            [`plate-${seat}-x`, leftEdge],
            [`plate-${seat}-y`, topEdge],
            [`plate-${seat}-w`, width],
        ],
    );
    return [
        ...places,
        ["plate-left-along", leftAlong],
        ["plate-right-along", rightAlong],
        ["plate-top-along", top.right - topEnd],
        ["plate-left-rise", clearance],
        ["plate-right-rise", clearance],
        ["plate-top-rise", clearance + air],
        ["plate-text", text],
        ["plate-pill-h", pillHeight],
    ];
}

export {
    BAR_GAP,
    FIELD_GAP,
    FIELD_STRIP_GAP,
    FURITEN_GAP,
    FURITEN_H,
    FURITEN_RESERVE,
    LABELLED_SWITCHES,
    NOTICE_FIELD_EMS,
    NOTICE_TEXT_MIN,
    NOTICE_TEXT_SHARE,
    PHONE_SWITCH_COLUMNS,
    SHORT_BLOCK_ROWS,
    PLATE_GAP,
    SWITCH_CHIPS,
    barlessSwitches,
    countersAt,
    countersBar,
    countersHold,
    countersLengths,
    desktopCounters,
    desktopCountersPlace,
    doraFitting,
    fieldRight,
    furitenHeight,
    handPlateLengths,
    laneFootTop,
    laneSwitchesRoom,
    namedSwitches,
    namedSwitchesBar,
    switchBlockColumns,
    switchRows,
    switchesForm,
    noticeText,
    plateBoxHeight,
    pocketHolds,
    pocketRect,
    rowFootPlateTop,
    rowWidth,
    sidePlateReach,
    stickersLengths,
};
export type { ControlSlots, Counters, CountersPlace };
