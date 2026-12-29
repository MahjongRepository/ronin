import { assert, describe, expect, it } from "vitest";

import { compassScores } from "#tests/fixtures/play-display";
import {
    branchAfter,
    checkpointState,
    loadSeatScenario,
    receivedPayload,
} from "#tests/fixtures/seat-transcripts";
import { wireNumberList, wireTenpaiDraw } from "#tests/fixtures/wire";
import {
    type LiveClient,
    NO_PLAY_UI,
    type PlayDisplay,
    nextDeadline,
    playDisplay,
    scenarioCheckpoint,
    stepGameClient,
} from "@/entities/client";
import { CALLOUT_MS, type ResultPresentation } from "@/entities/table";
import { NUM_TILES, WIRE_KEY, buildDiscardAction } from "@/shared/protocol";

const CLOSED_KAN_OFFSET = 6888;

/** How each seat's hand shows on the viewer's board (bottom, right, top, left): "face", "concealed" or both. */
function handShows(state: LiveClient): string[] {
    return (playDisplay(state, NO_PLAY_UI).board?.players ?? []).map((player) =>
        [...new Set(player.hand.map((tile) => tile.show))].join(","),
    );
}

describe("playDisplay revealed hands", () => {
    it("shows the hands a result reveals face up on the board, from its round end and a reconnect's snapshot of it", () => {
        expect(handShows(checkpointState("double_ron_seat_1", "round end"))).toEqual([
            "face",
            "concealed",
            "face",
            "concealed",
        ]);
        expect(handShows(checkpointState("double_ron_seat_1", "reconnected"))).toEqual([
            "face",
            "concealed",
            "face",
            "concealed",
        ]);
    });
});

describe("playDisplay result hold", () => {
    it("holds a result back on a win or declared draw, briefly on Turbo, and opens a reconnected result immediately", () => {
        const drawEnd = checkpointState("game_end_reconnect_seat_1", "kyuushu round end");
        const ronEnd = checkpointState("double_ron_seat_1", "round end");
        assert(ronEnd.timer !== null);
        function presentation(state: LiveClient): ResultPresentation | null {
            const panel = playDisplay(state, NO_PLAY_UI).overlay?.panel;
            return panel?.kind === "result" ? panel.presentation : null;
        }

        expect(playDisplay(drawEnd, NO_PLAY_UI).callouts?.items).toMatchObject([
            { kind: "kyuushu", position: "bottom" },
        ]);
        expect([
            presentation(drawEnd),
            presentation(ronEnd),
            presentation({ ...ronEnd, timer: { ...ronEnd.timer, baseTurnSeconds: 1 } }),
            presentation(checkpointState("double_ron_seat_1", "reconnected")),
        ]).toEqual(["held", "held", "held_briefly", "settled"]);
    });
});

/** Each hand the shown result reveals as `[name, furiten]`: a win's winners, a draw's tenpai hands. */
function resultFuriten(state: LiveClient): [string, boolean][] {
    const panel = playDisplay(state, NO_PLAY_UI).overlay?.panel;
    if (panel?.kind !== "result") {
        return [];
    }
    const { body } = panel.display;
    if (body.kind === "win") {
        return body.pages.map((page) => [page.winnerName, page.isFuriten]);
    }
    return body.kind === "draw" ? body.hands.map((hand) => [hand.name, hand.isFuriten]) : [];
}

describe("playDisplay result furiten", () => {
    it("names the viewer's riichi furiten a reconnect's snapshot kept on its tsumo or tenpai draw, never past the deal", () => {
        const { scenario, transcript } = loadSeatScenario("furiten_reconnect_seat_1");
        const draw = receivedPayload(transcript, "tsumo draw re-sent");
        const drawnTile = Number(draw[WIRE_KEY.PACKED_MOVE]) % NUM_TILES;
        const waitId = Number(draw[WIRE_KEY.WAIT_ID]);
        const hand = wireNumberList(
            receivedPayload(transcript, "round end"),
            WIRE_KEY.CLOSED_TILES,
        );
        const drawnOut = branchAfter(scenario, "tsumo draw re-sent", [
            {
                effects: [{ message: buildDiscardAction(drawnTile, waitId), type: "send" }],
                event: {
                    at: 8500,
                    intent: { tileId: drawnTile, type: "discard" },
                    kind: "intent",
                },
            },
            {
                event: {
                    at: 9000,
                    kind: "server_message",
                    raw: wireTenpaiDraw(1, hand, waitId + 1),
                },
                label: "draw",
            },
        ]);
        const nextDeal = branchAfter(scenario, "next round", [
            {
                event: {
                    at: 11_000,
                    kind: "server_message",
                    raw: receivedPayload(transcript, "riichi accepted"),
                },
            },
            {
                event: { at: 12_000, kind: "server_message", raw: wireTenpaiDraw(1, hand, 100) },
                label: "draw",
            },
        ]);

        expect(resultFuriten(checkpointState("furiten_reconnect_seat_1", "round end"))).toEqual([
            ["Alice", true],
        ]);
        expect(resultFuriten(scenarioCheckpoint(drawnOut, "draw"))).toEqual([["Alice", true]]);
        expect(resultFuriten(scenarioCheckpoint(nextDeal, "draw"))).toEqual([["Alice", false]]);
    });
});

function plates(display: PlayDisplay): string[] {
    return (display.board?.nameplates ?? []).map(
        (plate) =>
            `${plate.name} ${plate.wind}${plate.isDealer ? " dealer" : ""}${plate.isCurrent ? " turn" : ""}` +
            `${plate.isRiichi ? " riichi" : ""} ${plate.score}${plate.away === null ? "" : " [away]"}`,
    );
}

describe("playDisplay nameplates", () => {
    it("keeps the compass at pre-payment scores through reconnect and confirmation until the next deal", () => {
        const checkpoints = ["round end", "dropped", "reconnected", "confirmed", "next round"];
        const displays = checkpoints.map((checkpoint) =>
            playDisplay(checkpointState("double_ron_seat_1", checkpoint), NO_PLAY_UI),
        );
        const before = ["25000", "25000", "25000", "25000"];
        const after = ["32700", "25000", "28900", "13400"];
        expect(displays.map(compassScores)).toEqual([before, before, before, before, after]);
        expect(displays.map((display) => display.board?.nameplates[0].scoreDiffs.left)).toEqual([
            "0",
            "0",
            "0",
            "0",
            "+19300",
        ]);
    });

    it("keeps the winner's collected stick on the centre through its result", () => {
        const sticks = ["round end", "confirmed"].map(
            (checkpoint) =>
                playDisplay(checkpointState("own_turn_seat_1", checkpoint), NO_PLAY_UI).board
                    ?.center.riichiSticks,
        );
        expect(sticks).toEqual([1, 1]);
    });

    it("pays the last result into the compass only once the final standings show", () => {
        const gameEnd = checkpointState("final_round_seat_1", "game end");
        const standings = stepGameClient(gameEnd, {
            at: gameEnd.now,
            intent: { type: "confirm_result" },
            kind: "intent",
        }).state;
        const roundEnd = checkpointState("final_round_seat_1", "round end");
        const settled = gameEnd.table.players.map(({ score }) => String(score)).toSorted();
        const [atRoundEnd, underResult, underStandings] = [roundEnd, gameEnd, standings].map(
            (state) => compassScores(playDisplay(state, NO_PLAY_UI))?.toSorted(),
        );

        expect(underResult).toEqual(atRoundEnd);
        expect(underResult).not.toEqual(settled);
        expect(underStandings).toEqual(settled);
    });

    it("marks another player's seat while an AI holds it for them, never the AI players the game seated", () => {
        const dealt = playDisplay(checkpointState("seat_left_seat_1", "first draw"), NO_PLAY_UI);
        expect(plates(dealt)).toEqual([
            "Alice S turn 25000",
            "ai-easy-1 W 25000",
            "Bob N 25000",
            "ai-easy-2 E dealer 25000",
        ]);
        const left = playDisplay(checkpointState("seat_left_seat_1", "player left"), NO_PLAY_UI);
        expect(plates(left)[2]).toBe("Bob N 25000 [away]");
    });

    it("keeps a seat held for its player marked through the viewer's own reconnect, then clears it when they return", () => {
        const snapshot = playDisplay(
            checkpointState("seat_left_seat_1", "reconnected"),
            NO_PLAY_UI,
        );
        expect(plates(snapshot)[2]).toBe("Bob N 25000 [away]");
        const back = playDisplay(checkpointState("seat_left_seat_1", "player back"), NO_PLAY_UI);
        expect(plates(back).slice(1)).toEqual([
            "ai-easy-1 W 25000",
            "Bob N 25000",
            "ai-easy-2 E dealer 25000",
        ]);
    });

    it("rebuilds every plate from a reconnect's snapshot, its riichi and deposit included, from the viewer's seat", () => {
        const riichi = playDisplay(
            checkpointState("riichi_reconnect_seat_1", "reconnected"),
            NO_PLAY_UI,
        );
        expect(plates(riichi)).toEqual([
            "Alice S riichi 23000",
            "ai-easy-2 W turn 23000",
            "ai-easy-1 N 21000",
            "ai-easy-3 E dealer 32000",
        ]);
        const returned = playDisplay(
            checkpointState("seat_left_seat_3", "reconnected"),
            NO_PLAY_UI,
        );
        expect(plates(returned)).toEqual([
            "Bob N 25000",
            "ai-easy-2 E dealer 25000",
            "Alice S turn 25000",
            "ai-easy-1 W 25000",
        ]);
    });
});

describe("playDisplay callouts", () => {
    function calloutsAt(name: string, label: string): PlayDisplay["callouts"] {
        return playDisplay(checkpointState(name, label), NO_PLAY_UI).callouts;
    }

    it("calls the viewer's chi by its seat for a while, then drops it once its time ran out", () => {
        const turn = checkpointState("call_prompt_seat_1", "turn");
        const later = stepGameClient(turn, {
            at: turn.now + CALLOUT_MS,
            kind: "tick",
        }).state;

        expect(playDisplay(turn, NO_PLAY_UI).callouts).toMatchObject({
            announced: true,
            items: [{ kind: "chi", position: "bottom" }],
            key: turn.calls,
        });
        expect(nextDeadline(turn)).toBe(turn.now + CALLOUT_MS);
        expect(playDisplay(later, NO_PLAY_UI).callouts).toBeNull();
    });

    it("drops the last hand's win call at the next deal, however soon the deal follows it", () => {
        const { transcript } = loadSeatScenario("first_turn_win_seat_1");
        const won = checkpointState("first_turn_win_seat_1", "chiihou round end");
        const dealt = stepGameClient(won, {
            at: won.now + CALLOUT_MS / 3,
            kind: "server_message",
            raw: receivedPayload(transcript, "tenhou deal"),
        }).state;

        expect(playDisplay(won, NO_PLAY_UI).callouts?.items).toMatchObject([
            { kind: "tsumo", position: "top" },
        ]);
        expect(playDisplay(dealt, NO_PLAY_UI).callouts).toBeNull();
    });

    it("drops the wins' calls at a reconnect's snapshot that leaves the hand, however soon it follows them", () => {
        const won = checkpointState("double_ron_seat_1", "round end");
        const { transcript } = loadSeatScenario("double_ron_seat_1");
        const reconnected = stepGameClient(won, {
            at: won.now + 1,
            kind: "server_message",
            raw: receivedPayload(transcript, "reconnected"),
        }).state;

        expect(reconnected.now).toBeLessThan(won.now + CALLOUT_MS);
        expect(playDisplay(won, NO_PLAY_UI).callouts?.items).toHaveLength(2);
        expect(playDisplay(reconnected, NO_PLAY_UI).callouts).toBeNull();
        expect(reconnected.boardMotion.mode).toBe("reset");
    });

    it("calls a kan open to chankan once, as its meld lands: not again for its prompt, nor for the prompt a reconnect re-sends, and names it the offer's unmarked source", () => {
        function callsAt(label: string): LiveClient["calls"] {
            return checkpointState("chankan_passed_seat_3", label).calls;
        }
        function sourceAt(label: string): number | undefined {
            return playDisplay(checkpointState("chankan_passed_seat_3", label), NO_PLAY_UI).board
                ?.players[2].sourceMeld;
        }
        const kan = {
            calls: [{ kind: "kan", seat: 1 }],
            until: 8000 + CALLOUT_MS,
        };

        expect(calloutsAt("chankan_passed_seat_3", "chankan prompt")?.items).toMatchObject([
            { kind: "kan", position: "top" },
        ]);
        expect([callsAt("kan"), callsAt("chankan prompt")]).toEqual([kan, kan]);
        expect(
            checkpointState("chankan_passed_seat_3", "prompt re-sent").now,
        ).toBeGreaterThanOrEqual(kan.until);
        expect(callsAt("prompt re-sent")).toBeNull();
        expect([sourceAt("kan"), sourceAt("chankan prompt")]).toEqual([undefined, 0]);
    });

    it("calls each of two kans one seat declares in quick succession", () => {
        const dealt = checkpointState("call_prompt_seat_1", "dealt");
        function closedKan(tileType: number): Record<string, unknown> {
            return {
                [WIRE_KEY.PACKED_MELD]: (CLOSED_KAN_OFFSET + tileType) * 4 + 2,
                [WIRE_KEY.EVENT_TYPE]: 0,
            };
        }
        const first = stepGameClient(dealt, {
            at: 3100,
            kind: "server_message",
            raw: closedKan(33),
        }).state;
        const second = stepGameClient(first, {
            at: 3100,
            kind: "server_message",
            raw: closedKan(32),
        }).state;

        expect(second.calls).toEqual({
            calls: [{ kind: "kan", seat: 2 }],
            until: 3100 + CALLOUT_MS,
        });
        expect(playDisplay(second, NO_PLAY_UI).callouts?.key).not.toBe(
            playDisplay(first, NO_PLAY_UI).callouts?.key,
        );
    });
});
