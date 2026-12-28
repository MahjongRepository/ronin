import { type Box, describeBox, findOverlaps, intersects } from "../boxes.ts";
import { ACTION, boardCase, documentCase } from "../cases.ts";
import {
    type BoardOptions,
    type BoardRun,
    type PageCase,
    type Surface,
    type Viewport,
} from "../model.ts";
import {
    CHROME_PHONE,
    FLOOR,
    FULLSCREEN_PHONE,
    LAPTOPS,
    LAPTOP_WINDOW,
    LARGE_DESKTOP,
    MID_DESKTOP,
    NARROW_DESKTOP,
    NOTCH_PHONE,
    SAFARI_PHONE,
    SQUARE_DESKTOP,
    TALL_WINDOW,
    ULTRAWIDE,
    WIDER_PHONES,
    WORST_CASES,
} from "../viewports.ts";
import {
    BADGE_ANCHORS,
    badgeAnchors,
    checkBadgePlaces,
    checkBadgeTaps,
    checkMenuButtons,
    checkPlatesClear,
    checkTopBadgeAlignment,
    checkTurnCue,
    checkWaitsClear,
    measureTurnCues,
} from "./board-badges.ts";
import { checkCenterContent, checkCenterScale, checkDiffLabel } from "./board-center.ts";
import {
    checkBoardContent,
    checkCallouts,
    checkDerivedProportions,
    checkFaces,
    checkHandReach,
    checkHandScale,
    checkLocalHand,
    checkNorthsCounts,
    checkNorthsFaces,
    checkPlacement,
    checkRiverGaps,
    checkSideMeldsApart,
    checkStripsApart,
} from "./board-layout.ts";
import { checkSeparatedHandDepth } from "./hand-depth.ts";

const SANMA_VIEWPORTS: readonly string[] = [FLOOR, SAFARI_PHONE, CHROME_PHONE, MID_DESKTOP];
const SANMA_DENSE_VIEWPORTS: readonly string[] = [
    ...SANMA_VIEWPORTS,
    NOTCH_PHONE,
    SQUARE_DESKTOP,
    TALL_WINDOW,
    LARGE_DESKTOP,
];

function sanmaCase(
    name: string,
    query: string,
    extra: readonly string[],
    options: BoardOptions = {},
): PageCase {
    return {
        ...boardCase(`board-sanma-${name}`, query, extra),
        ...options,
        at: SANMA_VIEWPORTS,
        seats: 3,
    };
}

function sanmaNorthsCase(seat: "bottom" | "left" | "right" | "top"): PageCase {
    const holdsPrompt = seat !== "bottom";
    return sanmaCase(
        `norths-${seat}`,
        `?state=sanma_norths_${seat}&kita=corner&offers=${holdsPrompt ? "no_chi" : "none"}&dora=corner`,
        [...(holdsPrompt ? [ACTION] : []), `.board-norths--${seat} .tile`, ".meld .tile"],
        { longNames: true },
    );
}

function sanmaSpreadCase(name: string, state: string, taken: readonly string[]): PageCase {
    return sanmaCase(name, `?state=${state}&kita=corner&offers=kita_turn`, [
        ACTION,
        ...["bottom", ...taken].map((seat) => `.board-norths--${seat} .tile`),
    ]);
}

/** Every seat's Norths at their densest: all closed hands at a turn, or four melds a seat, counted beside each. */
function sanmaCountsCase(name: string, state: string): PageCase {
    return {
        ...sanmaCase(
            name,
            `?state=${state}&kita=corner`,
            [".board-norths--bottom .board-norths__count"],
            {
                longNames: true,
            },
        ),
        at: SANMA_DENSE_VIEWPORTS,
    };
}

/** Every seat's Norths racked by its plate, as the reader's setting lays them, a prompt's buttons over the table. */
function sanmaRacksCase(name: string, state: string): PageCase {
    return {
        ...sanmaCase(
            name,
            `?state=${state}&kita=plate&offers=no_chi&dora=corner`,
            [ACTION, ".board-rack .tile", ".meld .tile"],
            { longNames: true },
        ),
        at: SANMA_DENSE_VIEWPORTS,
    };
}

const PANEL = [".board-overlay__panel"];

const SANMA_BOARD_PAGES: readonly PageCase[] = [
    sanmaSpreadCase("left-vacant", "sanma_spread", ["right", "top"]),
    sanmaSpreadCase("top-vacant", "sanma_spread_top_vacant", ["right", "left"]),
    sanmaSpreadCase("right-vacant", "sanma_spread_right_vacant", ["top", "left"]),
    sanmaNorthsCase("bottom"),
    sanmaNorthsCase("right"),
    sanmaNorthsCase("top"),
    sanmaNorthsCase("left"),
    sanmaCountsCase("closed", "sanma_closed"),
    sanmaCountsCase("closed-top-vacant", "sanma_closed_top_vacant"),
    sanmaCountsCase("full-top-vacant", "sanma_full_top_vacant"),
    sanmaCountsCase("full-right-vacant", "sanma_full_right_vacant"),
    sanmaRacksCase("racks-left-vacant", "sanma_full"),
    sanmaRacksCase("racks-top-vacant", "sanma_full_top_vacant"),
    sanmaRacksCase("racks-right-vacant", "sanma_full_right_vacant"),
    sanmaCase("callouts", "?state=sanma_spread_right_vacant&callout=riichi", [".board-callout"], {
        showsCallouts: true,
    }),
    sanmaCase("round-end", "?state=sanma_norths_right&overlay=round_end", PANEL, {
        longNames: true,
    }),
    sanmaCase("round-end-top-vacant", "?state=sanma_norths_left&overlay=round_end", PANEL, {
        longNames: true,
    }),
    sanmaCase("round-end-right-vacant", "?state=sanma_norths_top&overlay=round_end", PANEL, {
        longNames: true,
    }),
    sanmaCase("game-end", "?state=sanma_norths_right&overlay=game_end", PANEL, { longNames: true }),
];

/**
 * The board's worst cases. The full hands with five offers bind the decisions' band and the worst case is the densest table, so
 * both stand at the viewports guarding a path of the layout, as the fullest strips (four open kans a seat) do where a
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
    { ...documentCase("storybook", "/play/storybook", ".storybook .tile") },
    {
        ...documentCase("storybook-hand", "/play/storybook/hand", ".storybook .hand .tile"),
    },
    {
        ...documentCase(
            "storybook-discards",
            "/play/storybook/discards",
            ".storybook .discards .tile",
        ),
    },
    {
        ...documentCase("storybook-melds", "/play/storybook/melds", ".storybook .meld .tile"),
    },
    {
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
        ...boardCase("board-callouts-riichi-rows", "?state=riichi_rows&callout=riichi", [
            ".board-callout--riichi",
            ".discard-tile-riichi",
        ]),
        at: [SAFARI_PHONE, MID_DESKTOP, NARROW_DESKTOP],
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
    ...SANMA_BOARD_PAGES,
];

/**
 * Below this width a desktop window is best-effort (the spec's support tiers), and a whole name may not fit its lane;
 * a phone may shorten names too, since they matter less than the table.
 */
const PRIMARY_DESKTOP_WIDTH = 1100;

function keepsNamesWhole(viewport: Viewport, screen: Box): boolean {
    return viewport.desktop && screen.width >= PRIMARY_DESKTOP_WIDTH;
}

/**
 * The board as a whole: its content inside its box and readable, the table's surface clear of the aside, the board on
 * the page, the hovered badge's label, every badge's tap area on a supported screen, and in landscape on a supported screen the own hand, the rivers' and strips'
 * gaps, the badges, the page's corner and the side hands' reserved reach.
 */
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
        checkBadgeTaps(board, options.seats ?? 4, report);
    }
    if (!viewport.supported) {
        return;
    }
    checkLocalHand(board, { floor: viewport.ownTileFloor, screen }, report);
    checkRiverGaps(board, report);
    checkPlatesClear(board, report);
    checkWaitsClear(board, report);
    checkStripsApart(board, report);
    if (viewport.desktop) {
        checkSideMeldsApart(board, report);
    }
    checkTopBadgeAlignment(board, report);
    BADGE_ANCHORS.keep(report, badgeAnchors(board));
    checkMenuButtons(board, screen, report);
    checkFaces(board, viewport, report);
    checkNorthsFaces(board, report);
    checkNorthsCounts(board, report);
    checkHandReach(board, report);
    checkHandScale(board, report);
    checkDerivedProportions(board, viewport.name, report);
    report.expect(
        board.wrappedNames.length === 0,
        `names wrapping onto multiple lines: ${board.wrappedNames.join(", ")}`,
    );
    if (board.family === "phone") {
        const shortenedBots = board.cutNames.filter((name) =>
            /^ai-(?:easy|medium)-\d$/u.test(name),
        );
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
