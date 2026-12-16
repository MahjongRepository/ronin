import { describe, expect, it } from "vitest";

import { HAKU, OWN_TURN, RECONNECT } from "#tests/fixtures/scenario-runs";
import { loadSeatScenario, scenarioFromTranscript } from "#tests/fixtures/seat-transcripts";
import { type ScenarioStep, runSeatScenario, scenarioStateIndex } from "@/entities/client";
import { SEAT_TRANSCRIPTS } from "@/fixtures/seat-transcripts";
import { WIRE_KEY, buildConfirmRoundAction, buildPonAction } from "@/shared/protocol";

describe("seatScenarioFromTranscript", () => {
    it("runs every generated transcript with exactly the effects the client's policy adds to it", () => {
        expect(SEAT_TRANSCRIPTS.size).toBeGreaterThan(0);
        for (const name of SEAT_TRANSCRIPTS.keys()) {
            expect(runSeatScenario(loadSeatScenario(name).scenario).mismatches).toEqual([]);
        }
    });

    it("reports a round confirm the client would not send: one for a round end the server waits on for nothing", () => {
        const { transcript } = OWN_TURN;
        const unawaited = transcript.events.map((event) => {
            if (event.kind !== "received" || event.label !== "round end") {
                return event;
            }
            const {
                [WIRE_KEY.ROUND_ADVANCE_SECONDS]: _advanceSeconds,
                [WIRE_KEY.WAIT_ID]: _waitId,
                ...payload
            } = event.payload;
            return { ...event, payload };
        });
        const { scenario } = scenarioFromTranscript({ ...transcript, events: unawaited });
        const confirm = { message: buildConfirmRoundAction(6), type: "send" } as const;

        expect(runSeatScenario(scenario).mismatches).toMatchObject([
            { actual: [], expected: [confirm], kind: "effects", label: "confirmed" },
        ]);
    });
});

describe("runSeatScenario", () => {
    it("reports a step whose effects part from the ones the scenario names", () => {
        const { scenario } = RECONNECT;
        const silentPon = scenario.steps.map((step): ScenarioStep =>
            step.label === "pon chosen" ? { ...step, effects: [] } : step,
        );
        const run = runSeatScenario({ ...scenario, steps: silentPon });

        expect(run.mismatches).toEqual([
            {
                actual: [{ message: buildPonAction(HAKU, [124, 125], 2), type: "send" }],
                expected: [],
                kind: "effects",
                label: "pon chosen",
                step: scenarioStateIndex(scenario, "pon chosen") - 1,
            },
        ]);
    });
});
