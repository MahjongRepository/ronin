import { STANDING_OVERHANG } from "@/entities/tile";

import { FULL_HAND, PAGE_GUTTER, SIDE_EDGE_SHARE } from "./board-constants";
import {
    BAR_GAP,
    type ControlSlots,
    FIELD_STRIP_GAP,
    FURITEN_GAP,
    NOTICE_TEXT_SHARE,
    PLATE_GAP,
    SWITCH_CHIPS,
    barlessSwitches,
    desktopCounters,
    desktopCountersPlace,
    fieldRight,
    furitenHeight,
    laneSwitchesRoom,
    leaveLengths,
    ownPlatePillTop,
    pocketRect,
    pocketSwitches,
    rowFootPlateTop,
    stickersLengths,
} from "./board-geometry-controls";
import { ACTIONS_GAP, desktopActions } from "./board-geometry-decisions";
import {
    type BoardRect,
    type BoardShell,
    type DesktopArrangement,
    PANEL_GAP,
    type ShellRoom,
    type SwitchesForm,
} from "./board-geometry-frame";
import {
    REPLAY_GROUP_GAPS,
    replayColumn,
    replayRow,
    wantedReplaySide,
} from "./board-geometry-replay";
import {
    STRIP_ROOM_GAP,
    fourMeldsLine,
    leftRiverReach,
    leftWrapReach,
    opponentStrips,
    ownRowSlot,
    sideLane,
    sideLineEnd,
    sideStripReach,
    topHandEnd,
} from "./board-geometry-table";

/** A desktop's stickers' button's top beside the own row: its foot level with the own standing tiles' drawn foot (px). */
function ownRowStickersTop({ at }: ShellRoom): number {
    return at("hand-top") + at("oh") + STANDING_OVERHANG * at("ow") - at("menu-size");
}

/**
 * How far over its slot a barless desktop's cog stands: centred between the window's top and the felt's where that
 * holds it with a gap over and under it, as the stickers' button is at the foot, else none (px).
 */
function barlessCogRise({ at }: ShellRoom): number {
    const cog = at("menu-size");
    const above = at("table-top");
    return above >= cog + 2 * BAR_GAP ? BAR_GAP + PAGE_GUTTER + (above + cog) / 2 : 0;
}

/**
 * A barless desktop's stickers' button's top: centred between the felt's foot and the window's where that holds it with
 * a gap over and under it, else beside the own row (px).
 */
function barlessStickersTop(room: ShellRoom): number {
    const { at, frame } = room;
    const cog = at("menu-size");
    const below = at("table-below");
    return below >= cog + 2 * BAR_GAP
        ? frame.box.height + PAGE_GUTTER + (below - cog) / 2
        : ownRowStickersTop(room);
}

/** The felt a desktop's side strip shows between two of its pieces, in river tiles, and at least (px). */
const SIDE_FELT_SHARE = 0.1;
const SIDE_FELT_LEAST = 4;

/**
 * A desktop's side strips' felt between their pieces, and how far past their lines their melds may lie for it: as far as
 * four melds at the river tile need, within the lanes, the left one's down to the table's foot and the right one's up to
 * its top, alike; none where a barless desktop's controls stand in the lanes (px).
 */
function desktopMeldRoom(
    { at, frame }: ShellRoom,
    arrangement: DesktopArrangement,
    { end, start }: Readonly<Record<"end" | "start", number>>,
): Readonly<Record<"meldsPast" | "sideFelt", number>> {
    const rw = at("rw");
    const sideFelt = Math.max(SIDE_FELT_LEAST, Math.round(SIDE_FELT_SHARE * rw));
    const wanted = fourMeldsLine(rw, sideFelt) - (end - start);
    const held = Math.min(start, frame.box.height - SIDE_EDGE_SHARE * rw - end);
    return {
        meldsPast: arrangement === "bars" ? Math.max(0, Math.min(wanted, held)) : 0,
        sideFelt,
    };
}

/** A desktop's notices' toasts stand this far under the left river's longest reach (px). */
const TOASTS_RIVER_GAP = 4;

/**
 * A desktop's side strips' lines, each as long as its reserved reach from where the layout starts them (`lines-start`):
 * centred on the core as far as the table's height allows, or under the counters and the round info where they stand
 * over the left strip's lane; the own row stands between their lanes, so nothing below the core stops them (px).
 */
function desktopSideLines({ at }: ShellRoom): Readonly<Record<"end" | "start", number>> {
    const start = at("lines-start");
    return { end: start + sideStripReach(at("rw")), start };
}

/** A desktop's notices stand as one-line toasts whose text is the board's share, never under this size (px). */
const TOAST_TEXT_MIN = 14;

/** The cog stands centred within this many river tiles off the table column, however wide the bar. */
const BAR_REACH_RIVER_TILES = 6;

/** Where a barless desktop's play switches, in the form they take, its furiten mark and its field stand. */
interface BarlessStack {
    readonly field: BoardRect;
    readonly form: SwitchesForm;
    readonly furiten: BoardRect;
    readonly switches: BoardRect;
}

/**
 * A pocket desktop's stack: the letters' column (`pocketSwitches`) at the pocket's left, its foot level with the notices'
 * over the own row, up to a gap under the left river's wrapped last row where the column reaches past that row's start,
 * else under the pocket; the furiten mark over the own plate beside the column's foot; the field the pocket
 * (`pocketRect`), for a replay's status.
 */
function pocketStack(room: ShellRoom): BarlessStack {
    const { at, tier } = room;
    const rw = at("rw");
    const pocket = pocketRect(at);
    const { left } = pocket;
    const right = left + tier.switchH;
    const foot = at("hand-top") - at("own-meld-rise") - ACTIONS_GAP;
    const ceiling =
        right > at("reach-left") - TOASTS_RIVER_GAP
            ? at("cy") + leftWrapReach(rw, at("latest-drop-gap")) + TOASTS_RIVER_GAP
            : pocket.bottom + PLATE_GAP;
    const column = pocketSwitches(tier, foot - ceiling);
    const furitenBottom = ownPlatePillTop(room) - FURITEN_GAP;
    return {
        field: pocket,
        form: column.form,
        furiten: {
            bottom: furitenBottom,
            left: right + PLATE_GAP,
            right: at("cx") - at("hx") - ACTIONS_GAP,
            top: furitenBottom - furitenHeight(tier),
        },
        switches: { bottom: foot, left, right, top: foot - column.height },
    };
}

/**
 * A barless desktop's stack: at the corner the left lane within its gaps, from the field under the counters
 * (`fieldTop`) to the switches' foot over the own row's plate foot (`switchesFoot`), the widest switches the lane holds
 * (`barlessSwitches`) centred at its foot, the furiten mark over them and the field above; in the pocket `pocketStack`.
 */
function barlessStack(
    room: ShellRoom,
    arrangement: Exclude<DesktopArrangement, "bars">,
    { fieldTop, switchesFoot }: Readonly<Record<"fieldTop" | "switchesFoot", number>>,
): BarlessStack {
    if (arrangement === "pocket") {
        return pocketStack(room);
    }
    const { at, tier } = room;
    const laneLeft = at("col-left") + BAR_GAP;
    const laneRoom = laneSwitchesRoom(at("rw"));
    const across = { left: laneLeft, right: laneLeft + laneRoom };
    const switches = barlessSwitches(tier, laneRoom);
    const switchesLeft = laneLeft + (laneRoom - switches.width) / 2;
    const switchesTop = switchesFoot - switches.height;
    const furitenBottom = switchesTop - FURITEN_GAP;
    const furiten = {
        ...across,
        bottom: furitenBottom,
        top: furitenBottom - furitenHeight(tier),
    };
    return {
        field: { ...across, bottom: furiten.top - FURITEN_GAP, top: fieldTop },
        form: switches.form,
        furiten,
        switches: {
            bottom: switchesFoot,
            left: switchesLeft,
            right: switchesLeft + switches.width,
            top: switchesTop,
        },
    };
}

/**
 * A replay's button that hides its controls, where nothing narrows the left side: the cog's size and its mirror across
 * the board, its foot level with the own standing tiles' drawn foot, as the live sticker button's is.
 */
function replayToggle(room: ShellRoom, cogLeft: number): BoardRect {
    const cog = room.at("menu-size");
    const right = room.frame.box.width - cogLeft;
    const top = ownRowStickersTop(room);
    return { bottom: top + cog, left: right - cog, right, top };
}

/**
 * A barless desktop's controls, standing over the table: the cog at the right lane's
 * top, its right edge the strip's, the leave button on its left; in the stack (`barlessStack`, the left lane's foot or the pocket) the play switches (`barlessSwitches`) at its
 * foot and the furiten mark over them, a replay's status in the field above, the side lines ending above the lane's
 * stack (`laneFootTop`) or at the own row; a replay's controls in the band's row (the layout keeps a board barless only
 * where a replay's band holds one), else in the right lane's foot under its line, and the button that hides them the
 * cog's mirror (`replayToggle`) or, in the pocket, level with that row; and the felt edge to edge.
 */
function desktopLaneControls(
    room: ShellRoom,
    decisions: ReturnType<typeof desktopActions>,
    {
        arrangement,
        linesEnd,
        stack,
    }: {
        readonly arrangement: Exclude<DesktopArrangement, "bars">;
        readonly linesEnd: number;
        readonly stack: BarlessStack;
    },
): ReturnType<typeof desktopBars> {
    const { at, frame, tier } = room;
    const { height, width } = frame.box;
    const rw = at("rw");
    const lane = sideLane(rw);
    const colRight = at("col-right");
    const rightLane = {
        left: colRight - lane + BAR_GAP,
        right: colRight - BAR_GAP,
    };
    const { field, furiten, switches } = stack;
    const replaying = frame.slots.band === "replay";
    const row = replayRow(room, decisions.rect, linesEnd);
    const replay =
        row === null
            ? replayColumn(room, {
                  ...rightLane,
                  bottom: at("hand-top") + at("oh"),
                  top: linesEnd + STRIP_ROOM_GAP,
              })
            : { ...row, form: "row" as const };
    const actions = replaying ? replay.rect : decisions.rect;
    const replayPanel: [string, number][] =
        replaying && row !== null
            ? [["overlay-bottom", height - replay.rect.top + PANEL_GAP + at("table-below")]]
            : [];
    const cogLeft = colRight - at("menu-size");
    const leaveLeft = cogLeft - BAR_GAP - at("menu-size");
    const cogRise = barlessCogRise(room);
    const toggle =
        arrangement === "pocket"
            ? {
                  bottom: switches.bottom,
                  left: switches.left,
                  right: switches.left + replay.side,
                  top: switches.bottom - replay.side,
              }
            : replayToggle(room, cogLeft);
    const corner = {
        bottom: height,
        left: cogLeft,
        right: colRight,
        top: BAR_GAP,
    };
    return {
        areas: {
            actions,
            corner,
            field,
            furiten,
            switches: replaying ? toggle : switches,
        },
        cornerLeft: leaveLeft,
        felt: { left: -PAGE_GUTTER, right: width + PAGE_GUTTER },
        lengths: [
            ["actions-bottom", actions.bottom],
            ["actions-left", actions.left],
            ["actions-right", width - actions.right],
            ["menu-rise", cogRise],
            ...leaveLengths({
                beside: cogLeft - leaveLeft,
                left: leaveLeft,
                top: BAR_GAP - cogRise,
            }),
            ["notice-text", Math.max(TOAST_TEXT_MIN, NOTICE_TEXT_SHARE * tier.text)],
            ["replay-b", replaying ? replay.side : wantedReplaySide(at)],
            ["replay-gap", tier.replayGap],
            ["replay-group-gap", REPLAY_GROUP_GAPS * tier.replayGap],
            ["replay-w", replay.width],
            ["replay-toggle", toggle.right - toggle.left],
            ...replayPanel,
            ...stickersLengths(room, {
                left: cogLeft,
                top: barlessStickersTop(room),
            }),
        ],
        replay: replay.form,
        sideNameRail: null,
        switches: stack.form,
    };
}

/**
 * Where the cog stands in a desktop's right bar (its left): centred between the felt's edge (`feltRight`) and the
 * screen's, no farther than `BAR_REACH_RIVER_TILES` allows, on the board (px).
 */
function barCogLeft({ at, frame }: ShellRoom, feltRight: number): number {
    const cog = at("menu-size");
    const { width } = frame.box;
    const barRight = Math.min(width + PAGE_GUTTER, feltRight + BAR_REACH_RIVER_TILES * at("rw"));
    return Math.min(width - cog, (feltRight + barRight - cog) / 2);
}

/**
 * A desktop's right bar's top: the leave button and the cog side by side where the bar holds both, centred where the
 * cog alone would stand (`barCogLeft`), else the leave button under the cog; the pair's foot, and the left of the bar's
 * other lone buttons, centred under the pair (px).
 */
function barCorner(
    room: ShellRoom,
    bar: BoardRect,
): {
    readonly cogLeft: number;
    readonly column: number;
    readonly foot: number;
    readonly leave: Readonly<Record<"beside" | "left" | "top", number>>;
} {
    const cog = room.at("menu-size");
    const alone = barCogLeft(room, bar.left);
    const { width } = room.frame.box;
    const gapBeside = Math.min(BAR_GAP, width - bar.left - 2 * cog);
    if (gapBeside >= Math.min(BAR_GAP, room.tier.replayGap)) {
        const beside = cog + gapBeside;
        const left = Math.max(bar.left, Math.min(alone - beside / 2, width - cog - beside));
        return {
            cogLeft: left + beside,
            column: left + beside / 2,
            foot: bar.top + cog,
            leave: { beside, left, top: bar.top },
        };
    }
    const top = bar.top + cog + BAR_GAP;
    return {
        cogLeft: alone,
        column: alone,
        foot: top + cog,
        leave: { beside: 0, left: alone, top },
    };
}

/**
 * A desktop's controls: in the left bar the field under the counters (`fieldTop`) a clear gap off the left strip, where
 * a replay's status stands, reserving nothing (the notices stand as toasts, `desktopToasts`), the
 * furiten mark, and the play switches' column ending at `switchesFoot`
 * (a pill's height over the own tiles' foot), each switch named where the bar holds a named one at its label's floor; in the right bar the
 * cog and the leave button at its top (`barCorner`), and where the cog stands (its left); over the own row live
 * play's decisions' cluster (`desktopActions`) or a replay's controls along that band's foot (`replayRow`), a replay's
 * panel standing above them, where the band holds them at the control floor, else at the right bar's foot
 * (`replayColumn`), and the button that hides them the cog's mirror (`replayToggle`);
 * and the felt, which meets both bars' inner edges, so every bar's control stands on the surround.
 */
function desktopBars(
    room: ShellRoom,
    decisions: ReturnType<typeof desktopActions>,
    {
        fieldTop,
        linesEnd,
        switchesFoot,
    }: Readonly<Record<"fieldTop" | "linesEnd" | "switchesFoot", number>>,
): ControlSlots & {
    readonly cornerLeft: number;
    readonly felt: Readonly<Record<"left" | "right", number>>;
} {
    const { at, frame, tier } = room;
    const { height, width } = frame.box;
    const colLeft = at("col-left");
    const colRight = at("col-right");
    const rowLine = at("hand-top") + at("oh");
    const leftBar = {
        bottom: switchesFoot,
        left: BAR_GAP,
        right: colLeft - BAR_GAP,
        top: BAR_GAP,
    };
    const rightBar = {
        bottom: rowLine,
        left: colRight + BAR_GAP,
        right: width - BAR_GAP,
        top: BAR_GAP,
    };
    const switchesW = tier.switchH;
    const switchesH = SWITCH_CHIPS * tier.switchH;
    const spareWidth = leftBar.right - switchesW;
    const centredLeft = (leftBar.left + spareWidth) / 2;
    const switchesLeft = Math.max(0, Math.min(centredLeft, spareWidth - BAR_GAP));
    const furitenBottom = leftBar.bottom - switchesH - FURITEN_GAP;
    const furiten = {
        ...leftBar,
        bottom: furitenBottom,
        top: furitenBottom - furitenHeight(tier),
    };
    const field = {
        ...leftBar,
        bottom: furiten.top - FURITEN_GAP,
        right: fieldRight(colLeft),
        top: fieldTop,
    };
    const nearRight = Math.min(rightBar.right, rightBar.left + BAR_REACH_RIVER_TILES * at("rw"));
    const replaying = frame.slots.band === "replay";
    const row = replayRow(room, decisions.rect, linesEnd);
    const inRow = row !== null;
    const corner = barCorner(room, rightBar);
    const { cogLeft, column } = corner;
    const replay =
        row === null
            ? replayColumn(room, {
                  ...rightBar,
                  right: nearRight,
                  top: corner.foot + BAR_GAP,
              })
            : { ...row, form: "row" as const };
    const actions = replaying ? replay.rect : decisions.rect;
    const replayPanel: [string, number][] =
        replaying && inRow
            ? [["overlay-bottom", height - replay.rect.top + PANEL_GAP + at("table-below")]]
            : [];
    const toggle = replayToggle(room, column);
    return {
        areas: {
            actions,
            corner: {
                ...rightBar,
                bottom: height,
                left: cogLeft,
                right: cogLeft + at("menu-size"),
            },
            field,
            furiten,
            switches: replaying
                ? toggle
                : {
                      ...leftBar,
                      left: switchesLeft,
                      right: switchesLeft + switchesW,
                      top: leftBar.bottom - switchesH,
                  },
        },
        cornerLeft: Math.min(cogLeft, corner.leave.left),
        felt: { left: leftBar.right, right: rightBar.left },
        lengths: [
            ["actions-bottom", actions.bottom],
            ["actions-left", actions.left],
            ["actions-right", width - actions.right],
            ["notice-text", Math.max(TOAST_TEXT_MIN, NOTICE_TEXT_SHARE * tier.text)],
            ["replay-b", replaying ? replay.side : wantedReplaySide(at)],
            ["replay-gap", tier.replayGap],
            ["replay-group-gap", REPLAY_GROUP_GAPS * tier.replayGap],
            ["replay-w", replay.width],
            ["replay-toggle", toggle.right - toggle.left],
            ...replayPanel,
            ...leaveLengths(corner.leave),
            ...stickersLengths(room, { left: column, top: ownRowStickersTop(room) }),
        ],
        replay: replay.form,
        sideNameRail: {
            bottom: Math.min(furiten.top, inRow ? height : replay.rect.top),
            left: 0,
            right: Math.min(leftBar.right, width - rightBar.left),
            top: Math.max(fieldTop, corner.foot),
        },
        switches: "letters",
    };
}

/**
 * A desktop's notices' place, their toasts stacked as lines: the core's bottom-left corner, past the left strip's lane
 * and the play switches where they stand in it, to short of the bottom river's first tile, under the left river's
 * longest reach and over the own row's melds' rise, where no tile or control reaches; they stand over the left plate
 * (px).
 */
function desktopToasts(room: ShellRoom, switches: BoardRect): BoardRect {
    const { at } = room;
    const rw = at("rw");
    const top = at("cy") + leftRiverReach(rw, at("latest-drop-gap")) + TOASTS_RIVER_GAP;
    const bottom = at("hand-top") - at("own-meld-rise") - ACTIONS_GAP;
    const laneLeft = at("col-left") + sideLane(rw) + ACTIONS_GAP;
    const beside = switches.bottom > top && switches.top < bottom && switches.right > laneLeft;
    return {
        bottom,
        left: beside ? switches.right + ACTIONS_GAP : laneLeft,
        right: at("cx") - at("hx") - ACTIONS_GAP,
        top,
    };
}

/**
 * A desktop's slots: the opponents' strips, the own row between the side strips' lanes centred on the core, the
 * controls as its arrangement puts them, in the bars (`desktopBars`) or over the table (`desktopLaneControls`), under
 * the counters (`desktopCounters`), the decisions in a band along the own row's top (`desktopActions`), the notices in
 * the core's bottom-left corner (`desktopToasts`).
 */
function desktopShell(room: ShellRoom, arrangement: DesktopArrangement): BoardShell {
    const { at } = room;
    const lane = sideLane(at("rw"));
    const halfRow = (FULL_HAND * at("ow")) / 2;
    const ownStart = Math.ceil(Math.max(at("col-left") + lane, at("cx") - halfRow));
    const ownEnd = Math.min(at("col-right") - lane, at("cx") + halfRow);
    const lines = desktopSideLines(room);
    const place = desktopCountersPlace(room, arrangement);
    const counters = desktopCounters({
        cog: at("menu-size"),
        colLeft: at("col-left"),
        linesStart: lines.start,
        place,
        rw: at("rw"),
    });
    const decisions = desktopActions(room);
    const placed = {
        fieldTop: counters.fieldTop,
        switchesFoot: rowFootPlateTop(room) - BAR_GAP,
    };
    const controls =
        arrangement === "bars"
            ? desktopBars(room, decisions, { ...placed, linesEnd: lines.end })
            : desktopLaneControls(room, decisions, {
                  arrangement,
                  linesEnd: lines.end,
                  stack: barlessStack(room, arrangement, placed),
              });
    const strips = opponentStrips(room, {
        leftEnd: lines.end,
        leftStart: lines.start,
        lineClear: STRIP_ROOM_GAP,
        ...desktopMeldRoom(room, arrangement, lines),
        ownStart,
        rightEnd: lines.end,
        rightStart: lines.start,
        topEnd: Math.min(topHandEnd(at), controls.cornerLeft - PLATE_GAP),
        topStart: place === "corner" ? counters.right + FIELD_STRIP_GAP : undefined,
    });
    const own = ownRowSlot(at, {
        end: ownEnd,
        lineEnd: sideLineEnd(at("hand-top"), at("own-meld-rise"), STRIP_ROOM_GAP),
        start: ownStart,
    });
    const toasts = desktopToasts(room, controls.areas.switches);
    return {
        areas: { ...controls.areas, hand: own.area, ...strips.areas, toasts },
        lengths: [
            ...controls.lengths,
            ["felt-left", controls.felt.left],
            ["felt-right", controls.felt.right],
            ...counters.counters,
            ...own.lengths,
            ["decision-bottom", decisions.rect.bottom],
            ["decision-top", decisions.rect.top],
            ["toasts-height", toasts.bottom - toasts.top],
            ["toasts-left", toasts.left],
            ["toasts-top", toasts.top],
            ["toasts-w", toasts.right - toasts.left],
        ],
        replay: controls.replay,
        sideNameRail: controls.sideNameRail,
        strips: strips.strips,
        switches: controls.switches,
    };
}

export { desktopShell };
