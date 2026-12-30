import {
    type LiveClient,
    type LiveEvent,
    type LocalIntent,
    NO_PLAY_UI,
    type NoticeKind,
    PLAY_SWITCHES,
    type SeatTranscript,
    decisionOf,
    parseSeatTranscript,
    playDisplay,
} from "@/entities/client";
import { CALLOUT_MS } from "@/entities/table";
import { type TileSpriteStatus } from "@/entities/tile";
import NUKI_ROBBED_SEAT_2 from "@/fixtures/seat-scenarios-sanma/nuki_robbed_seat_2.json";
import NUKI_TURN_SEAT_0 from "@/fixtures/seat-scenarios-sanma/nuki_turn_seat_0.json";
import ADDED_KAN_SEAT_1 from "@/fixtures/seat-scenarios/added_kan_seat_1.json";
import ANCHOR_SEAT_1 from "@/fixtures/seat-scenarios/anchor_seat_1.json";
import CALL_PROMPT_SEAT_1 from "@/fixtures/seat-scenarios/call_prompt_seat_1.json";
import CHANKAN_ROBBED_SEAT_3 from "@/fixtures/seat-scenarios/chankan_robbed_seat_3.json";
import CHI_PROMPT_SEAT_1 from "@/fixtures/seat-scenarios/chi_prompt_seat_1.json";
import DOUBLE_RON_SEAT_1 from "@/fixtures/seat-scenarios/double_ron_seat_1.json";
import FINAL_ROUND_SEAT_1 from "@/fixtures/seat-scenarios/final_round_seat_1.json";
import FIRST_TURN_WIN_SEAT_1 from "@/fixtures/seat-scenarios/first_turn_win_seat_1.json";
import FULL_TURN_SEAT_1 from "@/fixtures/seat-scenarios/full_turn_seat_1.json";
import GAME_END_RECONNECT_SEAT_1 from "@/fixtures/seat-scenarios/game_end_reconnect_seat_1.json";
import KAN_CHOICE_SEAT_1 from "@/fixtures/seat-scenarios/kan_choice_seat_1.json";
import OWN_TURN_SEAT_1 from "@/fixtures/seat-scenarios/own_turn_seat_1.json";
import RECONNECT_SEAT_1 from "@/fixtures/seat-scenarios/reconnect_seat_1.json";
import RED_FIVE_PON_SEAT_1 from "@/fixtures/seat-scenarios/red_five_pon_seat_1.json";
import RIICHI_KAN_SEAT_1 from "@/fixtures/seat-scenarios/riichi_kan_seat_1.json";
import RON_CALL_SEAT_1 from "@/fixtures/seat-scenarios/ron_call_seat_1.json";
import SEAT_LEFT_SEAT_1 from "@/fixtures/seat-scenarios/seat_left_seat_1.json";
import SEAT_LEFT_SEAT_3 from "@/fixtures/seat-scenarios/seat_left_seat_3.json";
import { WIRE_KEY } from "@/shared/protocol";

import {
    BOTS_AT_1_DAN,
    BOTS_AT_4_DAN,
    BOTS_BELOW_1_DAN,
    FIRST_DAN_STAKE,
    GAINING_STAKE,
    GUEST_STAKE,
    LAST_DROPS_STAKE,
    LAST_IS_FREE_STAKE,
    RISING_STAKE,
    atRankedTable,
    endsSettled,
    endsUnsettled,
    viewerLast,
} from "./storybook-decisions-ranked";

/** The transcripts the stories run, imported one by one so the storybook's chunk carries no other. */
const TRANSCRIPTS = {
    added_kan_seat_1: ADDED_KAN_SEAT_1,
    anchor_seat_1: ANCHOR_SEAT_1,
    call_prompt_seat_1: CALL_PROMPT_SEAT_1,
    chankan_robbed_seat_3: CHANKAN_ROBBED_SEAT_3,
    chi_prompt_seat_1: CHI_PROMPT_SEAT_1,
    double_ron_seat_1: DOUBLE_RON_SEAT_1,
    final_round_seat_1: FINAL_ROUND_SEAT_1,
    first_turn_win_seat_1: FIRST_TURN_WIN_SEAT_1,
    full_turn_seat_1: FULL_TURN_SEAT_1,
    game_end_reconnect_seat_1: GAME_END_RECONNECT_SEAT_1,
    kan_choice_seat_1: KAN_CHOICE_SEAT_1,
    nuki_robbed_seat_2: NUKI_ROBBED_SEAT_2,
    nuki_turn_seat_0: NUKI_TURN_SEAT_0,
    own_turn_seat_1: OWN_TURN_SEAT_1,
    reconnect_seat_1: RECONNECT_SEAT_1,
    red_five_pon_seat_1: RED_FIVE_PON_SEAT_1,
    riichi_kan_seat_1: RIICHI_KAN_SEAT_1,
    ron_call_seat_1: RON_CALL_SEAT_1,
    seat_left_seat_1: SEAT_LEFT_SEAT_1,
    seat_left_seat_3: SEAT_LEFT_SEAT_3,
} as const satisfies Readonly<Record<string, unknown>>;

export type TranscriptName = keyof typeof TRANSCRIPTS;

/**
 * A board at a checkpoint of a generated seat transcript: the client state after the step its label names, as the
 * live game reaches it, with the view's riichi pick on or off and its round
 * result at a page.
 */
interface DecisionStory {
    readonly title: string;
    readonly transcript: TranscriptName;
    readonly label: string;
    readonly pickRiichi: boolean;
    readonly atTable?: (state: LiveClient) => LiveClient;
    readonly resultPage: number;
    /** What happens next, stepped on the checkpoint's state: a drop, a refusal, a kick. */
    readonly followUp?: (state: LiveClient) => readonly LiveEvent[];
    readonly confirmingLeave?: boolean;
    readonly tileSprite?: TileSpriteStatus;
    /** The server stopped answering. */
    readonly stalled?: boolean;
    /** The notice opened whole in its sheet. */
    readonly noticeSheet?: NoticeKind;
    /** The page opens fresh on the snapshot `label` names, as after a reload, never having seen the game start. */
    readonly freshPage?: boolean;
    readonly withoutHints?: boolean;
}

/**
 * The stories in the order the page lists them: the look spec's anchor (`docs/game-client-look.md`, States) at its
 * three checkpoints and its call passed, declared and expired, the opening screen over the first deal (its start
 * confirm owed, then sent) and over a page that joined the game in play, a lone chi offer, the call prompts,
 * the turns (either of two kans, in their base time and in the bank), the play switches on
 * beside furiten, what follows an answer, the first turns of a hand (kyuushu, tenhou), the round results the
 * player confirms, the game's end, a game ended out of step, then another
 * player's seat left to an AI and back, the viewer's own seat back, the board's notices (alone, stacked, long, over a
 * panel and opened whole over a decision, over the round confirm and under the leave question), the ends (a kick,
 * another tab) and the leave question.
 */
export const STORY_KEYS = [
    "anchor_turn",
    "anchor_call",
    "anchor_riichi_off",
    "anchor_riichi",
    "anchor_call_passed",
    "anchor_pon_declared",
    "anchor_call_expired",
    "game_start",
    "game_start_waiting",
    "game_resume",
    "ranked_start",
    "ranked_start_last_drops",
    "ranked_start_guest",
    "chi_offer",
    "red_five_pon_offer",
    "call_prompt",
    "ron_prompt",
    "ron_call",
    "chankan_prompt",
    "kuikae_turn",
    "own_turn",
    "kan_offer",
    "added_kan",
    "turn_in_bank",
    "riichi_pick",
    "riichi_turn",
    "riichi_kan",
    "full_turn",
    "switches_furiten",
    "discard_pending",
    "kyuushu_offer",
    "tenhou_offer",
    "round_end",
    "tenhou_result",
    "double_ron_first",
    "double_ron_last",
    "waiting",
    "reconnect_owed",
    "last_result",
    "game_end",
    "ranked_end_up",
    "ranked_end_down",
    "ranked_end_no_change",
    "ranked_end_points",
    "ranked_end_unsettled",
    "ranked_end_guest",
    "out_of_step_result",
    "out_of_step_game_end",
    "player_left",
    "player_back",
    "seat_back",
    "connection_interrupted",
    "connection_lost",
    "move_refused",
    "faces_missing",
    "notices_stacked",
    "notice_long",
    "notice_over_confirm",
    "notice_sheet_decision",
    "notice_sheet_confirm",
    "notice_sheet_leave",
    "kicked",
    "replaced",
    "leave_confirm",
    "leave_after_win",
    "sanma_nuki_offer",
    "sanma_ron_prompt",
    "sanma_round_end",
] as const;

export type DecisionStoryKey = (typeof STORY_KEYS)[number];

/** A story at the step labelled `label` of the transcript named `transcript`. */
function checkpoint(transcript: TranscriptName, label: string, title: string): DecisionStory {
    return { label, pickRiichi: false, resultPage: 0, title, transcript };
}

/**
 * The kuikae turn's first tile the player may discard, discarded, and the game's refusal of it, named by the turn's
 * wait id as the server names it.
 */
function refusedDiscard(state: LiveClient): readonly LiveEvent[] {
    const [intent] = playDisplay(state, NO_PLAY_UI).tileIntents.values();
    if (intent === undefined) {
        throw new Error("The turn offers no tile to discard");
    }
    const at = state.now + 500;
    const refusal = {
        [WIRE_KEY.GAME_ERROR_CODE]: "invalid_discard",
        [WIRE_KEY.GAME_ERROR_MESSAGE]: "invalid discard",
        [WIRE_KEY.EVENT_TYPE]: 7,
        [WIRE_KEY.WAIT_ID]: decisionOf(state)?.waitId,
    };
    return [
        { at, intent, kind: "intent" },
        { at: at + 100, kind: "server_message", raw: refusal },
    ];
}

/**
 * The player's intents, one after another, once the last win's call has gone, as it has by the time the player
 * dismisses its result.
 */
function intentsAfterCall(
    ...picked: readonly LocalIntent[]
): (state: LiveClient) => readonly LiveEvent[] {
    return (state) => {
        const at = state.now + CALLOUT_MS;
        const answers: LiveEvent[] = picked.map((intent) => ({
            at,
            intent,
            kind: "intent",
        }));
        return [{ at, kind: "tick" }, ...answers];
    };
}

/** The payload of the message labelled `label` that the transcript named `transcriptName` received. */
function receivedPayload(
    transcriptName: TranscriptName,
    label: string,
): Readonly<Record<string, unknown>> {
    const event = parsedTranscript(transcriptName).events.find(
        (candidate) => candidate.label === label,
    );
    if (event?.kind !== "received") {
        throw new Error(`${transcriptName} received no message labelled ${label}`);
    }
    return event.payload;
}

/**
 * Right after the player's ron, a message the client cannot read, which puts it out of step with the server, then the
 * ron's round end, the game's last, and its end as the final round's transcript received them, which reach the table
 * out of step; then the player's intents once the win's call has gone.
 */
function endedOutOfStep(
    ...picked: readonly LocalIntent[]
): (state: LiveClient) => readonly LiveEvent[] {
    return (state) => {
        const at = state.now;
        const unreadable: LiveEvent = {
            at,
            kind: "server_message",
            raw: { [WIRE_KEY.EVENT_TYPE]: 999 },
        };
        const ends = ["round end", "game end"].map((label): LiveEvent => ({
            at,
            kind: "server_message",
            raw: receivedPayload("final_round_seat_1", label),
        }));
        return [unreadable, ...ends, ...intentsAfterCall(...picked)(state)];
    };
}

/** A message the client cannot read, `ms` after the checkpoint: the long notice of a client out of step. */
function unreadableAfter(ms: number): (state: LiveClient) => readonly LiveEvent[] {
    return (state) => [
        {
            at: state.now + ms,
            kind: "server_message",
            raw: { [WIRE_KEY.EVENT_TYPE]: 999 },
        },
    ];
}

function closedWith(code: number): (state: LiveClient) => readonly LiveEvent[] {
    return (state) => [{ at: state.now + 500, code, kind: "transport_closed", reason: "" }];
}

/** The player's answer at the checkpoint. */
function answering(intent: LocalIntent): (state: LiveClient) => readonly LiveEvent[] {
    return (state) => [{ at: state.now, intent, kind: "intent" }];
}

/** Every play switch turned on at the checkpoint, which answers none of the decision already open. */
function allSwitchesOn(state: LiveClient): readonly LiveEvent[] {
    return PLAY_SWITCHES.map((playSwitch) => ({
        at: state.now,
        intent: { playSwitch, type: "toggle_switch" },
        kind: "intent",
    }));
}

/** A tick `seconds` after the checkpoint, the time the player let run. */
function after(seconds: number): (state: LiveClient) => readonly LiveEvent[] {
    return (state) => [{ at: state.now + seconds * 1000, kind: "tick" }];
}

/** A tick at the open decision's deadline, its base time and bank both run out. */
function atDeadline(state: LiveClient): readonly LiveEvent[] {
    const deadline = decisionOf(state)?.deadline;
    if (deadline === undefined || deadline === null) {
        throw new Error("The checkpoint holds no timed decision to run out");
    }
    return [{ at: deadline, kind: "tick" }];
}

export const DECISION_STORIES: Readonly<Record<DecisionStoryKey, DecisionStory>> = {
    added_kan: checkpoint("added_kan_seat_1", "kan offer", "Added kan"),
    anchor_call: checkpoint("anchor_seat_1", "call offer", "Anchor: call offer"),
    anchor_call_expired: {
        ...checkpoint("anchor_seat_1", "call offer", "Anchor: call expired"),
        followUp: atDeadline,
    },
    anchor_call_passed: {
        ...checkpoint("anchor_seat_1", "call offer", "Anchor: call passed"),
        followUp: answering({ type: "pass" }),
    },
    anchor_pon_declared: {
        ...checkpoint("anchor_seat_1", "call offer", "Anchor: Pon awaiting confirmation"),
        followUp: (state) => {
            const offer = decisionOf(state)?.offers.find((candidate) => candidate.kind === "pon");
            if (offer === undefined) {
                throw new Error("The anchor call must offer Pon");
            }
            return answering({ offer, type: "choose" })(state);
        },
    },
    anchor_riichi: {
        ...checkpoint("anchor_seat_1", "riichi offer", "Anchor: riichi"),
        pickRiichi: true,
    },
    anchor_riichi_off: checkpoint("anchor_seat_1", "riichi offer", "Anchor: riichi offered"),
    anchor_turn: checkpoint("anchor_seat_1", "own turn", "Anchor: own turn"),
    call_prompt: checkpoint("call_prompt_seat_1", "prompt", "Call prompt"),
    chankan_prompt: checkpoint("chankan_robbed_seat_3", "chankan prompt", "Chankan prompt"),
    chi_offer: checkpoint("chi_prompt_seat_1", "prompt", "Chi offer"),
    connection_interrupted: {
        ...checkpoint("call_prompt_seat_1", "turn", "Connection interrupted"),
        stalled: true,
    },
    connection_lost: {
        ...checkpoint("call_prompt_seat_1", "turn", "Connection lost"),
        followUp: closedWith(1006),
    },
    discard_pending: checkpoint("call_prompt_seat_1", "discarded", "Discard pending"),
    double_ron_first: checkpoint("double_ron_seat_1", "round end", "Double ron 1/2"),
    double_ron_last: {
        ...checkpoint("double_ron_seat_1", "round end", "Double ron 2/2"),
        resultPage: 1,
    },
    faces_missing: {
        ...checkpoint("call_prompt_seat_1", "turn", "Faces missing"),
        tileSprite: "failed",
    },
    full_turn: checkpoint("full_turn_seat_1", "win offer", "Tsumo, riichi and kan"),
    game_end: {
        ...checkpoint("final_round_seat_1", "game end", "Game end"),
        followUp: intentsAfterCall({ type: "confirm_result" }),
    },
    game_resume: {
        ...checkpoint("game_end_reconnect_seat_1", "reconnected", "Game resumed"),
        freshPage: true,
    },
    game_start: checkpoint("call_prompt_seat_1", "dealt", "Game start"),
    game_start_waiting: {
        ...checkpoint("call_prompt_seat_1", "dealt", "Game start: waiting for others"),
        followUp: answering({ type: "confirm_opening" }),
    },
    kan_offer: checkpoint("kan_choice_seat_1", "kan offer", "Kan of either of two types"),
    kicked: {
        ...checkpoint("call_prompt_seat_1", "turn", "Kicked"),
        followUp: closedWith(1008),
    },
    kuikae_turn: checkpoint("call_prompt_seat_1", "turn", "Kuikae turn"),
    kyuushu_offer: checkpoint("game_end_reconnect_seat_1", "first draw", "First turn: kyuushu"),
    last_result: checkpoint("final_round_seat_1", "game end", "Last result"),
    leave_after_win: {
        ...checkpoint("own_turn_seat_1", "round end", "Leave after a win"),
        confirmingLeave: true,
    },
    leave_confirm: {
        ...checkpoint("call_prompt_seat_1", "turn", "Leave?"),
        confirmingLeave: true,
    },
    move_refused: {
        ...checkpoint("call_prompt_seat_1", "turn", "Move refused"),
        followUp: refusedDiscard,
    },
    notice_long: {
        ...checkpoint("call_prompt_seat_1", "turn", "A long notice"),
        followUp: unreadableAfter(500),
    },
    notice_over_confirm: {
        ...checkpoint("own_turn_seat_1", "round end", "A notice over the round confirm"),
        tileSprite: "failed",
    },
    notice_sheet_confirm: {
        ...checkpoint("own_turn_seat_1", "round end", "A notice opened over the round confirm"),
        noticeSheet: "tile_sprite",
        tileSprite: "failed",
    },
    notice_sheet_decision: {
        ...checkpoint("call_prompt_seat_1", "turn", "A notice opened over a decision"),
        followUp: refusedDiscard,
        noticeSheet: "tile_sprite",
        tileSprite: "failed",
    },
    notice_sheet_leave: {
        ...checkpoint("call_prompt_seat_1", "turn", "The leave question over a notice's sheet"),
        confirmingLeave: true,
        noticeSheet: "tile_sprite",
        tileSprite: "failed",
    },
    notices_stacked: {
        ...checkpoint("call_prompt_seat_1", "turn", "Notices stacked"),
        followUp: refusedDiscard,
        tileSprite: "failed",
    },
    out_of_step_game_end: {
        ...checkpoint("final_round_seat_1", "ron chosen", "Out of step: game end"),
        followUp: endedOutOfStep({ type: "confirm_result" }),
    },
    out_of_step_result: {
        ...checkpoint("final_round_seat_1", "ron chosen", "Out of step: last result"),
        followUp: endedOutOfStep(),
    },
    own_turn: checkpoint("own_turn_seat_1", "first draw", "Own turn"),
    player_back: checkpoint("seat_left_seat_1", "player back", "Player back"),
    player_left: checkpoint("seat_left_seat_1", "player left", "Player left"),
    ranked_end_down: {
        ...checkpoint("final_round_seat_1", "game end", "Ranked: down a dan"),
        atTable: (state) => viewerLast(atRankedTable("4d", BOTS_AT_4_DAN, LAST_DROPS_STAKE)(state)),
        followUp: endsSettled("drop"),
    },
    ranked_end_guest: {
        ...checkpoint("final_round_seat_1", "game end", "Ranked: a guest's end"),
        atTable: atRankedTable("2k", BOTS_BELOW_1_DAN, GUEST_STAKE),
        followUp: endsUnsettled,
    },
    ranked_end_no_change: {
        ...checkpoint("final_round_seat_1", "game end", "Ranked: no change"),
        atTable: (state) =>
            viewerLast(atRankedTable("1k", BOTS_BELOW_1_DAN, LAST_IS_FREE_STAKE)(state)),
        followUp: endsSettled("no_change"),
    },
    ranked_end_points: {
        ...checkpoint("final_round_seat_1", "game end", "Ranked: points gained"),
        atTable: atRankedTable("1d", BOTS_AT_1_DAN, GAINING_STAKE),
        followUp: endsSettled("gain"),
    },
    ranked_end_unsettled: {
        ...checkpoint("final_round_seat_1", "game end", "Ranked: rank not settled yet"),
        atTable: atRankedTable("1k", BOTS_BELOW_1_DAN, FIRST_DAN_STAKE),
        followUp: endsUnsettled,
    },
    ranked_end_up: {
        ...checkpoint("final_round_seat_1", "game end", "Ranked: up to 1 dan"),
        atTable: atRankedTable("1k", BOTS_BELOW_1_DAN, FIRST_DAN_STAKE),
        followUp: endsSettled("rise"),
    },
    ranked_start: {
        ...checkpoint("call_prompt_seat_1", "dealt", "Ranked: start"),
        atTable: atRankedTable("1d", BOTS_AT_1_DAN, RISING_STAKE),
    },
    ranked_start_guest: {
        ...checkpoint("call_prompt_seat_1", "dealt", "Ranked: start as a guest"),
        atTable: atRankedTable("2k", BOTS_BELOW_1_DAN, GUEST_STAKE),
    },
    ranked_start_last_drops: {
        ...checkpoint("call_prompt_seat_1", "dealt", "Ranked: start, last drops a dan"),
        atTable: atRankedTable("4d", BOTS_AT_4_DAN, LAST_DROPS_STAKE),
    },
    reconnect_owed: checkpoint("double_ron_seat_1", "reconnected", "Reconnect owed"),
    red_five_pon_offer: checkpoint(
        "red_five_pon_seat_1",
        "prompt",
        "Pon with and without red five",
    ),
    replaced: checkpoint("reconnect_seat_1", "replaced", "Opened elsewhere"),
    riichi_kan: checkpoint("riichi_kan_seat_1", "kan offer", "In riichi: kan offered"),
    riichi_pick: {
        ...checkpoint("own_turn_seat_1", "rinshan", "Riichi pick"),
        pickRiichi: true,
    },
    riichi_turn: checkpoint("own_turn_seat_1", "tsumo draw", "In riichi"),
    ron_call: checkpoint("ron_call_seat_1", "prompt", "Ron with calls"),
    ron_prompt: checkpoint("reconnect_seat_1", "ron prompt", "Ron prompt"),
    round_end: checkpoint("own_turn_seat_1", "round end", "Round end"),
    sanma_nuki_offer: checkpoint("nuki_turn_seat_0", "replacement draw", "Sanma: kita offered"),
    sanma_ron_prompt: checkpoint("nuki_robbed_seat_2", "ron prompt", "Sanma: ron on a North"),
    sanma_round_end: checkpoint("nuki_robbed_seat_2", "round end", "Sanma: round end"),
    seat_back: checkpoint("seat_left_seat_3", "reconnected", "Own seat back"),
    switches_furiten: {
        ...checkpoint("own_turn_seat_1", "furiten", "Switches on, furiten, no hints"),
        followUp: allSwitchesOn,
        withoutHints: true,
    },
    tenhou_offer: checkpoint("first_turn_win_seat_1", "tenhou draw", "Tenhou offered"),
    tenhou_result: checkpoint("first_turn_win_seat_1", "round end", "Tenhou"),
    turn_in_bank: {
        ...checkpoint("own_turn_seat_1", "rinshan", "Turn in bank"),
        followUp: after(6),
    },
    waiting: checkpoint("chankan_robbed_seat_3", "confirmed", "Waiting"),
};

export function parsedTranscript(transcriptName: TranscriptName): SeatTranscript {
    const [error, transcript] = parseSeatTranscript(TRANSCRIPTS[transcriptName]);
    if (error) {
        throw new Error(`${transcriptName}: ${error.message}`);
    }
    return transcript;
}
