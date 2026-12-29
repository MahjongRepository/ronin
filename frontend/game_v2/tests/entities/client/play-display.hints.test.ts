import { assert, describe, expect, it } from "vitest";

import { viewerTiles } from "#tests/fixtures/play-display";
import { checkpointState } from "#tests/fixtures/seat-transcripts";
import {
    type LiveClient,
    NO_PLAY_UI,
    type PlayDisplay,
    playDisplay,
    stepPlayUi,
    stepPreviewedClient,
} from "@/entities/client";
import { applyEvent } from "@/entities/table";
import { tile136toString } from "@/entities/tile";

const NORTH = 120;

describe("playDisplay - hints", () => {
    it.each([
        ["from its start", "own_turn_seat_1", "rinshan"],
        ["from a reconnect's snapshot", "seat_left_seat_3", "reconnected"],
    ] as const)("shows hints only in a game that gives them, %s", (_source, scenario, label) => {
        const state = checkpointState(scenario, label);
        const withheld = {
            ...state,
            table: { ...state.table, options: { hints: false, testPlay: false } },
        };

        expect([state, withheld].map((shown) => playDisplay(shown, NO_PLAY_UI).hints)).toEqual([
            true,
            false,
        ]);
    });
});

function sentDiscardOf(state: LiveClient, face: string): PlayDisplay {
    const tileId = viewerTiles(state).find((held) => tile136toString(held) === face);
    assert(tileId !== undefined);
    const intent = { tileId, type: "discard" } as const;
    const sent = stepPreviewedClient(state, { at: state.now, intent, kind: "intent" });
    const input = { ...sent.preview, kind: "discard_preview", motion: true } as const;
    return playDisplay(sent.state, stepPlayUi(sent.state, NO_PLAY_UI, input));
}

function waitCounts({ waits }: PlayDisplay): string[] {
    return waits.flatMap((row) => row.tiles.map(({ face, left }) => `${face} ${left}`));
}

describe("playDisplay - own waits", () => {
    it("shows a tenpai hand's waits by its plate on any seat's turn while the round plays, in a game that gives hints", () => {
        const ownTurn = checkpointState("own_turn_seat_1", "tsumo draw");
        const withheld = {
            ...ownTurn,
            table: { ...ownTurn.table, options: { hints: false, testPlay: false } },
        };
        const shown = [
            ownTurn,
            checkpointState("own_turn_seat_1", "ron prompt"),
            withheld,
            checkpointState("own_turn_seat_1", "round end"),
        ].map((state) => playDisplay(state, NO_PLAY_UI));

        expect(shown.map(({ waits }) => waits.map(({ position }) => position))).toEqual([
            ["bottom"],
            ["bottom"],
            [],
            [],
        ]);
        expect(shown.map(waitCounts)).toEqual([["6s 3", "9s 3"], ["6s 4", "9s 4"], [], []]);
    });

    it("shows the waits of the hand a sent discard leaves before the server answers", () => {
        const turn = checkpointState("full_turn_seat_1", "win offer");
        const sent = sentDiscardOf(turn, "9p");

        expect(waitCounts(playDisplay(turn, NO_PLAY_UI))).toEqual(["9s 2"]);
        expect(waitCounts(sent)).toEqual(["3p 4", "6p 3", "9p 3"]);
    });
});

function withoutHints(state: LiveClient): LiveClient {
    return { ...state, table: { ...state.table, options: { hints: false, testPlay: false } } };
}

function furitenShown({ showsFuritenMark, waits }: PlayDisplay): string[] {
    return [
        ...(waits.some(({ isFuriten }) => isFuriten) ? ["waits"] : []),
        ...(showsFuritenMark ? ["mark"] : []),
    ];
}

describe("playDisplay - own furiten", () => {
    it("says furiten once, on the waits, or by the mark in a game without hints", () => {
        const furiten = checkpointState("own_turn_seat_1", "tsumo draw");
        const hinted = playDisplay(furiten, NO_PLAY_UI);
        const unhinted = playDisplay(withoutHints(furiten), NO_PLAY_UI);

        expect([hinted, unhinted].map(furitenShown)).toEqual([["waits"], ["mark"]]);
    });

    it("judges the viewer's own discard before the server reports its furiten, with hints or without", () => {
        const intoFuriten = checkpointState("full_turn_seat_1", "win offer");
        const outOfFuriten = checkpointState("ron_call_seat_1", "turn");
        const sent = [
            sentDiscardOf(intoFuriten, "9p"),
            sentDiscardOf(withoutHints(intoFuriten), "9p"),
            sentDiscardOf(outOfFuriten, "3m"),
        ];

        expect(outOfFuriten.furiten).toBe(true);
        expect(sent.map(furitenShown)).toEqual([["waits"], ["mark"], []]);
    });

    it("keeps the furiten a riichi's discard ended off once the riichi is accepted, whatever the flag before it said", () => {
        const turn = checkpointState("ron_call_seat_1", "turn");
        const seat = turn.viewerSeat;
        const tileId = viewerTiles(turn).find((held) => tile136toString(held) === "3m");
        assert(seat !== null && tileId !== undefined);
        const discard = {
            isRiichi: true,
            isTsumogiri: false,
            seat,
            tileId,
            type: "discard",
        } as const;
        const declared = { riichiSticks: 1, score: 24_000, seat, type: "riichi_declared" } as const;
        const table = applyEvent(applyEvent(turn.table, discard), declared);
        const accepted = playDisplay({ ...turn, table }, NO_PLAY_UI);

        expect(turn.furiten).toBe(true);
        expect(accepted.waits).toHaveLength(1);
        expect(furitenShown(accepted)).toEqual([]);
    });
});

function pointedCounts(state: LiveClient, face: string): PlayDisplay["tileCounts"] {
    const hoveredTileId = viewerTiles(state).find((tileId) => tile136toString(tileId) === face);
    assert(hoveredTileId !== undefined);
    return playDisplay(state, { ...NO_PLAY_UI, hoveredTileId }).tileCounts;
}

function pointedWaits(state: LiveClient, face: string): string[] | null {
    return pointedCounts(state, face)?.tiles.map((tile) => `${tile.face} ${tile.left}`) ?? null;
}

describe("playDisplay - pointed tile", () => {
    it("shows the waits its discard leaves with the copies the seat does not see, a drawn tile kept in the hand", () => {
        const state = checkpointState("full_turn_seat_1", "win offer");

        expect(pointedWaits(state, "9p")).toEqual(["3p 4", "6p 3", "9p 3"]);
    });

    it("shows none for a discard that leaves no tenpai, a tile that cannot be discarded or a game without hints", () => {
        const turn = checkpointState("own_turn_seat_1", "rinshan");
        const riichiTurn = checkpointState("own_turn_seat_1", "tsumo draw");
        const withheld = {
            ...turn,
            table: { ...turn.table, options: { hints: false, testPlay: false } },
        };

        expect(pointedWaits(turn, "4z")).toEqual(["6s 4", "9s 4"]);
        expect([
            pointedWaits(turn, "2p"),
            pointedWaits(riichiTurn, "5s"),
            pointedWaits(withheld, "4z"),
        ]).toEqual([null, null, null]);
    });

    it("marks a discard that leaves furiten: the tile itself a wait, or riichi's furiten as the server says it", () => {
        const turn = checkpointState("full_turn_seat_1", "win offer");
        const rinshan = checkpointState("own_turn_seat_1", "rinshan");
        const riichiTurn = checkpointState("own_turn_seat_1", "tsumo draw");
        const reconnected = {
            ...riichiTurn,
            table: {
                ...riichiTurn.table,
                players: riichiTurn.table.players.map((player) =>
                    player.seat === riichiTurn.viewerSeat
                        ? {
                              ...player,
                              drawnTileId: NORTH,
                              hasMissedWin: false,
                              passedKinds: [],
                              tiles: [...player.tiles.slice(0, -1), NORTH],
                          }
                        : player,
                ),
            },
        };

        expect(
            [
                pointedCounts(turn, "9p"),
                pointedCounts(rinshan, "4z"),
                pointedCounts(reconnected, "4z"),
                pointedCounts({ ...reconnected, furiten: false }, "4z"),
            ].map((counts) => counts?.isFuriten),
        ).toEqual([true, false, true, false]);
    });
});
