import { describe, expect, it } from "vitest";

import {
    LIVE_SLOTS,
    NO_INSETS,
    REPLAY_SLOTS,
    SEATED_SLOTS,
    UNPLACED,
    displacesNothing,
    overlaps,
    shownPlate,
    slotAreas,
    stickersSquare,
    tenths,
} from "#tests/fixtures/board-geometry";
import {
    cogSquare,
    fullscreenSquare,
    leaveSquare,
    riverReserves,
} from "#tests/fixtures/board-rects";
import {
    LARGE_CHROME_HEIGHT,
    LARGE_CHROME_WIDTH,
    PAGE_GUTTER,
    PHONE_HEIGHT,
    SIDE_LANE_GAP,
    SMALL_CHROME_WIDTH,
} from "@/entities/table/lib/board-constants";
import { type BoardGeometry, boardGeometry } from "@/entities/table/lib/board-geometry";
import { desktopPlanMisfits } from "@/entities/table/lib/board-geometry-desktop";
import {
    type BoardBox,
    type BoardInput,
    type BoardRect,
    type BoardSlots,
} from "@/entities/table/lib/board-geometry-frame";
import { placeFullscreen } from "@/entities/table/lib/board-geometry-fullscreen";
import { norths } from "@/entities/table/lib/board-geometry-norths";
import { STANDING_BODY } from "@/entities/tile";

function slotsName(slots: BoardSlots): string {
    return slots.stickers === true ? "seated" : slots.band;
}

const AUDIT_WIDTHS = Array.from({ length: 56 }, (_unused, step) => 800 + 32 * step);

const AUDIT_HEIGHTS = Array.from({ length: 34 }, (_unused, step) => 544 + 32 * step);

const AUDIT_SLOTS = [LIVE_SLOTS, SEATED_SLOTS, REPLAY_SLOTS] as const;

const FAMILY_EDGE = [PHONE_HEIGHT + 2 * PAGE_GUTTER - 1, PHONE_HEIGHT + 2 * PAGE_GUTTER] as const;

function crossing(axis: "height" | "width", threshold: number, across: number): BoardBox[] {
    return Array.from({ length: 33 }, (_unused, step) => {
        const along = threshold + 2 * PAGE_GUTTER - 16 + step;
        return axis === "height"
            ? { height: along, width: across }
            : { height: across, width: along };
    });
}

const AUDIT_LINES: readonly (readonly BoardBox[])[] = [
    ...AUDIT_HEIGHTS.map((height) => AUDIT_WIDTHS.map((width) => ({ height, width }))),
    ...AUDIT_WIDTHS.map((width) => AUDIT_HEIGHTS.map((height) => ({ height, width }))),
    ...[640, 900, 1200].map((height) => crossing("width", SMALL_CHROME_WIDTH, height)),
    ...[1240, 1440, 1600].map((height) => crossing("width", LARGE_CHROME_WIDTH, height)),
    ...[2100, 2400, 2560].map((width) => crossing("height", LARGE_CHROME_HEIGHT, width)),
];

function auditInput(window: BoardBox, slots: BoardSlots): BoardInput {
    return { appliedEdges: NO_INSETS, box: window, safeInsets: NO_INSETS, slots };
}

const auditSolved = new Map<string, BoardGeometry>();

function audited(window: BoardBox, slots: BoardSlots): BoardGeometry {
    const key = `${window.width}x${window.height} ${slotsName(slots)}`;
    const solved = auditSolved.get(key) ?? boardGeometry(auditInput(window, slots));
    auditSolved.set(key, solved);
    return solved;
}

function auditedBoards(): readonly (readonly [string, BoardGeometry])[] {
    const windows = new Map(
        [
            ...AUDIT_LINES.flat(),
            ...AUDIT_WIDTHS.map((width) => ({ height: FAMILY_EDGE[1], width })),
        ].map((window) => [`${window.width}x${window.height}`, window]),
    );
    return AUDIT_SLOTS.flatMap((slots) =>
        [...windows].map(
            ([size, window]) => [`${size} (${slotsName(slots)})`, audited(window, slots)] as const,
        ),
    );
}

function tileReserves(geometry: BoardGeometry): readonly (readonly [string, BoardRect])[] {
    const { areas, lengths, strips } = geometry;
    function length(name: string): number {
        return lengths[name] ?? Number.NaN;
    }
    const lane = length("strip-depth") + SIDE_LANE_GAP;
    const start = length("lines-start");
    function line(seat: "left" | "right"): number {
        return start + Math.max(length("full-reach"), strips?.[seat].line ?? Number.NaN);
    }
    return [
        [
            "left line",
            {
                bottom: line("left"),
                left: length("col-left"),
                right: length("col-left") + lane,
                top: start,
            },
        ],
        [
            "right line",
            {
                bottom: line("right"),
                left: length("col-right") - lane,
                right: length("col-right"),
                top: start,
            },
        ],
        ["top strip", areas["strip-top"] ?? UNPLACED],
        [
            "centre",
            {
                bottom: length("cy") + length("h"),
                left: length("cx") - length("hx"),
                right: length("cx") + length("hx"),
                top: length("cy") - length("h"),
            },
        ],
        ...Object.entries(riverReserves(geometry)),
    ];
}

function barlessControls(
    geometry: BoardGeometry,
): readonly (readonly [string, BoardRect | undefined])[] {
    const { areas, arrangement, lengths } = geometry;
    function length(name: string): number {
        return lengths[name] ?? Number.NaN;
    }
    const fixed = [
        [
            "counters",
            {
                bottom: length("counters-top") + length("counters-h"),
                left: length("counters-x"),
                right: length("counters-x") + length("counters-w"),
                top: length("counters-top"),
            },
        ],
        ["cog", cogSquare(geometry)],
    ] as const;
    return arrangement === "pocket"
        ? [
              ...fixed,
              ...(["switches", "furiten", "field"] as const).map(
                  (slot) => [slot, areas[slot]] as const,
              ),
          ]
        : fixed;
}

function inWindow(rect: BoardRect, { box, lengths }: BoardGeometry): boolean {
    const tableTop = lengths["table-top"] ?? 0;
    return (
        rect.left >= 0 &&
        rect.right <= box.width &&
        rect.top + tableTop >= 0 &&
        rect.bottom + tableTop <= box.height + PAGE_GUTTER
    );
}

function levelWithOwnTiles(rect: BoardRect, { areas, lengths }: BoardGeometry): boolean {
    const drawnFoot =
        (areas["hand"]?.top ?? Number.NaN) + STANDING_BODY.height * (lengths["ow"] ?? Number.NaN);
    return Math.abs(rect.bottom - drawnFoot) <= 0.001;
}

function centredUnderFelt(rect: BoardRect, { box, lengths }: BoardGeometry): boolean {
    const tableHeight = lengths["table-h"] ?? box.height;
    const over = rect.top - (tableHeight + PAGE_GUTTER);
    const under = box.height + PAGE_GUTTER - (lengths["table-top"] ?? 0) - rect.bottom;
    return over > 0 && Math.abs(over - under) <= 0.001;
}

function centredOverFelt(rect: BoardRect, { lengths }: BoardGeometry): boolean {
    const over = rect.top + (lengths["table-top"] ?? 0) + PAGE_GUTTER;
    const under = -PAGE_GUTTER - rect.bottom;
    return under > 0 && Math.abs(over - under) <= 0.001;
}

function underFelt(rect: BoardRect, { box, lengths }: BoardGeometry): boolean {
    return rect.top >= (lengths["table-h"] ?? box.height) + PAGE_GUTTER;
}

function barlessContent(geometry: BoardGeometry): readonly (readonly [string, BoardRect])[] {
    const controls = [...Object.entries(geometry.areas), ...barlessControls(geometry)].filter(
        ([name]) => !["corner", "cog"].includes(name),
    );
    return [
        ...controls.flatMap(([name, rect]) => (rect === undefined ? [] : [[name, rect] as const])),
        ...tileReserves(geometry),
    ];
}

function inTable(rect: BoardRect, { box, lengths }: BoardGeometry): boolean {
    return (
        rect.left >= -0.001 &&
        rect.top >= -0.001 &&
        rect.right <= box.width + 0.001 &&
        rect.bottom <= (lengths["table-h"] ?? box.height) + 0.001
    );
}

function fitsUnderFelt({ arrangement, lengths }: BoardGeometry): boolean {
    const spare = (lengths["table-below"] ?? 0) - (lengths["menu-size"] ?? Number.NaN);
    return arrangement !== "bars" && spare >= 12;
}

function stickersPlaceFaults(geometry: BoardGeometry): string[] {
    const slot = stickersSquare(geometry) ?? UNPLACED;
    const cog = cogSquare(geometry) ?? UNPLACED;
    const covered = [
        ["cog", cog] as const,
        ["hand", geometry.areas["hand"] ?? UNPLACED] as const,
        ...(geometry.arrangement === "bars" ? tileReserves(geometry) : barlessContent(geometry)),
    ];
    const placed = {
        "centred under the cog and a leave button beside it":
            Math.abs(slot.left - cog.left + (geometry.lengths["leave-beside"] ?? 0) / 2) <= 0.001 ||
            geometry.arrangement !== "bars",
        "centred under the felt where it fits, else level with the own tiles": fitsUnderFelt(
            geometry,
        )
            ? centredUnderFelt(slot, geometry)
            : levelWithOwnTiles(slot, geometry),
        "in the window": inWindow(slot, geometry),
    };
    return [
        ...Object.entries(placed).flatMap(([place, held]) => (held ? [] : [`not ${place}`])),
        ...covered
            .filter(([, rect]) => overlaps(slot, rect))
            .map(([content]) => `stickers on ${content}`),
    ];
}

const CONTROL_SLOTS = ["switches", "furiten", "field", "corner", "actions"] as const;

function controlAreaFaults(geometry: BoardGeometry): string[] {
    const tracked = slotAreas(geometry.tracks);
    return CONTROL_SLOTS.flatMap((slot) => {
        const area = geometry.areas[slot];
        if (area === undefined) {
            return [];
        }
        const edges = [area.left, area.top, area.right, area.bottom];
        const lines = tracked[slot] ?? [];
        return [
            edges.every(Number.isFinite) && area.left < area.right && area.top < area.bottom
                ? []
                : [`${slot} not a box`],
            inTable(area, geometry) ? [] : [`${slot} off the table`],
            tenths(edges).every(
                (edge, index) => Math.abs(edge - (lines[index] ?? Number.NaN)) <= 0.11,
            )
                ? []
                : [`${slot} off its tracks`],
        ].flat();
    });
}

const PHONE_BOXES: readonly BoardBox[] = [236, 275, 331, 375, 414, 500].flatMap((height) =>
    [667, 736, 808, 891, 932].map((width) => ({ height, width })),
);

function buttonFaults(button: BoardRect, geometry: BoardGeometry, slots: BoardSlots): string[] {
    const { areas, box, family } = geometry;
    const tiles =
        family === "phone"
            ? (["strip-top", "strip-left", "strip-right"] as const).map(
                  (strip) => [strip, areas[strip]] as const,
              )
            : tileReserves(geometry);
    const controls: readonly (readonly [string, BoardRect | undefined])[] = [
        ["cog", cogSquare(geometry)],
        ["stickers", stickersSquare(geometry)],
        ["hand", areas["hand"]],
        slots.band === "replay"
            ? ["replay controls", areas["actions"]]
            : ["switches", areas["switches"]],
    ];
    return [
        ...(inWindow(button, geometry) || (centredOverFelt(button, geometry) && button.left >= 0)
            ? []
            : [`off the ${box.width}px window`]),
        ...[...tiles, ...controls].flatMap(([name, rect]) =>
            rect !== undefined && overlaps(button, rect) ? [`on ${name}`] : [],
        ),
    ];
}

describe("boardGeometry over desktop windows 32px apart and 1px across the chrome tiers' edges", () => {
    it("never shrinks the river tile from a window to its wider or taller neighbour, live and replay", () => {
        const shrinks = AUDIT_SLOTS.flatMap((slots) =>
            AUDIT_LINES.flatMap((line) =>
                line.slice(1).flatMap((window, step) => {
                    const before = line[step] ?? window;
                    const [smaller = Number.NaN, larger = Number.NaN] = [
                        audited(before, slots),
                        audited(window, slots),
                    ].map(({ lengths }) => lengths["rw"]);
                    if (larger >= smaller) {
                        return [];
                    }
                    const misfits = desktopPlanMisfits(auditInput(window, slots), smaller).map(
                        ({ misfits: why, plan }, order) =>
                            `${order + 1}. ${plan.arrangement}/${plan.counters}/${plan.bar}: ${why.join(",") || "none"}`,
                    );
                    return [
                        `rw ${smaller} at ${before.width}x${before.height} -> ${larger} at ${window.width}x${window.height} (${slotsName(slots)}); full-height misfits at rw ${smaller}: ${misfits.join("; ")}`,
                    ];
                }),
            ),
        );

        expect(shrinks).toStrictEqual([]);
    });

    it("keeps a barless desktop's counters, cog and pocket controls in its table or the cog centred over its felt, off the side lines' full reach, the top strip, the centre and the rivers' reserves, live and replay", () => {
        const barless = auditedBoards().filter(
            ([, geometry]) =>
                geometry.arrangement === "corner" || geometry.arrangement === "pocket",
        );
        const covered = barless.flatMap(([size, geometry]) => {
            const reserves = tileReserves(geometry);
            return barlessControls(geometry).flatMap(([control, rect]) =>
                rect === undefined
                    ? [`${control} missing at ${size}`]
                    : [
                          ...(inTable(rect, geometry) ||
                          (control === "cog" && centredOverFelt(rect, geometry))
                              ? []
                              : [`${control} off the table at ${size}`]),
                          ...reserves
                              .filter(
                                  ([, reserve]) =>
                                      !Object.values(reserve).every(Number.isFinite) ||
                                      overlaps(rect, reserve),
                              )
                              .map(([reserve]) => `${control} on ${reserve} at ${size}`),
                      ],
            );
        });

        expect(new Set(barless.map(([, geometry]) => geometry.arrangement))).toStrictEqual(
            new Set(["corner", "pocket"]),
        );
        expect(covered).toStrictEqual([]);
    });

    it("stands the leave button in the window, off every tile's reserve and every other control, on desktops and phones, live, watched and in a replay", () => {
        const boards = AUDIT_SLOTS.flatMap((slots) =>
            [...PHONE_BOXES, ...AUDIT_LINES.flat()].map(
                (window) => [slots, window, audited(window, slots)] as const,
            ),
        );
        const faults = boards.flatMap(([slots, { height, width }, geometry]) =>
            buttonFaults(leaveSquare(geometry), geometry, slots).map(
                (fault) => `${fault} at ${width}x${height} (${slotsName(slots)})`,
            ),
        );

        expect(new Set(boards.map((board) => board[2].family))).toStrictEqual(
            new Set(["desktop", "phone"]),
        );
        expect([...new Set(faults)]).toStrictEqual([]);
    });

    it("stands a seated board's full screen button on every phone, and on a larger window only off every tile's reserve and other control", () => {
        const boards = [...PHONE_BOXES, ...AUDIT_LINES.flat()].map((window) => {
            const geometry = placeFullscreen(audited(window, SEATED_SLOTS));
            return { button: fullscreenSquare(geometry), geometry, window };
        });
        const missing = boards.filter(
            ({ button, geometry }) => geometry.family === "phone" && button === undefined,
        );
        const faults = boards.flatMap(({ button, geometry, window }) =>
            button === undefined
                ? []
                : [
                      ...buttonFaults(button, geometry, SEATED_SLOTS),
                      ...(overlaps(button, leaveSquare(geometry)) ? ["on leave"] : []),
                  ].map((fault) => `${fault} at ${window.width}x${window.height}`),
        );

        const onCornerNorth = boards.flatMap(({ window }) => {
            const board = norths(audited(window, SEATED_SLOTS), SEATED_SLOTS);
            const button = fullscreenSquare(placeFullscreen(board));
            const strip = board.areas["strip-right"];
            const line = board.strips?.right.line;
            return button !== undefined &&
                strip !== undefined &&
                line !== undefined &&
                overlaps(button, { ...strip, top: strip.bottom - line })
                ? [`${window.width}x${window.height}`]
                : [];
        });

        expect(missing).toStrictEqual([]);
        expect([...new Set(faults)]).toStrictEqual([]);
        expect(onCornerNorth).toStrictEqual([]);
    });

    it.each([
        { height: 900, where: "a laptop's bar", width: 1440 },
        { height: 275, where: "a wide phone rail", width: 808 },
    ])("stands the leave button beside the cog where $where holds both", ({ height, width }) => {
        for (const slots of AUDIT_SLOTS) {
            const geometry = audited({ height, width }, slots);
            const cog = cogSquare(geometry);
            const leave = leaveSquare(geometry);

            expect(leave.right).toBeLessThan(cog?.left ?? Number.NaN);
            expect(leave.top).toBe(cog?.top);
        }
    });

    it("keeps a watched game's options, which stand in live play's band, whole tap targets", () => {
        const small = auditedBoards()
            .filter(([size]) => !size.endsWith("(replay)"))
            .filter(([, { lengths }]) => !((lengths["replay-b"] ?? 0) >= 40))
            .map(([size, { lengths }]) => `${lengths["replay-b"]}px at ${size}`);

        expect(small).toStrictEqual([]);
    });

    it("keeps a desktop replay's row of controls off both plates beside it", () => {
        const rows = auditedBoards().filter(
            ([size, { family, replay }]) =>
                size.endsWith("(replay)") && family === "desktop" && replay === "row",
        );
        const covered = rows.flatMap(([size, geometry]) =>
            (["bottom", "right"] as const)
                .filter((seat) =>
                    overlaps(geometry.areas["actions"] ?? UNPLACED, shownPlate(geometry, seat)),
                )
                .map((seat) => `the ${seat} plate at ${size}`),
        );

        expect(rows.length).toBeGreaterThan(0);
        expect(covered).toStrictEqual([]);
    });

    it("stands a seated desktop's stickers button under its cog at the own row's foot, or under a barless board's felt where the window holds it, off every tile's reserve and control, without displacing the layout", () => {
        const boards = new Map(auditedBoards());
        const seated = [...boards].filter(([size]) => size.endsWith("(seated)"));
        const places = seated.map(([, geometry]) => {
            const slot = stickersSquare(geometry) ?? UNPLACED;
            const bars = geometry.arrangement === "bars" ? "bars" : "barless";
            return `${bars}, ${underFelt(slot, geometry) ? "under the felt" : "own row"}`;
        });
        const faults = seated.flatMap(([size, geometry]) =>
            [
                ...stickersPlaceFaults(geometry),
                ...(displacesNothing(geometry, boards.get(size.replace("(seated)", "(play)")))
                    ? []
                    : ["layout displaced"]),
            ].map((fault) => `${fault} at ${size}`),
        );

        expect(new Set(places)).toStrictEqual(
            new Set(["bars, own row", "barless, own row", "barless, under the felt"]),
        );
        expect(faults).toStrictEqual([]);
    });

    it("lays every occupied control area as a box inside the table on the tracks' lines, either side of the family switch", () => {
        const phoneSide = AUDIT_SLOTS.flatMap((slots) =>
            AUDIT_WIDTHS.map(
                (width) =>
                    [
                        `${width}x${FAMILY_EDGE[0]} (${slotsName(slots)})`,
                        audited({ height: FAMILY_EDGE[0], width }, slots),
                    ] as const,
            ),
        );
        const boards = [...auditedBoards(), ...phoneSide];
        const faults = boards.flatMap(([size, geometry]) =>
            controlAreaFaults(geometry).map((fault) => `${fault} at ${size} (${geometry.family})`),
        );
        const occupied = boards.flatMap(([, { areas }]) =>
            CONTROL_SLOTS.filter((slot) => areas[slot] !== undefined),
        );

        expect(new Set(occupied)).toStrictEqual(new Set(CONTROL_SLOTS));
        expect(faults).toStrictEqual([]);
    });
});
