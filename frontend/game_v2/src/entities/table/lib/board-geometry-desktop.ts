import { RIVER_ROW_SIZE } from "@/entities/tile";

import {
    BAR_MIN,
    DESKTOP_CENTRE_TILES,
    FACE_FLOOR,
    FULL_HAND,
    LATEST_DISCARD_GAP,
    MENU_MAX,
    OWN_BY_RIVER_LEAST,
    OWN_BY_RIVER_OFF_PHONE,
    OWN_BY_RIVER_WANTED,
    OWN_MELD_SCALE,
    TILE_ASPECT,
    TILE_EDGE_SHARE,
    TOP_HAND_AIR,
    TOP_HAND_BACK_EDGE_SHARE,
    TOP_HAND_GAP,
    type TierChrome,
} from "./board-constants";
import {
    type CountersPlace,
    countersBar,
    countersHold,
    desktopCounters,
    laneFootTop,
    namedSwitchesBar,
    plateBoxHeight,
    pocketHolds,
    pocketRect,
} from "./board-geometry-controls";
import {
    ACTIONS_GAP,
    DECISION_BY_RIVER,
    DECISION_FLOOR,
    DECISION_GAP_SHARE,
    actionText,
    atDecisionScale,
} from "./board-geometry-decisions";
import {
    type BoardEdges,
    type BoardFrame,
    type BoardInput,
    type BoardLengths,
    DESKTOP_STACK_TILES,
    type DesktopArrangement,
    type LaidBoard,
    PANEL_GAP,
    boardFrame,
    chromeGrowth,
    chromeLengths,
    cornerLengths,
    frameAtHeight,
    grownChrome,
    menuSize,
    panelLengths,
} from "./board-geometry-frame";
import { REPLAY_CONTROL_FLOOR, replayRowSide } from "./board-geometry-replay";
import {
    STRIP_ROOM_GAP,
    coreLengths,
    desktopRiverGap,
    latestDropGap,
    ownRow,
    rightRiverLift,
    riverRows,
    sideLane,
    sideRiverReach,
    sideStripReach,
} from "./board-geometry-table";

/**
 * A desktop's table, centred: the own row of a full hand at the own tile between the side strips' lanes, never narrower
 * than `narrowestColumn`: its edges (px).
 */
function desktopTable({
    gap,
    ow,
    rw,
    width,
}: Readonly<Record<"gap" | "ow" | "rw" | "width", number>>): Readonly<
    Record<"left" | "right", number>
> {
    const across = Math.max(narrowestColumn(rw, gap), FULL_HAND * ow + 2 * sideLane(rw));
    const left = (width - across) / 2;
    return { left, right: left + across };
}

/**
 * A desktop's own tile at a river tile: as large as a full hand between the side strips' lanes holds within the width
 * the bars leave (`bar` each), at most `OWN_BY_RIVER_OFF_PHONE` river tiles (px).
 */
function desktopOwnTile({
    bar,
    rw,
    width,
}: Readonly<Record<"bar" | "rw" | "width", number>>): number {
    const room = width - 2 * bar - 2 * sideLane(rw);
    return Math.min(Math.floor(OWN_BY_RIVER_OFF_PHONE * rw), Math.floor(room / FULL_HAND));
}

/**
 * The narrowest desktop table: the core across (the side rivers' four rows and their latest discards' gaps) and
 * a side lane and a strip's room gap on each side (px).
 */
function narrowestColumn(rw: number, gap: number): number {
    return RIVER_ROW_SIZE * rw + 2 * (sideRiverReach(rw, gap) + sideLane(rw) + STRIP_ROOM_GAP);
}

/** A desktop's panel's free box: the table column less a panel's gap, so the bars' notices and controls stay usable. */
function desktopPanel(
    width: number,
    column: Readonly<Record<"left" | "right", number>>,
): BoardEdges {
    return {
        bottom: PANEL_GAP,
        left: column.left + PANEL_GAP,
        right: width - column.right + PANEL_GAP,
        top: PANEL_GAP,
    };
}

/**
 * A desktop's root sizes and the lengths the stylesheet reads with them, in px, at the largest river tile that fits,
 * with the arrangement they were laid in.
 */
function desktopLengths(frame: BoardFrame): LaidBoard {
    let rw = Math.max(1, Math.floor(frame.box.height / DESKTOP_STACK_TILES));
    let layout = desktopLayout(frame, rw);
    while (rw > 1 && !fitsDesktop(layout)) {
        rw -= 1;
        layout = desktopLayout(frame, rw);
    }
    const table = widthBoundTable(frame, rw);
    if (table === null) {
        return { arrangement: layout.arrangement, lengths: layout.lengths };
    }
    const relaid = desktopLayout(table, rw, fitsDrawnOwnRow);
    return {
        arrangement: relaid.arrangement,
        lengths: {
            ...relaid.lengths,
            "table-below": Math.ceil((frame.box.height - table.box.height) / 2),
            "table-h": table.box.height,
            "table-top": Math.floor((frame.box.height - table.box.height) / 2),
        },
    };
}

function fitsDesktop({ tall, wide }: DesktopLayout): boolean {
    return tall && wide;
}

function fitsDrawnOwnRow({ stacked, wide }: DesktopLayout): boolean {
    return stacked && wide;
}

/**
 * A width-bound desktop's table, in the arrangement its full height lays at `rw`: as short as keeps its stack drawn, its
 * own row wide and, where the full height's controls all stand, the arrangement's controls too, plus the top hand's
 * air; null where the next river tile is not bound by the width alone or the table takes the whole height.
 */
function widthBoundTable(frame: BoardFrame, rw: number): BoardFrame | null {
    const next = desktopLayout(frame, rw + 1);
    if (!next.tall || next.wide) {
        return null;
    }
    const full = desktopLayout(frame, rw);
    const pinned = { ...frame, arrangement: full.arrangement };
    const fullHeldControls = full.misfits.length === 0;
    const height =
        leastHeight(pinned, (table) => {
            const layout = desktopLayout(table, rw, fitsDrawnOwnRow);
            return fitsDrawnOwnRow(layout) && (layout.misfits.length === 0 || !fullHeldControls);
        }) + Math.round(TOP_HAND_AIR * rw);
    return height < frame.box.height ? frameAtHeight(pinned, height) : null;
}

function leastHeight(frame: BoardFrame, holds: (table: BoardFrame) => boolean): number {
    let short = 0;
    let tall = Math.ceil(frame.box.height);
    while (tall - short > 1) {
        const middle = Math.floor((short + tall) / 2);
        if (holds(frameAtHeight(frame, middle))) {
            tall = middle;
        } else {
            short = middle;
        }
    }
    return tall;
}

/**
 * Why a desktop plan's controls do not stand where it puts them: a barless replay's band holds no replay row; the side
 * strips' lines cannot start below the counters; the counters' one row does not hold at their place; the side lines do
 * not fit between their start and end; or the pocket (`pocketRect`) does not hold the play switches, the furiten mark
 * and a field above them.
 */
type DesktopMisfit =
    | "replay-row"
    | "lines-under-counters"
    | "counters-row"
    | "lines-fit"
    | "pocket-stack";

interface DesktopLayout {
    readonly lengths: BoardLengths;
    readonly stacked: boolean;
    readonly tall: boolean;
    readonly wide: boolean;
    /** Why its controls do not stand where its plan puts them; none where they all do. */
    readonly misfits: readonly DesktopMisfit[];
    readonly arrangement: DesktopArrangement;
}

/** A desktop's bar, where its counters stand at it and its arrangement: the table's sizes solved for them. */
interface DesktopPlan {
    readonly bar: number;
    readonly counters: CountersPlace;
    readonly arrangement: DesktopArrangement;
}

/**
 * The plans a desktop tries, best first, each with the share of the river tile its own tile asks (the wanted share,
 * then the least): barred at each share, the play switches named, then lettered at the least bar, the counters' one row
 * over the lane, then in a bar widened to hold it; then barless, at the corner at both shares before the pocket at
 * both. Only `arrangement`'s plans where it is given.
 */
function desktopPlans(
    tier: TierChrome,
    rw: number,
    arrangement?: DesktopArrangement,
): readonly (DesktopPlan & { readonly share: number })[] {
    const named = Math.max(BAR_MIN, namedSwitchesBar(tier));
    const countersRoom = countersBar(rw);
    const bars = named > BAR_MIN ? [named, BAR_MIN] : [BAR_MIN];
    const shares = [OWN_BY_RIVER_WANTED, OWN_BY_RIVER_LEAST];
    const barred = shares.flatMap((share) =>
        bars.flatMap((bar) => [
            { arrangement: "bars" as const, bar, counters: "lane" as const, share },
            {
                arrangement: "bars" as const,
                bar: Math.max(bar, countersRoom),
                counters: "bar" as const,
                share,
            },
        ]),
    );
    const barless = (["corner", "pocket"] as const).flatMap((barlessArrangement) =>
        shares.map((share) => ({
            arrangement: barlessArrangement,
            bar: 0,
            counters: "corner" as const,
            share,
        })),
    );
    const plans = [...barred, ...barless];
    return arrangement === undefined
        ? plans
        : plans.filter((plan) => plan.arrangement === arrangement);
}

/**
 * A desktop's layout at `rw`: the first of its plans (`desktopPlans`) whose own tile holds its share, whose controls
 * stand (no misfit) and which `fits`; else the bars with the counters shrunk.
 */
function desktopLayout(
    frame: BoardFrame,
    rw: number,
    fits: (layout: DesktopLayout) => boolean = fitsDesktop,
): DesktopLayout {
    const tier = grownChrome(frame.tier, chromeGrowth(frame.chrome, rw));
    const plans = desktopPlans(tier, rw, frame.arrangement).filter(
        (plan) => desktopOwnTile({ bar: plan.bar, rw, width: frame.box.width }) >= plan.share * rw,
    );
    for (const plan of plans) {
        const layout = desktopAt(frame, rw, plan);
        if (layout.ownShare >= plan.share && layout.misfits.length === 0 && fits(layout)) {
            return layout;
        }
    }
    return desktopAt(frame, rw, { arrangement: "bars", bar: BAR_MIN, counters: "shrunk" });
}

/** Each plan a desktop tries at a river tile, whatever its own tile's share, with why its controls misfit there. */
function desktopPlanMisfits(
    input: BoardInput,
    rw: number,
): readonly { readonly plan: DesktopPlan; readonly misfits: readonly DesktopMisfit[] }[] {
    const frame = boardFrame(input);
    const tier = grownChrome(frame.tier, chromeGrowth(frame.chrome, rw));
    return desktopPlans(tier, rw).map((plan) => ({
        misfits: desktopAt(frame, rw, plan).misfits,
        plan,
    }));
}

/**
 * Where the side strips' lines start: centred on the core within the table's height, or below the counters where they
 * stand over the left strip's lane (`countersFoot`), never past the table's foot (px).
 */
function sideLinesStart({
    countersFoot,
    cy,
    height,
    reach,
}: Readonly<Record<"countersFoot" | "cy" | "height" | "reach", number>>): number {
    const centred = Math.max(0, Math.min(cy - reach / 2, height - reach));
    return Math.min(Math.max(centred, countersFoot), height - reach);
}

/** A desktop's layout at a river tile and a plan, with its own tile's share of the river tile. */
function desktopAt(
    frame: BoardFrame,
    rw: number,
    plan: DesktopPlan,
): DesktopLayout & { readonly ownShare: number } {
    const { box, chrome, tier: tierAtRecord } = frame;
    const { width, height } = box;
    const growth = chromeGrowth(chrome, rw);
    const tier = grownChrome(tierAtRecord, growth);
    const { controlH } = tier;
    const rh = rw * TILE_ASPECT;
    const edge = Math.round(TILE_EDGE_SHARE * rw);
    const gap = desktopRiverGap(rw);
    const lane = sideLane(rw);
    const fitted = desktopOwnTile({ bar: plan.bar, rw, width });
    const column = desktopTable({ gap, ow: fitted, rw, width });
    const rowRoom = column.right - column.left - 2 * lane;
    const wholeOwn = Math.floor(OWN_BY_RIVER_OFF_PHONE * rw);
    const ow = Math.max(fitted, Math.min(wholeOwn, Math.floor(rowRoom / FULL_HAND)));
    const reserved = ownRow({
        height,
        margin: 0,
        ow: wholeOwn,
        ownMeldTile: desktopOwnMeldTile(rw, wholeOwn),
    });
    const { handTop, oh, ownMeldRise, ownMeldTile } = ownRow({
        height,
        margin: 0,
        ow,
        ownMeldTile: desktopOwnMeldTile(rw, ow),
    });
    const centreHeight = DESKTOP_CENTRE_TILES * rw;
    const centreWidth = RIVER_ROW_SIZE * rw;
    const drop = latestDropGap(rw);
    const decisionH = Math.max(DECISION_FLOOR, Math.floor(DECISION_BY_RIVER * rw));
    const topGap = gap + edge;
    const aboveCentre = drop + riverRows(rw, topGap);
    const core = aboveCentre + centreHeight + drop + riverRows(rw, gap);
    const coreRoomTop = rh + TOP_HAND_BACK_EDGE_SHARE * rw + TOP_HAND_GAP * rw;
    const slack = handTop - ownMeldRise - edge - coreRoomTop - core;
    const coreTop = coreRoomTop + (plan.counters === "corner" ? slack / 2 : slack);
    const cy = coreTop + aboveCentre + centreHeight / 2;
    const decisionTier = atDecisionScale(tier, decisionH);
    const reach = sideStripReach(rw);
    const place = plan.counters;
    const cog = menuSize(rw, MENU_MAX * growth);
    const { linesFloor } = desktopCounters({ cog, colLeft: column.left, place, rw });
    const laneFoot =
        plan.arrangement === "corner"
            ? laneFootTop({ handTop, height, oh, rw, tier }) - LINE_PLATE_GAP
            : height;
    const linesFoot = Math.min(laneFoot, height);
    const linesStart = sideLinesStart({ countersFoot: linesFloor, cy, height: linesFoot, reach });
    const ownPill = handTop + oh - tier.pillH;

    const lengths = Object.fromEntries([
        ...chromeLengths(decisionTier),
        ["action-text", actionText(decisionH, decisionTier.actionMinW)],
        ["badge-h", plateBoxHeight(tier)],
        ["decision-gap", DECISION_GAP_SHARE * decisionH],
        ["decision-h", decisionH],
        ...cornerLengths(rw, growth),
        ...panelLengths(desktopPanel(width, column)),
        ["col-left", column.left],
        ["col-right", column.right],
        ["control-h", controlH],
        ["core-top", coreTop],
        ["hand-top", handTop],
        ["lines-start", linesStart],
        ["m", 0],
        ["oh", oh],
        ["ow", ow],
        ["own-meld-rise", ownMeldRise],
        ["own-meld-tile", ownMeldTile],
        ["river-foot", coreTop + core + edge],
        ...coreLengths(
            { cx: width / 2, cy, height: centreHeight, rw, width: centreWidth },
            {
                drop,
                gap,
                latestGap: LATEST_DISCARD_GAP,
                rightLift: rightRiverLift(rw, gap),
                topGap,
            },
        ),
    ]);
    const linesEnd = plan.arrangement === "corner" ? laneFoot : ownPill - LINE_PLATE_GAP;
    const linesBelowCounters = place !== "corner" || linesStart >= linesFloor;
    const bandWidth = column.right - lane - ACTIONS_GAP - (width - centreWidth) / 2;
    const replayHeld =
        place !== "corner" ||
        frame.slots.band !== "replay" ||
        replayRowSide(bandWidth, tier.replayGap) >= REPLAY_CONTROL_FLOOR;
    const checks: readonly (readonly [DesktopMisfit, boolean])[] = [
        ["replay-row", replayHeld],
        ["lines-under-counters", linesBelowCounters],
        ["counters-row", countersHold({ colLeft: column.left, place, rw })],
        ["lines-fit", linesFloor === 0 || linesStart + reach <= linesEnd],
        [
            "pocket-stack",
            plan.arrangement !== "pocket" ||
                pocketHolds(
                    tier,
                    pocketRect((name) => lengths[name] ?? 0),
                ),
        ],
    ];
    return {
        arrangement: plan.arrangement,
        lengths,
        misfits: checks.filter(([, holds]) => !holds).map(([misfit]) => misfit),
        ownShare: fitted / rw,
        stacked: slack >= 0 && reach <= height,
        tall:
            reserved.handTop - reserved.ownMeldRise - edge - coreRoomTop - core >= 0 &&
            reach <= height,
        wide: fitted >= OWN_BY_RIVER_LEAST * rw && column.left >= Math.min(plan.bar, BAR_MIN),
    };
}

/** A desktop's own melds' largest tile: the river tile, never past the own tile's, never under the face floor. */
function desktopOwnMeldTile(rw: number, ow: number): number {
    return Math.max(FACE_FLOOR, Math.min(OWN_MELD_SCALE * rw, ow));
}

/** A side strip's line shifted under the counters ends this far over a pill's height above the own tiles' foot (px). */
const LINE_PLATE_GAP = 2;

export { desktopLengths, desktopPlanMisfits };
export type { DesktopMisfit };
