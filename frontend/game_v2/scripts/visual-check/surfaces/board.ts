import { type Page } from "playwright";

import { RIVER_ROW_SIZE } from "../../../src/entities/tile/lib/river-shape.ts";
import { LYING_BODY } from "../../../src/entities/tile/lib/tile-body.ts";
import { type BoardMeasure, isFurnitureOverlap, ownRiverUnderDecisions } from "../board-measure.ts";
import {
    type Box,
    EPSILON,
    type GroupedBox,
    MIN_ACTION_SIZE,
    type Point,
    type Size,
    boxCorners,
    contains,
    convexHull,
    describeBox,
    describeQuad,
    describeSize,
    findOverlaps,
    intersects,
    longSide,
    near,
    polygonGap,
    sameBox,
} from "../boxes.ts";
import { ACTION, boardCase, documentCase } from "../cases.ts";
import {
    type BoardOptions,
    type BoardRun,
    type PageCase,
    type PageMeasure,
    PageRecord,
    type PageReport,
    type Surface,
    type TaskResult,
    type Viewport,
} from "../model.ts";
import { MIN_TEXT_PX } from "../text.ts";
import {
    CHROME_PHONE,
    FLOOR,
    FULLSCREEN_PHONE,
    LAPTOPS,
    LAPTOP_WINDOW,
    MID_DESKTOP,
    NARROW_DESKTOP,
    NOTCH_PHONE,
    SAFARI_PHONE,
    SQUARE_DESKTOP,
    ULTRAWIDE,
    UPRIGHT_PHONE,
    WIDER_PHONES,
    WORST_CASES,
} from "../viewports.ts";
import { checkSeparatedHandDepth } from "./hand-depth.ts";

/**
 * The smallest face-up tile on the table in landscape, in CSS pixels, readable at a glance: a river's, another seat's
 * hand's or melds'. The geometry's own floor is lower (a 2px river tile), which is how a phone's browser box shipped
 * unreadable, so the check pins the face.
 */
const MIN_FACE: Size = { height: 17, width: 13 };

/**
 * The least visible gap between two seats' rivers, and between a river and the centre, in CSS pixels, measured between
 * the tiles' shown corners: rivers never touch each other or the centre, so each reads as its seat's block (a phone's
 * composition keeps 0.3 of a river tile, 6px on the 667x375 floor; a desktop's 0.15).
 */
const MIN_RIVER_GAP = 3;

/** What may stand over a hide-stickers button for a moment: what the player opened, or a decision's own control. */
const OVER_STICKER_MUTE =
    ".board-overlay, .game-menu__panel, .sticker-picker__panel, .play-switches__names, .decision-controls__action, .board-notice";

/** A badge's pill keeps at least this far off any tile on the table (px). */
const PLATE_TILE_GAP = 4;
const PLATE_WAITS_GAP = 6;

/** How far under its floor a face the camera shows may measure: sub-pixel rounding of its box, never the camera's. */
const SHOWN_FACE_SLACK = 0.25;
/**
 * The least gap between an opponent's strip and any river, so neither reads as a row of the other: 8px drawn on a 2x
 * screen, which a browser-boxed phone's top strip keeps from an added kan's stack (more would cost its river tile).
 */
const MIN_STRIP_GAP = 4;

function boxGap(first: Box, second: Box): number {
    return Math.max(
        second.left - (first.left + first.width),
        first.left - (second.left + second.width),
        second.top - (first.top + first.height),
        first.top - (second.top + second.height),
    );
}

/** Each badge's fixed coordinates by seat, where a page measured a board in landscape (`checkBadgePlaces`). */
const BADGE_ANCHORS = new PageRecord<Readonly<Record<string, number>>>();

const DOCUMENT_AT = { at: [UPRIGHT_PHONE] } as const;

/**
 * The board's worst cases. The full hands with five offers bind the decisions' band and the worst case is the densest table, so
 * both stand at the viewports guarding a path of the layout, as the longest strips (four open kans a seat) do where a
 * strip binds and the riichi call at every seat where a call's words do; a story they cover in a harsher form is left
 * out (full rivers, concealed hands, a tsumo at every seat), and every other dense story is checked once at the
 * floor, where density binds, or also where its own path does.
 */
const PAGES: readonly PageCase[] = [
    ...["concealed_hands", "full_hands"].map((state): PageCase => ({
        at: [MID_DESKTOP, FLOOR],
        check: checkSeparatedHandDepth,
        kind: "own",
        name: `board-hand-depth-${state}`,
        path: `/play/storybook/board?state=${state}`,
        required: { visible: [".board-strip--right .hand .tile"] },
    })),
    { ...documentCase("storybook", "/play/storybook", ".storybook .tile"), ...DOCUMENT_AT },
    {
        ...documentCase("storybook-hand", "/play/storybook/hand", ".storybook .hand .tile"),
        ...DOCUMENT_AT,
    },
    {
        ...documentCase(
            "storybook-discards",
            "/play/storybook/discards",
            ".storybook .discards .tile",
        ),
        ...DOCUMENT_AT,
    },
    {
        ...documentCase("storybook-melds", "/play/storybook/melds", ".storybook .meld .tile"),
        ...DOCUMENT_AT,
    },
    {
        ...DOCUMENT_AT,
        kind: "document",
        name: "storybook-stickers",
        path: "/play/storybook/stickers",
        required: {
            visible: [".storybook-sticker .sticker-card", ".storybook .sticker-picker__sticker"],
        },
    },
    {
        ...boardCase("board-callouts-riichi", "?state=worst&callout=riichi", [".board-callout"]),
        at: [FLOOR, MID_DESKTOP, NARROW_DESKTOP],
        longNames: true,
        showsCallouts: true,
    },
    {
        ...boardCase("board-callouts-adjacent", "?state=riichi_latest&callout=riichi&offers=five", [
            ".board-callout",
            ".discard-tile--last.discard-tile-riichi",
            ACTION,
        ]),
        at: [FLOOR, LAPTOP_WINDOW],
        showsCallouts: true,
    },
    {
        ...boardCase("board-twenty-discards", "?state=full_rivers&offers=five", [ACTION]),
        at: [FLOOR, MID_DESKTOP],
    },
    {
        ...boardCase("board-worst", "?state=worst", [
            ".board-strip .meld",
            ".board-dora .tile",
            ".nameplate--away",
        ]),
        at: [FLOOR, NOTCH_PHONE, FULLSCREEN_PHONE, MID_DESKTOP, NARROW_DESKTOP, SQUARE_DESKTOP],
        contrast: true,
        longNames: true,
    },
    {
        ...boardCase("board-compass-dora", "?state=worst&dora=compass", [
            ".board-center .board-dora--compass .tile__body",
            ".board-river--top .tile",
            ".board-river--bottom .tile",
        ]),
        at: [...WORST_CASES, SAFARI_PHONE, CHROME_PHONE],
        longNames: true,
    },
    {
        ...boardCase("board-worst-offers", "?state=worst&offers=five", [
            ACTION,
            ".board-strip .meld",
        ]),
        at: [...WORST_CASES, ULTRAWIDE, SAFARI_PHONE, CHROME_PHONE],
        longNames: true,
    },
    {
        ...boardCase("board-full-hands", "?state=full_hands&offers=five", [ACTION]),
        at: [
            ...WORST_CASES,
            LAPTOP_WINDOW,
            NARROW_DESKTOP,
            SQUARE_DESKTOP,
            ...LAPTOPS,
            ...WIDER_PHONES,
        ],
    },
    {
        ...boardCase("board-full-hands-riichi", "?state=full_hands&offers=riichi", [
            `${ACTION}[aria-pressed="true"]`,
            ".decision-controls__bank",
        ]),
        at: [FLOOR, LAPTOP_WINDOW],
    },
    {
        ...boardCase("board-stickers", "?state=stickers", [
            ".board-sticker",
            ".board-sticker-picker .sticker-picker__toggle",
        ]),
        at: [FLOOR, MID_DESKTOP],
    },
    boardCase("board-mixed-hands-a", "?state=mixed_hands_a", [".board-strip .meld"]),
    boardCase("board-mixed-hands-b", "?state=mixed_hands_b", [".board-strip .meld"]),
    boardCase("board-mixed-hands-c", "?state=mixed_hands_c", [".board-strip .meld"]),
    {
        ...boardCase("board-kans-a", "?state=kans_a&callout=every", [
            ".board-strip .meld",
            ".board-callout",
        ]),
        longNames: true,
        showsCallouts: true,
    },
    {
        ...boardCase("board-kans-b", "?state=kans_b&callout=triple_ron", [
            ".board-strip .meld",
            ".board-callout--ron",
            ".discard-tile--last",
        ]),
        longNames: true,
        showsCallouts: true,
    },
    {
        ...boardCase("board-worst-bank", "?state=worst&offers=bank", [
            ACTION,
            ".decision-controls__bank--draining",
        ]),
        longNames: true,
    },
    {
        ...boardCase("board-kans-c", "?state=kans_c&offers=five", [ACTION, ".board-strip .meld"]),
        at: [FLOOR, LAPTOP_WINDOW, NARROW_DESKTOP, ...LAPTOPS, ...WIDER_PHONES],
        longNames: true,
    },
];

const OWN_DISCARDS_UNDER_DECISIONS = "bottom-discards-under-decisions";
/** The spec's accepted overlap: a decision control over the own river's tiles. */
const ACCEPTED_OVERLAPS: ReadonlySet<string> = new Set(
    [["actions", OWN_DISCARDS_UNDER_DECISIONS]].map((pair) => pair.toSorted().join(" x ")),
);

const OWN_HAND = "bottom-hand";
const RIVER_AREA = /-discards$/u;
const STRIP_AREA = /-(?:hand|melds)$/u;

/** Whether the pair is a river and a seat's melds or an opponent's hand, which meet the latest discard only at rest. */
function isStripRiverPair(pair: string): boolean {
    const groups = pair.split(" x ");
    return (
        groups.some((group) => RIVER_AREA.test(group)) &&
        groups.some((group) => STRIP_AREA.test(group) && group !== OWN_HAND)
    );
}

/**
 * The areas that overlap, but for the spec's accepted overlaps: the decisions over the own river, and a plate. A river
 * meets a strip with its latest discard at rest, as it lies once the next discard comes.
 */
function findAreaOverlaps(board: BoardMeasure): string[] {
    const ownUnderDecisions = ownRiverUnderDecisions(board);
    const grouped = board.grouped.map((entry) => {
        if (
            entry.group === "bottom-discards" &&
            ownUnderDecisions.some((tile) => sameBox(tile, entry.box))
        ) {
            return { ...entry, group: OWN_DISCARDS_UNDER_DECISIONS };
        }
        return entry;
    });
    const resting = [
        ...grouped.filter(({ group }) => !RIVER_AREA.test(group)),
        ...board.restingRiverTiles.map(({ box, group }) => ({ box, group: `${group}-discards` })),
    ];
    return [
        ...findOverlaps(grouped).filter((pair) => !isStripRiverPair(pair)),
        ...findOverlaps(resting).filter(isStripRiverPair),
    ].filter((pair) => !ACCEPTED_OVERLAPS.has(pair) && !isFurnitureOverlap(pair));
}

function checkBoardContent(board: BoardMeasure, report: PageReport): void {
    const { boardClient: client, boardScroll: scroll } = board;
    report.expect(
        scroll.width <= client.width + EPSILON && scroll.height <= client.height + EPSILON,
        `board content overflows its box: scroll ${describeSize(scroll)} > client ${describeSize(client)}`,
    );
    report.expect(
        board.tiles.length > 0 && board.hiddenTiles === 0,
        `${board.hiddenTiles} hidden tile(s)`,
    );
    const outside = board.tiles.filter(({ box }) => !contains(board.board, box));
    report.expect(outside.length === 0, `${outside.length} tile(s) outside the board`);
    const strayPlates = board.nameplates.filter((plate) => !contains(board.board, plate));
    report.expect(strayPlates.length === 0, `${strayPlates.length} nameplate(s) outside the board`);
    const overlaps = findAreaOverlaps(board);
    report.expect(overlaps.length === 0, `areas overlap: ${overlaps.join(", ")}`);
    report.expect(
        board.clippedWords.length === 0,
        `text cut short: ${board.clippedWords.join(", ")}`,
    );

    const small = board.fonts.filter((font) => font.px < MIN_TEXT_PX);
    report.expect(board.fonts.length > 0, "no board text measured");
    report.expect(
        small.length === 0,
        `text under ${MIN_TEXT_PX}px: ${small.map((font) => `${font.name} ${font.px}px`).join(", ")}`,
    );
}

function checkAside(board: BoardMeasure, frame: Box, report: PageReport): void {
    const { aside } = board;
    if (aside === null) {
        return;
    }
    report.expect(!intersects(aside.box, board.board), "the aside overlaps the board");
    report.expect(
        contains(frame, aside.box),
        `the aside ${describeBox(aside.box)} leaves the page`,
    );
    const scrolls = aside.scroll.height > aside.box.height + EPSILON;
    report.expect(
        !scrolls || aside.overflowY === "auto" || aside.overflowY === "scroll",
        "the aside's controls overflow it with no way to scroll to them",
    );
}

/**
 * The board stays on the screen, and the aside beside it on the screen, or on the page where a storybook's switches lie below the board.
 */
function checkPlacement(
    board: BoardMeasure,
    { measure, screen }: { readonly measure: PageMeasure; readonly screen: Box },
    report: PageReport,
): void {
    const pageExtent = { height: measure.scrollHeight, left: 0, top: 0, width: measure.innerWidth };
    report.expect(
        contains(screen, board.board),
        `the board ${describeBox(board.board)} leaves the viewport`,
    );
    const asideBelow =
        board.aside !== null &&
        board.aside.story &&
        board.aside.box.top >= board.board.top + board.board.height - EPSILON;
    checkAside(board, asideBelow ? pageExtent : screen, report);
}

/**
 * The local hand stays on the screen, at least the viewport's floor where it has one (a phone's tap target), and its
 * tiles are never smaller than any river, other seat's hand or meld, or dora tile. Its sizes are the
 * tiles' slots, the tap targets, so a held-back face's recess inside its slot does not count, but a smaller slot does.
 */
function checkLocalHand(
    board: BoardMeasure,
    { floor, screen }: { readonly floor: Size | undefined; readonly screen: Box },
    report: PageReport,
): void {
    const hidden = board.localTiles.filter((tile) => !contains(screen, tile));
    report.expect(hidden.length === 0, `${hidden.length} local hand tile(s) outside the viewport`);
    const unread = board.localTileSizes.filter(
        (tile) => !Number.isFinite(tile.width) || !Number.isFinite(tile.height),
    );
    report.expect(
        unread.length === 0,
        `${unread.length} local hand tile(s) whose slot could not be measured (no .hand-tile)`,
    );
    if (floor !== undefined) {
        const small = board.localTileSizes.filter(
            (tile) => tile.width < floor.width - EPSILON || tile.height < floor.height - EPSILON,
        );
        report.expect(
            small.length === 0,
            `local hand tiles under ${describeSize(floor)}: ${small.map(describeSize).join(", ")}`,
        );
    }
    const smallestOwn = Math.min(
        ...board.localTileSizes.map((tile) => Math.max(tile.width, tile.height)),
    );
    const largestOther = Math.max(0, ...board.otherTiles.map(longSide));
    report.expect(
        smallestOwn >= largestOther - EPSILON,
        `a local hand tile (${smallestOwn.toFixed(1)}px) is smaller than another tile on the board (${largestOther.toFixed(1)}px)`,
    );
}

/**
 * A side strip's full hand, as its place reserves it whatever the seat holds and as the table's camera shows it, stays
 * clear of the furiten mark, the play switches and the decision's controls and timer on the board (the cog reserves no
 * room, a panel's controls stand over the board it covers): a full concealed hand is the strips' binding capacity.
 */
function checkHandReach(board: BoardMeasure, report: PageReport): void {
    const controls = [
        ...board.switches.map((control) => control.box),
        ...(board.decisionBand?.buttons ?? []),
        ...(board.timer === null ? [] : [board.timer]),
        ...(board.furiten === null ? [] : [board.furiten]),
    ];
    const unread = board.handReach.filter((reach) => reach.quad.length === 0);
    report.expect(
        unread.length === 0,
        `a side hand's full reach could not be read (--geo-full-reach, --bh): ${unread.map((reach) => reach.group).join(", ")}`,
    );
    const crowded = board.handReach.filter(
        (reach) =>
            reach.quad.length > 0 &&
            controls.some((control) => polygonGap(reach.quad, boxCorners(control)) === 0),
    );
    report.expect(
        crowded.length === 0,
        `a side hand's full reach meets the furiten mark, a switch or a decision control: ${crowded.map((reach) => `${reach.group} ${describeQuad(reach.quad)}`).join(", ")}`,
    );
}

/** An opponent's concealed hand stands at the river tile's size (the spec's Proportions). */
function checkHandScale(board: BoardMeasure, report: PageReport): void {
    const { hands, river } = board.tileScale;
    if (river === null) {
        return;
    }
    const off = hands.filter((width) => Math.abs(width - river) > 0.5);
    report.expect(
        off.length === 0,
        `opponent hand tiles off the river tile's ${river}px width: ${off.slice(0, 3).join(", ")}px`,
    );
}

/** The derived proportions the gate holds at a reference viewport, as the spec's Proportions table gives them. */
interface DerivedProportions {
    /** River tile width over own hand tile width: the own hand leads the river by this ratio. */
    readonly riverToOwn: number;
    /** The pinwheel's gap, in river tiles, between a river and the centre and between neighbouring rivers. */
    readonly riverGap: number;
    /** The top river's gap to the centre where it also holds the tile edge its rows drop toward the centre. */
    readonly topRiverGap?: number;
}

/**
 * The derived proportions the gate holds, at the three reference viewports the spec derives them for (Proportions),
 * each within `DERIVED_TOLERANCE`: a drift past it changes the approved composition. The spec's other ratios are left to
 * review; the opponent's hand at the river tile holds everywhere (`checkHandScale`).
 */
const DERIVED: ReadonlyMap<string, DerivedProportions> = new Map([
    [FLOOR, { riverGap: 0.32, riverToOwn: 0.51, topRiverGap: 0.74 }],
    [NOTCH_PHONE, { riverGap: 0.29, riverToOwn: 0.49, topRiverGap: 0.71 }],
    [MID_DESKTOP, { riverGap: 0.16, riverToOwn: 0.77, topRiverGap: 0.56 }],
]);
const DERIVED_TOLERANCE = 0.02;

/**
 * How far a whole-pixel length may stand off a derived share at its reference (px): the geometry lays the river tile, the
 * own tile and the pinwheel's gaps in whole pixels, so a river tile's step moves each by up to a pixel.
 */
const WHOLE_PIXEL = 1;

/**
 * How many pixels of own tile a phone's solve may give for a larger river tile (`board-constants.ts`'s
 * `PHONE_OWN_GIVEN_FOR_RIVER`, not importable here; the spec's joint solve).
 */
const PHONE_OWN_GIVEN_FOR_RIVER = 2;

/** How far apart two boxes stand: the larger of their gaps across and down, 0 where they touch or overlap. */
function separation(first: Box, second: Box): number {
    const across = Math.max(
        second.left - (first.left + first.width),
        first.left - (second.left + second.width),
    );
    const down = Math.max(
        second.top - (first.top + first.height),
        first.top - (second.top + second.height),
    );
    return Math.max(0, across, down);
}

/** Each seat's river that holds a settled tile, by its nearest one's distance from the centre, in pixels. */
function riverGapsFromCenter(board: BoardMeasure, center: Box): ReadonlyMap<string, number> {
    const gaps = new Map<string, number>();
    for (const { box, group } of board.settledRiverTiles) {
        gaps.set(group, Math.min(gaps.get(group) ?? Infinity, separation(box, center)));
    }
    return gaps;
}

/**
 * At a reference viewport, the own hand tile leads the river tile by the spec's ratio, every seat's river that holds a
 * tile stands the pinwheel's gap from the centre, and no two seats' rivers stand closer than that gap (a sparse river
 * stands farther from its neighbour, so that gap has no upper bound). The river tile and the gaps are whole pixels, so
 * each may stand a pixel off its share beyond the tolerance, and a phone's river tile may stand at the ratio of an own
 * tile up to `PHONE_OWN_GIVEN_FOR_RIVER` larger, the own tile the solve gave for it.
 */
function checkDerivedProportions(board: BoardMeasure, viewport: string, report: PageReport): void {
    const derived = DERIVED.get(viewport);
    const { own, river } = board.tileScale;
    if (derived === undefined || river === null || own === null) {
        return;
    }
    const ownGiven = board.family === "phone" ? PHONE_OWN_GIVEN_FOR_RIVER : 0;
    const slack = DERIVED_TOLERANCE * own + WHOLE_PIXEL;
    const leastRiver = derived.riverToOwn * own - slack;
    const mostRiver = derived.riverToOwn * (own + ownGiven) + slack;
    report.expect(
        river >= leastRiver && river <= mostRiver,
        `the river tile is ${(river / own).toFixed(3)} of the own tile (${river.toFixed(1)}px / ${own.toFixed(1)}px), not ${derived.riverToOwn} (${leastRiver.toFixed(1)}px to ${mostRiver.toFixed(1)}px)`,
    );
    const { center } = board;
    const gapSlack = Math.max(DERIVED_TOLERANCE * river, WHOLE_PIXEL);
    if (center !== null) {
        const off = [...riverGapsFromCenter(board, center)].filter(([seat, gap]) => {
            if (board.compassDora !== null && (seat === "top" || seat === "bottom")) {
                return false;
            }
            const share =
                seat === "top" ? (derived.topRiverGap ?? derived.riverGap) : derived.riverGap;
            const expected = river * share + (board.compassDora === null ? 0 : 2);
            return Math.abs(gap - expected) > gapSlack;
        });
        report.expect(
            off.length === 0,
            `rivers off the pinwheel's ${derived.riverGap} of a river tile from the centre: ${off.map(([seat, gap]) => `${seat} ${(gap / river).toFixed(3)} (${gap.toFixed(1)}px)`).join(", ")}`,
        );
    }
    const least = (derived.riverGap - DERIVED_TOLERANCE) * river;
    const crowded = new Set<string>();
    for (const [index, first] of board.riverTiles.entries()) {
        for (const second of board.riverTiles.slice(index + 1)) {
            if (first.group !== second.group && separation(first.box, second.box) < least) {
                crowded.add([first.group, second.group].toSorted().join(" x "));
            }
        }
    }
    report.expect(
        crowded.size === 0,
        `rivers closer than ${derived.riverGap} of a river tile (${least.toFixed(1)}px): ${[...crowded].join(", ")}`,
    );
}

/**
 * Every river's tiles and another seat's face-up tiles stay readable in landscape: at the face floor, or on a browser
 * box with its bars shown at the river tile its geometry test pins for it, so a regression under that still fails.
 */
function checkFaces(board: BoardMeasure, viewport: Viewport, report: PageReport): void {
    const floor: Size = viewport.barsShown?.riverFloor ?? MIN_FACE;
    function underFloor(tile: Box): boolean {
        const sideways = tile.width > tile.height;
        const across = sideways ? floor.height : floor.width;
        const down = (sideways ? floor.width : floor.height) * LYING_BODY.topShare;
        return tile.width < across - SHOWN_FACE_SLACK || tile.height < down - SHOWN_FACE_SLACK;
    }
    const smallRiver = board.riverTiles.filter(({ box }) => underFloor(box));
    report.expect(
        smallRiver.length === 0,
        `river tiles under ${describeSize(floor)} (${board.tileScale.river}px river tile): ${smallRiver
            .slice(0, 3)
            .map(({ box, group }) => `${group} ${describeBox(box)}`)
            .join(", ")}`,
    );
    const small = board.opponentFaces.filter((tile) => underFloor(tile));
    report.expect(
        small.length === 0,
        `face-up tiles of other seats under ${describeSize(floor)}: ${small.slice(0, 3).map(describeBox).join(", ")}`,
    );
}

/** The settings cog sits on the board and the screen, large enough to tap. */
function checkSettingsCog(board: BoardMeasure, screen: Box, report: PageReport): void {
    for (const cog of board.menu) {
        report.expect(
            contains(board.board, cog) && contains(screen, cog),
            `the settings cog ${describeBox(cog)} is off the board or screen`,
        );
        report.expect(
            cog.width >= MIN_ACTION_SIZE - EPSILON && cog.height >= MIN_ACTION_SIZE - EPSILON,
            `the settings cog is under ${MIN_ACTION_SIZE}x${MIN_ACTION_SIZE}: ${describeBox(cog)}`,
        );
    }
}

/** Every badge is a control: its tap area, the plate's button, meets the control floor whatever its pill's size. */
function checkBadgeTaps(board: BoardMeasure, report: PageReport): void {
    const expected = 4;
    const small = board.nameplates.filter(
        (plate) =>
            plate.width < MIN_ACTION_SIZE - EPSILON || plate.height < MIN_ACTION_SIZE - EPSILON,
    );
    report.expect(
        board.nameplates.length === expected && small.length === 0,
        `badge tap areas under ${MIN_ACTION_SIZE}x${MIN_ACTION_SIZE} (${board.nameplates.length} of ${expected} shown): ${small.map(describeBox).join(", ")}`,
    );
}

/**
 * The seats the board cues as in turn, as painted, never by their state's class: the centre's edge lit on their side
 * (shown, its edge's line opaque and of some width), and their badge's pill underlined (an opaque inset shadow, the pill shown).
 */
interface TurnCues {
    readonly bars: readonly string[];
    readonly badges: readonly string[];
    readonly ownBadgeShown: boolean;
    /** A panel says no round plays: a replay's seating, a round's result or the game's end, never the opening screen. */
    readonly roundOver: boolean;
}

function measureTurnCues(page: Page): Promise<TurnCues> {
    return page.evaluate(() => {
        const board = document.querySelector(".game-board");
        // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
        function seatOf(element: Element, block: string): string {
            return (
                new RegExp(`${block}--(?<seat>bottom|right|top|left)\\b`, "u").exec(
                    element.className,
                )?.groups?.seat ?? "?"
            );
        }
        // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
        function opaque(colour: string): boolean {
            const channels = (/\((?<inner>[^)]*)\)/u.exec(colour)?.groups?.inner ?? "")
                .split(/[\s,/]+/u)
                .filter((channel) => channel !== "");
            const alpha = channels.length >= 4 ? Number.parseFloat(channels[3]) : 1;
            return colour !== "" && colour !== "transparent" && alpha > 0;
        }
        // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
        function shown(element: Element): boolean {
            return element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
        }
        const bars = [...(board?.querySelectorAll(".board-center__seat") ?? [])].filter((seat) => {
            const bar = getComputedStyle(seat, "::after");
            return (
                shown(seat) &&
                bar.content !== "none" &&
                bar.display !== "none" &&
                bar.visibility === "visible" &&
                Number.parseFloat(bar.opacity) > 0 &&
                Number.parseFloat(bar.width) > 0 &&
                Number.parseFloat(bar.height) > 0 &&
                Number.parseFloat(bar.borderBottomWidth) > 0 &&
                opaque(bar.borderBottomColor)
            );
        });
        const underlined = [...(board?.querySelectorAll(".nameplate") ?? [])].filter((plate) => {
            const pill = plate.querySelector(".nameplate__pill");
            if (pill === null || !shown(pill)) {
                return false;
            }
            const cue = getComputedStyle(pill, "::after");
            return (
                cue.visibility === "visible" &&
                Number.parseFloat(cue.width) > 0 &&
                Number.parseFloat(cue.height) > 0 &&
                opaque(cue.backgroundColor)
            );
        });
        const ownPlate = board?.querySelector(".nameplate--bottom");
        return {
            badges: underlined.map((plate) => seatOf(plate, "nameplate")),
            bars: bars.map((seat) => seatOf(seat, "board-center__seat")),
            ownBadgeShown: ownPlate?.checkVisibility() === true,
            roundOver:
                board?.querySelector(
                    ".board-overlay :is(.round-end-result, .seating:not(:has(.seating__confirm)))",
                ) !== null,
        };
    });
}

/**
 * One cue for the seat in turn: at most one seat's bar drawn on the centre, the same seat's badge underlined and no
 * other's, exactly one while a decision is open on the board with no panel over it (a round plays), and none under
 * a replay's seating, a round's result or the game's end (no round plays); the live opening screen stands over a
 * round in play, its dealer cued.
 */
function checkTurnCue(cues: TurnCues, board: BoardMeasure, report: PageReport): void {
    const cuedByBadge = cues.bars.filter((seat) => seat !== "bottom" || cues.ownBadgeShown);
    report.expect(
        cues.bars.length <= 1 && cuedByBadge.join(", ") === cues.badges.join(", "),
        `turn cues on more than one seat or apart: bars ${cues.bars.join(", ") || "none"}, badges ${cues.badges.join(", ") || "none"}`,
    );
    if (cues.roundOver) {
        report.expect(
            cues.bars.length + cues.badges.length === 0,
            `a seat cued in turn under a panel where no round plays: bars ${cues.bars.join(", ") || "none"}, badges ${cues.badges.join(", ") || "none"}`,
        );
    }
    if (board.timer !== null && board.overlay === null) {
        report.expect(
            cues.bars.length === 1,
            `a round plays with ${cues.bars.length} seat(s) cued in turn, not one`,
        );
    }
}

/**
 * The rivers keep their pinwheel's gaps: no river's tile comes within a few pixels of another seat's river or of the
 * centre, so a dense board still reads as four blocks, never one pile (look spec, Rivers).
 */
function checkRiverGaps(board: BoardMeasure, report: PageReport): void {
    const touching = new Set<string>();
    const shownGap = MIN_RIVER_GAP;
    if (!Number.isFinite(board.edgeShare)) {
        throw new Error("the board writes no --tile-edge-share");
    }
    const drawn = board.riverQuads.map(({ group, quad }) => ({
        group,
        shape: withDrawnEdge(quad, board.edgeShare),
    }));
    for (const [index, first] of drawn.entries()) {
        for (const second of drawn.slice(index + 1)) {
            if (first.group !== second.group && polygonGap(first.shape, second.shape) < shownGap) {
                touching.add([first.group, second.group].toSorted().join(" x "));
            }
        }
        if (board.centerQuad !== null && polygonGap(first.shape, board.centerQuad) < shownGap) {
            touching.add(`${first.group} x center`);
        }
    }
    report.expect(
        touching.size === 0,
        `rivers within ${shownGap}px of each other or the centre: ${[...touching].join(", ")}`,
    );
}

function withDrawnEdge(quad: readonly Point[], share: number): readonly Point[] {
    const lefts = quad.map(({ left }) => left);
    const tops = quad.map(({ top }) => top);
    const width = Math.max(...lefts) - Math.min(...lefts);
    const height = Math.max(...tops) - Math.min(...tops);
    const edge = share * (height > width ? width : (width * 3) / 4);
    return convexHull([...quad, ...quad.map(({ left, top }) => ({ left, top: top + edge }))]);
}

function checkPlatesClear(board: BoardMeasure, report: PageReport): void {
    function touching(parts: readonly GroupedBox[], gap: number, part: string): string[] {
        return parts.flatMap(({ box: shown, group }) =>
            board.tiles
                .filter(({ box: tile }) => near(shown, tile, gap))
                .map((tile) => `${group} ${part} x ${tile.group} tile`),
        );
    }
    const pills = touching(board.platePills, PLATE_TILE_GAP, "plate");
    report.expect(
        pills.length === 0,
        `plates within ${PLATE_TILE_GAP}px of a tile: ${[...new Set(pills)].join(", ")}`,
    );
}

function checkWaitsClear(board: BoardMeasure, report: PageReport): void {
    const touching = board.waitsRows.filter(({ box: row, group }) =>
        board.platePills.some(
            (pill) => pill.group === group && near(row, pill.box, PLATE_WAITS_GAP - EPSILON),
        ),
    );
    report.expect(
        touching.length === 0,
        `waits within ${PLATE_WAITS_GAP}px of their plate: ${touching.map(({ group }) => group).join(", ")}`,
    );
}

/**
 * An opponent's strip stands apart from the rivers, so its backs or faces never read as a river's row (look spec); the
 * latest discard counts at rest, the gap it lies apart by gone with the next discard.
 */
function checkStripsApart(board: BoardMeasure, report: PageReport): void {
    const adjacent = new Map<string, number>();
    for (const strip of board.stripTiles) {
        for (const river of board.restingRiverTiles) {
            if (near(strip.box, river.box, MIN_STRIP_GAP)) {
                const pair = `${strip.group} strip x ${river.group} river`;
                const gap = boxGap(strip.box, river.box);
                adjacent.set(pair, Math.min(gap, adjacent.get(pair) ?? gap));
            }
        }
    }
    report.expect(
        adjacent.size === 0,
        `strips within ${MIN_STRIP_GAP}px of a river: ${[...adjacent].map(([pair, gap]) => `${pair} ${gap.toFixed(1)}px`).join(", ")}`,
    );
}

async function checkStickerMutes(page: Page, report: PageReport): Promise<void> {
    const covered = await page.evaluate(
        (allowedOver) =>
            [...document.querySelectorAll(".game-board .board-sticker-mute")].flatMap((mute) => {
                const { height, left, top, width } = mute.getBoundingClientRect();
                const blockers = [0.15, 0.5, 0.85].flatMap((across) =>
                    [0.15, 0.5, 0.85].flatMap((down) => {
                        const hit = document.elementFromPoint(
                            left + width * across,
                            top + height * down,
                        );
                        return hit !== null &&
                            (mute.contains(hit) || hit.closest(allowedOver) !== null)
                            ? []
                            : [hit?.getAttribute("class") ?? "nothing"];
                    }),
                );
                return blockers.length === 0
                    ? []
                    : [`${mute.className} under ${[...new Set(blockers)].join(", ")}`];
            }),
        OVER_STICKER_MUTE,
    );
    report.expect(
        covered.length === 0,
        `hide-stickers button(s) that take no press: ${covered.join("; ")}`,
    );
}

function badgeAnchors(board: BoardMeasure): Readonly<Record<string, number>> {
    return Object.fromEntries(
        board.badges.flatMap(({ box, group }) => [
            [`${group} badge's left edge`, box.left],
            [`${group} badge's top edge`, box.top],
        ]),
    );
}

function checkTopBadgeAlignment(board: BoardMeasure, report: PageReport): void {
    const top = board.platePills.find(({ group }) => group === "top")?.box;
    const right = board.platePills.find(({ group }) => group === "right")?.box;
    if (!top || !right) {
        return;
    }
    const topEnd = top.left + top.width;
    const rightEdge = right.left + right.width;
    report.expect(
        Math.abs(topEnd - rightEdge) <= EPSILON,
        `the top badge's pill ends at ${topEnd.toFixed(1)}px, the right one's at ${rightEdge.toFixed(1)}px`,
    );
}

/**
 * A call shown by its seat stays on the board and never lies over the local hand's tiles, which take the taps; it may
 * cover a decision control, the timer or what an open offer refers to, for the moment it shows.
 */
function checkCallouts(board: BoardMeasure, options: BoardOptions, report: PageReport): void {
    const outside = board.callouts.filter((callout) => !contains(board.board, callout));
    report.expect(outside.length === 0, `${outside.length} call(s) off the board`);
    if (options.showsCallouts === true) {
        report.expect(board.calloutPeaks.length > 0, "no call to measure as it enters");
    }
    if (options.showsCallouts === true || board.callouts.length > 0) {
        report.expect(board.calloutEntranceFound, "no callout-show keyframes to measure calls by");
    }
    const peaksOutside = board.calloutPeaks.filter((peak) => !contains(board.board, peak));
    report.expect(
        peaksOutside.length === 0,
        `call(s) off the board as they enter: ${peaksOutside.map(describeBox).join(", ")}`,
    );
    const overHand = board.callouts.filter((callout) =>
        board.localTiles.some((tile) => intersects(callout, tile)),
    );
    report.expect(
        overHand.length === 0,
        `call(s) over the local hand: ${overHand.map(describeBox).join(", ")}`,
    );
}

/** One piece of the label: its text, whether it shows, its box and the part of it its clipping ancestors leave. */
interface LabelPiece {
    readonly text: string;
    readonly shown: boolean;
    readonly box: Box;
    readonly visible: Box | null;
}

/**
 * The centre's label for the badge whose differences show (a hovered badge's on a hovering screen): that badge's name and wind letter, the label's pieces, its font size and the name's width on one line.
 */
interface DiffLabelMeasure {
    readonly seat: string;
    readonly name: string;
    readonly windLetter: string;
    readonly fontPx: number;
    readonly nameWidth: number;
    readonly label: LabelPiece;
    readonly vs: LabelPiece;
    readonly slot: LabelPiece;
    readonly nameText: LabelPiece;
    readonly wind: LabelPiece;
    readonly otherLabelsShown: number;
    readonly center: Box;
    readonly centerPieces: readonly Box[];
}

type DiffLabelRead =
    | { readonly kind: "none"; readonly labelsShown: number }
    | { readonly kind: "unreadable"; readonly why: string }
    | ({ readonly kind: "label" } & DiffLabelMeasure);

function measureDiffLabel(page: Page): Promise<DiffLabelRead> {
    return page.evaluate(() => {
        // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
        function box(rect: DOMRect | Box): Box {
            return {
                height: rect.height,
                left: rect.left + window.scrollX,
                top: rect.top + window.scrollY,
                width: rect.width,
            };
        }
        // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
        function shown(element: Element): boolean {
            const rect = element.getBoundingClientRect();
            return (
                rect.width >= 1 &&
                rect.height >= 1 &&
                element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
            );
        }
        // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
        function piece(element: Element | null): LabelPiece {
            if (element === null) {
                return {
                    box: { height: 0, left: 0, top: 0, width: 0 },
                    shown: false,
                    text: "",
                    visible: null,
                };
            }
            const rect = element.getBoundingClientRect();
            let { bottom, left, right, top } = rect;
            for (let above = element.parentElement; above !== null; above = above.parentElement) {
                const style = getComputedStyle(above);
                if (style.overflowX !== "visible" || style.overflowY !== "visible") {
                    const outer = above.getBoundingClientRect();
                    left = Math.max(left, outer.left);
                    top = Math.max(top, outer.top);
                    right = Math.min(right, outer.right);
                    bottom = Math.min(bottom, outer.bottom);
                }
            }
            return {
                box: box(rect),
                shown: shown(element),
                text: element.textContent.replaceAll(/\s+/gu, " ").trim(),
                visible:
                    right - left >= 1 && bottom - top >= 1
                        ? box({ height: bottom - top, left, top, width: right - left })
                        : null,
            };
        }
        const labels = [...document.querySelectorAll(".board-center__diff-label")];
        const plate = matchMedia("(hover: hover)").matches
            ? document.querySelector(".nameplate:hover")
            : null;
        if (plate === null) {
            return { kind: "none" as const, labelsShown: labels.filter(shown).length };
        }
        const seat = /nameplate--(?<seat>bottom|right|top|left)\b/u.exec(plate.className)?.groups
            ?.seat;
        const label = document.querySelector(`.board-center__diff-label--${seat ?? "none"}`);
        const name = label?.querySelector(".board-center__diff-name") ?? null;
        const center = document.querySelector(".board-center");
        const context = document.createElement("canvas").getContext("2d");
        if (
            seat === undefined ||
            label === null ||
            name === null ||
            center === null ||
            context === null
        ) {
            return {
                kind: "unreadable" as const,
                why: "no label, name or centre for the shown badge",
            };
        }
        const nameStyle = getComputedStyle(name);
        context.font = `${nameStyle.fontStyle} ${nameStyle.fontWeight} ${nameStyle.fontSize} ${nameStyle.fontFamily}`;
        return {
            center: box(center.getBoundingClientRect()),
            centerPieces: [
                ...center.querySelectorAll(
                    ".board-center__round, .board-center__counts, .board-center__score-line",
                ),
            ]
                .filter(shown)
                .map((element) => box(element.getBoundingClientRect())),
            fontPx: Number.parseFloat(getComputedStyle(label).fontSize),
            kind: "label" as const,
            label: piece(label),
            name: plate.getAttribute("title") ?? "",
            nameText: piece(name),
            nameWidth: context.measureText(name.textContent).width,
            otherLabelsShown: labels.filter((other) => other !== label && shown(other)).length,
            seat,
            slot: piece(label.querySelector(".board-center__diff-slot")),
            vs: piece(label.querySelector(".board-center__diff-vs")),
            wind: piece(label.querySelector(".board-center__diff-wind")),
            windLetter:
                center
                    .querySelector(`.board-center__seat--${seat} .board-center__wind`)
                    ?.textContent.trim() ?? "",
        };
    });
}

/**
 * How far, in CSS pixels, the name's width measured on a canvas may part from its line's width before the label's
 * choice between the name and the wind is held to it: within it, the layout's own choice stands.
 */
const NAME_FIT_TOLERANCE = 1;

/** Each seat wind's name by the letter its side of the centre shows. */
const WIND_NAMES: ReadonlyMap<string, string> = new Map([
    ["E", "East"],
    ["S", "South"],
    ["W", "West"],
    ["N", "North"],
]);

/** Whether `inner` lies inside `outer`, within a pixel. */
function within(outer: Box, inner: Box): boolean {
    const grownOuter = {
        height: outer.height + 2,
        left: outer.left - 1,
        top: outer.top - 1,
        width: outer.width + 2,
    };
    return contains(grownOuter, inner);
}

/** Whether a piece shows whole: displayed, and no clipping ancestor cuts any of it. */
function wholeShown(piece: LabelPiece): boolean {
    return piece.shown && piece.visible !== null && within(piece.visible, piece.box);
}

/**
 * While a badge's differences show, the centre shows that badge's label alone, at a readable size: "vs" and, on the
 * line under it, the seat's whole name where it fits that line, else the seat's own wind, each wholly shown, inside
 * the centre and clear of the wall's count and every score. With no badge's differences showing, no label shows.
 */
async function checkDiffLabel(page: Page, report: PageReport): Promise<void> {
    const read = await measureDiffLabel(page);
    if (read.kind === "none") {
        report.expect(
            read.labelsShown === 0,
            `${read.labelsShown} differences label(s) show with no badge hovered`,
        );
        return;
    }
    if (read.kind === "unreadable") {
        report.expect(false, `the hovered badge's label could not be read: ${read.why}`);
        return;
    }
    const where = `the ${read.seat} badge's label`;
    report.expect(read.otherLabelsShown === 0, `another seat's label shows beside ${where}`);
    report.expect(
        wholeShown(read.label),
        `${where} is not shown whole: ${describeBox(read.label.box)}`,
    );
    report.expect(
        read.fontPx >= MIN_TEXT_PX,
        `${where} is ${read.fontPx}px, under ${MIN_TEXT_PX}px`,
    );
    report.expect(
        read.vs.text === "vs" && wholeShown(read.vs),
        `${where} does not show "vs" whole`,
    );
    const spare = read.slot.box.width - read.nameWidth;
    const fits = Math.abs(spare) <= NAME_FIT_TOLERANCE ? read.wind.visible === null : spare > 0;
    const expected = fits ? read.nameText : read.wind;
    const expectedText = fits
        ? read.name
        : (WIND_NAMES.get(read.windLetter) ?? `wind "${read.windLetter}"`);
    report.expect(
        expected.text === expectedText &&
            wholeShown(expected) &&
            within(read.slot.box, expected.box),
        `${where} does not show "${expectedText}" whole on its line (name ${read.nameWidth.toFixed(1)}px, line ${read.slot.box.width.toFixed(1)}px): it shows "${expected.text}" at ${describeBox(expected.box)}`,
    );
    const other = fits ? read.wind : read.nameText;
    report.expect(
        other.visible === null,
        `${where} shows "${other.text}" beside "${expectedText}"`,
    );
    report.expect(
        contains(read.center, read.label.box),
        `${where} ${describeBox(read.label.box)} leaves the centre ${describeBox(read.center)}`,
    );
    const crowded = read.centerPieces.filter((piece) => intersects(piece, read.label.box));
    report.expect(
        crowded.length === 0,
        `${where} ${describeBox(read.label.box)} meets the centre's ${crowded.map(describeBox).join(", ")}`,
    );
}

/** Badge anchors hold across decisions; revealing the top hand changes its body's height and its badge's baseline. */
function checkBadgePlaces(results: readonly TaskResult[]): string[] {
    const first = new Map<string, { page: string; value: number }>();
    const failures: string[] = [];
    for (const { page, report, viewport } of results.filter((result) =>
        result.page.startsWith("decisions-"),
    )) {
        for (const [edge, value] of Object.entries(BADGE_ANCHORS.read(report) ?? {})) {
            const key = `${viewport}: ${edge}`;
            const reference = first.get(key);
            if (reference === undefined) {
                first.set(key, { page, value });
            } else if (Math.abs(value - reference.value) > EPSILON) {
                failures.push(
                    `${key} stands at ${value.toFixed(1)}px on ${page}, at ${reference.value.toFixed(1)}px on ${reference.page}`,
                );
            }
        }
    }
    return failures;
}

/**
 * A landscape phone's centre at its least, whatever its river tile asks (`board-constants.ts`'s, not importable here),
 * less the 1px it may give the top river's edge (`board-geometry.ts`'s `CENTRE_EDGE_GIVE`).
 */
const PHONE_CENTRE_LEAST: Size = { height: 68 - 1, width: 100 };
/** A desktop's centre's height in river tiles (`board-constants.ts`'s `DESKTOP_CENTRE_TILES`, not importable here). */
const DESKTOP_CENTRE_TILES = 4.5;

function isLandscapePhone(viewport: Viewport): boolean {
    return !viewport.desktop && !viewport.portrait;
}

function checkCompassDora(
    wall: NonNullable<BoardMeasure["compassDora"]>,
    { center, centerTexts }: Readonly<{ center: Box; centerTexts: readonly GroupedBox[] }>,
    report: PageReport,
): void {
    const { indicators } = wall;
    report.expect(
        indicators.length === 5,
        `middle wall has ${indicators.length} indicators, expected five`,
    );
    const [first] = indicators;
    if (first === undefined) {
        return;
    }
    const tileWidth = first.width;
    const start = center.left + (center.width - 5 * tileWidth) / 2;
    for (const [index, tile] of indicators.entries()) {
        report.expect(
            Math.abs(tile.width - tileWidth) <= SHOWN_FACE_SLACK &&
                Math.abs(tile.left - (start + index * tileWidth)) <= EPSILON &&
                Math.abs(tile.top - first.top) <= SHOWN_FACE_SLACK,
            `middle dora ${index + 1} at ${describeBox(tile)} should stand ${tileWidth.toFixed(1)}px wide in a row centred across ${describeBox(center)}`,
        );
    }
    const row: Box = {
        height: Math.max(...indicators.map((tile) => tile.height)),
        left: first.left,
        top: first.top,
        width: indicators.length * tileWidth,
    };
    report.expect(
        contains(center, row),
        `middle dora ${describeBox(row)} should stand inside the compass ${describeBox(center)}`,
    );
    const crossed = centerTexts.filter(({ box }) => box.width > 0 && intersects(box, row));
    report.expect(
        crossed.length === 0,
        `middle dora ${describeBox(row)} cover the compass's ${crossed.map(({ group }) => group).join(", ")}`,
    );
    const round = centerTexts.find(({ group }) => group.startsWith("board-center__round"));
    report.expect(
        round === undefined || row.top + row.height <= round.box.top + EPSILON,
        `middle dora ${describeBox(row)} should stand above the round ${round === undefined ? "" : describeBox(round.box)}`,
    );
    const top = wall.rivers.filter(({ group }) => group === "top");
    const bottom = wall.rivers.filter(({ group }) => group === "bottom");
    if (top.length === 0 || bottom.length === 0) {
        return;
    }
    const above = center.top - Math.max(...top.map(({ box }) => box.top + box.height));
    const below = Math.min(...bottom.map(({ box }) => box.top)) - center.top - center.height;
    report.expect(
        above >= MIN_RIVER_GAP && below >= MIN_RIVER_GAP && Math.abs(above - below) <= EPSILON,
        `the compass needs equal river clearance, measured ${above.toFixed(1)}px above and ${below.toFixed(1)}px below`,
    );
}

function checkCenterScale(board: BoardMeasure, viewport: Viewport, report: PageReport): void {
    const { tileScale } = board;
    const { center } = board;
    report.expect(center !== null, "the centre is measurable");
    if (center === null || tileScale.river === null) {
        return;
    }
    const riverRow = RIVER_ROW_SIZE * tileScale.river;
    if (board.compassDora !== null) {
        checkCompassDora(board.compassDora, { center, centerTexts: board.centerTexts }, report);
        const expectedWidth = isLandscapePhone(viewport)
            ? Math.max(riverRow, PHONE_CENTRE_LEAST.width)
            : riverRow;
        report.expect(
            Math.abs(center.width - expectedWidth) <= EPSILON && center.height + EPSILON >= 48,
            `middle compass ${describeSize(center)} must span the river row and be at least 48px tall`,
        );
        return;
    }
    if (isLandscapePhone(viewport)) {
        const leastWidth = Math.max(riverRow, PHONE_CENTRE_LEAST.width);
        report.expect(
            center.width + EPSILON >= leastWidth,
            `centre ${describeSize(center)} is narrower than ${leastWidth}px`,
        );
        report.expect(
            center.height + EPSILON >= PHONE_CENTRE_LEAST.height,
            `centre ${describeSize(center)} is shorter than ${PHONE_CENTRE_LEAST.height}px`,
        );
        return;
    }
    const desktopHeight = DESKTOP_CENTRE_TILES * tileScale.river;
    report.expect(
        Math.abs(center.width - riverRow) <= EPSILON &&
            Math.abs(center.height - desktopHeight) <= EPSILON,
        `centre ${describeSize(center)} is not a six-tile row wide by four and a half river tiles tall (${riverRow}x${desktopHeight}px)`,
    );
}

/** How tall a single line of the counts stands at most, in its own font size. */
const ONE_LINE_EMS = 1.6;

/** A centre narrower than this (px, the next six river tiles past 108) may wrap its counts: they need about 48px. */
const ONE_LINE_LEAST_CENTRE_WIDTH = 114;

/**
 * A landscape phone's centre holds its round and counts inside its box, and the counts stay on one line unless the
 * centre is among the narrowest, which may wrap them.
 */
function checkCenterContent(board: BoardMeasure, viewport: Viewport, report: PageReport): void {
    const { center, centerTexts, fonts } = board;
    if (center === null || !isLandscapePhone(viewport)) {
        return;
    }
    const shown = centerTexts.filter(({ box }) => box.width > 0);
    const round = shown.find(({ group }) => group.startsWith("board-center__round"));
    const counts = shown.find(({ group }) => group.startsWith("board-center__counts"));
    for (const piece of [round, counts]) {
        report.expect(
            piece === undefined || contains(center, piece.box),
            `${piece?.group ?? "a centre text"} ${piece === undefined ? "" : describeBox(piece.box)} is outside the centre ${describeBox(center)}`,
        );
    }
    const countsPx = fonts.find(({ name }) => name === "board-center__counts")?.px;
    if (
        center.width < ONE_LINE_LEAST_CENTRE_WIDTH ||
        counts === undefined ||
        countsPx === undefined
    ) {
        return;
    }
    report.expect(
        counts.box.height < ONE_LINE_EMS * countsPx,
        `the centre's counts wrap: ${counts.box.height.toFixed(1)}px tall at ${countsPx}px text`,
    );
}

/**
 * The board as a whole: its content inside its box and readable, the table's surface clear of the aside, the board on
 * the page, the hovered badge's label, every badge's tap area on a supported screen, and in landscape on a supported screen the own hand, the rivers' and strips'
 * gaps, the badges, the page's corner and the side hands' reserved reach.
 */
/**
 * Below this width a desktop window is best-effort (the spec's support tiers), and a whole name may not fit its lane;
 * a phone may shorten names too, since they matter less than the table.
 */
const PRIMARY_DESKTOP_WIDTH = 1100;

function keepsNamesWhole(viewport: Viewport, screen: Box): boolean {
    return viewport.desktop && screen.width >= PRIMARY_DESKTOP_WIDTH;
}

async function checkBoard({
    board,
    measure,
    options,
    page,
    report,
    screen,
    viewport,
}: BoardRun): Promise<void> {
    checkBoardContent(board, report);
    await checkDiffLabel(page, report);
    report.expect(
        board.aside === null || board.zones === null || !intersects(board.zones, board.aside.box),
        `the table's surface ${board.zones === null ? "" : describeBox(board.zones)} reaches under the aside`,
    );
    if (viewport.supported) {
        checkCenterScale(board, viewport, report);
        checkCenterContent(board, viewport, report);
        const crowded = findOverlaps(board.centerTexts);
        report.expect(crowded.length === 0, `centre pieces overlap: ${crowded.join(", ")}`);
    }
    checkCallouts(board, options, report);
    checkPlacement(board, { measure, screen }, report);
    checkTurnCue(await measureTurnCues(page), board, report);
    if (viewport.supported) {
        checkBadgeTaps(board, report);
        await checkStickerMutes(page, report);
    }
    if (!viewport.supported) {
        return;
    }
    checkLocalHand(board, { floor: viewport.ownTileFloor, screen }, report);
    checkRiverGaps(board, report);
    checkPlatesClear(board, report);
    checkWaitsClear(board, report);
    checkStripsApart(board, report);
    checkTopBadgeAlignment(board, report);
    BADGE_ANCHORS.keep(report, badgeAnchors(board));
    checkSettingsCog(board, screen, report);
    checkFaces(board, viewport, report);
    checkHandReach(board, report);
    checkHandScale(board, report);
    checkDerivedProportions(board, viewport.name, report);
    report.expect(
        board.wrappedNames.length === 0,
        `names wrapping onto multiple lines: ${board.wrappedNames.join(", ")}`,
    );
    if (board.family === "phone") {
        const shortenedBots = board.cutNames.filter((name) => /^ai-tsumogiri-\d$/u.test(name));
        report.expect(
            shortenedBots.length === 0,
            `bot names cut short: ${shortenedBots.join(", ")}`,
        );
    }
    if (options.longNames !== true && keepsNamesWhole(viewport, screen)) {
        report.expect(board.cutNames.length === 0, `names cut short: ${board.cutNames.join(", ")}`);
    }
}

/** The table: the storybooks of tiles and boards, dense and sparse, and the face's fallback. */
export const boardSurface: Surface = {
    checkBoard,
    checkResults: checkBadgePlaces,
    pages: PAGES,
};
