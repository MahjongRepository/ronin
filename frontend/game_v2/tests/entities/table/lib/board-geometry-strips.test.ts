import { describe, expect, it } from "vitest";

import {
    replayOf,
    shownPlate,
    slotAreas,
    tenths,
    windowGeometry,
} from "#tests/fixtures/board-geometry";
import {
    LYING_Y_SHARE,
    MELD_UNITS,
    PAGE_GUTTER,
    SIDE_LANE_GAP,
    STACKED_DEPTH,
    TILE_EDGE_SHARE,
    UPRIGHT_DEPTH,
} from "@/entities/table/lib/board-constants";
import { type BoardGeometry } from "@/entities/table/lib/board-geometry";
import { ownHandWidth } from "@/entities/table/lib/own-hand";
import { type StripRooms, type StripSeat, stripLayout } from "@/entities/table/lib/strip-layout";
import { LYING_BODY } from "@/entities/tile";

/**
 * Whether a desktop replay's controls stand in one row along the live decisions' band's foot from its start, or as far left
 * of it as keeps off the right plate, clear of the own pill but for a 2px graze, the panel above them.
 */
function replayInRow(live: BoardGeometry, replay: BoardGeometry): boolean {
    const [bandLeft = 0, , bandRight = 0, bandBottom = 0] = slotAreas(live.tracks)["actions"] ?? [];
    const [left = 0, top = 0, right = 0, bottom = 0] = slotAreas(replay.tracks)["actions"] ?? [];
    function length(name: string): number {
        return replay.lengths[name] ?? 0;
    }
    const rightPlate = shownPlate(replay, "right");
    const pillRight = length("plate-bottom-x") + length("plate-bottom-w");
    return (
        Math.abs(bottom - bandBottom) <= 0.1 &&
        Math.abs(left - Math.min(bandLeft, rightPlate.left - 6 - (right - left))) <= 0.1 &&
        right <= bandRight + 0.1 &&
        Math.abs(bottom - top - length("replay-b")) <= 0.1 &&
        left >= pillRight &&
        length("overlay-bottom") >= length("table-below") + replay.box.height - top
    );
}

/** Whether a desktop replay's controls stand at the right bar's foot under the cog, the panel's foot left as it is. */
function replayInColumn(replay: BoardGeometry): boolean {
    const { actions = [], corner = [], hand = [] } = slotAreas(replay.tracks);
    const [left = 0, top = 0, , bottom = 0] = actions;
    return (
        left >= (replay.lengths["col-right"] ?? Infinity) &&
        top >= (corner[1] ?? Infinity) + (replay.lengths["menu-size"] ?? 0) &&
        Math.abs(bottom - (hand[3] ?? Infinity)) <= 0.1 &&
        replay.lengths["overlay-bottom"] === 8
    );
}

/**
 * Whether a desktop's notices stand as toasts at 14px or more in the core's bottom-left corner: past the left strip's
 * lane, short of the bottom river's first tile, under the left river's longest reach (its sixth tile past a riichi
 * tile, the latest discard's gap and a tile's edge), over the left plate and the own row's melds' rise, a clamped toast
 * tall at least.
 */
function toastsPlace(geometry: BoardGeometry): boolean {
    const { lengths, tracks } = geometry;
    function length(name: string): number {
        return lengths[name] ?? Number.NaN;
    }
    const toasts = slotAreas(tracks)["toasts"] ?? [];
    const [left = 0, top = 0, right = 0, bottom = 0] = toasts;
    const rw = length("rw");
    return (
        length("notice-text") >= 14 &&
        left >= length("col-left") + length("strip-depth") + SIDE_LANE_GAP &&
        right <= length("cx") - length("hx") &&
        top >=
            length("cy") -
                length("h") +
                (5 * rw + length("rh")) * LYING_Y_SHARE +
                length("latest-drop-gap") +
                TILE_EDGE_SHARE * rw &&
        bottom <= length("hand-top") - length("own-meld-rise") &&
        bottom - top >= 40
    );
}

/** Whether a strip's line holds four kans beside its hand's last two tiles, no deeper than its lane. */
function holdsFourKans(rooms: StripRooms, seat: StripSeat, depth: number): boolean {
    const line = seat === "top" ? rooms.top.anchor - rooms.top.start : rooms[seat].line;
    const kan = { depth: STACKED_DEPTH, units: MELD_UNITS };
    const laid = stripLayout(seat, { drawn: true, hand: 2, melds: [kan, kan, kan, kan] }, rooms);
    return (
        laid.depth <= depth + 0.001 &&
        laid.melds.every(
            ({ along, tile }) =>
                along >= 0 &&
                along + kan.units * (seat === "top" ? 1 : LYING_Y_SHARE) * tile <= line + 0.001,
        )
    );
}

/**
 * Whether a desktop keeps every opponent's tile off its own row's span: the side strips' lanes at the centred table's
 * edges, a kan's stack deep, outside the own row, which holds a full hand; the top strip between them; each side
 * line centred on the core where the table's height allows, or starting under the counters that stand over the left
 * lane and ending over the own plate's pill; and four kans on every line.
 */
function ownRowPlace({ box, lengths, strips, tracks }: BoardGeometry): Record<string, unknown> {
    function length(name: string): number {
        return lengths[name] ?? Number.NaN;
    }
    const {
        hand = [],
        "strip-left": left = [],
        "strip-right": right = [],
        "strip-top": top = [],
    } = slotAreas(tracks);
    const tableHeight = lengths["table-h"] ?? box.height;
    const ownPill = length("hand-top") + length("oh") - length("pill-h");
    function centred([, lineTop = 0, , lineBottom = 0]: readonly number[]): boolean {
        const underCounters =
            lineTop >= length("counters-top") + length("counters-h") + 6 - 0.1 &&
            lineBottom <= ownPill + 0.1;
        return (
            Math.abs((lineTop + lineBottom) / 2 - length("cy")) <= 0.1 ||
            lineTop === 0 ||
            lineBottom === tableHeight ||
            underCounters
        );
    }
    const [leftOuter = 0, , leftInner = 0] = left;
    const [rightInner = 0, , rightOuter = 0] = right;
    return {
        barsEqual: Math.abs(box.width - length("col-right") - length("col-left")) <= 0.001,
        kansOnLines: (["left", "right", "top"] as const).map(
            (seat) => strips !== null && holdsFourKans(strips, seat, length("strip-depth")),
        ),
        lanesAtEdges:
            Math.abs(leftOuter - length("col-left")) <= 0.1 &&
            Math.abs(rightOuter - length("col-right")) <= 0.1,
        lanesDeep: Math.min(leftInner - leftOuter, rightOuter - rightInner) >= 2 * length("rw"),
        linesCentred: centred(left) && centred(right),
        rowBetweenLanes: (hand[0] ?? 0) >= leftInner && (hand[2] ?? Infinity) <= rightInner,
        rowHoldsHand: (hand[2] ?? 0) - (hand[0] ?? 0) >= ownHandWidth(length("ow")) - 0.1,
        topBetweenLanes: (top[0] ?? 0) >= leftInner && (top[2] ?? Infinity) <= rightInner,
    };
}

describe("boardGeometry's strips", () => {
    it.each([
        [1920, 1080],
        [1920, 950],
        [1440, 900],
        [1280, 720],
        [1280, 620],
        [1280, 800],
        [2560, 1440],
        [2560, 1300],
        [1502, 1551],
        [960, 1000],
        [1280, 1024],
        [1024, 768],
    ])(
        "stands no opponent's tile above a %ix%i desktop's own row: the side strips at the centred table's edges, their lanes a kan's stack deep outside the own row's span, the top strip between them, each line centred on the core and holding four kans",
        (width, height) => {
            expect(ownRowPlace(windowGeometry({ height, width }))).toEqual({
                barsEqual: true,
                kansOnLines: [true, true, true],
                lanesAtEdges: true,
                lanesDeep: true,
                linesCentred: true,
                rowBetweenLanes: true,
                rowHoldsHand: true,
                topBetweenLanes: true,
            });
        },
    );

    it.each([
        { height: 275, width: 808 },
        { height: 251, width: 750 },
        { height: 236, width: 667 },
    ])(
        "keeps a right seat's three pons on a $width x $height phone board with its browser's bars shown",
        (box) => {
            const { strips, tracks } = windowGeometry(box);
            const origin = slotAreas(tracks)["strip-right"]?.[3] ?? Number.NaN;
            const pon = { depth: UPRIGHT_DEPTH, units: MELD_UNITS };
            const content = { drawn: true, hand: 5, melds: [pon, pon, pon] };
            if (strips === null) {
                throw new Error("The board has no strip rooms");
            }

            const oldest = stripLayout("right", content, strips).melds.at(-1);

            expect(oldest).toBeDefined();
            expect(
                origin -
                    (oldest?.along ?? Number.NaN) -
                    pon.units * LYING_Y_SHARE * (oldest?.tile ?? Number.NaN),
            ).toBeGreaterThanOrEqual(0);
        },
    );

    it.each([
        { foot: "rail", form: "letters", height: 375, width: 667 },
        { foot: "rail", form: "letters", height: 414, width: 896 },
        { foot: "rail", form: "wide-block", height: 331, width: 891 },
        { foot: "line", form: "short-block", height: 236, width: 667 },
    ])(
        "stands a $width x $height phone's play switches as $form at the $foot's foot, in a rail against the felt's border, the counters at the top and the notices' field over the furiten mark between them",
        ({ foot, form, height, width }) => {
            const { lengths, switches, tracks } = windowGeometry({ height, width });
            function length(name: string): number {
                return lengths[name] ?? Number.NaN;
            }
            const areas = slotAreas(tracks);
            const [switchesLeft = 0, switchesTop = 0, switchesRight = 0, switchesBottom = 0] =
                areas["switches"] ?? [];
            const [, fieldTop = 0, , fieldBottom = 0] = areas["field"] ?? [];
            const [, furitenTop = 0, furitenRight = 0, furitenBottom = 0] = areas["furiten"] ?? [];
            const columns =
                { block: 2, letters: 1, "short-block": 2, "wide-block": 3 }[form] ?? Number.NaN;
            const chips = form === "short-block" ? 4 : 5;

            expect(switches).toBe(form);
            expect(tenths([switchesRight - switchesLeft, switchesBottom - switchesTop])).toEqual(
                tenths([
                    columns * length("switch-h"),
                    Math.ceil(chips / columns) * length("switch-h"),
                ]),
            );
            expect({
                atFoot:
                    Math.abs(
                        switchesBottom -
                            (foot === "rail" ? height - length("m") : length("lines-end")),
                    ) <= 0.1,
                countersAbove: length("counters-top") + length("counters-h") <= fieldTop,
                fieldAboveFuriten: fieldBottom <= furitenTop,
                furitenAboveSwitches: furitenBottom <= switchesTop,
                furitenInBar: furitenRight <= length("col-left"),
                inRail:
                    foot !== "rail" ||
                    (switchesLeft >= length("m") &&
                        switchesRight <= length("felt-left") - 4 + 0.1 &&
                        switchesRight > length("felt-left") - 5 - 0.1),
            }).toEqual({
                atFoot: true,
                countersAbove: true,
                fieldAboveFuriten: true,
                furitenAboveSwitches: true,
                furitenInBar: true,
                inRail: true,
            });
        },
    );

    it.each([
        { height: 720, width: 1280 },
        { height: 600, width: 1366 },
        { height: 1080, width: 1920 },
        { height: 900, width: 1440 },
        { height: 800, width: 1280 },
        { height: 1440, width: 2560 },
        { height: 1440, width: 3440 },
        { height: 576, width: 960 },
        { height: 544, width: 864 },
    ])(
        "keeps a $width x $height desktop's controls in the bars: the counters over the field, furiten and the letters' switches down the left one to the own row's foot, the cog in the right one near the column, every bar's control off the felt, whose air beside the column gives way to them, the panel in the column, and the notices' toasts in the core's bottom-left corner",
        ({ height, width }) => {
            const live = windowGeometry({ height, width });
            const { box } = live;
            const replay = replayOf(live);
            function length(name: string): number {
                return live.lengths[name] ?? Number.NaN;
            }
            const areas = slotAreas(live.tracks);
            const [
                fieldLeft = Number.NaN,
                fieldTop = Number.NaN,
                fieldRight = Number.NaN,
                fieldBottom = Number.NaN,
            ] = areas["field"] ?? [];
            const [
                furitenLeft = Number.NaN,
                furitenTop = Number.NaN,
                furitenRight = Number.NaN,
                furitenBottom = Number.NaN,
            ] = areas["furiten"] ?? [];
            const [
                switchesLeft = Number.NaN,
                switchesTop = Number.NaN,
                switchesRight = Number.NaN,
                switchesBottom = Number.NaN,
            ] = areas["switches"] ?? [];
            const replayAreas = slotAreas(replay.tracks);
            const [cornerLeft = Number.NaN, , cornerRight = Number.NaN] =
                replayAreas["corner"] ?? [];
            const [replayActionsLeft = Number.NaN] = replayAreas["actions"] ?? [];
            const colLeft = length("col-left");
            const colRight = length("col-right");
            function panel(lengths: Readonly<Record<string, number>>): (number | undefined)[] {
                return [lengths["overlay-left"], lengths["overlay-right"]];
            }

            expect({
                barsOffFelt:
                    switchesRight <= length("felt-left") - 6 + 0.1 &&
                    (cornerLeft + cornerRight - length("menu-size")) / 2 >=
                        length("felt-right") - 0.1 &&
                    length("felt-left") >= colLeft - PAGE_GUTTER - 0.1 &&
                    (replay.replay === "row" ||
                        replayActionsLeft >= (replay.lengths["felt-right"] ?? Infinity) - 0.1),
                countersOverField: length("counters-top") + length("counters-h") <= fieldTop,
                form: live.switches,
                leftBar: [
                    [fieldLeft, fieldRight],
                    [furitenLeft, furitenRight],
                    [switchesLeft, switchesRight],
                ].every(
                    ([areaLeft = Number.NaN, areaRight = Number.NaN]) =>
                        areaLeft >= 0 && areaRight <= colLeft,
                ),
                leftBarDown: fieldBottom <= furitenTop && furitenBottom <= switchesTop,
                panel: [panel(live.lengths), panel(replay.lengths)],
                rightBar: cornerLeft >= colRight,
                rightBarNearColumn: cornerRight <= colRight + 6 + 6 * length("rw") + 0.1,
                switchesOverRowFoot:
                    switchesBottom <=
                    length("hand-top") + length("oh") - length("pill-h") - 6 + 0.1,
                switchesWide: switchesRight - switchesLeft - length("switch-h"),
                toasts: toastsPlace(live),
            }).toEqual({
                barsOffFelt: true,
                countersOverField: true,
                form: "letters",
                leftBar: true,
                leftBarDown: true,
                panel: [
                    [colLeft + 8, box.width - colRight + 8],
                    [
                        (replay.lengths["col-left"] ?? 0) + 8,
                        box.width - (replay.lengths["col-right"] ?? 0) + 8,
                    ],
                ],
                rightBar: true,
                rightBarNearColumn: true,
                switchesOverRowFoot: true,
                switchesWide: expect.closeTo(0, 0),
                toasts: true,
            });
            expect(
                Object.values(areas).filter(
                    ([areaLeft, areaTop, areaRight, areaBottom]) =>
                        !(areaLeft < areaRight && areaTop < areaBottom),
                ),
            ).toEqual([]);
        },
    );

    it.each([
        { form: "row", height: 720, width: 1280 },
        { form: "row", height: 657, width: 1366 },
        { form: "row", height: 1080, width: 1920 },
        { form: "row", height: 1440, width: 3440 },
        { form: "row", height: 768, width: 1024 },
        { form: "pairs", height: 600, width: 800 },
    ])(
        "stands a $width x $height desktop replay's controls as $form: a row along the decisions' band's foot from the bottom river's start, off the own pill, the panel above it, else a bar's two paired columns at its foot",
        ({ form, height, width }) => {
            const live = windowGeometry({ height, width }, 10);
            const replay = replayOf(live);
            const side = replay.lengths["replay-b"] ?? 0;
            const most = Math.max(replay.lengths["ow"] ?? 0, replay.lengths["moves-h"] ?? 0);

            expect({
                control: side >= 40 && side <= most,
                form: replay.replay,
                placed: form === "row" ? replayInRow(live, replay) : replayInColumn(replay),
            }).toEqual({ control: true, form, placed: true });
        },
    );

    it.each([
        { gutter: 0, height: 331, width: 667 },
        { gutter: 0, height: 390, width: 844 },
        { gutter: 0, height: 331, width: 891 },
        { gutter: PAGE_GUTTER, height: 768, width: 1024 },
        { gutter: PAGE_GUTTER, height: 900, width: 1440 },
        { gutter: PAGE_GUTTER, height: 1080, width: 1920 },
    ])(
        "ends the top seat's stacked kans above the top river's third row at $width x $height, the dora in the centre pushing it out",
        ({ gutter, height, width }) => {
            const { areas, lengths, strips } = windowGeometry({ height, width }, gutter);
            const kan = { depth: STACKED_DEPTH, units: MELD_UNITS };
            const { melds } = stripLayout(
                "top",
                { drawn: true, hand: 2, melds: [kan, kan, kan, kan] },
                strips!,
            );
            const painted = STACKED_DEPTH * LYING_Y_SHARE + LYING_BODY.edge;
            const foot = areas["strip-top"]!.top + painted * melds[0]!.tile;
            const pushedOut = Math.max(
                0,
                lengths["compass-river-extra"]! -
                    lengths["compass-river-trim"]! -
                    lengths["compass-inset"]!,
            );
            const thirdRow =
                lengths["reach-top-row3"]! - LYING_Y_SHARE * lengths["rh"]! - pushedOut;

            expect(foot).toBeLessThanOrEqual(thirdRow + 0.01);
        },
    );
});
