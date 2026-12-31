import { type ChromeTier, PAGE_GUTTER } from "./board-constants";
import { handPlateLengths } from "./board-geometry-controls";
import { atDecisionScale, fitCallButtons } from "./board-geometry-decisions";
import { desktopLengths } from "./board-geometry-desktop";
import { desktopShell } from "./board-geometry-desktop-shell";
import {
    type BoardBox,
    type BoardFamily,
    type BoardFrame,
    type BoardInput,
    type BoardLengths,
    type BoardRect,
    type BoardShell,
    type DesktopArrangement,
    type LaidBoard,
    type ReplayForm,
    type SwitchesForm,
    boardFrame,
    chromeGrowth,
    frameAtHeight,
    grownChrome,
    phoneChrome,
} from "./board-geometry-frame";
import { phoneLengths } from "./board-geometry-phone";
import { phoneShell } from "./board-geometry-phone-shell";
import { stripFacts } from "./board-geometry-table";
import { type StripRooms } from "./strip-layout";

interface BoardGeometry {
    readonly family: BoardFamily;
    readonly chrome: ChromeTier;
    readonly gutter: number;
    readonly box: BoardBox;
    readonly lengths: BoardLengths;
    readonly tracks: BoardTracks;
    readonly strips: StripRooms | null;
    readonly switches: SwitchesForm;
    readonly replay: ReplayForm;
    readonly areas: Readonly<Partial<Record<string, BoardRect>>>;
    /** Where a desktop's controls stand (`DesktopArrangement`); null for a phone or an unsized board. */
    readonly arrangement: DesktopArrangement | null;
}

/** The shell's grid: its columns and rows as templates whose named lines are each slot's edges. */
interface BoardTracks {
    readonly columns: string;
    readonly rows: string;
}

/** A family's slots from its lengths and, off a phone, its arrangement. */
function boardShell(frame: BoardFrame, { arrangement, lengths }: LaidBoard): BoardShell {
    function at(name: string): number {
        return lengths[name] ?? 0;
    }
    const grown = grownChrome(frame.tier, chromeGrowth(frame.chrome, at("rw")));
    const tier =
        arrangement === null ? phoneChrome(at("rw")) : atDecisionScale(grown, at("decision-h"));
    const room = { at, frame, tier };
    const shell = arrangement === null ? phoneShell(room) : desktopShell(room, arrangement);
    const calls = fitCallButtons(room, shell.areas.actions);
    return {
        ...shell,
        lengths: [
            ...shell.lengths,
            ...stripFacts(at("rw")),
            ...handPlateLengths(room, shell),
            ...calls,
        ],
    };
}

/** A named edge of a slot's area, on a line of its own after any other at its place where its area is empty. */
type GridEdge = readonly [name: string, at: number, after: boolean];

/** A line of a grid template: where it stands, whether past the line there, and the edges it names. */
interface GridLine {
    readonly at: number;
    readonly after: boolean;
    readonly names: readonly string[];
}

const LAYOUT_UNITS_PER_PX = 64;

function onLayoutUnit(length: number): number {
    return Math.round(length * LAYOUT_UNITS_PER_PX) / LAYOUT_UNITS_PER_PX;
}

/** A grid template whose lines stand at each named edge and the board's edges, merged where edges meet. */
function lineTemplate(edges: readonly GridEdge[], extent: number): string {
    const lines = new Map<string, GridLine>([
        ["0:false", { after: false, at: 0, names: [] }],
        [`${extent}:false`, { after: false, at: extent, names: [] }],
    ]);
    for (const [name, at, after] of edges) {
        const key = `${at}:${after}`;
        lines.set(key, { after, at, names: [...(lines.get(key)?.names ?? []), name] });
    }
    const sorted = [...lines.values()].toSorted(
        (first, second) => first.at - second.at || Number(first.after) - Number(second.after),
    );
    return sorted
        .map(({ at, names }, index) => {
            const label = names.length > 0 ? `[${names.join(" ")}]` : "";
            const next = sorted[index + 1];
            return next === undefined ? label : `${label} ${next.at - at}px`;
        })
        .join(" ")
        .trim();
}

/** A slot's edges along one axis within the board: an empty or inverted area keeps its end on a line past its start. */
function axisEdges(
    name: string,
    [start, end]: readonly [number, number],
    extent: number,
): GridEdge[] {
    const from = Math.min(extent, Math.max(0, onLayoutUnit(start)));
    const to = Math.min(extent, Math.max(from, onLayoutUnit(end)));
    return [
        [`${name}-start`, from, false],
        [`${name}-end`, to, to === from],
    ];
}

/** The shell's grid: a line at every slot's edges. */
function shellTracks(
    areas: Readonly<Record<string, BoardRect>>,
    { height, width }: BoardBox,
): BoardTracks {
    const rects = Object.entries(areas);
    return {
        columns: lineTemplate(
            rects.flatMap(([name, rect]) => axisEdges(name, [rect.left, rect.right], width)),
            width,
        ),
        rows: lineTemplate(
            rects.flatMap(([name, rect]) => axisEdges(name, [rect.top, rect.bottom], height)),
            height,
        ),
    };
}

function familyLengths(frame: BoardFrame): LaidBoard {
    if (frame.family === "phone") {
        return { arrangement: null, lengths: phoneLengths(frame) };
    }
    return desktopLengths(frame);
}

/**
 * The board's geometry: the page's raw box under the guttered edges classified once, whatever padding the page holds
 * now, a phone taking its own edges (no gutter, the bottom bare), any other family the guttered box, and its sizes in
 * px for that box; an empty or non-finite box has no sizes.
 */
function boardGeometry(input: BoardInput): BoardGeometry {
    return solveFrame(boardFrame(input), familyLengths);
}

function solveFrame(frame: BoardFrame, lay: (frame: BoardFrame) => LaidBoard): BoardGeometry {
    const { box, chrome, family } = frame;
    const sized =
        Number.isFinite(box.width) &&
        Number.isFinite(box.height) &&
        box.width > 0 &&
        box.height > 0;
    const laid = sized ? lay(frame) : null;
    const sizes = laid?.lengths ?? {};
    const tableHeight = sizes["table-h"];
    const table = tableHeight === undefined ? frame : frameAtHeight(frame, tableHeight);
    const shell = laid === null ? null : boardShell(table, laid);
    return Object.freeze({
        areas: Object.freeze({ ...shell?.areas }),
        arrangement: laid?.arrangement ?? null,
        box: Object.freeze(box),
        chrome,
        family,
        gutter: family === "phone" ? 0 : PAGE_GUTTER,
        lengths: Object.freeze({
            ...(sized ? { "board-w": box.width } : {}),
            ...sizes,
            ...Object.fromEntries(shell?.lengths ?? []),
        }),
        replay: shell?.replay ?? "column",
        strips: shell === null ? null : Object.freeze(shell.strips),
        switches: shell?.switches ?? "letters",
        tracks: Object.freeze(
            shell === null ? { columns: "", rows: "" } : shellTracks(shell.areas, table.box),
        ),
    });
}

export { boardGeometry, shellTracks };
export type { BoardGeometry, BoardTracks };
