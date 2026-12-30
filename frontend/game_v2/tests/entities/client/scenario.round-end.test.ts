import { assert, describe, expect, it } from "vitest";

import {
    DOUBLE_RON,
    OWN_TURN,
    lastState,
    lateError,
    runClean,
    stateAt,
} from "#tests/fixtures/scenario-runs";
import { branchAfter, loadSeatScenario, receivedPayload } from "#tests/fixtures/seat-transcripts";
import { wireGameError, wireRuleRefusal, wireSessionError } from "#tests/fixtures/wire";
import {
    type LiveClient,
    NO_PLAY_UI,
    nextDeadline,
    playDisplay,
    roundConfirmOf,
    stepGameClient,
} from "@/entities/client";
import { CALLOUT_MS, roundEndDisplay } from "@/entities/table";
import {
    GAME_ERROR_CODE,
    SESSION_ERROR_CODE,
    WIRE_KEY,
    buildConfirmRoundAction,
} from "@/shared/protocol";

const RIICHI_RECONNECT = loadSeatScenario("riichi_reconnect_seat_1");
const FINAL_ROUND = loadSeatScenario("final_round_seat_1");

describe("stepGameClient - generated riichi reconnect", () => {
    const { scenario } = RIICHI_RECONNECT;

    function sticksAndScores(state: LiveClient): {
        readonly sticks: number;
        readonly scores: number[];
    } {
        return {
            scores: state.table.players.map((player) => player.score),
            sticks: state.table.riichiSticks,
        };
    }

    it("deposits the 1,000 riichi cost once the riichi passes; the snapshot already holds it and the ron settles once", () => {
        const run = runClean(scenario);
        const reconnected = stateAt(scenario, run, "reconnected");

        expect(sticksAndScores(stateAt(scenario, run, "riichi chosen"))).toEqual({
            scores: [32_000, 24_000, 23_000, 21_000],
            sticks: 0,
        });
        expect(sticksAndScores(stateAt(scenario, run, "riichi accepted"))).toEqual({
            scores: [32_000, 23_000, 23_000, 21_000],
            sticks: 1,
        });
        expect(sticksAndScores(reconnected)).toEqual({
            scores: [32_000, 23_000, 23_000, 21_000],
            sticks: 1,
        });
        expect(reconnected.table.players[1].isRiichi).toBe(true);
        expect(sticksAndScores(stateAt(scenario, run, "round end"))).toEqual({
            scores: [32_000, 29_200, 17_800, 21_000],
            sticks: 0,
        });
    });

    it("pays the stick the ron collected at its 1,000 value, apart from the cost and from honba", () => {
        const { table } = stateAt(scenario, runClean(scenario), "round end");
        const result = table.roundEndResult;
        expect(result?.winners.map((winner) => [winner.honbaBonus, winner.riichiBonus])).toEqual([
            [0, 1000],
        ]);
        assert(result !== null);
        const { body } = roundEndDisplay(
            { ...table, result },
            { bottomSeat: 0, page: 0, viewer: null },
        );
        assert(body.kind === "win");
        expect(body.pages[0]?.sticks).toEqual({
            bonus: 1000,
            honba: 0,
            riichi: 1,
        });
    });
});

describe("stepGameClient - generated round advance", () => {
    it("counts a double ron's confirm down for both results, and a reconnect's snapshot keeps that deadline", () => {
        const { scenario, transcript } = DOUBLE_RON;
        const run = runClean(scenario);
        const owed = {
            deadline: 5500 + 2 * 10_000,
            kind: "owed",
            waitId: receivedPayload(transcript, "round end")[WIRE_KEY.WAIT_ID],
        };

        expect(roundConfirmOf(stateAt(scenario, run, "round end"))).toEqual(owed);
        expect(roundConfirmOf(stateAt(scenario, run, "dropped"))).toBeNull();
        expect(roundConfirmOf(stateAt(scenario, run, "reconnected"))).toEqual(owed);
    });

    it("keeps an owed confirm through late errors for an earlier move, then sends it once and waits", () => {
        const { scenario, transcript } = OWN_TURN;
        const waitId = 6;
        const confirm = { at: 15_300, intent: { type: "confirm_result" }, kind: "intent" } as const;
        const branch = branchAfter(scenario, "round end", [
            lateError(
                15_100,
                wireGameError(GAME_ERROR_CODE.STALE_ACTION, waitId - 1),
                "late stale",
            ),
            lateError(15_200, wireRuleRefusal(waitId - 1), "late refusal"),
            {
                effects: [{ message: buildConfirmRoundAction(waitId), type: "send" }],
                event: confirm,
            },
            lateError(
                15_400,
                wireGameError(GAME_ERROR_CODE.STALE_ACTION, waitId),
                "stale after confirm",
            ),
            lateError(15_500, wireRuleRefusal(waitId - 1), "refusal after confirm"),
            { event: { ...confirm, at: 15_600 } },
        ]);
        const run = runClean(branch);
        const owed = { deadline: 25_000, kind: "owed", waitId };

        expect(receivedPayload(transcript, "round end")[WIRE_KEY.WAIT_ID]).toBe(waitId);
        expect(roundConfirmOf(stateAt(branch, run, "late stale"))).toEqual(owed);
        expect(roundConfirmOf(stateAt(branch, run, "late refusal"))).toEqual(owed);
        expect(roundConfirmOf(stateAt(branch, run, "refusal after confirm"))).toEqual({
            ...owed,
            kind: "sent",
        });
    });

    it("reopens a sent confirm only for a rate limit naming its wait, never one naming none or an earlier wait", () => {
        const rateLimited = SESSION_ERROR_CODE.RATE_LIMITED;
        const confirm = { at: 15_100, intent: { type: "confirm_result" }, kind: "intent" } as const;
        const sent = { message: buildConfirmRoundAction(6), type: "send" } as const;
        const branch = branchAfter(OWN_TURN.scenario, "round end", [
            { effects: [sent], event: confirm },
            lateError(15_200, wireSessionError(rateLimited), "unnamed"),
            lateError(15_300, wireSessionError(rateLimited, 5), "earlier"),
            { event: { ...confirm, at: 15_400 } },
            lateError(15_500, wireSessionError(rateLimited, 6), "matching"),
            { effects: [sent], event: { ...confirm, at: 15_600 } },
        ]);
        const run = runClean(branch);
        const confirmSent = {
            notice: null,
            sync: { pending: { confirm: { kind: "sent", waitId: 6 } } },
        };

        expect(stateAt(branch, run, "unnamed")).toMatchObject(confirmSent);
        expect(stateAt(branch, run, "earlier")).toMatchObject(confirmSent);
        expect(stateAt(branch, run, "matching")).toMatchObject({
            notice: { code: rateLimited, kind: "refused" },
            sync: { pending: { confirm: { kind: "owed", waitId: 6 } } },
        });
    });

    it("keeps the game's last result over the game's end until the player dismisses it, sending nothing", () => {
        const { scenario } = FINAL_ROUND;
        const run = runClean(scenario);
        const roundEnd = stateAt(scenario, run, "round end");
        const gameEnd = stateAt(scenario, run, "game end");
        const dismissed = stepGameClient(lastState(run), {
            at: 6000,
            intent: { type: "confirm_result" },
            kind: "intent",
        });

        expect(roundConfirmOf(roundEnd)).toBeNull();
        expect(gameEnd.showsLastResult).toBe(true);
        expect(gameEnd.table.phase).toBe("game_ended");
        expect(gameEnd.table.roundEndResult).toBe(roundEnd.table.roundEndResult);
        expect(lastState(run).session?.status).toBe("ended");
        expect(dismissed.effects).toEqual([]);
        expect(dismissed.state.showsLastResult).toBe(false);
    });

    it("takes what the finished game unlocked after the game's end", () => {
        const { scenario } = FINAL_ROUND;
        const gameEnd = stateAt(scenario, runClean(scenario), "game end");
        const unlocked = stepGameClient(gameEnd, {
            at: 5100,
            kind: "server_message",
            raw: {
                [WIRE_KEY.ACHIEVEMENTS]: [
                    { [WIRE_KEY.ACHIEVEMENT_ID]: 2020, [WIRE_KEY.ACHIEVEMENT_TIER]: "silver" },
                ],
                [WIRE_KEY.SESSION_TYPE]: "achievements_unlocked",
            },
        });

        expect(unlocked.effects).toEqual([]);
        expect(unlocked.state).toEqual({
            ...gameEnd,
            now: 5100,
            unlocked: [{ id: 2020, tier: "silver" }],
        });
        const hidden = { ...NO_PLAY_UI, achievementsShown: false };
        expect(playDisplay(unlocked.state, NO_PLAY_UI).unlocked).toHaveLength(1);
        expect(playDisplay(unlocked.state, hidden).unlocked).toEqual([]);
    });

    it("takes the settled rank after the game's end, a lost dan told although the total stood still", () => {
        const { scenario } = FINAL_ROUND;
        const gameEnd = stateAt(scenario, runClean(scenario), "game end");
        const settled = stepGameClient(gameEnd, {
            at: 5100,
            kind: "server_message",
            raw: {
                [WIRE_KEY.RANK_AFTER]: {
                    [WIRE_KEY.RANK]: "3d",
                    [WIRE_KEY.RANK_BAR_END]: 1300,
                    [WIRE_KEY.RANK_BAR_START]: 700,
                    [WIRE_KEY.RANK_TOTAL]: 1000,
                },
                [WIRE_KEY.RANK_BEFORE]: {
                    [WIRE_KEY.RANK]: "4d",
                    [WIRE_KEY.RANK_BAR_END]: 1600,
                    [WIRE_KEY.RANK_BAR_START]: 1000,
                    [WIRE_KEY.RANK_TOTAL]: 1000,
                },
                [WIRE_KEY.RANK_CHANGE]: "down",
                [WIRE_KEY.RANK_NEXT_STEP]: {
                    [WIRE_KEY.RANK]: "4d",
                    [WIRE_KEY.RANK_FIRST_PAYS]: 200,
                    [WIRE_KEY.RANK_POINTS_MISSING]: 300,
                },
                [WIRE_KEY.SESSION_TYPE]: "ranked_settled",
            },
        });

        expect(settled.effects).toEqual([]);
        expect(settled.state).toEqual({
            ...gameEnd,
            now: 5100,
            rankedSettled: {
                after: { bar: { end: 1300, start: 700 }, rank: "3d", total: 1000 },
                before: { bar: { end: 1600, start: 1000 }, rank: "4d", total: 1000 },
                change: "down",
                nextStep: { firstPays: 200, pointsMissing: 300, rank: "4d", worstPlace: null },
                type: "ranked_settled",
            },
        });
    });

    it("learns that the socket closed after the game's end when no settled rank came", () => {
        const { scenario } = FINAL_ROUND;
        const run = runClean(scenario);

        expect(stateAt(scenario, run, "game end").socketClosedAfterGameEnd).toBe(false);
        expect(lastState(run)).toMatchObject({
            rankedSettled: null,
            socketClosedAfterGameEnd: true,
        });
    });

    it("keeps the last win's call through the game's end and the socket's close, until its own time ends it", () => {
        const { scenario } = FINAL_ROUND;
        const run = runClean(scenario);
        const ron = {
            calls: [{ kind: "ron", seat: 1 }],
            until: 5000 + CALLOUT_MS,
        };
        const afterClose = lastState(run);

        expect(stateAt(scenario, run, "round end").calls).toEqual(ron);
        expect(stateAt(scenario, run, "game end").calls).toEqual(ron);
        expect(afterClose.calls).toEqual(ron);
        expect(nextDeadline(afterClose)).toBe(ron.until);
        const expired = stepGameClient(afterClose, { at: ron.until, kind: "tick" }).state;
        expect(expired.calls).toBeNull();
    });
});
