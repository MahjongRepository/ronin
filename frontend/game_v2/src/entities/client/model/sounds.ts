import { type CharacterName, DEFAULT_CHARACTER, characterName } from "@ronin/shared/characters";
import { type SoundSetting } from "@ronin/shared/sound-setting";

import {
    type Call,
    type CalloutKind,
    type PlayerState,
    type TableState,
    isWinCall,
} from "@/entities/table";
import { type LocalStore } from "@/shared/lib";

import { decisionCountdown } from "./countdown";
import { decisionOf } from "./pending";
import { unseenWait } from "./play-switches";
import { type LiveClient, type Offer } from "./types";

/** What a character's voice says: each call but kyuushu, which stays silent, and the yakuman announcement. */
export const VOICE_KINDS = [
    "chi",
    "pon",
    "kan",
    "kita",
    "riichi",
    "ron",
    "tsumo",
    "yakuman",
] as const;

export type VoiceKind = (typeof VOICE_KINDS)[number];

/** One character's voice saying one kind. */
export type VoiceCue = `${CharacterName}.${VoiceKind}`;

/** A move's sound, a call's voice, a new decision's chime, or a countdown's beep. */
export type SoundCue = VoiceCue | "discard" | "draw" | "beep" | "decision";

const DECISION_SOUND_OFFERS = new Set<Offer["kind"]>([
    "chi",
    "pon",
    "kan",
    "nuki",
    "riichi",
    "ron",
    "tsumo",
]);

const CALL_VOICE_KINDS: Readonly<Record<CalloutKind, VoiceKind | null>> = {
    chi: "chi",
    kan: "kan",
    kyuushu: null,
    nuki: "kita",
    pon: "pon",
    riichi: "riichi",
    ron: "ron",
    tsumo: "tsumo",
};

/** The seconds of a decision's countdown that beep, each once; a decision no longer than them stays quiet. */
const BEEP_SECONDS = 5;

const TURBO_TURN_SECONDS = 2;

function laidTileCount(table: TableState): number {
    return table.players.reduce(
        (count, player) => count + player.discards.length + player.norths.length,
        0,
    );
}

function holdsDraw(player: PlayerState | undefined): boolean {
    return player !== undefined && (player.drawnTileId !== null || player.drawnConcealed);
}

function opensRound(table: TableState): boolean {
    return table.players.every(
        (player) =>
            player.discards.length === 0 && player.melds.length === 0 && player.norths.length === 0,
    );
}

/**
 * Whether a move draws one tile after the round's opening one: the wall gives up exactly one and a seat newly holds a
 * draw, so a deal, the dealer's opening draw that comes with it, a re-sent draw and a win's revealed hand stay quiet.
 */
function drawsOneTile(before: TableState, after: TableState): boolean {
    return (
        !opensRound(before) &&
        after.tilesRemaining === before.tilesRemaining - 1 &&
        after.players.some(
            (player, index) => holdsDraw(player) && !holdsDraw(before.players[index]),
        )
    );
}

function characterAt(table: TableState, seat: number): CharacterName {
    return characterName(
        table.players.find((player) => player.seat === seat)?.character ?? DEFAULT_CHARACTER,
    );
}

/** The yakuman voice of the first winner the round's result pays at a yakuman limit, if any. */
function yakumanCues(table: TableState): readonly SoundCue[] {
    const winner = table.roundEndResult?.winners.find(
        (candidate) => candidate.handResult.yakumanCount !== null,
    );
    return winner === undefined ? [] : [`${characterAt(table, winner.seat)}.yakuman`];
}

function callVoice(call: Call, table: TableState): readonly VoiceCue[] {
    const voice = CALL_VOICE_KINDS[call.kind];
    return voice === null ? [] : [`${characterAt(table, call.seat)}.${voice}`];
}

/**
 * Each call in its caller's character's voice, each distinct voice once however many seats call it, and a win's
 * yakuman announcement once, in the voice of the first winner scoring a yakuman.
 */
function callCues(calls: readonly Call[], table: TableState): readonly SoundCue[] {
    const voices = [...new Set(calls.flatMap((call) => callVoice(call, table)))];
    const wins = calls.some(isWinCall);
    return wins ? [...voices, ...yakumanCues(table)] : voices;
}

export function moveSoundCues(
    before: TableState,
    after: TableState,
    calls: readonly Call[],
): readonly SoundCue[] {
    const clacks: readonly SoundCue[] =
        laidTileCount(after) === laidTileCount(before) + 1 ? ["discard"] : [];
    const draws: readonly SoundCue[] = drawsOneTile(before, after) ? ["draw"] : [];
    return [...clacks, ...draws, ...callCues(calls, after)];
}

/** The whole seconds the viewer's open decision reads, while it runs and lasts longer than the beeping seconds. */
function beepingSeconds(
    state: LiveClient,
): { readonly waitId: number; readonly seconds: number } | null {
    const decision = decisionOf(state);
    const countdown = decisionCountdown(state);
    if (decision?.deadline == null || countdown?.kind !== "running") {
        return null;
    }
    const lasts = decision.deadline - decision.openedAt > BEEP_SECONDS * 1000;
    return lasts ? { seconds: countdown.secondsLeft, waitId: decision.waitId } : null;
}

function isTurbo({ timer }: LiveClient): boolean {
    return timer !== null && timer.baseTurnSeconds <= TURBO_TURN_SECONDS;
}

function entersTimeBank(before: LiveClient, after: LiveClient): boolean {
    const was = decisionCountdown(before);
    const now = decisionCountdown(after);
    return (
        was?.kind === "running" &&
        was.clock?.inBank === false &&
        now?.kind === "running" &&
        now.clock?.inBank === true &&
        decisionOf(before)?.waitId === decisionOf(after)?.waitId
    );
}

/** A beep when the open decision enters its bank or shows a new second of its last few, never twice at once. */
function beepCues(before: LiveClient, after: LiveClient): readonly SoundCue[] {
    if (isTurbo(after)) {
        return [];
    }
    if (entersTimeBank(before, after)) {
        return ["beep"];
    }
    const now = beepingSeconds(after);
    if (now === null || now.seconds > BEEP_SECONDS) {
        return [];
    }
    const was = beepingSeconds(before);
    const sameSecond = was !== null && was.waitId === now.waitId && was.seconds === now.seconds;
    return sameSecond ? [] : ["beep"];
}

function decisionCues(before: LiveClient, after: LiveClient): readonly SoundCue[] {
    const decision = decisionOf(after);
    if (
        after.automaticAnswer !== null ||
        decision?.status.kind !== "open" ||
        !unseenWait(decision.waitId, before.highestOpenedWaitId)
    ) {
        return [];
    }
    return decision.offers.some((offer) => DECISION_SOUND_OFFERS.has(offer.kind))
        ? ["decision"]
        : [];
}

/** Whether a step resets the board's motion (a reconnect's snapshot, a loss of step): its picture is replaced whole. */
function resetsBoard(before: LiveClient, after: LiveClient): boolean {
    return before.boardMotion !== after.boardMotion && after.boardMotion.mode === "reset";
}

/**
 * The sounds one step of the live client makes, from the state it found (`before`) to the one it left (`after`):
 * a discard's click, the voice of each call the board starts showing in its caller's character's voice (a riichi's
 * with its discard's click) with a yakuman win's voice once, in the first yakuman winner's character's voice, a new
 * call, riichi or win decision's chime, and a beep at the bank's start and each last second.
 */
export function soundCues(before: LiveClient, after: LiveClient): readonly SoundCue[] {
    const calls = after.calls !== before.calls ? (after.calls?.calls ?? []) : [];
    const move = resetsBoard(before, after)
        ? callCues(calls, after.table)
        : moveSoundCues(before.table, after.table, calls);
    return [...move, ...decisionCues(before, after), ...beepCues(before, after)];
}

/** Which sounds still to sound a step of the live client leaves stale. */
export interface StaleSounds {
    /** Every one: the board reset, so the moves they follow are no longer what it shows. */
    readonly all: boolean;
    /** A decision's chime: the decision it announced no longer stands open, or another took its place. */
    readonly decisionChime: boolean;
}

/** Which sounds still to sound the step from `before` to `after` leaves stale, so the page drops them unplayed. */
export function staleSounds(before: LiveClient, after: LiveClient): StaleSounds {
    const decision = decisionOf(after);
    return {
        all: resetsBoard(before, after),
        decisionChime:
            decision?.status.kind !== "open" || decision.waitId !== decisionOf(before)?.waitId,
    };
}

/** The game's sounds as a page plays them: the setting this browser keeps for them, and their player. */
export interface GameSound {
    readonly setting: LocalStore<SoundSetting>;
    readonly play: (cue: SoundCue) => void;
}
