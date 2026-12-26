import { assert, describe, expect, it } from "vitest";

import { WIRE_GAME_STARTED } from "#tests/fixtures/wire";
import { gameRulesDisplay } from "@/entities/table";
import { applyEvent } from "@/entities/table/model/apply-event";
import { createInitialTableState } from "@/entities/table/model/initial-state";
import { type GameStartedEvent, WIRE_KEY, parseReplayLine } from "@/shared/protocol";
import { gameStartedSchema } from "@/shared/protocol/schemas/events";

function rulesetOf(event: GameStartedEvent): readonly unknown[] {
    const rules = gameRulesDisplay(applyEvent(createInitialTableState(), event), null);
    return [rules?.ruleset, rules?.ruleChanges];
}

function liveRuleset(changes?: readonly unknown[]): readonly unknown[] {
    return rulesetOf(
        gameStartedSchema.parse({ ...WIRE_GAME_STARTED, [WIRE_KEY.RULE_CHANGES]: changes }),
    );
}

function recordedRuleset(settings: object): readonly unknown[] {
    const [, line] = parseReplayLine(
        {
            ...WIRE_GAME_STARTED,
            [WIRE_KEY.GAME_SETTINGS]: settings,
            [WIRE_KEY.HAS_AKADORA]: true,
            [WIRE_KEY.RNG_VERSION]: "shake256-v1",
        },
        "observe",
    );
    assert(line?.type === "game_started");
    return rulesetOf(line);
}

describe("gameRulesDisplay ruleset", () => {
    it("names the standard rules or what the table changed in them, live and recorded alike, and no older ruleset", () => {
        const standard = ["Standard", null];
        const custom = ["Custom", "28,500 starting points, uma 30/10, no oka, and no busting"];

        expect(liveRuleset()).toEqual(standard);
        expect(
            liveRuleset([
                ["starting_score", 28_500],
                ["uma", "30/10"],
                ["oka", false],
                ["tobi", false],
            ]),
        ).toEqual(custom);
        expect(recordedRuleset({ id: 5, overrides: {} })).toEqual(standard);
        expect(
            recordedRuleset({
                id: 5,
                overrides: { oka: false, starting_score: 28_500, tobi: false, uma: "30/10" },
            }),
        ).toEqual(custom);
        expect(recordedRuleset({ id: 2, overrides: {} })).toEqual([null, null]);
    });
});
