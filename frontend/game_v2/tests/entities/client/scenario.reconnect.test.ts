import { describe, expect, it } from "vitest";

import {
    ANCHOR,
    DOUBLE_RON,
    HAKU,
    RECONNECT,
    lastState,
    lateError,
    runClean,
    seatsAt,
    stateAt,
} from "#tests/fixtures/scenario-runs";
import {
    branchAfter,
    loadSeatScenario,
    receivedPayload,
    switchedOnBefore,
} from "#tests/fixtures/seat-transcripts";
import {
    type WirePayload,
    wireGameError,
    wireRuleRefusal,
    wireSessionError,
} from "#tests/fixtures/wire";
import {
    type ScenarioRun,
    type ScenarioStep,
    type SeatScenario,
    decisionOf,
    desyncOf,
    nextDeadline,
    roundConfirmOf,
    runSeatScenario,
    scenarioStateIndex,
} from "@/entities/client";
import {
    GAME_ERROR_CODE,
    SESSION_ERROR_CODE,
    WIRE_KEY,
    buildPonAction,
    buildResyncMessage,
} from "@/shared/protocol";

const RESYNC = loadSeatScenario("resync_seat_1");
const RESYNC_BEFORE_DEAL = loadSeatScenario("resync_before_deal_seat_1");

/** The scenario with the payload of the step labelled `label` edited to a shape the server never sends. */
function editedAt(
    scenario: SeatScenario,
    label: string,
    edit: (raw: WirePayload) => WirePayload,
): SeatScenario {
    const steps = scenario.steps.map((step): ScenarioStep => {
        const { event } = step;
        return step.label === label && event.kind === "server_message"
            ? { ...step, event: { ...event, raw: edit(event.raw) } }
            : step;
    });
    return { ...scenario, steps };
}

function withoutKey(key: number): (raw: WirePayload) => WirePayload {
    return (raw) =>
        Object.fromEntries(Object.entries(raw).filter(([name]) => name !== String(key)));
}

/** What the run's step labelled `label` described, by effect type, and every message the run sent from it on. */
function effectsFrom(
    scenario: SeatScenario,
    run: ScenarioRun,
    label: string,
): { readonly types: string[] | undefined; readonly sent: unknown[] } {
    const entries = run.timeline.entries.slice(scenarioStateIndex(scenario, label) - 1);
    const sent = entries.flatMap(({ effects }) =>
        effects.flatMap((effect) => (effect.type === "send" ? [effect.message] : [])),
    );
    return { sent, types: entries[0]?.effects.map((effect) => effect.type) };
}

describe("stepGameClient - incomplete or out-of-row live messages", () => {
    const RESYNC_MESSAGE = buildResyncMessage();

    it("goes out of step on a live deal naming no hand, so Auto discard answers nothing and only snapshots are asked for", () => {
        const noHand = editedAt(ANCHOR.scenario, "east 2 dealt", withoutKey(WIRE_KEY.MY_TILES));
        const variant = switchedOnBefore(noHand, "own turn", ["auto_discard"]);
        const run = runSeatScenario(variant);
        const { sent, types } = effectsFrom(variant, run, "east 2 dealt");

        expect(types).toEqual(["report_protocol_failure", "send"]);
        expect(sent).toEqual([RESYNC_MESSAGE, RESYNC_MESSAGE]);
        expect(decisionOf(stateAt(variant, run, "own turn"))).toBeNull();
    });

    it("goes out of step on a prompt after the round end rather than let it replace the confirm, Auto win on", () => {
        const { scenario, transcript } = DOUBLE_RON;
        const { at } = scenario.steps[scenarioStateIndex(scenario, "round end") - 1].event;
        const prompt = { ...receivedPayload(transcript, "ron prompt"), [WIRE_KEY.WAIT_ID]: 999 };
        const variant = branchAfter(
            switchedOnBefore(scenario, "round end", ["auto_win"]),
            "round end",
            [{ event: { at, kind: "server_message", raw: prompt }, label: "stale prompt" }],
        );
        const run = runSeatScenario(variant);
        const prompted = stateAt(variant, run, "stale prompt");

        expect(roundConfirmOf(stateAt(variant, run, "round end"))?.kind).toBe("owed");
        expect(effectsFrom(variant, run, "stale prompt")).toEqual({
            sent: [RESYNC_MESSAGE],
            types: ["report_protocol_failure", "send"],
        });
        expect(roundConfirmOf(prompted)).toBeNull();
        expect(desyncOf(prompted)?.cause).toBe("impossible_state");
    });
});

describe("stepGameClient - generated reconnect", () => {
    const { scenario, transcript } = RECONNECT;
    const resentWaitId = Number(receivedPayload(transcript, "prompt re-sent")[WIRE_KEY.WAIT_ID]);
    const ponHaku = {
        offer: { kind: "pon", pair: [124, 125], tileId: HAKU },
        type: "choose",
    } as const;
    const ponHakuSent = {
        message: buildPonAction(HAKU, [124, 125], resentWaitId),
        type: "send",
    } as const;

    it("drops the prompt with the socket, and the prompt re-sent after the snapshot keeps its deadline", () => {
        const run = runClean(scenario);
        const dropped = stateAt(scenario, run, "dropped");
        const reconnected = stateAt(scenario, run, "reconnected");
        const resent = stateAt(scenario, run, "prompt re-sent");

        expect(decisionOf(stateAt(scenario, run, "prompt"))?.deadline).toBe(28_000);
        expect(decisionOf(dropped)).toBeNull();
        expect(dropped.session?.status).toBe("awaiting_retry");
        expect(decisionOf(reconnected)).toBeNull();
        expect(reconnected.session?.status).toBe("playing");
        expect(seatsAt(reconnected)).toEqual([
            { concealed: 13, discards: [HAKU], tiles: 0 },
            { concealed: 0, discards: [], tiles: 13 },
            { concealed: 13, discards: [], tiles: 0 },
            { concealed: 13, discards: [], tiles: 0 },
        ]);
        expect(decisionOf(resent)).toMatchObject({
            deadline: 28_000,
            offers: [{ kind: "pon", pair: [124, 125], tileId: HAKU }],
            status: { kind: "open" },
            waitId: receivedPayload(transcript, "prompt re-sent")[WIRE_KEY.WAIT_ID],
        });
        expect(resent.table.tileOpenToRon).toBe(HAKU);
    });

    it("pons the re-sent prompt, keeps haku back by kuikae, and rons into the round end", () => {
        const run = runClean(scenario);
        const turn = stateAt(scenario, run, "turn");
        const roundEnd = stateAt(scenario, run, "round end");

        expect(decisionOf(turn)).toMatchObject({
            kind: "turn",
            opening: { kind: "after_call", kuikaeTileTypes: [31] },
        });
        expect(turn.table.players[1].melds.map((meld) => meld.tileIds)).toEqual([[124, 125, HAKU]]);
        expect(decisionOf(stateAt(scenario, run, "ron prompt"))?.offers).toEqual([{ kind: "ron" }]);
        expect(decisionOf(roundEnd)).toBeNull();
        expect(roundEnd.table.roundEndResult?.winners.map((winner) => winner.seat)).toEqual([1]);
        expect(roundEnd.table.players.map((player) => player.score)).toEqual([
            25_000, 26_000, 24_000, 25_000,
        ]);
        expect(roundConfirmOf(roundEnd)).toMatchObject({ deadline: 20_000, kind: "owed" });
    });

    it("ends on a newer tab's 4002 takeover: no confirm, retry or deadline left pending", () => {
        const last = lastState(runClean(scenario));

        expect(last.session).toMatchObject({
            reason: { code: 4002, kind: "closed", reason: "replaced_by_new_connection" },
            status: "ended",
        });
        expect(decisionOf(last)).toBeNull();
        expect(roundConfirmOf(last)).toBeNull();
        expect(nextDeadline(last)).toBeNull();
    });

    it("reopens an answer the game refused or the rate limit dropped, not one refused as stale", () => {
        const rateLimited = wireSessionError(SESSION_ERROR_CODE.RATE_LIMITED, resentWaitId);
        const refused = branchAfter(scenario, "pon chosen", [
            lateError(6600, wireRuleRefusal(resentWaitId), "refused"),
            { effects: [ponHakuSent], event: { at: 6700, intent: ponHaku, kind: "intent" } },
            lateError(6800, rateLimited, "dropped"),
            { effects: [ponHakuSent], event: { at: 6900, intent: ponHaku, kind: "intent" } },
            lateError(7000, wireGameError(GAME_ERROR_CODE.STALE_ACTION, resentWaitId), "stale"),
            { event: { at: 7100, intent: ponHaku, kind: "intent" } },
        ]);
        const run = runClean(refused);

        expect(stateAt(refused, run, "refused").notice).toMatchObject({ code: "invalid_pon" });
        expect(decisionOf(stateAt(refused, run, "stale"))?.status).toMatchObject({
            at: 6900,
            kind: "submitted",
        });
    });

    it("reopens a refused answer past the prompt's deadline as expired at once, still taking one answer", () => {
        const late = branchAfter(scenario, "pon chosen", [
            lateError(28_100, wireRuleRefusal(resentWaitId), "refused late"),
            { effects: [ponHakuSent], event: { at: 28_200, intent: ponHaku, kind: "intent" } },
            { event: { at: 28_300, intent: ponHaku, kind: "intent" }, label: "again" },
        ]);
        const run = runClean(late);
        const refused = stateAt(late, run, "refused late");

        expect(decisionOf(refused)).toMatchObject({
            deadline: 28_000,
            status: { kind: "expired" },
        });
        expect(refused.notice).toMatchObject({ code: "invalid_pon", kind: "refused" });
        expect(nextDeadline(refused)).toBe(refused.notice?.until);
        expect(decisionOf(stateAt(late, run, "again"))?.status).toMatchObject({
            at: 28_200,
            kind: "submitted",
        });
    });

    it("reopens nothing and shows nothing for a rate limit naming no wait or another wait than the answer's", () => {
        const rateLimited = SESSION_ERROR_CODE.RATE_LIMITED;
        const branch = branchAfter(scenario, "pon chosen", [
            lateError(6600, wireSessionError(rateLimited), "unnamed"),
            lateError(6700, wireSessionError(rateLimited, resentWaitId - 1), "another wait"),
            { event: { at: 6800, intent: ponHaku, kind: "intent" } },
            lateError(6900, wireSessionError(rateLimited, resentWaitId), "matching"),
            { effects: [ponHakuSent], event: { at: 7000, intent: ponHaku, kind: "intent" } },
        ]);
        const run = runClean(branch);
        const chosen = stateAt(branch, run, "pon chosen");
        const unchanged = [decisionOf(chosen)?.status, chosen.notice];

        expect(decisionOf(chosen)?.status.kind).toBe("submitted");
        expect(
            [stateAt(branch, run, "unnamed"), stateAt(branch, run, "another wait")].map((state) => [
                decisionOf(state)?.status,
                state.notice,
            ]),
        ).toEqual([unchanged, unchanged]);
        expect(stateAt(branch, run, "matching")).toMatchObject({
            notice: { code: rateLimited, kind: "refused" },
            sync: { pending: { decision: { status: { kind: "open" } } } },
        });
    });
});

describe("stepGameClient - generated resync", () => {
    const { scenario, transcript } = RESYNC;
    const resync = { message: buildResyncMessage(), type: "send" } as const;

    it("asks for the seat's state on its own socket after a frame it cannot decode, and the snapshot and draw re-sent reopen the turn timed by the server", () => {
        const run = runClean(scenario);
        const asked = stateAt(scenario, run, "turn resync asked");
        const resent = stateAt(scenario, run, "draw re-sent");

        expect(decisionOf(stateAt(scenario, run, "first draw"))?.status.kind).toBe("open");
        expect(decisionOf(asked)).toBeNull();
        expect(desyncOf(asked)?.request).toEqual({ due: 4000 + 10_000, kind: "sent" });
        expect(desyncOf(stateAt(scenario, run, "turn snapshot"))).toBeNull();
        expect(decisionOf(resent)).toMatchObject({
            baseDeadline: 3000 + 5000,
            deadline: 3000 + (5 + 20) * 1000,
            offers: [{ kind: "kyuushu" }],
            openedAt: 4000,
            status: { kind: "open" },
            waitId: receivedPayload(transcript, "first draw")[WIRE_KEY.WAIT_ID],
        });
        expect(resent.session?.status).toBe("playing");
        expect(resent.resyncRequests).toBe(1);
    });

    it("owes the round confirm again after a resync during the round advance, on the deadline the server's elapsed time and timeout name", () => {
        const run = runClean(scenario);
        const waitId = receivedPayload(transcript, "round end")[WIRE_KEY.WAIT_ID];
        const owed = { deadline: 5000 + 10_000, kind: "owed", waitId };

        expect(roundConfirmOf(stateAt(scenario, run, "round end"))).toEqual(owed);
        expect(roundConfirmOf(stateAt(scenario, run, "advance resync asked"))).toBeNull();
        expect(roundConfirmOf(stateAt(scenario, run, "advance snapshot"))).toEqual(owed);
        expect(stateAt(scenario, run, "advance snapshot").table.phase).toBe("round_ended");
        expect(roundConfirmOf(stateAt(scenario, run, "confirmed"))).toEqual({
            ...owed,
            kind: "sent",
        });
        const next = stateAt(scenario, run, "next round");
        expect(roundConfirmOf(next)).toBeNull();
        expect(next.table.phase).toBe("in_round");
        expect(next.resyncRequests).toBe(2);
    });

    it("owes the start confirm again after a resync during it, on the deadline the server's elapsed time and timeout name, until the first draw", () => {
        const before = RESYNC_BEFORE_DEAL.scenario;
        const run = runClean(before);
        const waitId = receivedPayload(RESYNC_BEFORE_DEAL.transcript, "dealt")[WIRE_KEY.WAIT_ID];
        const owed = { deadline: 10_000, kind: "owed", waitId };
        const snapshot = stateAt(before, run, "start snapshot");
        const drawn = stateAt(before, run, "first draw");

        expect(roundConfirmOf(stateAt(before, run, "dealt"))).toEqual(owed);
        expect(snapshot.opening).toEqual({ cause: "start", kind: "showing" });
        expect(roundConfirmOf(stateAt(before, run, "resync asked"))).toBeNull();
        expect(roundConfirmOf(snapshot)).toEqual(owed);
        expect(snapshot.resyncRequests).toBe(1);
        expect(roundConfirmOf(drawn)).toBeNull();
        expect(drawn.opening).toEqual({ kind: "closed" });
    });

    function receivedAt4000(label: string): ScenarioStep {
        const raw = receivedPayload(transcript, label);
        return { event: { at: 4000, kind: "server_message", raw }, label };
    }

    /**
     * The scenario with its JOIN_GAME's answer a frame that did not decode, its resync asked as the game starts, the
     * start confirm owed to no client out of step, answered by the next snapshot.
     */
    function undecodedJoinAnswer(): SeatScenario {
        const undecoded = scenario.steps.map((step): ScenarioStep => {
            switch (step.label) {
                case "joined": {
                    return {
                        effects: [{ detail: "non-binary", type: "report_protocol_failure" }],
                        event: { at: 0, detail: "non-binary", kind: "frame_undecodable" },
                        label: "joined",
                    };
                }
                case "game started": {
                    return { ...step, effects: [resync] };
                }
                case "start confirmed": {
                    return { ...step, effects: [] };
                }
                default: {
                    return step;
                }
            }
        });
        return branchAfter({ ...scenario, steps: undecoded }, "first draw", [
            receivedAt4000("turn snapshot"),
            receivedAt4000("draw re-sent"),
        ]);
    }

    it("recovers from a JOIN_GAME answer it cannot decode by asking as the game starts, the snapshot admitting it", () => {
        const branch = undecodedJoinAnswer();
        const run = runClean(branch);
        const joined = stateAt(branch, run, "joined");
        const started = stateAt(branch, run, "game started");
        const resent = stateAt(branch, run, "draw re-sent");

        expect(joined.session?.status).toBe("identifying");
        expect(desyncOf(joined)?.request).toEqual({ kind: "on_game_message" });
        expect(started.session?.status).toBe("identifying");
        expect(desyncOf(started)?.request).toEqual({ due: 10_000, kind: "sent" });
        expect(decisionOf(stateAt(branch, run, "first draw"))).toBeNull();
        expect(resent.session?.status).toBe("playing");
        expect(desyncOf(resent)).toBeNull();
        expect(resent.resyncRequests).toBe(1);
        expect(decisionOf(resent)).toMatchObject({
            offers: [{ kind: "kyuushu" }],
            waitId: receivedPayload(transcript, "first draw")[WIRE_KEY.WAIT_ID],
        });
    });
});
