import { SEAT_POSITIONS, type SeatPosition } from "@/entities/table/model/board-types";
import { LYING_BODY, RIVER_ROW_SIZE } from "@/entities/tile";

import { FACE_FLOOR, LYING_Y_SHARE, TILE_ASPECT, TOP_HAND_EDGE_SHARE } from "./board-constants";
import { type BoardGeometry } from "./board-geometry";
import { isDecisionLength } from "./board-geometry-decisions";
import { type BoardRect } from "./board-geometry-frame";
import { compassRiverRise } from "./board-geometry-table";
import {
    CALLOUT_SPOTS,
    RIICHI_ROWS_OR_SIDE_COLUMNS,
    type RiichiPlace,
    isSideSeat,
} from "./callouts";
import {
    STICKER_MUTE_SIZE,
    STICKER_PICKER_SHARE,
    STICKER_PLATE_GAP,
    STICKER_SIDE_MAX,
    STICKER_SIDE_MIN,
    STICKER_SIDE_OFFSET,
    STICKER_SIDE_TILES,
} from "./stickers";

const CAMERA_WIDTHS = 2;

const TABLE_PIECES = [
    "centre",
    "dora",
    "river-bottom",
    "river-right",
    "river-top",
    "river-left",
    "strip-top",
    "strip-right",
    "strip-left",
    "norths-bottom",
    "norths-right",
    "norths-top",
    "norths-left",
] as const;

type TablePiece = (typeof TABLE_PIECES)[number];

interface PlanePoint {
    readonly left: number;
    readonly top: number;
}

/**
 * One camera over the table: tilted `tilt` degrees, `distance` px from the screen, its foot (`planePivot` on the plane)
 * shown at `pivot` on the board's layout.
 */
interface TableCamera {
    readonly tilt: number;
    readonly distance: number;
    readonly pivot: PlanePoint;
    readonly planePivot: PlanePoint;
}

interface TableView {
    readonly camera: TableCamera;
    readonly plane: BoardGeometry;
    readonly pieces: Readonly<Record<TablePiece, BoardRect>>;
    /** What each piece moves by on the plane before the camera, to keep a side strip inside its flat place. */
    readonly shifts: Readonly<Record<TablePiece, PlanePoint>>;
    /** The flat table's top on the board; the tilted table's top shows `margin` under it. */
    readonly tableTop: number;
    readonly margin: number;
    /**
     * Where a phone's counters stand flat on the layout (its corner card stays chrome, its tiles at the face floor
     * already); a desktop's tilt with the table.
     */
    readonly flatCounters: PlanePoint | null;
    readonly converged: boolean;
    /** How much wider a phone's plane lays the felt under its top strip's meld room than the flat board (px). */
    readonly topGap: number;
}

function lengthOf(geometry: BoardGeometry): (name: string) => number {
    return function at(name: string): number {
        return geometry.lengths[name] ?? 0;
    };
}

function rect([left, top, width, height]: readonly [number, number, number, number]): BoardRect {
    return { bottom: top + height, left, right: left + width, top };
}

function tablePieces(plane: BoardGeometry): Record<TablePiece, BoardRect> {
    const at = lengthOf(plane);
    const cx = at("cx");
    const cy = at("cy");
    const hx = at("hx");
    const h = at("h");
    const gap = at("g");
    const along = at("river-along");
    const across = at("river-across");
    const sideAlong = at("side-river-along");
    const sideAcross = at("side-river-across");
    const none = rect([0, 0, 0, 0]);
    return {
        centre: rect([cx - hx, cy - h, at("w"), at("c")]),
        dora: rect([at("counters-x"), at("counters-top"), at("counters-w"), at("counters-h")]),
        "norths-bottom": plane.areas["norths-bottom"] ?? none,
        "norths-left": plane.areas["norths-left"] ?? none,
        "norths-right": plane.areas["norths-right"] ?? none,
        "norths-top": plane.areas["norths-top"] ?? none,
        "river-bottom": rect([cx - hx, cy + h + gap, along, across]),
        "river-left": rect([cx - hx - gap - sideAcross, cy - h, sideAcross, sideAlong]),
        "river-right": rect([
            cx + hx + gap,
            cy + h - at("river-right-lift") - sideAlong,
            sideAcross,
            sideAlong,
        ]),
        "river-top": rect([cx + hx - along, cy - h - at("g-top") - across, along, across]),
        "strip-left": plane.areas["strip-left"] ?? none,
        "strip-right": plane.areas["strip-right"] ?? none,
        "strip-top": plane.areas["strip-top"] ?? none,
    };
}

/** Every piece where its plane lays it. */
function stillShifts(): Record<TablePiece, PlanePoint> {
    const still = { left: 0, top: 0 };
    return {
        centre: still,
        dora: still,
        "norths-bottom": still,
        "norths-left": still,
        "norths-right": still,
        "norths-top": still,
        "river-bottom": still,
        "river-left": still,
        "river-right": still,
        "river-top": still,
        "strip-left": still,
        "strip-right": still,
        "strip-top": still,
    };
}

function tableView(screen: BoardGeometry): TableView {
    const at = lengthOf(screen);
    const footShown = at("foreground-top");
    const camera = {
        distance: CAMERA_WIDTHS * screen.box.width,
        pivot: { left: screen.box.width / 2, top: footShown },
        planePivot: { left: screen.box.width / 2, top: footShown },
        tilt: 0,
    };
    return {
        camera,
        converged: true,
        flatCounters: null,
        margin: 0,
        pieces: tablePieces(screen),
        plane: screen,
        shifts: stillShifts(),
        tableTop: screen.lengths["table-top"] ?? 0,
        topGap: 0,
    };
}

function calloutSpot(plane: BoardGeometry, seat: SeatPosition): PlanePoint {
    const at = lengthOf(plane);
    const [along, across] = CALLOUT_SPOTS[seat];
    const cx = at("cx");
    const cy = at("cy");
    const hx = at("hx");
    const h = at("h");
    const gap = at("g");
    const rw = at("rw");
    const rh = at("rh");
    const downRw = rw * LYING_Y_SHARE;
    const downRh = rh * LYING_Y_SHARE;
    const spots: Readonly<Record<SeatPosition, PlanePoint>> = {
        bottom: { left: cx - hx + along * rw, top: cy + h + gap + across * downRh },
        left: { left: cx - hx - gap - across * rh, top: cy - h + along * downRw },
        right: { left: cx + hx + gap + across * rh, top: cy + h - along * downRw },
        top: { left: cx + hx - along * rw, top: cy - h - at("g-top") - across * downRh },
    };
    return spots[seat];
}

const CHIP_RIVER_TILE_HEIGHTS_MOST = 2.4;
const CHIP_RIVER_TILE_HEIGHTS_LEAST = 1.9;
const CHIP_HEIGHT_TO_TYPE = 1.2;
const CHIP_OWN_HAND_GAP = 3;
const RIICHI_CHIP_TILE_GAP = 2;

type ScreenSide = "above" | "below";

function riichiChipEdgeFacingTile(
    plane: BoardGeometry,
    { rowOrSideColumn, seat }: RiichiPlace,
    side: ScreenSide,
): number {
    const at = lengthOf(plane);
    const tileLength = at("rh") * LYING_Y_SHARE;
    const step = isSideSeat(seat) ? at("rw") * LYING_Y_SHARE : tileLength;
    const nearSide = rowOrSideColumn * step;
    const farSide = nearSide + tileLength;
    const gapAbove = at("latest-lip") + RIICHI_CHIP_TILE_GAP;
    const gapAboveDropped = at("latest-drop-gap") + RIICHI_CHIP_TILE_GAP;
    const gapBelowPaintedEdge = at("latest-discard-gap") + at("latest-lip") + RIICHI_CHIP_TILE_GAP;
    const riverStart: Readonly<Record<SeatPosition, number>> = {
        bottom: at("cy") + at("h") + at("g"),
        left: at("cy") - at("h"),
        right: at("cy") + at("h") - at("river-right-lift"),
        top: at("cy") - at("h") - at("g-top"),
    };
    if (seat === "bottom" || seat === "left") {
        const gapUnder = gapBelowPaintedEdge + (seat === "left" ? at("latest-lip") : 0);
        return riverStart[seat] + (side === "above" ? nearSide - gapAbove : farSide + gapUnder);
    }
    return riverStart[seat] - (side === "above" ? farSide + gapAboveDropped : nearSide - gapAbove);
}

interface CalloutChip {
    readonly height: number;
    readonly fitsUnderFirstRow: boolean;
}

function calloutChip(plane: BoardGeometry): CalloutChip {
    const at = lengthOf(plane);
    const underFirstRow =
        riichiChipEdgeFacingTile(plane, { rowOrSideColumn: 0, seat: "bottom" }, "below") +
        compassRiverRise(at);
    const room = at("hand-top") - at("own-meld-rise") - CHIP_OWN_HAND_GAP - underFirstRow;
    const most = CHIP_RIVER_TILE_HEIGHTS_MOST * at("rh");
    return room < CHIP_RIVER_TILE_HEIGHTS_LEAST * at("rh")
        ? { fitsUnderFirstRow: false, height: most }
        : { fitsUnderFirstRow: true, height: Math.min(most, room) };
}

function riichiChipSide(
    { rowOrSideColumn, seat }: RiichiPlace,
    { fitsUnderFirstRow }: CalloutChip,
): ScreenSide {
    if (isSideSeat(seat)) {
        const overLaterTiles = rowOrSideColumn < RIVER_ROW_SIZE / 2;
        return overLaterTiles === (seat === "left") ? "below" : "above";
    }
    if (seat === "top") {
        return rowOrSideColumn === 0 ? "above" : "below";
    }
    return rowOrSideColumn === 0 && fitsUnderFirstRow ? "below" : "above";
}

function riichiCalloutMiddle(plane: BoardGeometry, place: RiichiPlace, chip: CalloutChip): number {
    const side = riichiChipSide(place, chip);
    const edge = riichiChipEdgeFacingTile(plane, place, side);
    return edge + (side === "above" ? -chip.height / 2 : chip.height / 2);
}

function calloutChipValues(plane: BoardGeometry): [string, string][] {
    const chip = calloutChip(plane);
    return [
        ["--geo-callout-text", px(chip.height / CHIP_HEIGHT_TO_TYPE)],
        ...SEAT_POSITIONS.flatMap((seat) =>
            Array.from(
                { length: RIICHI_ROWS_OR_SIDE_COLUMNS[seat] },
                (_unused, rowOrSideColumn): [string, string] => [
                    `--geo-shown-riichi-${seat}-${rowOrSideColumn}`,
                    px(riichiCalloutMiddle(plane, { rowOrSideColumn, seat }, chip)),
                ],
            ),
        ),
    ];
}

/** Each plate's frame on the screen as its seat turns it: along its line, and down its box toward the seat's hand. */
const PLATE_AXES: Readonly<Record<SeatPosition, readonly [PlanePoint, PlanePoint]>> = {
    bottom: [
        { left: 1, top: 0 },
        { left: 0, top: 1 },
    ],
    left: [
        { left: 0, top: 1 },
        { left: -1, top: 0 },
    ],
    right: [
        { left: 0, top: -1 },
        { left: 1, top: 0 },
    ],
    top: [
        { left: -1, top: 0 },
        { left: 0, top: -1 },
    ],
};

function stickerSide(plane: BoardGeometry): number {
    const grown = STICKER_SIDE_TILES * (plane.lengths["rw"] ?? 0) - STICKER_SIDE_OFFSET;
    return Math.min(Math.max(grown, STICKER_SIDE_MIN), STICKER_SIDE_MAX);
}

function stickerPickerSide(plane: BoardGeometry): number {
    return Math.max(stickerSide(plane) * STICKER_PICKER_SHARE, STICKER_SIDE_MIN);
}

/**
 * Where a seat's sticker card's centre stands: beside its plate on the field side, centred along the plate's length,
 * past half the pill, a gap and half the card's side toward the table's centre, so the card leaves the name in view.
 */
function stickerSpot(plane: BoardGeometry, seat: SeatPosition): PlanePoint {
    const at = lengthOf(plane);
    const fieldward = at("plate-pill-h") / 2 + STICKER_PLATE_GAP + stickerSide(plane) / 2;
    const placed = platePoint(plane, seat, [at(`plate-${seat}-w`) / 2, -fieldward]);
    const [along] = PLATE_AXES[seat];
    const half = stickerSide(plane) / 2;
    return SEAT_POSITIONS.filter((other) => other !== seat).reduce(
        (spot, other) => clearedAlong({ half, spot }, pillBox(plane, other), along),
        placed,
    );
}

/** A seat's pill on the board: its plate's line from its start to its far end, as tall as the pill around its centre. */
function pillBox(plane: BoardGeometry, seat: SeatPosition): BoardRect {
    const at = lengthOf(plane);
    const half = at("plate-pill-h") / 2;
    const start = platePoint(plane, seat, [0, -half]);
    const end = platePoint(plane, seat, [at(`plate-${seat}-w`), half]);
    return {
        bottom: Math.max(start.top, end.top),
        left: Math.min(start.left, end.left),
        right: Math.max(start.left, end.left),
        top: Math.min(start.top, end.top),
    };
}

const WAITS_PLATE_GAP = 6;
const WAITS_BY_RIVER = 0.6;

function waitsTile(plane: BoardGeometry): number {
    return Math.max(FACE_FLOOR, WAITS_BY_RIVER * lengthOf(plane)("rw"));
}

function waitsMiddle(plane: BoardGeometry, seat: SeatPosition): number {
    const { bottom, top } = pillBox(plane, seat);
    const middle = (top + bottom) / 2;
    const clear = WAITS_PLATE_GAP + (TILE_ASPECT * waitsTile(plane)) / 2;
    const {
        "norths-left": leftNorths,
        "norths-right": rightNorths,
        "norths-top": topNorths,
    } = plane.areas;
    const edge = LYING_BODY.edge * lengthOf(plane)("norths-tile");
    if (seat === "right" && rightNorths !== undefined && topNorths !== undefined) {
        const over = Math.min(middle, rightNorths.top - clear);
        const roomOver = over - clear + WAITS_PLATE_GAP >= topNorths.bottom + edge;
        return roomOver ? over : Math.max(middle, rightNorths.bottom + edge + clear);
    }
    if (seat === "left" && leftNorths !== undefined) {
        return Math.max(middle, leftNorths.bottom + edge + clear);
    }
    return middle;
}

function waitsSpot(plane: BoardGeometry, seat: SeatPosition): PlanePoint {
    const pill = pillBox(plane, seat);
    const growsRight = seat === "bottom" || seat === "left";
    return {
        left: growsRight ? pill.right + WAITS_PLATE_GAP : pill.left - WAITS_PLATE_GAP,
        top: waitsMiddle(plane, seat),
    };
}

const NORTH_COUNTS = [1, 2, 3, 4];

function waitsPastNorths(plane: BoardGeometry, seat: "bottom" | "top", laid: number): number {
    const { left } = waitsSpot(plane, seat);
    const rack = plane.areas[`norths-${seat}`];
    if (rack === undefined) {
        return left;
    }
    const taken = Math.min(laid * lengthOf(plane)("norths-tile"), rack.right - rack.left);
    return seat === "bottom"
        ? Math.max(left, rack.left + taken + WAITS_PLATE_GAP)
        : Math.min(left, rack.right - taken - WAITS_PLATE_GAP);
}

interface PlacedSquare {
    readonly half: number;
    readonly spot: PlanePoint;
}

function covers({ half, spot }: PlacedSquare, box: BoardRect): boolean {
    return (
        spot.left - half < box.right &&
        box.left < spot.left + half &&
        spot.top - half < box.bottom &&
        box.top < spot.top + half
    );
}

/**
 * A card's centre (`spot`, `half` its side either way) moved along its own plate's line (`along`) just far enough to
 * stand a gap clear of another seat's pill it would cover, whichever way is shorter; where it covers none, as it is.
 */
function clearedAlong(
    { half, spot }: PlacedSquare,
    pill: BoardRect,
    along: PlanePoint,
): PlanePoint {
    if (!covers({ half, spot }, pill)) {
        return spot;
    }
    if (along.left !== 0) {
        const back = pill.left - STICKER_PLATE_GAP - (spot.left + half);
        const forth = pill.right + STICKER_PLATE_GAP - (spot.left - half);
        return { ...spot, left: spot.left + (-back < forth ? back : forth) };
    }
    const back = pill.top - STICKER_PLATE_GAP - (spot.top + half);
    const forth = pill.bottom + STICKER_PLATE_GAP - (spot.top - half);
    return { ...spot, top: spot.top + (-back < forth ? back : forth) };
}

function offPocketControls(
    { half, spot }: PlacedSquare,
    {
        furiten,
        pillTop,
        switches,
    }: { readonly furiten: BoardRect; readonly pillTop: number; readonly switches: BoardRect },
): PlanePoint {
    if (!covers({ half, spot }, furiten) && !covers({ half, spot }, switches)) {
        return spot;
    }
    const top = furiten.top - STICKER_PLATE_GAP - half;
    return top - half >= pillTop
        ? { ...spot, top }
        : { ...spot, left: switches.right + STICKER_PLATE_GAP + half };
}

/**
 * Where the square that anchors a seat's sticker control stands: beside its plate on the field side, a gap off the
 * pill, its far edge level with the pill's far end, so the control grows into the table from its plate's corner. Where a pocket board's furiten mark or play switches
 * would cover it, it stands over them along the pill, or past the switches where the pill leaves no room over them.
 */
function stickerMuteSpot(plane: BoardGeometry, seat: SeatPosition): PlanePoint {
    const at = lengthOf(plane);
    const fieldward = at("plate-pill-h") / 2 + STICKER_PLATE_GAP + STICKER_MUTE_SIZE / 2;
    const half = STICKER_MUTE_SIZE / 2;
    const spot = platePoint(plane, seat, [at(`plate-${seat}-w`) - half, -fieldward]);
    const { furiten, switches } = plane.areas;
    if (plane.arrangement !== "pocket" || furiten === undefined || switches === undefined) {
        return spot;
    }
    return offPocketControls(
        { half, spot },
        {
            furiten,
            pillTop: platePoint(plane, seat, [0, 0]).top,
            switches,
        },
    );
}

/**
 * A point in a seat's plate's turned frame: `alongBy` along its line from where its pill starts, and `outBy` from the
 * pill's centre line toward the seat's hand (negative toward the table's centre). From the corner the plate's turned
 * box starts at (`plate-<seat>-x/y`), the pill starts `plate-<seat>-along` along, its centre line half the box down
 * less the rise that lifts it.
 */
function platePoint(
    plane: BoardGeometry,
    seat: SeatPosition,
    [alongBy, outBy]: readonly [number, number],
): PlanePoint {
    const at = lengthOf(plane);
    const [along, down] = PLATE_AXES[seat];
    const alongAt = at(`plate-${seat}-along`) + alongBy;
    const downAt = at("badge-h") / 2 - at(`plate-${seat}-rise`) + outBy;
    return {
        left: at(`plate-${seat}-x`) + alongAt * along.left + downAt * down.left,
        top: at(`plate-${seat}-y`) + alongAt * along.top + downAt * down.top,
    };
}

function px(value: number): string {
    return `${value}px`;
}

function pointValues(name: string, { left, top }: PlanePoint): [string, string][] {
    return [
        [`${name}-x`, px(left)],
        [`${name}-y`, px(top)],
    ];
}

function pieceTransform(view: TableView): string {
    return view.tableTop === 0 ? "none" : `translate(0px, ${px(view.tableTop)})`;
}

/** The tallest a top hand's standing back shows, in its widths, whatever the camera's tilt. */
const TOP_BACK_SHOWN_ASPECT = 1.34;

function topHandValues(view: TableView): [string, string][] {
    const depth = TILE_ASPECT + TOP_HAND_EDGE_SHARE;
    const foot = depth * (view.plane.lengths["opponent-tile"] ?? view.plane.lengths["rw"] ?? 0);
    const concealedDown = Math.min(1, TOP_BACK_SHOWN_ASPECT / depth);
    function standingOnFoot(down: number): string {
        return `matrix(1, 0, 0, ${down}, 0, ${view.tableTop + foot * (1 - down)})`;
    }
    return [
        ["--geo-camera-top-hand", standingOnFoot(concealedDown)],
        ["--geo-camera-top-hand-revealed", standingOnFoot(1)],
        ["--geo-top-hand-back-scale", String(concealedDown)],
    ];
}

const SCREEN_ONLY_LENGTHS = new Set(["table-h", "table-top"]);

/** How many lines the top seat's rack of Norths wraps into. */
function topNorthRows({ lengths }: BoardGeometry): number {
    const { "norths-tile": tile, "norths-top-line": line } = lengths;
    return tile === undefined || line === undefined
        ? 1
        : Math.round((Math.max(...NORTH_COUNTS) * tile) / line);
}

function boardViewValues(view: TableView): [string, string][] {
    const { centre, "strip-left": stripLeft, "strip-right": stripRight } = view.pieces;
    const shownCorners = {
        bl: { left: centre.left, top: centre.bottom },
        br: { left: centre.right, top: centre.bottom },
        tl: { left: centre.left, top: centre.top },
        tr: { left: centre.right, top: centre.top },
    };
    return [
        ["--geo-table-top", px(view.tableTop)],
        ["--geo-shown-lane-left-x", px(stripLeft.right)],
        ["--geo-shown-lane-right-x", px(stripRight.left)],
        ...Object.entries(shownCorners).flatMap(([corner, point]) =>
            pointValues(`--geo-shown-centre-${corner}`, point),
        ),
        ...SEAT_POSITIONS.flatMap((seat) =>
            pointValues(`--geo-shown-callout-${seat}`, calloutSpot(view.plane, seat)),
        ),
        ...calloutChipValues(view.plane),
        ...SEAT_POSITIONS.flatMap((seat) =>
            pointValues(`--geo-sticker-${seat}`, stickerSpot(view.plane, seat)),
        ),
        ["--geo-sticker-side", px(stickerSide(view.plane))],
        ["--geo-sticker-picker-side", px(stickerPickerSide(view.plane))],
        ...SEAT_POSITIONS.flatMap((seat) =>
            pointValues(`--geo-sticker-mute-${seat}`, stickerMuteSpot(view.plane, seat)),
        ),
        ["--geo-sticker-mute-size", px(STICKER_MUTE_SIZE)],
        ["--geo-norths-top-rows", String(topNorthRows(view.plane))],
        ["--geo-waits-tile", px(waitsTile(view.plane))],
        ...SEAT_POSITIONS.flatMap((seat) =>
            pointValues(`--geo-waits-${seat}`, waitsSpot(view.plane, seat)),
        ),
        ...NORTH_COUNTS.flatMap((laid): [string, string][] => [
            [
                `--geo-waits-bottom-norths-${laid}-x`,
                px(waitsPastNorths(view.plane, "bottom", laid)),
            ],
            [`--geo-waits-top-norths-${laid}-x`, px(waitsPastNorths(view.plane, "top", laid))],
        ]),
    ];
}

function surfaceViewValues(view: TableView): [string, string][] {
    const { plane } = view;
    return [
        ...Object.entries(plane.lengths)
            .filter(([name]) => !SCREEN_ONLY_LENGTHS.has(name) && !isDecisionLength(name))
            .map(([name, length]): [string, string] => [`--geo-${name}`, px(length)]),
        ["--geo-shell-columns", plane.tracks.columns],
        ["--geo-shell-rows", plane.tracks.rows],
        ...TABLE_PIECES.map((piece): [string, string] => [
            `--geo-camera-${piece}`,
            pieceTransform(view),
        ]),
        ...topHandValues(view),
    ];
}

export { boardViewValues, pillBox, surfaceViewValues, tableView };
export type { TableView };
