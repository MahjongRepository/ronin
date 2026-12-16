import { describe, expect, it } from "vitest";

import {
    ALL_OFF,
    bySwitch,
    drawnDiscard,
    lastState,
    received,
    runClean,
    stateAt,
    stepEffects,
} from "#tests/fixtures/play-switches";
import {
    branchAfter,
    loadSeatScenario,
    receivedPayload,
    switchedOnBefore,
} from "#tests/fixtures/seat-transcripts";
import { wireRuleRefusal } from "#tests/fixtures/wire";
import {
    NO_PLAY_UI,
    type ScenarioRun,
    type SeatScenario,
    decisionOf,
    nextDeadline,
    playDisplay,
} from "@/entities/client";
import { NUM_TILES, WIRE_KEY } from "@/shared/protocol";

function runPlainRiichiDraw(autoDiscard: boolean): {
    readonly branch: SeatScenario;
    readonly run: ScenarioRun;
    readonly tileId: number;
} {
    const { scenario, transcript } = loadSeatScenario("own_turn_seat_1");
    const { [WIRE_KEY.AVAILABLE_ACTIONS]: _offers, ...plain } = receivedPayload(
        transcript,
        "tsumo draw",
    );
    const refusal = wireRuleRefusal(Number(plain[WIRE_KEY.WAIT_ID]));
    const unswitched = branchAfter(scenario, "furiten", [
        received(13_000, plain, "plain"),
        received(13_500, plain, "repeated before discard"),
        { event: { at: 13_999, kind: "tick" }, label: "waiting" },
        {
            effects: [drawnDiscard(plain)],
            event: { at: 14_000, kind: "tick" },
            label: "sent",
        },
        received(14_001, plain, "repeated"),
        received(14_002, refusal, "refused"),
        { event: { at: 15_000, kind: "tick" } },
    ]);
    const branch = autoDiscard
        ? switchedOnBefore(unswitched, "plain", ["auto_discard"])
        : unswitched;
    return {
        branch,
        run: runClean(branch),
        tileId: Number(plain[WIRE_KEY.PACKED_MOVE]) % NUM_TILES,
    };
}

describe("automatic discards", () => {
    it("Auto discard holds a plain draw for one second, never discarding on the turn after the viewer's chi", () => {
        const { scenario, transcript } = loadSeatScenario("call_prompt_seat_1");
        const draw = receivedPayload(transcript, "next turn");
        const switched = branchAfter(
            switchedOnBefore(scenario, "prompt", ["auto_discard"]),
            "next turn",
            [
                received(14_500, draw, "repeated before discard"),
                { event: { at: 14_999, kind: "tick" }, label: "waiting" },
                {
                    effects: [drawnDiscard(draw)],
                    event: { at: 15_000, kind: "tick" },
                    label: "sent",
                },
                { event: { at: 16_000, kind: "tick" } },
            ],
        );
        const run = runClean(switched);

        expect(bySwitch(stateAt(switched, run, "discarded"))).toBeNull();
        const waiting = stateAt(switched, run, "waiting");
        expect(bySwitch(waiting)).toBe("open");
        expect(nextDeadline(waiting)).toBe(15_000);
        expect(
            waiting.table.players.find((player) => player.seat === waiting.viewerSeat)?.drawnTileId,
        ).toBe(Number(draw[WIRE_KEY.PACKED_MOVE]) % NUM_TILES);
        expect(bySwitch(stateAt(switched, run, "sent"))).toBe("auto_discard");
    });

    it("cancels a pending Auto discard when switched off, discarding the draw at once when switched back on", () => {
        const { scenario, transcript } = loadSeatScenario("call_prompt_seat_1");
        const discard = drawnDiscard(receivedPayload(transcript, "next turn"));
        const toggle = { playSwitch: "auto_discard", type: "toggle_switch" } as const;
        const switched = branchAfter(
            switchedOnBefore(scenario, "prompt", ["auto_discard"]),
            "next turn",
            [
                { event: { at: 14_500, intent: toggle, kind: "intent" } },
                { effects: [discard], event: { at: 14_600, intent: toggle, kind: "intent" } },
                { event: { at: 15_000, kind: "tick" } },
            ],
        );
        const state = lastState(runClean(switched));
        expect(bySwitch(state)).toBe("auto_discard");
        expect(state.switches.auto_discard).toBe(true);
    });

    it.each([false, true])(
        "holds a plain riichi draw for one second with no timer before discarding once (Auto discard: %s)",
        (autoDiscard) => {
            const { branch, run: unswitchedRun, tileId } = runPlainRiichiDraw(autoDiscard);
            const waiting = stateAt(branch, unswitchedRun, "waiting");
            expect(nextDeadline(waiting)).toBe(14_000);
            expect([
                decisionOf(waiting)?.status.kind,
                playDisplay(waiting, NO_PLAY_UI).countdown,
            ]).toEqual(["open", null]);
            expect(
                waiting.table.players.find((player) => player.seat === waiting.viewerSeat)
                    ?.drawnTileId,
            ).toBe(tileId);
            const submitted = stateAt(branch, unswitchedRun, "sent");
            const display = playDisplay(submitted, NO_PLAY_UI);
            expect([
                bySwitch(submitted),
                submitted.switches,
                display.actions,
                display.countdown,
            ]).toEqual([
                autoDiscard ? "auto_discard" : null,
                { ...ALL_OFF, auto_discard: autoDiscard },
                [],
                null,
            ]);
            expect(decisionOf(stateAt(branch, unswitchedRun, "repeated"))).toEqual(
                decisionOf(submitted),
            );
            expect(bySwitch(stateAt(branch, unswitchedRun, "refused"))).toBe("open");
        },
    );

    it("keeps the riichi discard scheduled when Auto discard is switched off during the hold", () => {
        const { branch } = runPlainRiichiDraw(true);
        const switchedOff = branchAfter(branch, "plain", [
            {
                event: {
                    at: 13_500,
                    intent: { playSwitch: "auto_discard", type: "toggle_switch" },
                    kind: "intent",
                },
            },
            { effects: stepEffects(branch, "sent"), event: { at: 14_000, kind: "tick" } },
        ]);
        const state = lastState(runClean(switchedOff));
        expect(decisionOf(state)?.status.kind).toBe("submitted");
        expect(state.switches.auto_discard).toBe(false);
    });

    it("leaves a post-riichi kan and its replacement draw's tsumo to the player, timed", () => {
        const { scenario } = loadSeatScenario("riichi_kan_seat_1");
        const run = runClean(scenario);
        const offered = stateAt(scenario, run, "kan offer");
        const display = playDisplay(offered, NO_PLAY_UI);

        expect(
            offered.table.players.find((player) => player.seat === offered.viewerSeat)?.isRiichi,
        ).toBe(true);
        expect([
            bySwitch(offered),
            display.actions.map((action) => action.label),
            display.tileIntents.size,
            display.countdown?.kind,
        ]).toEqual(["open", ["Kan"], 1, "running"]);
        expect(display.board?.players[0].hand.map((tile) => tile.state)).toEqual(
            Array(13).fill("waiting"),
        );
        const replacement = stateAt(scenario, run, "tsumo draw");
        expect(bySwitch(replacement)).toBe("open");
        expect(playDisplay(replacement, NO_PLAY_UI).actions.map((action) => action.label)).toEqual([
            "Tsumo",
        ]);
    });

    it("cancels a delayed riichi discard on disconnect", () => {
        const { scenario, transcript } = loadSeatScenario("own_turn_seat_1");
        const { [WIRE_KEY.AVAILABLE_ACTIONS]: _offers, ...plain } = receivedPayload(
            transcript,
            "tsumo draw",
        );
        const disconnected = branchAfter(scenario, "furiten", [
            received(13_000, plain, "plain"),
            { event: { at: 13_500, code: 1006, kind: "transport_closed", reason: "" } },
            { event: { at: 14_000, kind: "tick" } },
        ]);
        const state = lastState(runClean(disconnected));
        expect(decisionOf(state)).toBeNull();
        expect(state.automaticAnswer).toBeNull();
        expect(nextDeadline(state)).toBe(14_500);
    });
});
