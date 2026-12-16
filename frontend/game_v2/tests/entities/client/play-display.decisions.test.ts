import { assert, describe, expect, it } from "vitest";

import { clientEvent } from "#tests/fixtures/scenario";
import { checkpointState } from "#tests/fixtures/seat-transcripts";
import { NO_PLAY_UI, playDisplay, stepGameClient, stepPlayUi } from "@/entities/client";
import { EVENT_TYPE, NUM_TILES, WIRE_KEY, buildChiAction } from "@/shared/protocol";

describe("playDisplay decisions", () => {
    it("sends the only legal chi directly from its call button", () => {
        const state = checkpointState("chi_prompt_seat_1", "prompt");
        const [chi] = playDisplay(state, NO_PLAY_UI).actions;
        assert(chi.command.kind === "intent");
        const sent = stepGameClient(state, {
            at: state.now,
            intent: chi.command.intent,
            kind: "intent",
        });
        expect(sent.effects).toEqual([{ message: buildChiAction(8, [12, 16], 2), type: "send" }]);
    });

    it("numbers the main calls and the visible tile choices, leaving Pass and Back to Escape", () => {
        const state = checkpointState("call_prompt_seat_1", "prompt");
        const display = playDisplay(state, NO_PLAY_UI);
        const group = display.actions.find((action) => action.digit === 3);
        assert(group?.command.kind === "pick_meld");
        const picker = playDisplay(state, stepPlayUi(state, NO_PLAY_UI, group.command));
        expect([display.decisionCapacity, picker.decisionCapacity]).toEqual([4, 4]);
        expect(picker.actions.map((action) => [action.tiles, action.digit])).toEqual([
            [["1m", "2m"], 1],
            [["2m", "4m"], 2],
            [[], null],
        ]);
        expect(display.actions.map((action) => [action.kind, action.digit])).toEqual([
            ["kan", 1],
            ["pon", 2],
            ["chi", 3],
            ["pass", null],
        ]);
        expect(display.shortcuts.escape?.command).toEqual({
            intent: { type: "pass" },
            kind: "intent",
        });
        expect(picker.shortcuts.escape?.command).toEqual({ kind: "step_back" });
    });

    it("offers a closed kan of either of two types as two kans, each naming its tile", () => {
        const state = checkpointState("kan_choice_seat_1", "kan offer");

        const main = playDisplay(state, NO_PLAY_UI);
        expect(main.decisionCapacity).toBe(3);
        const [kan] = main.actions;
        const pick = stepPlayUi(state, NO_PLAY_UI, kan.command);
        expect(playDisplay(state, pick).tileIntents.size).toBe(0);
        expect(
            playDisplay(state, pick).actions.map((action) => [
                action.label,
                action.tiles,
                action.command,
            ]),
        ).toEqual([
            [
                "Kan",
                ["1m"],
                {
                    intent: {
                        offer: { kanType: "closed", kind: "kan", tileId: 0 },
                        type: "choose",
                    },
                    kind: "intent",
                },
            ],
            [
                "Kan",
                ["9p"],
                {
                    intent: {
                        offer: { kanType: "closed", kind: "kan", tileId: 68 },
                        type: "choose",
                    },
                    kind: "intent",
                },
            ],
            ["Back", [], { kind: "step_back" }],
        ]);
    });

    it("offers a pon of a plain five with and without the held red five as two pons, each showing its pair", () => {
        const state = checkpointState("red_five_pon_seat_1", "prompt");

        const pon = playDisplay(state, NO_PLAY_UI).actions.find((action) => action.kind === "pon");
        assert(pon?.command.kind === "pick_meld");
        const pick = stepPlayUi(state, NO_PLAY_UI, pon.command);
        expect(
            playDisplay(state, pick).actions.map((action) => [action.label, action.tiles]),
        ).toEqual([
            ["Pon", ["5m", "5m"]],
            ["Pon", ["5m", "0m"]],
            ["Back", []],
        ]);
    });

    it("keeps an offer turn's control room while its sent discard awaits the answer, and frees it once answered", () => {
        const offer = checkpointState("riichi_kan_seat_1", "riichi offer");
        const intent = { tileId: 120, type: "discard" } as const;
        const sent = stepGameClient(offer, { at: offer.now, intent, kind: "intent" }).state;
        const tsumogiriBySeat1 = {
            [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.DISCARD,
            [WIRE_KEY.PACKED_MOVE]: 5 * NUM_TILES + 120,
        };
        const answered = stepGameClient(
            sent,
            clientEvent.message(sent.now, tsumogiriBySeat1),
        ).state;

        expect(
            [offer, sent, answered].map((state) => playDisplay(state, NO_PLAY_UI).decisionCapacity),
        ).toEqual([1, 1, 0]);
    });

    it("dismisses a passed call without changing the table or announcing a call", () => {
        const state = checkpointState("anchor_seat_1", "call offer");
        const passed = stepGameClient(state, {
            at: state.now,
            intent: { type: "pass" },
            kind: "intent",
        }).state;
        const sent = playDisplay(passed, NO_PLAY_UI);

        expect(sent.actions).toEqual([]);
        expect([sent.decisionStanding, sent.countdown, sent.shortcuts.escape]).toEqual([
            null,
            null,
            null,
        ]);
        expect(passed.table).toBe(state.table);
        expect(passed.calls).toBe(state.calls);
    });
});
