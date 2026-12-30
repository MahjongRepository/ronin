import { type ReplayTimelineProgress, readReplayTimelineOn } from "@/entities/client";
import {
    type ReplayRead,
    type ReplayUnshowable,
    replayOfTimeline,
} from "@/entities/replay/model/read-replay";
import {
    type ObserveCountdown,
    type ObserveStream,
    type ReplayPageEffect,
} from "@/entities/replay/model/replay-page-screen";
import { STICKER_MS, type SeatSticker } from "@/entities/table";
import { type ObserveAnswer } from "@/shared/protocol";

/** How long after it lost the stream the page opens it again. */
export const OBSERVE_REOPEN_MS = 2000;

/** The silence after which the page takes the stream for lost: the server sends something every 15 seconds. */
export const OBSERVE_SILENCE_MS = 40_000;

const SECOND_MS = 1000;

export function earliest(dues: readonly (number | null)[]): number | null {
    const set = dues.filter((due) => due !== null);
    return set.length === 0 ? null : Math.min(...set);
}

/** When the next of the stream's stickers goes; null with none shown. */
export function stickersChangeAt({ shownStickers }: ObserveStream): number | null {
    return earliest(shownStickers.map((sticker) => sticker.at + STICKER_MS));
}

/** The stream without the stickers whose time is past at `at`; the same stream when none is. */
export function stickersAt(stream: ObserveStream, at: number): ObserveStream {
    const shownStickers = stream.shownStickers.filter((sticker) => at < sticker.at + STICKER_MS);
    return shownStickers.length === stream.shownStickers.length
        ? stream
        : { ...stream, shownStickers };
}

/** The stickers shown once `received` arrive at `at`, each replacing its seat's, drawn as late as it is old. */
function withReceived(
    shown: readonly SeatSticker[],
    received: ObserveAnswer["stickers"],
    at: number,
): readonly SeatSticker[] {
    return received
        .filter(({ ageMs }) => ageMs < STICKER_MS)
        .reduce<readonly SeatSticker[]>(
            (kept, { ageMs, character, seat, sticker }) => [
                ...kept.filter((other) => other.seat !== seat),
                { at: at - ageMs, character, lateMs: ageMs, seat, sticker },
            ],
            shown,
        );
}

/** A step that opens the observe stream from where `stream` stands, closing the one open before it. */
interface OpenedStream {
    readonly stream: ObserveStream;
    readonly effects: readonly ReplayPageEffect[];
}

export function openedStream(stream: ObserveStream, at: number): OpenedStream {
    return {
        effects: [{ from: stream.next, kind: "open_observe" }],
        stream: { ...stream, reopenAt: at + OBSERVE_SILENCE_MS },
    };
}

/** The observe stream opened again once its time has come; as it was before. */
export function reopenedStream(stream: ObserveStream, at: number): OpenedStream {
    return stream.reopenAt === null || stream.reopenAt > at
        ? { effects: [], stream }
        : openedStream(stream, at);
}

export const STREAM_START: ObserveStream = {
    content: new Uint8Array(),
    delayMs: 0,
    ended: false,
    gone: false,
    next: 0,
    progress: null,
    reopenAt: null,
    shownStickers: [],
};

function appendBytes(head: Uint8Array, tail: Uint8Array): Uint8Array {
    const joined = new Uint8Array(head.length + tail.length);
    joined.set(head);
    joined.set(tail, head.length);
    return joined;
}

function progressWith(
    { progress }: ObserveStream,
    content: Uint8Array,
    received: number,
): ReplayTimelineProgress {
    return received === 0 && progress !== null
        ? progress
        : readReplayTimelineOn(progress, content, "observe");
}

/**
 * The stream after a message received at `at`: its records appended and read on, its stickers shown unless their time
 * is past, its cursor moved on, and its silence counted from `at` unless it ended.
 */
export function answeredStream(
    stream: ObserveStream,
    answer: ObserveAnswer,
    at: number,
): ObserveStream {
    const received = answer.records.length;
    const content = received === 0 ? stream.content : appendBytes(stream.content, answer.records);
    const current = stickersAt(stream, at);
    return {
        content,
        delayMs: answer.delayMs,
        ended: answer.ended,
        gone: false,
        next: answer.next,
        progress: progressWith(stream, content, received),
        reopenAt: answer.ended ? null : at + OBSERVE_SILENCE_MS,
        shownStickers: withReceived(current.shownStickers, answer.stickers, at),
    };
}

/** The stream's records read for the page. */
export function streamReplay({ progress }: ObserveStream): ReplayRead {
    return progress === null
        ? { ok: false, unshowable: { kind: "empty" } }
        : replayOfTimeline(progress.read);
}

/** The stream once its socket closed: done where it had ended or the game is gone, else opened again after a wait. */
export function lostStream(stream: ObserveStream, gone: boolean, at: number): ObserveStream {
    if (stream.ended) {
        return stream;
    }
    return gone
        ? { ...stream, gone: true, reopenAt: null }
        : { ...stream, reopenAt: at + OBSERVE_REOPEN_MS };
}

/** The time a countdown draws next: its next whole second left, none once it reached zero. */
export function nextRedraw(availableAt: number, at: number): number | null {
    const remaining = availableAt - at;
    return remaining <= 0 ? null : at + (remaining % SECOND_MS || SECOND_MS);
}

export function countdownOf(answer: ObserveAnswer, at: number): ObserveCountdown {
    const availableAt = at + answer.availableInMs;
    return {
        availableAt,
        delayMs: answer.delayMs,
        gameType: answer.gameType,
        handByHand: answer.handByHand,
        mode: answer.mode,
        players: answer.players,
        redrawAt: nextRedraw(availableAt, at),
        remainingMs: answer.availableInMs,
    };
}

/** Whether records too few to play are worth waiting on: none yet, or a game start not followed by a deal yet. */
export function awaitsPlayable(unshowable: ReplayUnshowable): boolean {
    return (
        unshowable.kind === "empty" || (unshowable.kind === "no_deal" && unshowable.damage === null)
    );
}
