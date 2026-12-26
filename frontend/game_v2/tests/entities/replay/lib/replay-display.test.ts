import { assert, describe, expect, test } from "vitest";

import { handTiles } from "#tests/fixtures/hands";
import { encodeReplayRecords } from "#tests/fixtures/replay-records";
import { engineReplayBytes } from "#tests/fixtures/replays";
import { sanmaReplayBytes } from "#tests/fixtures/sanma";
import {
    type LoadedReplay,
    type ReplayCursor,
    type ReplayDisplay,
    readReplay,
    replayDisplay,
} from "@/entities/replay";
import { shownReplayCall } from "@/entities/replay/model/replay-calls";
import { type BoardPerspective, type PlayerState, readReplayFile } from "@/entities/table";
import { decodeReplayRecords } from "@/entities/table/model/replay-codec";
import { type TileFace, tile136toString } from "@/entities/tile";
import { EVENT_TYPE, REPLAY_VERSION, WIRE_KEY } from "@/shared/protocol";

const ALL: BoardPerspective = { bottomSeat: 0, reveal: "all" };

function replayOf(text: Uint8Array): LoadedReplay {
    const read = readReplay(text, "archive");
    assert(read.ok);
    return read.replay;
}

function displayAt(
    replay: LoadedReplay,
    cursor: ReplayCursor,
    {
        hoveredTile = null,
        perspective = ALL,
        showHints = true,
        showRonpai = true,
        wallOpen = false,
    }: {
        readonly hoveredTile?: number | null;
        readonly perspective?: BoardPerspective;
        readonly showHints?: boolean;
        readonly showRonpai?: boolean;
        readonly wallOpen?: boolean;
    } = {},
): ReplayDisplay {
    return replayDisplay(replay, {
        armedTile: null,
        cursor,
        hoveredTile,
        observe: null,
        perspective,
        seating: false,
        showHints,
        showRonpai,
        shownCall: shownReplayCall(replay, null, {
            announce: true,
            at: 0,
            from: null,
            to: cursor,
        }),
        steppedOnto: true,
        stickers: [],
        wallOpen,
    });
}

function withPlayers(
    replay: LoadedReplay,
    change: (player: PlayerState) => PlayerState,
): LoadedReplay {
    return {
        ...replay,
        tables: replay.tables.map((table) => ({ ...table, players: table.players.map(change) })),
    };
}

function withDiscard(replay: LoadedReplay, notation: string): LoadedReplay {
    return withPlayers(replay, (player) => ({
        ...player,
        discards: handTiles(notation).map((tileId) => ({
            isRiichi: false,
            isTsumogiri: false,
            tileId,
        })),
    }));
}

/** The page of a replay opened by a jump or a link onto `stop`, on its seating or on the stop's own panel. */
function jumpedTo(replay: LoadedReplay, stop: number, seating: boolean): ReplayDisplay {
    const cursor = { page: 0, stop };
    return replayDisplay(replay, {
        armedTile: null,
        cursor,
        hoveredTile: null,
        observe: null,
        perspective: ALL,
        seating,
        showHints: true,
        showRonpai: true,
        shownCall: shownReplayCall(replay, null, {
            announce: false,
            at: 0,
            from: null,
            to: cursor,
        }),
        steppedOnto: false,
        stickers: [],
        wallOpen: false,
    });
}

function waitRows({
    waits,
}: ReplayDisplay): { isFuriten: boolean; position: string; tiles: string[] }[] {
    return waits.map(({ isFuriten, position, tiles }) => ({
        isFuriten,
        position,
        tiles: tiles.map(({ face, left }) => `${face} ${left}`),
    }));
}

function ronpaiFaces({ board }: ReplayDisplay): TileFace[][] {
    assert(board);
    return board.players.map(({ drawnTile, hand }) =>
        [...hand, ...(drawnTile ? [drawnTile] : [])].flatMap((tile) =>
            tile.ronpai === true ? [tile.face] : [],
        ),
    );
}

function ronpaiOf(display: ReplayDisplay): [TileFace[][], readonly TileFace[] | undefined] {
    return [ronpaiFaces(display), display.board?.ronpaiKinds];
}

function withViewingSettings(
    content: Uint8Array,
    hasAkadora: boolean,
    riichiStickValue: number,
): Uint8Array {
    return encodeReplayRecords(
        [...decodeReplayRecords(content)].map((record) =>
            record[WIRE_KEY.EVENT_TYPE] === EVENT_TYPE.GAME_STARTED
                ? {
                      ...record,
                      [WIRE_KEY.HAS_AKADORA]: hasAkadora,
                      [WIRE_KEY.RIICHI_STICK_VALUE]: riichiStickValue,
                  }
                : record,
        ),
    );
}

function centreFigures({ board }: ReplayDisplay): {
    readonly riichiSticks: number;
    readonly scores: readonly string[];
} {
    assert(board);
    return {
        riichiSticks: board.center.riichiSticks,
        scores: board.nameplates.map(({ score }) => score),
    };
}

function lastStop(replay: LoadedReplay): number {
    return replay.navigation.stops.length - 1;
}

describe("replayDisplay", () => {
    test("plays an observed game as live play does, its round's result held, with no notice while it is live", () => {
        const replay = replayOf(engineReplayBytes("pao"));
        const [{ resultStop }] = replay.navigation.rounds;
        assert(resultStop !== null);
        const cursor = { page: 0, stop: resultStop };
        const place = {
            armedTile: null,
            cursor,
            hoveredTile: null,
            perspective: ALL,
            seating: false,
            showHints: true,
            showRonpai: true,
            shownCall: null,
            steppedOnto: false,
            stickers: [],
            wallOpen: false,
        };
        const archived = replayDisplay(replay, { ...place, observe: null });
        const watched = replayDisplay(replay, { ...place, observe: { ended: false, gone: false } });

        assert(archived.overlay?.kind === "result" && watched.overlay?.kind === "result");
        expect(archived.motion.mode).toBe("replay");
        expect(archived.overlay.presentation).toBe("settled");
        expect(watched.motion).toEqual({ mode: "observe", sequence: cursor.stop });
        expect(watched.overlay.presentation).toBe("held");
        expect(watched.incomplete).toBeNull();
        expect(watched.stream).toBe("live");
    });

    test("shows the seating at the starting scores over the table as the game started, then the stop's own panel, staged only when stepped onto", () => {
        const replay = replayOf(engineReplayBytes("double_ron"));
        const result = replay.navigation.stops.findIndex((stop) => stop.pages > 1);
        const seating = jumpedTo(replay, result, true);
        const jumped = jumpedTo(replay, result, false);
        const shown = displayAt(replay, { page: 1, stop: result });

        assert(seating.overlay?.kind === "seating");
        expect(seating.overlay.display.seats.map((seat) => seat.score)).toEqual(
            Array.from({ length: 4 }, () => "25,000"),
        );
        expect(seating.callouts).toBeNull();
        expect(seating.board).not.toBeNull();
        assert(shown.overlay?.kind === "result");
        expect(shown.overlay.display.page).toBe(1);
        expect(shown.overlay.presentation).toBe("held");
        expect(jumped.overlay).toMatchObject({ kind: "result", presentation: "settled" });
        expect(jumped.callouts).toBeNull();
    });

    test.each(["double_ron", "eager_game", "leftover_riichi", "nagashi", "riichi"])(
        "keeps the centre of %s unpaid on every page of a result, stepped or jumped onto, and settles it at the next stop",
        (name) => {
            const replay = replayOf(engineReplayBytes(name));
            const { rounds, stops } = replay.navigation;
            for (const { resultStop } of rounds) {
                assert(resultStop !== null);
                const unpaid = centreFigures(displayAt(replay, { page: 0, stop: resultStop - 1 }));
                const shown = [
                    jumpedTo(replay, resultStop, false),
                    ...Array.from({ length: stops[resultStop].pages }, (_unused, page) =>
                        displayAt(replay, { page, stop: resultStop }),
                    ),
                ];
                expect(shown.map(centreFigures)).toEqual(shown.map(() => unpaid));
                if (resultStop + 1 < stops.length) {
                    const { players, riichiSticks } =
                        replay.tables[stops[resultStop + 1].stateIndex];
                    expect(
                        centreFigures(displayAt(replay, { page: 0, stop: resultStop + 1 })),
                    ).toEqual({ riichiSticks, scores: players.map(({ score }) => String(score)) });
                }
            }
        },
    );

    test("stages a draw stepped onto at once, with no wait for a call", () => {
        const replay = replayOf(engineReplayBytes("exhaustive_tenpai"));
        const [{ resultStop }] = replay.navigation.rounds;
        assert(resultStop !== null);
        const { overlay } = displayAt(replay, { page: 0, stop: resultStop });

        expect(overlay?.kind === "result" ? overlay.presentation : overlay?.kind).toBe("staged");
    });

    test("shows a riichi's deposit on its discard when a seat changes hands in the call window", () => {
        const replay = replayOf(engineReplayBytes("riichi_ai_replacement"));
        const riichiStop = replay.navigation.stops.findIndex((stop) => {
            const move = replay.events[stop.moveEntry];
            return move.type === "discard" && move.isRiichi;
        });
        const display = displayAt(replay, { page: 0, stop: riichiStop });
        assert(display.board !== null);
        const [, alice, charlie] = display.board.nameplates;

        expect(display.board.center.riichiSticks).toBe(1);
        expect(alice.score).toBe("24000");
        expect(alice.isRiichi).toBe(true);
        expect(display.board.players[1].discards.at(-1)).toMatchObject({
            last: true,
            riichi: true,
        });
        expect(charlie.away).toBe("Disconnected: an AI player plays this seat");
    });

    test("labels a replay cut short by a line it cannot read, with the line", () => {
        const read = readReplayFile(engineReplayBytes("pao"));
        assert(read.ok);
        const records = read.lines.slice(0, 9).map((line) => line.raw);
        const replay = replayOf(
            encodeReplayRecords([
                { [WIRE_KEY.REPLAY_VERSION]: REPLAY_VERSION },
                ...records,
                "broken",
            ]),
        );
        const end = displayAt(replay, { page: 0, stop: lastStop(replay) });

        expect(replay.navigation.complete).toBe(false);
        expect(end.incomplete).toEqual({
            compactLabel: "Damaged",
            detail: "Record 11 could not be read, so the replay stops before it.",
            label: "Damaged",
        });
        expect(end.endNotice).toBe("The replay stops here: record 11 could not be read");
    });
});

describe("replayDisplay callouts", () => {
    function stopWhere(replay: LoadedReplay, type: string): number {
        return replay.navigation.stops.findIndex((stop) => {
            const move = replay.events[stop.moveEntry];
            return move.type === type && (move.type !== "discard" || move.isRiichi);
        });
    }

    test("shows the calls a stop's own move made by their seats, and none arriving afresh on the next move's stop", () => {
        const replay = replayOf(engineReplayBytes("kans"));
        const kan = stopWhere(replay, "meld");
        const fromKanSeat = { bottomSeat: 2, reveal: "all" } as const;

        expect(displayAt(replay, { page: 0, stop: kan }).callouts).toEqual({
            announced: true,
            items: [{ kind: "kan", label: "Kan", position: "top" }],
            key: `call-${kan}-0`,
        });
        expect(
            displayAt(replay, { page: 0, stop: kan }, { perspective: fromKanSeat }).callouts?.items,
        ).toEqual([{ kind: "kan", label: "Kan", position: "bottom" }]);
        expect(displayAt(replay, { page: 0, stop: kan + 1 }).callouts).toBeNull();
    });

    test.each(["triple_ron", "triple_ron_abort"])(
        "calls the three rons of %s by their seats",
        (name) => {
            const replay = replayOf(engineReplayBytes(name));
            const result = stopWhere(replay, "round_end");

            expect(displayAt(replay, { page: 0, stop: result }).callouts?.items).toEqual([
                { kind: "ron", label: "Ron", position: "right" },
                { kind: "ron", label: "Ron", position: "top" },
                { kind: "ron", label: "Ron", position: "left" },
            ]);
        },
    );

    test("keeps a double ron's two calls as its pages turn, and calls a robbed kan on its own stop first", () => {
        const doubleRon = replayOf(engineReplayBytes("double_ron"));
        const result = stopWhere(doubleRon, "round_end");
        const chankan = replayOf(engineReplayBytes("chankan_added"));
        const declared = stopWhere(chankan, "round_end") - 1;

        expect(displayAt(doubleRon, { page: 1, stop: result }).callouts).toEqual(
            displayAt(doubleRon, { page: 0, stop: result }).callouts,
        );
        expect(displayAt(doubleRon, { page: 0, stop: result }).callouts?.items).toEqual([
            { kind: "ron", label: "Ron", position: "right" },
            { kind: "ron", label: "Ron", position: "top" },
        ]);
        expect(displayAt(chankan, { page: 0, stop: declared }).callouts?.items).toEqual([
            { kind: "kan", label: "Kan", position: "right" },
        ]);
        expect(displayAt(chankan, { page: 0, stop: declared + 1 }).callouts?.items).toEqual([
            { kind: "ron", label: "Ron", position: "top" },
        ]);
    });
});

describe("replayDisplay waits", () => {
    test("shows a tenpai seat's waits without its drawn tile, never a hidden hand's nor with hints off", () => {
        const replay = replayOf(engineReplayBytes("double_ron"));
        const tenpaiDraw = { page: 0, stop: 2 };
        const hidden: BoardPerspective = { bottomSeat: 1, reveal: "bottom" };

        expect(displayAt(replay, tenpaiDraw).board?.players[1].drawnTile).toBeDefined();
        expect(waitRows(displayAt(replay, tenpaiDraw))).toEqual([
            { isFuriten: false, position: "right", tiles: ["1p 2", "4p 4"] },
            { isFuriten: false, position: "top", tiles: ["4p 4", "7p 4"] },
        ]);
        expect(waitRows(displayAt(replay, tenpaiDraw, { perspective: hidden }))).toEqual([
            { isFuriten: false, position: "bottom", tiles: ["1p 4", "4p 4"] },
        ]);
        expect(displayAt(replay, tenpaiDraw, { showHints: false }).waits).toEqual([]);
    });

    test("marks a tenpai seat in furiten, never a hidden hand nor with hints off", () => {
        const tenpaiDraw = { page: 0, stop: 2 };
        const inFuriten = withDiscard(replayOf(engineReplayBytes("double_ron")), "1p");
        const hidden: BoardPerspective = { bottomSeat: 2, reveal: "bottom" };

        expect(waitRows(displayAt(inFuriten, tenpaiDraw))).toEqual([
            { isFuriten: true, position: "right", tiles: ["1p 1", "4p 4"] },
            { isFuriten: false, position: "top", tiles: ["4p 4", "7p 4"] },
        ]);
        expect(waitRows(displayAt(inFuriten, tenpaiDraw, { perspective: hidden }))).toEqual([
            { isFuriten: false, position: "bottom", tiles: ["4p 4", "7p 4"] },
        ]);
        expect(displayAt(inFuriten, tenpaiDraw, { showHints: false }).waits).toEqual([]);
    });
});

describe("replayDisplay ronpai", () => {
    const dealInDraw = { page: 0, stop: 8 };
    const marked = [["1p", "4p"], [], [], ["1p"]];
    const unmarked = [[], [], [], []];

    test("marks the tiles another tenpai seat waits on, furiten or not, and names its waits for every river and meld, never by a hidden hand's waits", () => {
        const replay = replayOf(engineReplayBytes("double_ron"));
        const inFuriten = withDiscard(replay, "14p");
        const holdsOwnWait = withPlayers(replay, (player) =>
            player.seat === 1
                ? {
                      ...player,
                      tiles: [
                          ...player.tiles.filter((tileId) => tile136toString(tileId) !== "1s"),
                          ...handTiles("11p"),
                      ],
                  }
                : player,
        );
        const hidden: BoardPerspective = { bottomSeat: 0, reveal: "bottom" };

        expect(ronpaiFaces(displayAt(replay, dealInDraw))).toEqual(marked);
        expect(ronpaiOf(displayAt(inFuriten, dealInDraw))).toEqual([marked, ["1p", "4p", "7p"]]);
        const own = displayAt(holdsOwnWait, dealInDraw);
        expect(waitRows(own)[0]).toEqual({
            isFuriten: false,
            position: "right",
            tiles: ["1p 0", "4p 3"],
        });
        expect(ronpaiFaces(own)).toEqual(marked);
        expect(ronpaiOf(displayAt(replay, dealInDraw, { perspective: hidden }))).toEqual([
            unmarked,
            [],
        ]);
    });
});

describe("replayDisplay ukeire", () => {
    const draw = { page: 0, stop: 2 };
    const tileIds = handTiles("123m456p589s12z567s7s");
    const closed = tileIds.slice(0, 11);
    const meld = tileIds.slice(11, 14);
    const [east] = closed.slice(9);
    const [called] = meld.slice(2);

    function afterChi(tiles: readonly number[]): LoadedReplay {
        const replay = withPlayers(replayOf(engineReplayBytes("double_ron")), (player) => ({
            ...player,
            discards:
                player.seat === 3
                    ? [{ claimed: true, isRiichi: false, isTsumogiri: false, tileId: called }]
                    : [],
            drawnTileId: null,
            melds:
                player.seat === 0
                    ? [
                          {
                              calledTileId: called,
                              callerSeat: 0,
                              fromSeat: 3,
                              meldType: "chi",
                              tileIds: meld,
                          },
                      ]
                    : [],
            tiles: player.seat === 0 ? tiles : player.tiles,
        }));
        return {
            ...replay,
            tables: replay.tables.map((table) => ({ ...table, doraIndicators: tileIds.slice(14) })),
        };
    }

    const panel = {
        heading: "3 kinds, 7 tiles",
        isFuriten: false,
        tiles: [
            { face: "5s", left: 2 },
            { face: "7s", left: 2 },
            { face: "2z", left: 3 },
        ],
    };

    test("counts what a hand accepts after discarding the pointed tile, a claimed discard once, with hints on", () => {
        const replay = afterChi(closed);

        expect(displayAt(replay, draw, { hoveredTile: east }).tileCounts).toEqual(panel);
        expect(
            displayAt(replay, draw, { hoveredTile: east, showHints: false }).tileCounts,
        ).toBeNull();
        expect(displayAt(replay, draw).tileCounts).toBeNull();
    });

    test("counts what a hand with no tile to discard accepts, whichever tile is pointed", () => {
        const replay = afterChi(closed.filter((tileId) => tileId !== east));

        expect(
            closed
                .slice(0, 2)
                .map((hoveredTile) => displayAt(replay, draw, { hoveredTile }).tileCounts),
        ).toEqual([panel, panel]);
    });
});

describe("replayDisplay pointed furiten", () => {
    test("marks the furiten the pointed tile's discard leaves at tenpai", () => {
        const draw = { page: 0, stop: 2 };
        const replay = replayOf(engineReplayBytes("double_ron"));
        const inFuriten = withDiscard(replay, "1p");
        const table = replay.tables[replay.navigation.stops[draw.stop].stateIndex];
        const [, { drawnTileId, tiles }] = table.players;
        const perspective: BoardPerspective = { bottomSeat: 1, reveal: "all" };

        expect(
            [
                displayAt(replay, draw, { hoveredTile: drawnTileId, perspective }),
                displayAt(inFuriten, draw, { hoveredTile: drawnTileId, perspective }),
                displayAt(inFuriten, draw, { hoveredTile: tiles[0], perspective }),
            ].map(({ tileCounts }) => tileCounts?.isFuriten),
        ).toEqual([false, true, false]);
    });

    test("marks no furiten for a riichi hand's what-if wait that passed without completing the hand", () => {
        const replay = replayOf(engineReplayBytes("exhaustive_tenpai"));
        const table = replay.tables[replay.navigation.stops[18].stateIndex];
        const redDragon = table.players[1].tiles.find((tileId) => tile136toString(tileId) === "7z");

        expect(
            displayAt(
                replay,
                { page: 0, stop: 18 },
                { hoveredTile: redDragon, perspective: { bottomSeat: 1, reveal: "all" } },
            ).tileCounts,
        ).toMatchObject({ isFuriten: false, tiles: [{ face: "4m" }] });
    });
});

describe("replayDisplay - explicit viewing settings", () => {
    test("shows ordinary fives throughout a recorded game with aka-dora disabled and uses its explicit stick value", () => {
        const replay = replayOf(
            withViewingSettings(engineReplayBytes("leftover_riichi"), false, 20),
        );
        expect(replay.navigation.complete).toBe(true);
        expect(replay.damage).toBeNull();
        const displays = replay.navigation.stops.map((_stop, stop) =>
            displayAt(replay, { page: 0, stop }),
        );
        expect(
            replay.tables.some((table) =>
                table.players.some((player) => player.tiles.includes(52)),
            ),
        ).toBe(true);
        expect(
            replay.tables
                .filter((table) => table.players.length > 0)
                .every((table) => !table.hasAkadora && table.riichiStickValue === 2000),
        ).toBe(true);
        const faces = displays.flatMap((display) => {
            assert(display.board);
            const { board } = display;
            const result = display.overlay?.kind === "result" ? display.overlay.display.body : null;
            return [
                ...board.center.doraIndicators,
                ...board.players.flatMap((player) => [
                    ...player.hand.flatMap((tile) =>
                        tile.show === "concealed" ? [] : [tile.face],
                    ),
                    ...(player.drawnTile && player.drawnTile.show !== "concealed"
                        ? [player.drawnTile.face]
                        : []),
                    ...player.discards.map((tile) => tile.face),
                    ...player.melds.flatMap((meld) =>
                        meld.flatMap((tile) =>
                            tile.kind === "stacked" ? [tile.bottom, tile.top] : [tile.face],
                        ),
                    ),
                ]),
                ...(result?.kind === "win"
                    ? result.pages.flatMap((page) => [
                          ...page.doraIndicators,
                          ...page.uraIndicators,
                          ...page.hand.tiles.flatMap((tile) =>
                              tile.show === "concealed" ? [] : [tile.face],
                          ),
                          ...(page.winningTile.show === "concealed" ? [] : [page.winningTile.face]),
                      ])
                    : []),
            ];
        });
        expect(faces).toContain("5p");
        expect(faces.filter((face) => face.startsWith("0"))).toEqual([]);
    });
});

function wallShades(replay: LoadedReplay, stop: number, section: string, bottomSeat = 0): string[] {
    const { wall } = displayAt(
        replay,
        { page: 0, stop },
        { perspective: { bottomSeat, reveal: "all" }, wallOpen: true },
    );
    const shown = wall?.sections.find((candidate) => candidate.section === section);
    assert(shown !== undefined);
    return shown.tiles.map(({ shade }) => shade);
}

describe("replayDisplay wall", () => {
    test("names the rules the replay records, and no timer or hints, which it does not", () => {
        const replay = replayOf(engineReplayBytes("exhaustive_tenpai"));

        const { wall } = displayAt(replay, {
            page: 0,
            stop: replay.navigation.rounds[0].firstStop,
        });

        expect(wall?.rules).toEqual({
            gameLength: "Hanchan",
            hints: null,
            ruleChanges: null,
            ruleset: "Standard",
            timer: null,
        });
    });

    test("keeps every ura dora indicator unrevealed until a riichi win's result turns its own", () => {
        const replay = replayOf(engineReplayBytes("ron_riichi_discard"));
        const [{ firstStop, resultStop }] = replay.navigation.rounds;
        assert(resultStop !== null);

        const atDeal = wallShades(replay, firstStop, "ura_dora_indicators");
        const atResult = wallShades(replay, resultStop, "ura_dora_indicators");

        expect(atDeal).toEqual(atDeal.map(() => "unrevealed"));
        expect(atResult).toEqual(["none", ...atDeal.slice(1)]);
    });

    test("greys a drawn tile only as its discard settles, at the next draw", () => {
        const replay = replayOf(engineReplayBytes("exhaustive_tenpai"));
        const [{ firstStop }] = replay.navigation.rounds;
        const dealer = replay.events.find((event) => event.type === "draw");
        assert(dealer !== undefined);

        const shades = [0, 1, 2].map(
            (step) => wallShades(replay, firstStop + step, "draws", dealer.seat)[0],
        );

        expect(shades).toEqual([
            "coming_to_viewed_seat",
            "coming_to_viewed_seat",
            "gone_to_viewed_seat",
        ]);
    });

    test("tints sanma's last live tile for the seat that drew it in turn among the draws only", () => {
        const replay = replayOf(sanmaReplayBytes("exhaustive_draw"));
        const [{ resultStop }] = replay.navigation.rounds;
        assert(resultStop !== null);
        const nextDeal = replay.events.findLastIndex(({ type }) => type === "round_started");
        const lastDraw = replay.events.slice(0, nextDeal).findLast(({ type }) => type === "draw");
        assert(lastDraw?.type === "draw");

        const draws = wallShades(replay, resultStop, "draws", lastDraw.seat);
        const replacements = wallShades(replay, resultStop, "replacement_tiles", lastDraw.seat);

        expect(draws.at(-1)).toBe("gone_to_viewed_seat");
        expect(replacements).toHaveLength(8);
        expect(replacements).not.toContain("gone_to_viewed_seat");
    });
});
