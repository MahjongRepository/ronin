import { describe, expect, it } from "vitest";

import { clientEvent } from "#tests/fixtures/scenario";
import { checkpointState } from "#tests/fixtures/seat-transcripts";
import { wireSeatDiscard } from "#tests/fixtures/wire";
import {
    CLIENT_STEPPED,
    type LiveClient,
    type LiveEvent,
    NO_PLAY_UI,
    type PlayUi,
    playDisplay,
    stepPlayUi,
    stepPreviewedClient,
} from "@/entities/client";

const SCENARIO = "own_turn_seat_1";

/** The viewer's row as the board lays it, and the draw standing apart. */
function shownRow(state: LiveClient, ui: PlayUi): { row: number[]; drawn: number | undefined } {
    const bottom = playDisplay(state, ui).board?.players[0];
    return {
        drawn: bottom?.drawnTile?.tileId,
        row: (bottom?.hand ?? []).flatMap((tile) =>
            tile.tileId === undefined ? [] : [tile.tileId],
        ),
    };
}

function sortsItself(state: LiveClient, ui: PlayUi): boolean {
    return (
        playDisplay(state, ui).switches.find((control) => control.id === "auto_sort")?.on === true
    );
}

/** The table after the viewer discarded `discarded` from the row and kept its draw. */
function keptDraw(state: LiveClient, discarded: number): LiveClient {
    const players = state.table.players.map((player) =>
        player.seat === state.viewerSeat
            ? {
                  ...player,
                  drawnTileId: null,
                  tiles: player.tiles.filter((tileId) => tileId !== discarded),
              }
            : player,
    );
    return { ...state, table: { ...state.table, players } };
}

function settled(state: LiveClient, ui: PlayUi): PlayUi {
    return stepPlayUi(state, ui, CLIENT_STEPPED);
}

interface Played {
    readonly state: LiveClient;
    readonly ui: PlayUi;
}

/** One live step as the driver takes it: the client, its discard preview, then the step's own `ui` input. */
function play({ state: before, ui: was }: Played, event: LiveEvent): Played {
    const { preview, state } = stepPreviewedClient(before, event);
    const ui = stepPlayUi(state, was, { ...preview, kind: "discard_preview", motion: true });
    return { state, ui: settled(state, ui) };
}

describe("hand order", () => {
    it("keeps the row the player laid, a kept draw joining at its right end, until the next deal comes sorted", () => {
        const drawn = checkpointState(SCENARIO, "first draw");
        const laid = shownRow(drawn, NO_PLAY_UI).row.toReversed();
        const ui = stepPlayUi(drawn, NO_PLAY_UI, { kind: "arrange_hand", tileIds: laid });
        expect(shownRow(drawn, ui)).toEqual({ drawn: 3, row: laid });
        expect(sortsItself(drawn, ui)).toBe(false);

        const kept = keptDraw(drawn, 40);
        const afterDiscard = settled(kept, ui);
        expect(shownRow(kept, afterDiscard).row).toEqual([...laid.filter((id) => id !== 40), 3]);

        const nextDeal = checkpointState(SCENARIO, "next round");
        const dealt = settled(nextDeal, afterDiscard);
        expect(shownRow(nextDeal, dealt).row).toEqual([
            7, 10, 12, 35, 44, 50, 61, 69, 80, 83, 94, 101, 123,
        ]);
        expect(sortsItself(nextDeal, dealt)).toBe(true);
    });

    it("freezes the row as it lies when sorting is turned off, and sorts it again when turned on", () => {
        const drawn = checkpointState(SCENARIO, "first draw");
        const off = stepPlayUi(drawn, NO_PLAY_UI, { kind: "toggle_auto_sort" });
        const kept = keptDraw(drawn, 1);
        const frozen = settled(kept, off);
        expect(shownRow(kept, frozen).row).toEqual([
            0, 2, 40, 44, 48, 53, 57, 61, 89, 90, 96, 100, 3,
        ]);

        const on = stepPlayUi(kept, frozen, { kind: "toggle_auto_sort" });
        expect(shownRow(kept, on).row).toEqual([0, 2, 3, 40, 44, 48, 53, 57, 61, 89, 90, 96, 100]);
        expect(sortsItself(kept, on)).toBe(true);
    });

    it("lays a sent discard's kept draw where the player puts it before the server answers, and keeps it there after", () => {
        const drawn = checkpointState(SCENARIO, "first draw");
        const sentAt = drawn.now + 100;
        const sent = play(
            { state: drawn, ui: NO_PLAY_UI },
            { at: sentAt, intent: { tileId: 40, type: "discard" }, kind: "intent" },
        );
        const shown = shownRow(sent.state, sent.ui).row;
        expect(shown).toEqual([0, 1, 2, 3, 44, 48, 53, 57, 61, 89, 90, 96, 100]);

        const laid = shown.toReversed();
        const arranged = {
            ...sent,
            ui: stepPlayUi(sent.state, sent.ui, { kind: "arrange_hand", tileIds: laid }),
        };
        expect(shownRow(arranged.state, arranged.ui).row).toEqual(laid);

        const viewer = drawn.viewerSeat ?? 0;
        const taken = play(
            arranged,
            clientEvent.message(sentAt + 100, wireSeatDiscard(viewer, 40, {})),
        );
        expect(taken.ui.discardPreview).toBeNull();
        expect(shownRow(taken.state, taken.ui).row).toEqual(laid);
    });
});
