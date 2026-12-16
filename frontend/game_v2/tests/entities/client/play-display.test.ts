import { assert, describe, expect, it } from "vitest";

import { clientEvent, clientScenario } from "#tests/fixtures/scenario";
import {
    checkpointState,
    loadSeatScenario,
    receivedPayload,
} from "#tests/fixtures/seat-transcripts";
import {
    WIRE_GAME_JOINED,
    WIRE_GAME_RECONNECTED,
    WIRE_GAME_STARTED,
    WIRE_ROUND_STARTED,
    wireGameError,
    wireRoundEnd,
    wireSessionError,
} from "#tests/fixtures/wire";
import {
    CLIENT_STEPPED,
    type LiveClient,
    NO_PLAY_UI,
    type NoticeSheetDisplay,
    type PlayDisplay,
    decisionOf,
    nextCountdownChange,
    nextDeadline,
    playDisplay,
    stepGameClient,
    stepPlayUi,
    stepPreviewedClient,
} from "@/entities/client";
import { CALLOUT_MS, type ResultPresentation } from "@/entities/table";
import { type HandTile, tile136toString } from "@/entities/tile";
import { EVENT_TYPE, NUM_TILES, WIRE_KEY, buildChiAction } from "@/shared/protocol";

const KUIKAE_BLOCKED = [9, 10, 11];
const CLOSED_KAN_OFFSET = 6888;
const NORTH = 120;

function resultPage(display: PlayDisplay): number | null {
    const panel = display.overlay?.panel;
    return panel?.kind === "result" ? panel.display.page : null;
}

function compassScores(display: PlayDisplay): string[] | undefined {
    return display.board?.nameplates.map((plate) => plate.score);
}

function noticeSheet(display: PlayDisplay): NoticeSheetDisplay | null {
    const panel = display.overlay?.panel;
    return panel?.kind === "notice_sheet" ? panel.sheet : null;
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

/** A choice's tiles as they lie, `kind face` each, or null for a control with none. */
/** The state once logical time reaches the open decision's deadline, which shows it as expired. */
function pastDeadline(state: LiveClient): LiveClient {
    const at = decisionOf(state)?.deadline ?? Number.NaN;
    return stepGameClient(state, { at, kind: "tick" }).state;
}

/** How each seat's hand shows on the viewer's board (bottom, right, top, left): "face", "concealed" or both. */
function handShows(state: LiveClient): string[] {
    return (playDisplay(state, NO_PLAY_UI).board?.players ?? []).map((player) =>
        [...new Set(player.hand.map((tile) => tile.show))].join(","),
    );
}

function viewerTiles(state: LiveClient): readonly number[] {
    return state.table.players.find((player) => player.seat === state.viewerSeat)?.tiles ?? [];
}

describe("playDisplay", () => {
    it("shows a call prompt as one control per kind in the server's order, then Pass, still once expired, and no tile plays", () => {
        const state = checkpointState("call_prompt_seat_1", "prompt");
        const display = playDisplay(state, NO_PLAY_UI);
        const expired = playDisplay(pastDeadline(state), NO_PLAY_UI);

        expect(
            display.actions.map((action) => [
                action.label,
                action.tiles,
                action.rank,
                action.pressed,
            ]),
        ).toEqual([
            ["Kan", [], "call", null],
            ["Pon", [], "call", null],
            ["Chii", [], "call", null],
            ["Pass", [], "pass", null],
        ]);
        expect(display.actions[1].command).toEqual({
            intent: {
                offer: { kind: "pon", pair: [9, 10], tileId: 8 },
                type: "choose",
            },
            kind: "intent",
        });
        expect([display.countdown, display.tileIntents.size]).toEqual([
            {
                clock: { bankSeconds: 20, baseSeconds: 5, inBank: false },
                kind: "running",
                move: "call",
                secondsLeft: 25,
            },
            0,
        ]);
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

    it("once the result is confirmed shows that the seat waits for the others, still counting down", () => {
        const confirmed = checkpointState("chankan_robbed_seat_3", "confirmed");

        expect(playDisplay(confirmed, NO_PLAY_UI).result).toEqual({
            action: null,
            countdown: {
                clock: null,
                kind: "running",
                move: "result",
                secondsLeft: 9,
            },
            waiting: true,
        });
        expect(nextCountdownChange(confirmed)).toBeGreaterThan(confirmed.now);
    });

    it("shows the game's last result over the game's end with the way to it, then the game's end", () => {
        const gameEnd = checkpointState("final_round_seat_1", "game end");
        const display = playDisplay(gameEnd, NO_PLAY_UI);
        const dismissed = stepGameClient(gameEnd, {
            at: gameEnd.now,
            intent: { type: "confirm_result" },
            kind: "intent",
        }).state;

        expect([display.overlay?.panel.kind, display.result?.action?.label]).toEqual([
            "result",
            "Final scores",
        ]);
        const beforePayment = ["25000", "25000", "25000", "25000"];
        const roundEnd = checkpointState("final_round_seat_1", "round end");
        expect(compassScores(playDisplay(roundEnd, NO_PLAY_UI))).toEqual(beforePayment);
        expect(compassScores(display)).toEqual(beforePayment);
        expect(display.result?.countdown).toBeNull();
        expect([
            playDisplay(dismissed, NO_PLAY_UI).overlay?.panel.kind,
            playDisplay(dismissed, NO_PLAY_UI).result,
            compassScores(playDisplay(dismissed, NO_PLAY_UI)),
        ]).toEqual(["game_end", null, beforePayment]);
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

    it("once a discard is sent marks the tile it played and offers nothing more", () => {
        const display = playDisplay(checkpointState("call_prompt_seat_1", "discarded"), NO_PLAY_UI);

        expect(handMarks(display).filter(([, mark]) => mark !== "waiting")).toEqual([
            [116, "selected"],
        ]);
        expect([display.tileIntents.size, display.actions, display.countdown]).toEqual([
            0,
            [],
            null,
        ]);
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

function noticeTexts(state: LiveClient): string[] {
    return playDisplay(state, NO_PLAY_UI).notices.map((notice) => notice.text);
}

function playingScenario(): ReturnType<typeof clientScenario> {
    const scenario = clientScenario();
    scenario.step(clientEvent.opened(0));
    scenario.step(clientEvent.message(0, WIRE_GAME_JOINED));
    scenario.step(clientEvent.message(0, WIRE_GAME_STARTED));
    scenario.step(clientEvent.message(0, WIRE_ROUND_STARTED));
    return scenario;
}

/** A playing seat that confirmed, at `at`, the round end owed by wait id 5, so a refusal can name that request. */
function confirmSentScenario(at: number): ReturnType<typeof clientScenario> {
    const scenario = playingScenario();
    scenario.step(clientEvent.message(0, wireRoundEnd(5)));
    scenario.step(clientEvent.confirm(at));
    return scenario;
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
    it("holds a result back on a win or declared draw and opens a reconnected result immediately", () => {
        const drawEnd = checkpointState("game_end_reconnect_seat_1", "kyuushu round end");
        function presentation(state: LiveClient): ResultPresentation | null {
            const panel = playDisplay(state, NO_PLAY_UI).overlay?.panel;
            return panel?.kind === "result" ? panel.presentation : null;
        }

        expect(playDisplay(drawEnd, NO_PLAY_UI).callouts?.items).toEqual([
            { kind: "kyuushu", label: "Abortive draw", position: "bottom" },
        ]);
        expect([
            presentation(drawEnd),
            presentation(checkpointState("double_ron_seat_1", "round end")),
            presentation(checkpointState("double_ron_seat_1", "reconnected")),
        ]).toEqual(["held", "held", "settled"]);
    });
});

describe("playDisplay notices", () => {
    it("shows a dropped connection until the snapshot, then that the seat is back for 3 s", () => {
        const scenario = playingScenario();
        const shown: string[][] = [];
        for (const event of [
            clientEvent.closed(100, 1006),
            clientEvent.tick(1100),
            clientEvent.opened(1200),
            clientEvent.message(1300, WIRE_GAME_RECONNECTED),
            clientEvent.tick(4299),
            clientEvent.tick(4300),
        ]) {
            scenario.step(event);
            shown.push(noticeTexts(scenario.state));
        }

        const lost = ["Connection lost. Reconnecting…"];
        expect(shown).toEqual([lost, lost, lost, ["Reconnected"], ["Reconnected"], []]);
    });

    it("replaces that the seat is back with the loss when the socket drops again within its 3 s", () => {
        const scenario = playingScenario();
        scenario.step(clientEvent.closed(100, 1006));
        scenario.step(clientEvent.tick(1100));
        scenario.step(clientEvent.opened(1200));
        scenario.step(clientEvent.message(1300, WIRE_GAME_RECONNECTED));

        scenario.step(clientEvent.closed(2000, 1006));

        expect(noticeTexts(scenario.state)).toEqual(["Connection lost. Reconnecting…"]);
    });

    it("shows no loss and no return when a page only resumes its seat, as after a reload", () => {
        const scenario = clientScenario();
        const shown: string[][] = [];
        for (const event of [
            clientEvent.opened(100),
            clientEvent.message(200, wireSessionError("join_game_already_started")),
            clientEvent.message(300, WIRE_GAME_RECONNECTED),
        ]) {
            scenario.step(event);
            shown.push(noticeTexts(scenario.state));
        }

        expect(shown).toEqual([[], [], []]);
    });

    it("says the game cannot be reached from the first failed connect, steadily across the retries", () => {
        const scenario = clientScenario();
        const shown: string[][] = [noticeTexts(scenario.state)];
        for (const event of [
            clientEvent.tick(10_000),
            clientEvent.tick(11_000),
            clientEvent.closed(11_500, 1006),
            clientEvent.tick(13_500),
            clientEvent.opened(13_600),
        ]) {
            scenario.step(event);
            shown.push(noticeTexts(scenario.state));
        }

        const unreachable = ["Cannot reach the game. Retrying…"];
        expect(shown).toEqual([[], ...Array.from({ length: 5 }, () => unreachable)]);
    });

    it("shows a refused move or a rate-limited one of the sent request until it expires, but never a stale one", () => {
        const scenario = confirmSentScenario(4000);

        scenario.step(clientEvent.message(4100, wireGameError("stale_action", 5)));
        expect(noticeTexts(scenario.state)).toEqual([]);
        scenario.step(clientEvent.message(4200, wireGameError("invalid_action", 5)));
        expect([noticeTexts(scenario.state), nextDeadline(scenario.state)]).toEqual([
            ["That move was refused"],
            8200,
        ]);
        scenario.step(clientEvent.confirm(4250));
        scenario.step(clientEvent.message(4300, wireSessionError("rate_limited", 5)));
        expect(noticeTexts(scenario.state)).toEqual(["Too fast. Try that again"]);
        scenario.step(clientEvent.tick(8300));
        expect([noticeTexts(scenario.state), nextDeadline(scenario.state)]).toEqual([[], null]);
    });

    it("keeps a server message it cannot read on the board until a reconnect's snapshot rebuilds the table", () => {
        const scenario = playingScenario();

        scenario.step(clientEvent.message(100, { [WIRE_KEY.EVENT_TYPE]: 999 }));
        scenario.step(clientEvent.message(200, { [WIRE_KEY.EVENT_TYPE]: 999 }));
        expect(noticeTexts(scenario.state)).toEqual([
            "The game server sent 2 messages this page could not read, so the table may be wrong until the server sends them again; play goes on.",
        ]);
        scenario.step(clientEvent.closed(300, 1006));
        scenario.step(clientEvent.tick(1300));
        scenario.step(clientEvent.opened(1400));
        scenario.step(clientEvent.message(1500, WIRE_GAME_RECONNECTED));

        expect(noticeTexts(scenario.state)).toEqual(["Reconnected"]);
    });

    it("stacks the ongoing conditions before the acknowledgements, whichever came first, the browser's bars last among them", () => {
        const scenario = confirmSentScenario(50);
        scenario.step(clientEvent.message(100, wireGameError("invalid_action", 5)));
        const ui = {
            ...NO_PLAY_UI,
            browserBars: true,
            tileSprite: "failed",
        } as const;

        const { notices } = playDisplay(scenario.state, ui);
        expect(notices.map((notice) => notice.kind)).toEqual([
            "tile_sprite",
            "browser_bars",
            "refused",
        ]);
        expect(notices[1]).toMatchObject({
            text: "Swipe up to hide the browser bars and enlarge the table",
            tone: "info",
        });
        expect(playDisplay(scenario.state, { ...ui, browserBars: false }).notices).toHaveLength(2);
        expect(
            playDisplay(scenario.state, { ...ui, canEnterFullscreen: true }).notices[1],
        ).toMatchObject({
            action: { command: { kind: "enter_fullscreen" }, label: "Full screen" },
            text: "Go full screen to enlarge the table",
        });
    });

    it("opens every notice whole from one's Show all, with the round confirm's seconds, under the leave question, while any notice shows", () => {
        const scenario = confirmSentScenario(50);
        scenario.step(clientEvent.message(100, wireGameError("invalid_action", 5)));
        const ui = stepPlayUi(
            scenario.state,
            { ...NO_PLAY_UI, tileSprite: "failed" },
            { kind: "show_notice", notice: "refused" },
        );
        const sheet = noticeSheet(playDisplay(scenario.state, ui));
        const asking = { ...ui, confirmingLeave: true };
        scenario.step(clientEvent.tick(4100));

        expect([
            sheet?.opener,
            sheet?.notices.map((notice) => notice.kind),
            sheet?.countdown?.move,
        ]).toEqual(["refused", ["tile_sprite", "refused"], "result"]);
        expect(
            [ui, asking].map((shown) => {
                const { overlay } = playDisplay(scenario.state, shown);
                return [overlay?.panel.kind, overlay?.blocksBoard];
            }),
        ).toEqual([
            ["notice_sheet", true],
            ["leave", true],
        ]);
        expect([
            noticeSheet(playDisplay(scenario.state, asking)),
            stepPlayUi(scenario.state, ui, CLIENT_STEPPED) === ui,
            noticeSheet(playDisplay(scenario.state, ui))?.notices.map((notice) => notice.kind),
            stepPlayUi(scenario.state, ui, { kind: "tile_sprite", status: "ready" }).noticeSheet,
            stepPlayUi(scenario.state, ui, { kind: "close_notice" }).noticeSheet,
        ]).toEqual([null, true, ["tile_sprite"], null, null]);
    });

    it("blocks the board with why a kick ended the session, dropping its notices, and leaves without asking", () => {
        const scenario = confirmSentScenario(50);
        scenario.step(clientEvent.message(100, wireGameError("invalid_action", 5)));
        expect(noticeTexts(scenario.state)).toEqual(["That move was refused"]);

        scenario.step(clientEvent.closed(200, 1008));
        const display = playDisplay(scenario.state, {
            ...NO_PLAY_UI,
            confirmingLeave: true,
        });

        expect(display.failure).toEqual({
            detail: "game.failure.removed_detail",
            reload: false,
            title: "game.status.removed",
        });
        expect(display.overlay).toEqual({
            blocksBoard: true,
            panel: { failure: display.failure, kind: "failure" },
        });
        expect(display.notices).toEqual([]);
        expect(display.leave).toEqual({
            command: { intent: { type: "leave" }, kind: "intent" },
            confirming: false,
        });
    });
});

function plates(display: PlayDisplay): string[] {
    return (display.board?.nameplates ?? []).map(
        (plate) =>
            `${plate.name} ${plate.wind}${plate.isDealer ? " dealer" : ""}${plate.isCurrent ? " turn" : ""}` +
            `${plate.isRiichi ? " riichi" : ""} ${plate.score}${plate.away === null ? "" : " [away]"}`,
    );
}

describe("stepPlayUi", () => {
    it("closes the notices' sheet in the client step that takes its last notice away, with no draw between", () => {
        const scenario = confirmSentScenario(50);
        scenario.step(clientEvent.message(100, wireGameError("invalid_action", 5)));
        const open = stepPlayUi(
            scenario.state,
            { ...NO_PLAY_UI, tileSprite: "ready" },
            { kind: "show_notice", notice: "refused" },
        );
        scenario.step(clientEvent.tick(4099));
        const kept = stepPlayUi(scenario.state, open, CLIENT_STEPPED);
        scenario.step(clientEvent.tick(4100));
        const closed = stepPlayUi(scenario.state, kept, CLIENT_STEPPED);

        expect([kept.noticeSheet, closed.noticeSheet]).toEqual(["refused", null]);
        expect(
            stepPlayUi(scenario.state, closed, {
                kind: "tile_sprite",
                status: "failed",
            }),
        ).toEqual({ ...closed, tileSprite: "failed" });
    });

    it("closes the sticker picker in the client step that leaves the seat unable to send, Escape then no longer closing it", () => {
        const scenario = playingScenario();
        const open = stepPlayUi(scenario.state, NO_PLAY_UI, { kind: "toggle_stickers" });
        const before = playDisplay(scenario.state, open);
        scenario.step(clientEvent.closed(100, 1006));
        const after = playDisplay(scenario.state, stepPlayUi(scenario.state, open, CLIENT_STEPPED));

        expect([before.stickerPicker?.open, before.shortcuts.escape?.command]).toEqual([
            true,
            { kind: "close_stickers" },
        ]);
        expect([after.stickerPicker?.open, after.shortcuts.escape]).toEqual([false, null]);
    });
});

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

    it("marks another player's seat while an AI holds it for them, never the AI players the game seated", () => {
        const dealt = playDisplay(checkpointState("seat_left_seat_1", "first draw"), NO_PLAY_UI);
        expect(plates(dealt)).toEqual([
            "Alice S turn 25000",
            "ai-tsumogiri-2 W 25000",
            "Bob N 25000",
            "ai-tsumogiri-1 E dealer 25000",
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
            "ai-tsumogiri-2 W 25000",
            "Bob N 25000",
            "ai-tsumogiri-1 E dealer 25000",
        ]);
    });

    it("rebuilds every plate from a reconnect's snapshot, its riichi and deposit included, from the viewer's seat", () => {
        const riichi = playDisplay(
            checkpointState("riichi_reconnect_seat_1", "reconnected"),
            NO_PLAY_UI,
        );
        expect(plates(riichi)).toEqual([
            "Alice S riichi 23000",
            "ai-tsumogiri-2 W turn 23000",
            "ai-tsumogiri-3 N 21000",
            "ai-tsumogiri-1 E dealer 32000",
        ]);
        const returned = playDisplay(
            checkpointState("seat_left_seat_3", "reconnected"),
            NO_PLAY_UI,
        );
        expect(plates(returned)).toEqual([
            "Bob N 25000",
            "ai-tsumogiri-1 E dealer 25000",
            "Alice S turn 25000",
            "ai-tsumogiri-2 W 25000",
        ]);
    });
});

describe("playDisplay leave", () => {
    it("asks before leaving a held seat, and the player can take the question back", () => {
        const { state } = playingScenario();
        const asked = stepPlayUi(state, NO_PLAY_UI, { kind: "ask_leave" });

        expect(playDisplay(state, NO_PLAY_UI).leave).toEqual({
            command: { kind: "ask_leave" },
            confirming: false,
        });
        expect(playDisplay(state, asked).leave.confirming).toBe(true);
        expect(stepPlayUi(state, asked, { kind: "cancel_leave" })).toEqual(NO_PLAY_UI);
    });
});

describe("playDisplay failure", () => {
    it("tells a seat taken over by another connection from a refused resume, offering a reload only where it helps", () => {
        const failures = [
            clientEvent.closed(100, 4002),
            clientEvent.message(100, wireSessionError("reconnect_already_active")),
            clientEvent.message(100, wireSessionError("reconnect_no_session")),
        ].map((event) => {
            const scenario = playingScenario();
            scenario.step(event);
            const { failure } = playDisplay(scenario.state, NO_PLAY_UI);
            return [failure?.title, failure?.reload];
        });

        expect(failures).toEqual([
            ["game.failure.opened_elsewhere", false],
            ["game.failure.session_error", true],
            ["game.failure.unavailable", true],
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

        expect(playDisplay(turn, NO_PLAY_UI).callouts).toEqual({
            announced: true,
            items: [{ kind: "chi", label: "Chii", position: "bottom" }],
            key: turn.calls,
        });
        expect(nextDeadline(turn)).toBe(turn.now + CALLOUT_MS);
        expect(playDisplay(later, NO_PLAY_UI).callouts).toBeNull();
    });

    it("keeps a call through the viewer's draw that follows it at once, and shows each win's call by its winner", () => {
        expect(calloutsAt("own_turn_seat_1", "rinshan")?.items).toEqual([
            { kind: "kan", label: "Kan", position: "bottom" },
        ]);
        expect(calloutsAt("own_turn_seat_1", "ron prompt")?.items).toEqual([
            { kind: "riichi", label: "Riichi", position: "bottom" },
        ]);
        expect(calloutsAt("double_ron_seat_1", "round end")?.items).toEqual([
            { kind: "ron", label: "Ron", position: "bottom" },
            { kind: "ron", label: "Ron", position: "top" },
        ]);
    });

    it("drops the last hand's win call at the next deal, however soon the deal follows it", () => {
        const { transcript } = loadSeatScenario("first_turn_win_seat_1");
        const won = checkpointState("first_turn_win_seat_1", "chiihou round end");
        const dealt = stepGameClient(won, {
            at: won.now + CALLOUT_MS / 3,
            kind: "server_message",
            raw: receivedPayload(transcript, "tenhou deal"),
        }).state;

        expect(playDisplay(won, NO_PLAY_UI).callouts?.items).toEqual([
            { kind: "tsumo", label: "Tsumo", position: "top" },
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

    it("calls a kan open to chankan once, as its meld lands: not again for its prompt, nor for the prompt a reconnect re-sends", () => {
        function callsAt(label: string): LiveClient["calls"] {
            return checkpointState("chankan_passed_seat_3", label).calls;
        }
        const kan = {
            calls: [{ kind: "kan", seat: 1 }],
            until: 8000 + CALLOUT_MS,
        };

        expect(calloutsAt("chankan_passed_seat_3", "chankan prompt")?.items).toEqual([
            { kind: "kan", label: "Kan", position: "top" },
        ]);
        expect([callsAt("kan"), callsAt("chankan prompt")]).toEqual([kan, kan]);
        expect(
            checkpointState("chankan_passed_seat_3", "prompt re-sent").now,
        ).toBeGreaterThanOrEqual(kan.until);
        expect(callsAt("prompt re-sent")).toBeNull();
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

describe("playDisplay - hints", () => {
    it.each([
        ["from its start", "own_turn_seat_1", "rinshan"],
        ["from a reconnect's snapshot", "seat_left_seat_3", "reconnected"],
    ] as const)("shows hints only in a game that gives them, %s", (_source, scenario, label) => {
        const state = checkpointState(scenario, label);
        const withheld = { ...state, table: { ...state.table, options: { hints: false } } };

        expect([state, withheld].map((shown) => playDisplay(shown, NO_PLAY_UI).hints)).toEqual([
            true,
            false,
        ]);
    });
});

function sentDiscardOf(state: LiveClient, face: string): PlayDisplay {
    const tileId = viewerTiles(state).find((held) => tile136toString(held) === face);
    assert(tileId !== undefined);
    const intent = { tileId, type: "discard" } as const;
    const sent = stepPreviewedClient(state, { at: state.now, intent, kind: "intent" });
    const input = { ...sent.preview, kind: "discard_preview", motion: true } as const;
    return playDisplay(sent.state, stepPlayUi(sent.state, NO_PLAY_UI, input));
}

describe("playDisplay - own waits", () => {
    it("shows a tenpai hand's waits by its plate on any seat's turn while the round plays, in a game that gives hints", () => {
        const ownTurn = checkpointState("own_turn_seat_1", "tsumo draw");
        const withheld = { ...ownTurn, table: { ...ownTurn.table, options: { hints: false } } };
        const shown = [
            ownTurn,
            checkpointState("own_turn_seat_1", "ron prompt"),
            withheld,
            checkpointState("own_turn_seat_1", "round end"),
        ].map((state) => playDisplay(state, NO_PLAY_UI).waits);
        const row = { isFuriten: false, position: "bottom", tiles: ["6s", "9s"] };

        expect(shown).toEqual([[row], [row], [], []]);
    });

    it("shows the waits of the hand a sent discard leaves before the server answers", () => {
        const turn = checkpointState("full_turn_seat_1", "win offer");

        expect(
            [playDisplay(turn, NO_PLAY_UI), sentDiscardOf(turn, "9p")].map((display) =>
                display.waits.flatMap((row) => row.tiles),
            ),
        ).toEqual([["9s"], ["3p", "6p", "9p"]]);
    });
});

function pointedCounts(state: LiveClient, face: string): PlayDisplay["tileCounts"] {
    const hoveredTileId = viewerTiles(state).find((tileId) => tile136toString(tileId) === face);
    assert(hoveredTileId !== undefined);
    return playDisplay(state, { ...NO_PLAY_UI, hoveredTileId }).tileCounts;
}

function pointedWaits(state: LiveClient, face: string): string[] | null {
    return pointedCounts(state, face)?.tiles.map((tile) => `${tile.face} ${tile.left}`) ?? null;
}

describe("playDisplay - pointed tile", () => {
    it("shows the waits its discard leaves with the copies the seat does not see, a drawn tile kept in the hand", () => {
        const state = checkpointState("full_turn_seat_1", "win offer");

        expect(pointedWaits(state, "9p")).toEqual(["3p 4", "6p 3", "9p 3"]);
    });

    it("shows none for a discard that leaves no tenpai, a tile that cannot be discarded or a game without hints", () => {
        const turn = checkpointState("own_turn_seat_1", "rinshan");
        const riichiTurn = checkpointState("own_turn_seat_1", "tsumo draw");
        const withheld = { ...turn, table: { ...turn.table, options: { hints: false } } };

        expect(pointedWaits(turn, "4z")).toEqual(["6s 4", "9s 4"]);
        expect([
            pointedWaits(turn, "2p"),
            pointedWaits(riichiTurn, "5s"),
            pointedWaits(withheld, "4z"),
        ]).toEqual([null, null, null]);
    });

    it("marks a discard that leaves furiten: the tile itself a wait, or riichi's furiten as the server says it", () => {
        const turn = checkpointState("full_turn_seat_1", "win offer");
        const rinshan = checkpointState("own_turn_seat_1", "rinshan");
        const riichiTurn = checkpointState("own_turn_seat_1", "tsumo draw");
        const reconnected = {
            ...riichiTurn,
            table: {
                ...riichiTurn.table,
                players: riichiTurn.table.players.map((player) =>
                    player.seat === riichiTurn.viewerSeat
                        ? {
                              ...player,
                              drawnTileId: NORTH,
                              hasMissedWin: false,
                              passedKinds: [],
                              tiles: [...player.tiles.slice(0, -1), NORTH],
                          }
                        : player,
                ),
            },
        };

        expect(
            [
                pointedCounts(turn, "9p"),
                pointedCounts(rinshan, "4z"),
                pointedCounts(reconnected, "4z"),
                pointedCounts({ ...reconnected, furiten: false }, "4z"),
            ].map((counts) => counts?.isFuriten),
        ).toEqual([true, false, true, false]);
    });
});
