import { STANDING_OVERHANG } from "@/entities/tile";

import { FULL_HAND, PAGE_GUTTER } from "./board-constants";
import {
    BAR_GAP,
    type ControlSlots,
    FIELD_STRIP_GAP,
    FURITEN_GAP,
    LABELLED_SWITCHES,
    NOTICE_TEXT_SHARE,
    PLATE_GAP,
    SWITCH_CHIPS,
    barlessSwitches,
    desktopCounters,
    desktopCountersPlace,
    fieldRight,
    furitenHeight,
    laneSwitchesRoom,
    namedSwitches,
    pocketRect,
    rowFootPlateTop,
    rowWidth,
    stickersLengths,
} from "./board-geometry-controls";
import { ACTIONS_GAP, desktopActions } from "./board-geometry-decisions";
import {
    type BoardRect,
    type BoardShell,
    type DesktopArrangement,
    PANEL_GAP,
    type ShellRoom,
} from "./board-geometry-frame";
import { REPLAY_GROUP_GAPS, replayColumn, replayRow } from "./board-geometry-replay";
import {
    STRIP_ROOM_GAP,
    leftRiverReach,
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

/**
 * Where a barless desktop's play switches, furiten mark and field stand: `rect`, from the field's top to the switches'
 * foot, the switches centred across it (the left lane's) or at its left (the pocket's).
 */
interface BarlessStack {
    readonly rect: BoardRect;
    readonly centred: boolean;
}

/**
 * A barless desktop's stack: at the corner the left lane within its gaps, from the field under the counters
 * (`fieldTop`) to the switches' foot over the own row's plate foot (`switchesFoot`); in the pocket the pocket
 * (`pocketRect`).
 */
function barlessStack(
    { at }: ShellRoom,
    arrangement: Exclude<DesktopArrangement, "bars">,
    { fieldTop, switchesFoot }: Readonly<Record<"fieldTop" | "switchesFoot", number>>,
): BarlessStack {
    if (arrangement === "pocket") {
        return { centred: false, rect: pocketRect(at) };
    }
    const colLeft = at("col-left");
    return {
        centred: true,
        rect: {
            bottom: switchesFoot,
            left: colLeft + BAR_GAP,
            right: colLeft + BAR_GAP + laneSwitchesRoom(at("rw")),
            top: fieldTop,
        },
    };
}

/**
 * A barless desktop's controls, standing over the table: the cog at the right lane's
 * top, its right edge the strip's; in the stack (`barlessStack`, the left lane's foot or the pocket) the play switches (`barlessSwitches`) at its
 * foot and the furiten mark over them, a replay's status in the field above, the side lines ending above the lane's
 * stack (`laneFootTop`) or at the own row; a replay's controls in the band's row (the layout keeps a board barless only
 * where a replay's band holds one), else in the right lane's foot under its line; and the felt edge to edge.
 */
function desktopLaneControls(
    room: ShellRoom,
    decisions: ReturnType<typeof desktopActions>,
    {
        linesEnd,
        stack,
    }: {
        readonly linesEnd: number;
        readonly stack: BarlessStack;
    },
): ReturnType<typeof desktopBars> {
    const { at, frame, tier } = room;
    const { height, width } = frame.box;
    const rw = at("rw");
    const lane = sideLane(rw);
    const colRight = at("col-right");
    const rightLane = { left: colRight - lane + BAR_GAP, right: colRight - BAR_GAP };
    const { rect } = stack;
    const across = { left: rect.left, right: rect.right };
    const switches = barlessSwitches(tier, rect.right - rect.left);
    const switchesLeft = stack.centred ? (rect.left + rect.right - switches.width) / 2 : rect.left;
    const switchesFoot = rect.bottom;
    const switchesTop = switchesFoot - switches.height;
    const furitenBottom = switchesTop - FURITEN_GAP;
    const furiten = {
        ...across,
        bottom: furitenBottom,
        top: furitenBottom - furitenHeight(tier),
    };
    const field = { ...across, bottom: furiten.top - FURITEN_GAP, top: rect.top };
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
    const corner = { bottom: height, left: cogLeft, right: colRight, top: BAR_GAP };
    return {
        areas: {
            actions,
            corner,
            field,
            furiten,
            switches: {
                bottom: switchesFoot,
                left: switchesLeft,
                right: switchesLeft + switches.width,
                top: switchesTop,
            },
        },
        cogLeft,
        felt: { left: -PAGE_GUTTER, right: width + PAGE_GUTTER },
        lengths: [
            ["actions-bottom", actions.bottom],
            ["actions-left", actions.left],
            ["actions-right", width - actions.right],
            ["notice-text", Math.max(TOAST_TEXT_MIN, NOTICE_TEXT_SHARE * tier.text)],
            ["replay-b", replay.side],
            ["replay-gap", tier.replayGap],
            ["replay-group-gap", REPLAY_GROUP_GAPS * tier.replayGap],
            ["replay-w", replay.width],
            ...replayPanel,
            ...stickersLengths(room, { left: cogLeft, top: barlessStickersTop(room) }),
        ],
        replay: replay.form,
        sideNameRail: null,
        switches: switches.form,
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
 * A desktop's controls: in the left bar the field under the counters (`fieldTop`) a clear gap off the left strip, where
 * a replay's status stands, reserving nothing (the notices stand as toasts, `desktopToasts`), the
 * furiten mark, and the play switches' column ending at `switchesFoot`
 * (a pill's height over the own tiles' foot), each switch named where the bar holds a named one at its label's floor; in the right bar the
 * cog at its top (`barCogLeft`), and where it stands (its left); over the own row live
 * play's decisions' cluster (`desktopActions`) or a replay's controls along that band's foot (`replayRow`), a replay's
 * panel standing above them, where the band holds them at the control floor, else at the right bar's foot
 * (`replayColumn`); and the felt, which meets both bars' inner edges, so every bar's control stands on the surround.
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
    readonly cogLeft: number;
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
    const named = namedSwitches(tier, leftBar.right - leftBar.left);
    const switchesW = named === null ? tier.switchH : named.width;
    const switchesH =
        named === null
            ? SWITCH_CHIPS * tier.switchH
            : rowWidth(LABELLED_SWITCHES, tier.switchH, tier.chipGap);
    const spareWidth = leftBar.right - switchesW;
    const centredLeft = (leftBar.left + spareWidth) / 2;
    const switchesLeft = Math.max(0, Math.min(centredLeft, spareWidth - BAR_GAP));
    const furitenBottom = leftBar.bottom - switchesH - FURITEN_GAP;
    const furiten = { ...leftBar, bottom: furitenBottom, top: furitenBottom - furitenHeight(tier) };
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
    const replay =
        row === null
            ? replayColumn(room, {
                  ...rightBar,
                  right: nearRight,
                  top: BAR_GAP + at("menu-size") + BAR_GAP,
              })
            : { ...row, form: "row" as const };
    const actions = replaying ? replay.rect : decisions.rect;
    const replayPanel: [string, number][] =
        replaying && inRow
            ? [["overlay-bottom", height - replay.rect.top + PANEL_GAP + at("table-below")]]
            : [];
    const namedLengths: [string, number][] =
        named === null
            ? []
            : [
                  ["switch-label-w", named.width],
                  ["switch-name-text", named.text],
              ];
    const cogLeft = barCogLeft(room, rightBar.left);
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
            switches: {
                ...leftBar,
                left: switchesLeft,
                right: switchesLeft + switchesW,
                top: leftBar.bottom - switchesH,
            },
        },
        cogLeft,
        felt: { left: leftBar.right, right: rightBar.left },
        lengths: [
            ["actions-bottom", actions.bottom],
            ["actions-left", actions.left],
            ["actions-right", width - actions.right],
            ["notice-text", Math.max(TOAST_TEXT_MIN, NOTICE_TEXT_SHARE * tier.text)],
            ["replay-b", replay.side],
            ["replay-gap", tier.replayGap],
            ["replay-group-gap", REPLAY_GROUP_GAPS * tier.replayGap],
            ["replay-w", replay.width],
            ...replayPanel,
            ...namedLengths,
            ...stickersLengths(room, { left: cogLeft, top: ownRowStickersTop(room) }),
        ],
        replay: replay.form,
        sideNameRail: {
            bottom: Math.min(furiten.top, inRow ? height : replay.rect.top),
            left: 0,
            right: Math.min(leftBar.right, width - rightBar.left),
            top: Math.max(fieldTop, BAR_GAP + at("menu-size")),
        },
        switches: named === null ? "letters" : "names",
    };
}

/**
 * A desktop's notices' place, their toasts stacked as lines: the core's bottom-left corner, past the left strip's lane
 * to short of the bottom river's first tile, under the left river's longest reach and over the own row's melds' rise,
 * where no tile or control reaches; they stand over the left plate (px).
 */
function desktopToasts(room: ShellRoom): BoardRect {
    const { at } = room;
    const rw = at("rw");
    return {
        bottom: at("hand-top") - at("own-meld-rise") - ACTIONS_GAP,
        left: at("col-left") + sideLane(rw) + ACTIONS_GAP,
        right: at("cx") - at("hx") - ACTIONS_GAP,
        top: at("cy") + leftRiverReach(rw, at("latest-drop-gap")) + TOASTS_RIVER_GAP,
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
    const ownStart = Math.max(at("col-left") + lane, at("cx") - halfRow);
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
                  linesEnd: lines.end,
                  stack: barlessStack(room, arrangement, placed),
              });
    const strips = opponentStrips(room, {
        leftEnd: lines.end,
        leftStart: lines.start,
        lineClear: STRIP_ROOM_GAP,
        ownStart,
        rightEnd: lines.end,
        rightStart: lines.start,
        topEnd: Math.min(topHandEnd(at), controls.cogLeft - PLATE_GAP),
        topStart: place === "corner" ? counters.right + FIELD_STRIP_GAP : undefined,
    });
    const own = ownRowSlot(at, {
        end: ownEnd,
        lineEnd: sideLineEnd(at("hand-top"), at("own-meld-rise"), STRIP_ROOM_GAP),
        start: ownStart,
    });
    const toasts = desktopToasts(room);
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
