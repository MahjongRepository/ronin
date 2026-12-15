import { assert, describe, expect, test } from "vitest";

import { handTiles } from "#tests/fixtures/hands";
import { encodeReplayRecords } from "#tests/fixtures/replay-records";
import { engineReplayBytes } from "#tests/fixtures/replays";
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
    }: {
        readonly hoveredTile?: number | null;
        readonly perspective?: BoardPerspective;
        readonly showHints?: boolean;
        readonly showRonpai?: boolean;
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
    });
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

function lastStop(replay: LoadedReplay): number {
    return replay.navigation.stops.length - 1;
}

describe("replayDisplay", () => {
    test("offers no move back at the first deal and none on at the standings", () => {
        const replay = replayOf(engineReplayBytes("pao"));
        const opening = displayAt(replay, { page: 0, stop: 0 });
        const end = displayAt(replay, { page: 0, stop: lastStop(replay) });

        expect([opening.moves.first, opening.moves.prev, opening.moves.prevRound]).toEqual([
            null,
            null,
            null,
        ]);
        expect([end.moves.last, end.moves.next, end.moves.nextRound]).toEqual([null, null, null]);
        expect(end.step).toEqual({
            count: replay.navigation.stops.length,
            index: replay.navigation.stops.length,
        });
        expect(end.motion).toEqual({ mode: "replay", sequence: lastStop(replay) });
        expect([end.overlay?.kind, end.incomplete, end.endNotice]).toEqual([
            "game_end",
            null,
            null,
        ]);
    });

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
        };
        const archived = replayDisplay(replay, { ...place, observe: null });
        const watched = replayDisplay(replay, { ...place, observe: { ended: false, gone: false } });

        assert(archived.overlay?.kind === "result" && watched.overlay?.kind === "result");
        expect([archived.motion.mode, archived.overlay.presentation]).toEqual([
            "replay",
            "settled",
        ]);
        expect([
            watched.motion,
            watched.overlay.presentation,
            watched.incomplete,
            watched.stream,
        ]).toEqual([{ mode: "observe", sequence: cursor.stop }, "held", null, "live"]);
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
        expect([seating.callouts, seating.board === null]).toEqual([null, false]);
        assert(shown.overlay?.kind === "result");
        expect([
            shown.overlay.display.page,
            shown.overlay.presentation,
            jumped.overlay?.kind === "result" ? jumped.overlay.presentation : jumped.overlay?.kind,
            jumped.callouts,
        ]).toEqual([1, "held", "settled", null]);
    });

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

        expect([display.board.center.riichiSticks, alice.score, alice.isRiichi]).toEqual([
            1,
            "24000",
            true,
        ]);
        expect(charlie.away).toBe("Disconnected: an AI player plays this seat");
    });

    test("shows a deal with its first draw when a seat changes hands between them", () => {
        const read = readReplayFile(engineReplayBytes("riichi"));
        assert(read.ok);
        const [gameStarted, dealt, ...rest] = read.lines.map((line) => line.raw);
        const replay = replayOf(
            encodeReplayRecords([
                { [WIRE_KEY.REPLAY_VERSION]: REPLAY_VERSION },
                gameStarted,
                dealt,
                {
                    [WIRE_KEY.AI_PLAYER]: 1,
                    [WIRE_KEY.SEAT_CONTROL_REASON]: 0,
                    [WIRE_KEY.SEAT]: 2,
                    [WIRE_KEY.EVENT_TYPE]: 101,
                },
                ...rest,
            ]),
        );
        const display = displayAt(replay, { page: 0, stop: 0 });

        const bottom = display.board?.players[0];

        expect([bottom?.hand.length, bottom?.drawnTile]).toEqual([13, expect.anything()]);
        expect(display.step.index).toBe(1);
    });

    test("names the round and marks it in the round list", () => {
        const replay = replayOf(engineReplayBytes("double_ron_on_honba"));
        const [, , third] = replay.navigation.rounds;
        const display = displayAt(replay, { page: 0, stop: third.firstStop + 1 });

        expect([display.roundName, display.step.index]).toEqual(["East 2, 2 honba", 2]);
        expect(display.rounds.map((row) => row.current)).toEqual([false, false, true, false]);
        expect(display.rounds[2].start).toEqual({ page: 0, stop: third.firstStop });
    });

    test("labels a recording that stops before the game's end on every stop, and says so at its last", () => {
        const replay = replayOf(engineReplayBytes("truncated_after_round"));
        const opening = displayAt(replay, { page: 0, stop: 0 });
        const end = displayAt(replay, { page: 0, stop: lastStop(replay) });

        expect(opening.incomplete?.label).toBe("Incomplete");
        expect(opening.endNotice).toBeNull();
        expect(end.endNotice).toBe("The recording ends here, before the game's end");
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

    test("calls a riichi on its declaring discard, its accepted stick kept with it", () => {
        const replay = replayOf(engineReplayBytes("double_ron"));
        const riichi = stopWhere(replay, "discard");

        expect(displayAt(replay, { page: 0, stop: riichi }).callouts?.items).toEqual([
            { kind: "riichi", label: "Riichi", position: "right" },
        ]);
        expect(displayAt(replay, { page: 0, stop: riichi + 1 }).callouts).toBeNull();
    });

    test("calls a triple ron's three rons by their seats, though the round ends drawn", () => {
        const replay = replayOf(engineReplayBytes("triple_ron"));
        const result = stopWhere(replay, "round_end");

        expect(displayAt(replay, { page: 0, stop: result }).callouts?.items).toEqual([
            { kind: "ron", label: "Ron", position: "right" },
            { kind: "ron", label: "Ron", position: "top" },
            { kind: "ron", label: "Ron", position: "left" },
        ]);
    });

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
        expect(displayAt(replay, tenpaiDraw).waits).toEqual([
            { isFuriten: false, position: "right", tiles: ["1p", "4p"] },
            { isFuriten: false, position: "top", tiles: ["4p", "7p"] },
        ]);
        expect(displayAt(replay, tenpaiDraw, { perspective: hidden }).waits).toEqual([
            { isFuriten: false, position: "bottom", tiles: ["1p", "4p"] },
        ]);
        expect(displayAt(replay, tenpaiDraw, { showHints: false }).waits).toEqual([]);
    });

    test("marks a tenpai seat in furiten, never a hidden hand nor with hints off", () => {
        const tenpaiDraw = { page: 0, stop: 2 };
        const inFuriten = withDiscard(replayOf(engineReplayBytes("double_ron")), "1p");
        const hidden: BoardPerspective = { bottomSeat: 2, reveal: "bottom" };

        expect(displayAt(inFuriten, tenpaiDraw).waits).toEqual([
            { isFuriten: true, position: "right", tiles: ["1p", "4p"] },
            { isFuriten: false, position: "top", tiles: ["4p", "7p"] },
        ]);
        expect(displayAt(inFuriten, tenpaiDraw, { perspective: hidden }).waits).toEqual([
            { isFuriten: false, position: "bottom", tiles: ["4p", "7p"] },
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
        expect(own.waits[0]).toEqual({
            isFuriten: false,
            position: "right",
            tiles: ["1p", "4p"],
        });
        expect(ronpaiFaces(own)).toEqual(marked);
        expect(ronpaiOf(displayAt(replay, dealInDraw, { perspective: hidden }))).toEqual([
            unmarked,
            [],
        ]);
    });

    test("follows its own switch alone, as the waits follow the hints'", () => {
        const replay = replayOf(engineReplayBytes("double_ron"));
        const onlyRonpai = displayAt(replay, dealInDraw, { showHints: false });
        const onlyHints = displayAt(replay, dealInDraw, { showRonpai: false });

        expect([ronpaiFaces(onlyRonpai), onlyRonpai.waits]).toEqual([marked, []]);
        expect([ronpaiFaces(onlyHints), onlyHints.waits.length]).toEqual([unmarked, 2]);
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
