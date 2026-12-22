import { type PhoneChrome, type TierChrome } from "./board-constants";
import { PLATE_GAP, sidePlateReach } from "./board-geometry-controls";
import { ACTIONS_GAP } from "./board-geometry-decisions";
import { type BoardRect, type ReplayForm, type ShellRoom, menuSize } from "./board-geometry-frame";
import { STRIP_CONTROL_CLEAR } from "./board-geometry-table";

/** The replay's moves in the switches' place. */
const REPLAY_MOVES = 7;
/** The replay's options at the band's end: the viewpoint, the round list and the tools. */
const REPLAY_OPTIONS = 3;

/** A phone replay's moves: the five past the round's ends. */
const REPLAY_MOVES_ON_PHONE = 5;

/** A phone's rails keep their controls this far off the felt (px). */
const RAIL_GAP = 4;

/**
 * Where a phone replay's controls stand, and their block (`phoneReplayBlock`): in the right rail, down its whole height
 * beside the own row, where the lanes stand beside the own row or the rail holds them in one column; else their two
 * columns at the right bar's foot above the own row, at the felt's edge, so the rails keep one control's width.
 */
function phoneReplayPlace({
    beside,
    chrome,
    feltRight,
    height,
    lineEnd,
    rw,
    width,
}: {
    readonly beside: boolean;
    readonly chrome: Pick<PhoneChrome, "m" | "movesH" | "replayGap">;
} & Readonly<Record<"feltRight" | "height" | "lineEnd" | "rw" | "width", number>>): {
    readonly block: ReturnType<typeof phoneReplayBlock>;
    readonly inRail: boolean;
    readonly room: Readonly<Record<"bottom" | "top", number>>;
} {
    const { m } = chrome;
    const rail = phoneRailRoom({ height, m, rw });
    const railBlock = phoneReplayBlock(chrome, rail.bottom - rail.top);
    const inRail =
        beside ||
        (railBlock.columns === 1 && width - feltRight >= m + railBlock.width + RAIL_GAP - 0.001);
    if (inRail) {
        return { block: railBlock, inRail, room: rail };
    }
    const bar = { bottom: phoneControlsBottom(lineEnd), top: phoneUnderCog(m, rw) };
    return { block: phoneReplayBlock(chrome, bar.bottom - bar.top), inRail, room: bar };
}

/** A phone's right bar's controls' top: under the cog and a gap (px). */
function phoneUnderCog(m: number, rw: number): number {
    return m + menuSize(rw) + ACTIONS_GAP;
}

/** A phone's right bar's controls' bottom: a gap above the bars' foot, where the side strips' lines end (px). */
function phoneControlsBottom(foot: number): number {
    return foot + STRIP_CONTROL_CLEAR - ACTIONS_GAP;
}

/** A phone's right rail's room for a replay's controls: under the cog and the rail's gap, down to its margin (px). */
function phoneRailRoom({
    height,
    m,
    rw,
}: Readonly<Record<"height" | "m" | "rw", number>>): Readonly<Record<"bottom" | "top", number>> {
    return { bottom: height - m, top: m + menuSize(rw) + RAIL_GAP };
}

/** The gap between a desktop replay's moves and its options, in the gaps between its controls. */
const REPLAY_GROUP_GAPS = 2;

/**
 * A desktop replay's control: this share of a river tile, never under the control floor (px); the columns its block may
 * stand in within a small window's bar, fewest first.
 */
const REPLAY_BY_RIVER = 0.95;
const REPLAY_CONTROL_FLOOR = 40;
const REPLAY_COLUMNS = [1, 2] as const;

/** The form of a replay's controls standing in a bar in so many columns. */
function barReplayForm(columns: number): ReplayForm {
    return columns === 1 ? "column" : "pairs";
}

/** A desktop replay's controls: their block's place, their side and the block's width (px). */
interface ReplayBlock {
    readonly rect: BoardRect;
    readonly side: number;
    readonly width: number;
}

/**
 * A desktop replay's control at its wanted side: a share of a river tile, never under the control floor (px). A watched
 * game's two options, which stand in live play's band, are always this size.
 */
function wantedReplaySide(at: (name: string) => number): number {
    return Math.max(REPLAY_CONTROL_FLOOR, Math.round(REPLAY_BY_RIVER * at("rw")));
}

/**
 * A desktop replay's controls in the decisions' band, over the own hand: the moves and then the
 * options in one row along the band's foot from its start (the bottom river's), moved left where it would meet the right
 * plate, which ends a gap over the side lines' end (`linesEnd`), each at its wanted side where the band
 * holds them so large; null where the band holds no row at the control floor. The row stands over the bottom river's last row, which a replay's reader steps past.
 */
function replayRow(room: ShellRoom, band: BoardRect, linesEnd: number): ReplayBlock | null {
    const { at, tier } = room;
    const count = REPLAY_MOVES + REPLAY_OPTIONS;
    const gaps = replayRowGaps(tier.replayGap);
    const side = Math.floor(
        Math.min(
            wantedReplaySide(at),
            replayRowSide(band.right - band.left, tier.replayGap),
            band.bottom - band.top,
        ),
    );
    const width = count * side + gaps;
    const top = band.bottom - side;
    const besidePlate = linesEnd - PLATE_GAP > top;
    const left = besidePlate
        ? Math.min(band.left, sidePlateReach(room) - PLATE_GAP - width)
        : band.left;
    const rect = { bottom: band.bottom, left, right: left + width, top };
    return side >= REPLAY_CONTROL_FLOOR ? { rect, side, width } : null;
}

function replayRowGaps(gap: number): number {
    return (REPLAY_MOVES + REPLAY_OPTIONS - 2 + REPLAY_GROUP_GAPS) * gap;
}

/** The side a desktop replay's controls take in one row `across` px wide (px). */
function replayRowSide(across: number, gap: number): number {
    return (across - replayRowGaps(gap)) / (REPLAY_MOVES + REPLAY_OPTIONS);
}

/** A desktop replay's controls arranged in so many columns within a bar: their side, and the block they make (px). */
function replayColumnArrangement(
    { at, tier }: ShellRoom,
    room: Readonly<Record<"across" | "down", number>>,
    columns: number,
): Readonly<Record<"columns" | "height" | "side" | "width", number>> {
    const gap = tier.replayGap;
    const rows = Math.ceil(REPLAY_MOVES / columns) + Math.ceil(REPLAY_OPTIONS / columns);
    const gaps = (rows - 2 + REPLAY_GROUP_GAPS) * gap;
    const side = Math.floor(
        Math.min(
            wantedReplaySide(at),
            (room.across - (columns - 1) * gap) / columns,
            (room.down - gaps) / rows,
        ),
    );
    return {
        columns,
        height: rows * side + gaps,
        side,
        width: columns * side + (columns - 1) * gap,
    };
}

/**
 * A small window's replay controls, whose band holds no row at the control floor, in the right bar: the moves over the
 * options, in one column, or two (the moves paired) where that holds them larger or only two keep the block in the
 * bar's lower half; centred across the bar and standing on its foot, by the own row.
 */
function replayColumn(
    room: ShellRoom,
    bar: BoardRect,
): ReplayBlock & { readonly form: ReplayForm } {
    const free = { across: bar.right - bar.left, down: bar.bottom - bar.top };
    const arrangements = REPLAY_COLUMNS.map((columns) =>
        replayColumnArrangement(room, free, columns),
    );
    function inLowerHalf({ height }: { readonly height: number }): boolean {
        return height <= free.down / 2;
    }
    const pick = arrangements.reduce((best, next) =>
        next.side > best.side ||
        (next.side === best.side && !inLowerHalf(best) && inLowerHalf(next))
            ? next
            : best,
    );
    const top = bar.bottom - pick.height;
    const left = (bar.left + bar.right - pick.width) / 2;
    return {
        form: barReplayForm(pick.columns),
        rect: { bottom: bar.bottom, left, right: left + pick.width, top },
        side: pick.side,
        width: pick.width,
    };
}

/** A phone replay's options: the round list and the tools. */
const REPLAY_OPTIONS_ON_PHONE = 2;

function phoneReplayBlock(
    { movesH, replayGap }: Pick<TierChrome, "movesH" | "replayGap">,
    room: number,
): Readonly<Record<"columns" | "height" | "width", number>> {
    function block(columns: number): Readonly<Record<"columns" | "height" | "width", number>> {
        const rows =
            Math.ceil(REPLAY_MOVES_ON_PHONE / columns) +
            Math.ceil(REPLAY_OPTIONS_ON_PHONE / columns);
        return {
            columns,
            height: rows * movesH + (rows - 2 + REPLAY_GROUP_GAPS) * replayGap,
            width: columns * movesH + (columns - 1) * replayGap,
        };
    }
    const one = block(1);
    return one.height <= room ? one : block(2);
}

/**
 * A phone replay's controls where `phoneReplayPlace` stands them, standing on their room's foot at `right`: their box,
 * form and width (px).
 */
function phoneReplayColumn(
    { block, room }: ReturnType<typeof phoneReplayPlace>,
    right: number,
): { readonly form: ReplayForm; readonly rect: BoardRect; readonly width: number } {
    const left = right - block.width;
    return {
        form: barReplayForm(block.columns),
        rect: { bottom: room.bottom, left, right, top: room.bottom - block.height },
        width: block.width,
    };
}

export {
    RAIL_GAP,
    REPLAY_CONTROL_FLOOR,
    REPLAY_GROUP_GAPS,
    phoneRailRoom,
    phoneReplayBlock,
    phoneReplayColumn,
    phoneReplayPlace,
    replayColumn,
    replayRow,
    replayRowSide,
    wantedReplaySide,
};
