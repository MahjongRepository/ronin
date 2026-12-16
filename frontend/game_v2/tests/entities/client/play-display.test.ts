import { assert, describe, expect, it } from "vitest";

import { compassScores, viewerTiles } from "#tests/fixtures/play-display";
import { checkpointState } from "#tests/fixtures/seat-transcripts";
import {
    type LiveClient,
    NO_PLAY_UI,
    type PlayDisplay,
    decisionOf,
    playDisplay,
    stepGameClient,
    stepPlayUi,
    stepPreviewedClient,
} from "@/entities/client";
import { type HandTile } from "@/entities/tile";

const KUIKAE_BLOCKED = [9, 10, 11];

function resultPage(display: PlayDisplay): number | null {
    const panel = display.overlay?.panel;
    return panel?.kind === "result" ? panel.display.page : null;
}

/** The viewer's hand on the board as `[tileId, mark]`, the drawn tile last, an unmarked tile as "idle". */
function handMarks(display: PlayDisplay): [number | undefined, string][] {
    const bottom = display.board?.players[0];
    const tiles: HandTile[] = [
        ...(bottom?.hand ?? []),
        ...(bottom?.drawnTile ? [bottom.drawnTile] : []),
    ];
    return tiles.map((tile) => [tile.tileId, tile.state ?? "idle"]);
}

/** The state once logical time reaches the open decision's deadline, which shows it as expired. */
function pastDeadline(state: LiveClient): LiveClient {
    const at = decisionOf(state)?.deadline ?? Number.NaN;
    return stepGameClient(state, { at, kind: "tick" }).state;
}

describe("playDisplay", () => {
    it("shows a call prompt as one control per kind in the server's order, then Pass, still once expired, and no tile plays", () => {
        const state = checkpointState("call_prompt_seat_1", "prompt");
        const display = playDisplay(state, NO_PLAY_UI);
        const expired = playDisplay(pastDeadline(state), NO_PLAY_UI);

        expect(display.actions[1].command).toEqual({
            intent: {
                offer: { kind: "pon", pair: [9, 10], tileId: 8 },
                type: "choose",
            },
            kind: "intent",
        });
        expect(display.tileIntents.size).toBe(0);
        expect(handMarks(display).every(([, mark]) => mark === "waiting")).toBe(true);
        expect(expired.actions).toEqual(display.actions);
        expect([display.decisionStanding, expired.decisionStanding, expired.countdown]).toEqual([
            "open",
            "expired",
            { kind: "expired", move: "call" },
        ]);
    });

    it("on the turn after a chi disables the types kuikae blocks and lets every other tile discard, expired too", () => {
        const state = checkpointState("call_prompt_seat_1", "turn");
        const display = playDisplay(state, NO_PLAY_UI);
        const expired = playDisplay(pastDeadline(state), NO_PLAY_UI);

        const selectable = viewerTiles(state).filter((tileId) => !KUIKAE_BLOCKED.includes(tileId));
        expect(handMarks(display).filter(([, mark]) => mark === "disabled")).toEqual(
            KUIKAE_BLOCKED.map((tileId) => [tileId, "disabled"]),
        );
        expect([...display.tileIntents]).toEqual(
            selectable.map((tileId) => [tileId, { tileId, type: "discard" }]),
        );
        expect(display.actions).toEqual([]);
        expect([...expired.tileIntents]).toEqual([...display.tileIntents]);
        expect(expired.countdown?.kind).toBe("expired");
    });

    it("in riichi keeps the locked hand unmarked, lets only the drawn tile discard, offers tsumo and shows furiten", () => {
        const state = checkpointState("own_turn_seat_1", "tsumo draw");
        const drawn = state.table.players.find((player) => player.seat === 1)?.drawnTileId;
        const display = playDisplay(state, NO_PLAY_UI);

        expect([...display.tileIntents.keys()]).toEqual([drawn]);
        expect(handMarks(display).filter(([, mark]) => mark === "selectable")).toEqual([
            [drawn, "selectable"],
        ]);
        expect(handMarks(display).filter(([tileId]) => tileId !== drawn)).toEqual(
            viewerTiles(state)
                .filter((tileId) => tileId !== drawn)
                .map((tileId) => [tileId, "waiting"]),
        );
        expect(display.actions.map((action) => action.label)).toEqual(["Tsumo"]);
        expect(display.furiten).toBe(true);
    });

    it("while riichi's discard is picked lets only riichi's tiles play, as riichi, until toggled off or a newer wait", () => {
        const state = checkpointState("own_turn_seat_1", "rinshan");
        const toggle = { kind: "toggle_riichi_pick" } as const;
        const picking = stepPlayUi(state, NO_PLAY_UI, toggle);
        const display = playDisplay(state, picking);
        const stale = playDisplay(state, {
            ...NO_PLAY_UI,
            riichiPickWaitId: (decisionOf(state)?.waitId ?? 0) - 1,
        });

        expect([...display.tileIntents]).toEqual([
            [120, { offer: { kind: "riichi", tileId: 120 }, type: "choose" }],
        ]);
        expect(handMarks(display).filter(([, mark]) => mark !== "disabled")).toEqual([
            [120, "declaring"],
        ]);
        expect([display.tileAction, display.actions[0].pressed]).toEqual(["riichi_discard", true]);
        expect([
            stepPlayUi(state, picking, toggle),
            display.shortcuts.escape,
            stepPlayUi(state, picking, { kind: "step_back" }),
        ]).toEqual([
            NO_PLAY_UI,
            { command: { kind: "step_back" }, focusKey: "riichi-pick" },
            NO_PLAY_UI,
        ]);
        expect([stale.tileAction, stale.tileIntents.get(120), stale.tileIntents.size]).toEqual([
            "discard",
            { tileId: 120, type: "discard" },
            viewerTiles(state).length,
        ]);
    });

    it("turns a double ron's result to the page asked for, kept through a reconnect's copy of its deal, not by another deal", () => {
        const roundEnd = checkpointState("double_ron_seat_1", "round end");
        const reconnected = checkpointState("double_ron_seat_1", "reconnected");
        const nextRound = checkpointState("chankan_robbed_seat_1", "round end");
        const nextDeal = {
            ...roundEnd,
            table: { ...roundEnd.table, roundNumber: roundEnd.table.roundNumber + 1 },
        };
        const secondPage = stepPlayUi(roundEnd, NO_PLAY_UI, {
            kind: "show_result_page",
            page: 1,
        });
        const pastLast = stepPlayUi(roundEnd, NO_PLAY_UI, {
            kind: "show_result_page",
            page: 4,
        });

        expect(
            [NO_PLAY_UI, secondPage, pastLast].map((ui) => resultPage(playDisplay(roundEnd, ui))),
        ).toEqual([0, 1, 1]);
        expect(reconnected.table.roundEndResult).not.toBe(roundEnd.table.roundEndResult);
        expect(resultPage(playDisplay(reconnected, secondPage))).toBe(1);
        expect(
            [nextRound, nextDeal].map((state) => resultPage(playDisplay(state, secondPage))),
        ).toEqual([0, 0]);
    });

    it("pages a double ron's owed result by the next winner's name, then confirms it on the last page, counting down", () => {
        const roundEnd = checkpointState("double_ron_seat_1", "round end");
        const lastPage = stepPlayUi(roundEnd, NO_PLAY_UI, {
            kind: "show_result_page",
            page: 1,
        });
        const first = playDisplay(roundEnd, NO_PLAY_UI);
        const last = playDisplay(roundEnd, lastPage);
        expect(first.result).toEqual({
            action: {
                command: { kind: "show_result_page", page: 1 },
                label: "Bob",
                pressed: null,
                tiles: [],
            },
            countdown: {
                clock: null,
                kind: "running",
                move: "result",
                secondsLeft: 20,
            },
            waiting: false,
        });
        expect(last.result?.action).toMatchObject({
            command: { intent: { type: "confirm_result" }, kind: "intent" },
            label: "OK",
        });
        expect(compassScores(last)).toEqual(["25000", "25000", "25000", "25000"]);
    });

    it("offers the game's last result again from the game's end, reopening it on its first page", () => {
        const gameEnd = checkpointState("final_round_seat_1", "game end");
        const dismissed = stepGameClient(gameEnd, {
            at: gameEnd.now,
            intent: { type: "confirm_result" },
            kind: "intent",
        });
        const { lastResult } = playDisplay(dismissed.state, NO_PLAY_UI);
        assert(lastResult?.command.kind === "intent");
        const reopened = stepGameClient(dismissed.state, {
            at: gameEnd.now,
            intent: lastResult.command.intent,
            kind: "intent",
        });
        const turned = { ...NO_PLAY_UI, resultPage: { page: 1, round: "any" } };

        expect([playDisplay(gameEnd, NO_PLAY_UI).lastResult, lastResult.label]).toEqual([
            null,
            "Last hand",
        ]);
        expect(reopened.effects).toEqual([]);
        expect(playDisplay(reopened.state, NO_PLAY_UI)).toMatchObject({
            lastResult: null,
            overlay: { blocksBoard: false, panel: { kind: "result" } },
            result: { action: { label: "Final scores" } },
        });
        expect(stepPlayUi(reopened.state, turned, lastResult.command).resultPage).toBeNull();
    });
});

function sentTurnDiscard(motion: boolean): PlayDisplay {
    const turn = checkpointState("call_prompt_seat_1", "turn re-sent");
    const intent = { tileId: 116, type: "discard" } as const;
    const { preview, state } = stepPreviewedClient(turn, { at: turn.now, intent, kind: "intent" });
    const input = { ...preview, kind: "discard_preview", motion } as const;
    return playDisplay(state, stepPlayUi(state, NO_PLAY_UI, input));
}

function bottomRiver(display: PlayDisplay): readonly (number | undefined)[] {
    return display.board?.players[0].discards.map((tile) => tile.tileId) ?? [];
}

describe("playDisplay discard preview", () => {
    it("shows the sent discard in the river and out of the hand, naming the preview beside the cue, but never once motion is off", () => {
        const [previewed, still] = [sentTurnDiscard(true), sentTurnDiscard(false)];

        expect([
            bottomRiver(previewed).at(-1),
            handMarks(previewed).some(([tileId]) => tileId === 116),
            previewed.motionPreview,
        ]).toEqual([116, false, { id: 3, outcome: "none" }]);
        expect([
            bottomRiver(still).includes(116),
            still.motionPreview,
            handMarks(still).filter(([, mark]) => mark !== "waiting"),
        ]).toEqual([false, { id: null, outcome: "none" }, [[116, "selected"]]]);
    });
});
