import { assert, describe, expect, it } from "vitest";

import {
    SANMA_REPLAY_NAMES,
    SANMA_SCENARIO_NAMES,
    loadSanmaReplay,
    loadSanmaScenario,
} from "#tests/fixtures/sanma";
import { GAME_ID, clientEvent, clientScenario } from "#tests/fixtures/scenario";
import { runClean, stateAt } from "#tests/fixtures/scenario-runs";
import {
    WIRE_GAME_END,
    WIRE_GAME_JOINED,
    WIRE_GAME_RECONNECTED,
    WIRE_GAME_STARTED,
    WIRE_ROUND_STARTED,
    type WirePayload,
    wirePayloadList,
    wireRoundEnd,
} from "#tests/fixtures/wire";
import {
    type ClientEffect,
    type LiveClient,
    NO_PLAY_UI,
    decisionOf,
    desyncOf,
    playDisplay,
    roundConfirmOf,
    stepGameClient,
} from "@/entities/client";
import { endReasonOf } from "@/entities/session";
import { type TableState } from "@/entities/table";
import { CALL_TYPE, GAME_ACTION, WIRE_KEY } from "@/shared/protocol";

const NORTH_KIND = 30;
const DEALT_HAND_SIZE = 13;

function checkpoints(name: string, labels: readonly string[]): readonly LiveClient[] {
    const { scenario } = loadSanmaScenario(name);
    const run = runClean(scenario);
    return labels.map((label) => stateAt(scenario, run, label));
}

function norths(table: TableState): readonly (readonly number[])[] {
    return table.players.map((player) => player.norths);
}

function seatsPassingNorth(table: TableState): readonly number[] {
    return table.players
        .filter((player) => player.passedKinds.includes(NORTH_KIND))
        .map((player) => player.seat);
}

function offersAt(state: LiveClient): readonly unknown[] | undefined {
    return decisionOf(state)?.offers;
}

describe("sanma seat transcripts", () => {
    it("names the game a hanchan in its info", () => {
        const [state] = checkpoints("nuki_turn_seat_0", ["nuki offer"]);
        const { overlay } = playDisplay(state, { ...NO_PLAY_UI, gameInfoOpen: true });
        expect(overlay?.panel).toMatchObject({
            kind: "game_info",
            rules: { gameLength: "Hanchan" },
        });
    });

    it("runs every generated transcript with exactly the effects the client's policy adds to it", () => {
        expect(SANMA_SCENARIO_NAMES.length).toBeGreaterThan(0);
        for (const name of SANMA_SCENARIO_NAMES) {
            runClean(loadSanmaScenario(name).scenario);
        }
    });

    it("sets the named North aside, open to ron until the replacement draw", () => {
        const [offered, aside, replaced, second] = checkpoints("nuki_turn_seat_0", [
            "nuki offer",
            "nuki",
            "replacement draw",
            "second replacement draw",
        ]);

        expect(offersAt(offered)).toEqual([
            { kind: "nuki", tileId: 120 },
            { kind: "nuki", tileId: 121 },
        ]);
        expect(decisionOf(aside)).toBeNull();
        expect(aside.table).toMatchObject({ tileOpenToRon: 120, tilesRemaining: 54 });
        expect(aside.table.players[0]).toMatchObject({ drawnTileId: null, norths: [120] });
        expect(aside.table.players[0].tiles).toHaveLength(DEALT_HAND_SIZE);
        expect(aside.table.players[0].tiles).not.toContain(120);
        expect(aside.table.players[0].tiles).toContain(121);

        expect(replaced.table).toMatchObject({ tileOpenToRon: null, tilesRemaining: 53 });
        expect(seatsPassingNorth(replaced.table)).toEqual([1, 2]);
        expect(offersAt(replaced)).toEqual([{ kind: "nuki", tileId: 121 }]);
        expect(norths(second.table)).toEqual([[120, 121], [], []]);
    });

    it("keeps the table at three players with key hints on, the hand's tiles showing their keys", () => {
        const [offered] = checkpoints("nuki_turn_seat_0", ["nuki offer"]);
        const { board } = playDisplay(offered, {
            ...NO_PLAY_UI,
            input: { ...NO_PLAY_UI.input, keyHints: true },
        });
        expect(board?.players.map(({ position }) => position)).toEqual(
            playDisplay(offered, NO_PLAY_UI).board?.players.map(({ position }) => position),
        );
        expect(board?.players[0].hand[0].keyCap).toBe("Q");
    });

    it("sends the nuki of an offered North from its one button", () => {
        const [offered] = checkpoints("nuki_turn_seat_0", ["nuki offer"]);
        const buttons = playDisplay(offered, NO_PLAY_UI).actions.filter(
            ({ kind }) => kind === "nuki",
        );
        const command = buttons[0]?.command;
        assert(buttons.length === 1 && command?.kind === "intent");

        const { effects } = stepGameClient(offered, {
            at: offered.now,
            intent: command.intent,
            kind: "intent",
        });
        expect(effects).toEqual([
            {
                message: expect.objectContaining({
                    [WIRE_KEY.ACTION]: GAME_ACTION.NUKI,
                    [WIRE_KEY.TILE_ID]: expect.toSatisfy((id) => id === 120 || id === 121),
                }),
                type: "send",
            },
        ]);
    });

    it("leaves a riichi turn with a drawn North to the player, then discards a plain replacement draw itself", () => {
        const [offered, replaced] = checkpoints("riichi_nuki_seat_0", [
            "nuki offer",
            "replacement draw",
        ]);

        expect(offered.table.players[0].isRiichi).toBe(true);
        expect(offered.automaticAnswer).toBeNull();
        expect(replaced.automaticAnswer?.intent).toEqual({
            tileId: replaced.table.players[0].drawnTileId,
            type: "discard",
        });
    });

    it("keeps the ron window open through a waiting kan dora", () => {
        const [revealed, replaced] = checkpoints("open_kan_nuki_seat_0", [
            "kan dora",
            "replacement draw",
        ]);

        expect(revealed.table.doraIndicators).toHaveLength(2);
        expect(revealed.table.tileOpenToRon).toBe(120);
        expect(seatsPassingNorth(revealed.table)).toEqual([]);
        expect(seatsPassingNorth(replaced.table)).toEqual([1, 2]);
    });

    it("rebuilds a first-turn nuki held by the server without taking it for the game's start", () => {
        const [rebuilt, replaced] = checkpoints("nuki_held_reconnect_seat_0", [
            "reconnected",
            "replacement draw",
        ]);

        expect(norths(rebuilt.table)).toEqual([[120], [], []]);
        expect(rebuilt.table.mode.id).toBe("sanma");
        expect(roundConfirmOf(rebuilt)).toBeNull();
        expect(decisionOf(rebuilt)).toBeNull();
        expect(decisionOf(replaced)?.kind).toBe("turn");
    });

    it("takes a concealed tile for another seat's nuki and offers only a ron on it, again after a reconnect", () => {
        const [aside, prompted, rebuilt, resent, passed] = checkpoints(
            "nuki_prompt_reconnect_seat_2",
            ["nuki", "ron prompt", "reconnected", "prompt re-sent", "replacement draw"],
        );

        expect(aside.table.players[0]).toMatchObject({
            concealedCount: DEALT_HAND_SIZE,
            drawnConcealed: false,
            norths: [121],
        });
        expect(norths(rebuilt.table)).toEqual([[121], [], []]);
        for (const state of [prompted, resent]) {
            expect(decisionOf(state)).toMatchObject({
                callType: CALL_TYPE.NUKI,
                fromSeat: 0,
                offers: [{ kind: "ron" }],
                tileId: 121,
            });
            expect(playDisplay(state, NO_PLAY_UI).board?.sourceNorth).toBe(121);
        }
        expect(playDisplay(passed, NO_PLAY_UI).board?.sourceNorth).toBeUndefined();
        expect(decisionOf(passed)).toBeNull();
        expect(passed.furiten).toBe(true);
        expect(seatsPassingNorth(passed.table)).toEqual([1, 2]);
    });

    it.each(["nuki_robbed_seat_0", "nuki_robbed_seat_2"])(
        "%s: shows the ron as a robbed nuki, its North still the loser's",
        (name) => {
            const [ended, next] = checkpoints(name, ["round end", "next round"]);

            expect(ended.table.roundEndResult).toMatchObject({
                kanRobbed: false,
                loserSeat: 0,
                nukiRobbed: true,
            });
            expect(norths(ended.table)).toEqual([[121], [], []]);
            expect(ended.table.players.map((player) => player.score)).toEqual([
                33_700, 35_000, 36_300,
            ]);
            expect(norths(next.table)).toEqual([[], [], []]);
        },
    );
});

describe("sanma replays", () => {
    it("reads every generated replay at a three-seat table", () => {
        expect(SANMA_REPLAY_NAMES.length).toBeGreaterThan(0);
        for (const name of SANMA_REPLAY_NAMES) {
            const last = loadSanmaReplay(name).tables.at(-1);
            expect(last?.mode.id, name).toBe("sanma");
            expect(last?.players, name).toHaveLength(3);
        }
    });

    it("keeps the robbed North with its declarer", () => {
        const { tables } = loadSanmaReplay("nuki_robbed");
        const ended = tables.find((table) => table.roundEndResult !== null);
        const loser = ended?.players.find(
            (player) => player.seat === ended.roundEndResult?.loserSeat,
        );

        expect(ended?.roundEndResult?.nukiRobbed).toBe(true);
        expect(loser?.norths).toEqual([ended?.roundEndResult?.winners[0].winningTile]);
    });

    it("ends the game with three standings", () => {
        const last = loadSanmaReplay("game_end").tables.at(-1);

        expect(last?.phase).toBe("game_ended");
        expect(last?.gameEndResult?.standings.map(({ place }) => place)).toEqual([1, 2, 3]);
    });
});

const UNKNOWN_GAME_MODE = 2;

interface Taken {
    readonly state: LiveClient;
    readonly effects: readonly ClientEffect[];
}

function afterMessages(payloads: readonly WirePayload[]): Taken {
    const client = clientScenario();
    client.step(clientEvent.opened(0));
    const effects = [WIRE_GAME_JOINED, ...payloads].flatMap((payload) =>
        client.step(clientEvent.message(0, payload)),
    );
    return { effects, state: client.state };
}

function withoutLastEntry(payload: WirePayload, key: number): WirePayload {
    return { ...payload, [key]: wirePayloadList(payload, key).slice(0, -1) };
}

describe("messages of another mode than the table's", () => {
    const threeSeatDeal = withoutLastEntry(WIRE_ROUND_STARTED, WIRE_KEY.PLAYERS);
    const threeSeatRoundEnd = {
        ...wireRoundEnd(1),
        [WIRE_KEY.SCORES]: { "0": 250, "1": 250, "2": 250 },
        [WIRE_KEY.SCORE_CHANGES]: { "0": 0, "1": 0, "2": 0 },
    };

    it.each([
        ["deal", [WIRE_GAME_STARTED, threeSeatDeal]],
        ["round end", [WIRE_GAME_STARTED, WIRE_ROUND_STARTED, threeSeatRoundEnd]],
        [
            "game end",
            [
                WIRE_GAME_STARTED,
                WIRE_ROUND_STARTED,
                wireRoundEnd(1),
                withoutLastEntry(WIRE_GAME_END, WIRE_KEY.STANDINGS),
            ],
        ],
    ])("puts a four-player table out of step on a three-seat %s", (_name, payloads) => {
        const before = afterMessages(payloads.slice(0, -1));
        const { effects, state } = afterMessages(payloads);

        expect(desyncOf(before.state)).toBeNull();
        expect(state.table.inStep).toBe(false);
        expect(effects.map(({ type }) => type)).toContain("report_protocol_failure");
    });

    it("refuses a game start or a snapshot of an unknown mode", () => {
        const started = afterMessages([
            { ...WIRE_GAME_STARTED, [WIRE_KEY.GAME_MODE]: UNKNOWN_GAME_MODE },
        ]);
        const rebuilt = afterMessages([
            WIRE_GAME_STARTED,
            { ...WIRE_GAME_RECONNECTED, [WIRE_KEY.GAME_MODE]: UNKNOWN_GAME_MODE },
        ]);

        expect(desyncOf(started.state)?.cause).toBe("unreadable_message");
        expect(started.state.table.players).toEqual([]);
        expect(endReasonOf(rebuilt.state.session)).not.toBeNull();
        expect(rebuilt.state.table.gameId).toBe(GAME_ID);
    });
});
