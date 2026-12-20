import { type ReplayTimelineProgress, readReplayTimelineOn } from "@/entities/client";
import {
    type ReplayRead,
    type ReplayUnshowable,
    replayOfTimeline,
} from "@/entities/replay/model/read-replay";
import {
    type ObserveCountdown,
    type ObserveEvent,
    type ObserveOpening,
    type ObserveStream,
    type ReplayPageEffect,
} from "@/entities/replay/model/replay-page-screen";
import { type ReplayLineError, STICKER_MS, type SeatSticker } from "@/entities/table";
import { type ObserveAnswer } from "@/shared/protocol";

export const HTTP_NOT_FOUND = 404;

/** How long after each observe answer, or a failed request, the page asks the stream again. */
export const OBSERVE_POLL_MS = 2000;

/** How far behind the table's pace an observed game plays: one poll and its jitter, so a stop is due once it arrived. */
export const OBSERVE_PACE_BUFFER_MS = 2500;

const SECOND_MS = 1000;

export function earliest(dues: readonly (number | null)[]): number | null {
    const set = dues.filter((due) => due !== null);
    return set.length === 0 ? null : Math.min(...set);
}

/** When the stream's stickers next change: the next one due to show, or the end of one shown; null with none. */
export function stickersChangeAt({ pendingStickers, shownStickers }: ObserveStream): number | null {
    return earliest([
        ...pendingStickers.map((sticker) => sticker.at),
        ...shownStickers.map((sticker) => sticker.at + STICKER_MS),
    ]);
}

/**
 * The stream's stickers at logical time `at`: those due shown, each replacing its seat's and drawn as late as `at` is
 * past its due time, and those whose time is past gone; the same stream when none changes.
 */
export function stickersAt(stream: ObserveStream, at: number): ObserveStream {
    const { pendingStickers, shownStickers } = stream;
    const due = pendingStickers
        .filter((sticker) => sticker.at <= at)
        .map(({ at: dueAt, character, seat, sticker }) => ({
            at: dueAt,
            character,
            lateMs: at - dueAt,
            seat,
            sticker,
        }));
    const shown = due
        .reduce<readonly SeatSticker[]>(
            (kept, sticker) => [...kept.filter((other) => other.seat !== sticker.seat), sticker],
            shownStickers,
        )
        .filter((sticker) => at < sticker.at + STICKER_MS);
    if (due.length === 0 && shown.length === shownStickers.length) {
        return stream;
    }
    return {
        ...stream,
        pendingStickers: pendingStickers.filter((sticker) => sticker.at > at),
        shownStickers: shown,
    };
}

/** The observe stream's next request asked once its time has come, nothing in flight until it is answered. */
export function polled(
    stream: ObserveStream,
    at: number,
): { readonly stream: ObserveStream; readonly effects: readonly ReplayPageEffect[] } {
    if (stream.pollAt === null || stream.pollAt > at) {
        return { effects: [], stream };
    }
    return {
        effects: [{ from: stream.next, kind: "fetch_observe" }],
        stream: { ...stream, pollAt: null },
    };
}

export const STREAM_START: ObserveStream = {
    content: new Uint8Array(),
    cut: null,
    delayMs: 0,
    dueAts: [],
    ended: false,
    gone: false,
    next: 0,
    paceOffset: null,
    pendingStickers: [],
    pollAt: null,
    progress: null,
    shownStickers: [],
};

function appendBytes(head: Uint8Array, tail: Uint8Array): Uint8Array {
    const joined = new Uint8Array(head.length + tail.length);
    joined.set(head);
    joined.set(tail, head.length);
    return joined;
}

/**
 * Where an answer's records do not match its stamps, one per record after the version record, so a record would play
 * with no due time: the record the answer starts at, as damage cutting the game there; null where every record decoded
 * has its stamp and, decoded to the end, every stamp its record.
 */
function stampsMismatch(
    progress: ReplayTimelineProgress,
    stamps: number,
    answerFirstRecord: number,
): ReplayLineError | null {
    const records = Math.max(0, progress.records - 1);
    const matches = progress.stop === "end" ? records === stamps : records <= stamps;
    return matches
        ? null
        : {
              detail: `The observe stream sent ${stamps} stamps for ${records} records`,
              lineNumber: answerFirstRecord,
          };
}

/** The stream refusing an answer whose stamps do not match its records: done, cut where that answer starts. */
function cutStream(stream: ObserveStream, cut: ReplayLineError): ObserveStream {
    return { ...stream, cut, ended: true, pollAt: null };
}

/**
 * The stream after an answer received at `at`: its records appended with their due times and read on, its stickers with
 * theirs and shown or gone at `at`, the pace fixed by the first answer, its cursor moved on, the next request due unless
 * it ended; or, where the answer's stamps do not match its records, cut before them.
 */
export function answeredStream(
    stream: ObserveStream,
    answer: ObserveAnswer,
    at: number,
): ObserveStream {
    const content =
        answer.records.length === 0 ? stream.content : appendBytes(stream.content, answer.records);
    const progress =
        content === stream.content && stream.progress !== null
            ? stream.progress
            : readReplayTimelineOn(stream.progress, content, "observe");
    const paceOffset = stream.paceOffset ?? at - answer.cutoffMs + OBSERVE_PACE_BUFFER_MS;
    const dueAts =
        answer.stamps.length === 0
            ? stream.dueAts
            : [...stream.dueAts, ...answer.stamps.map((stamp) => stamp + paceOffset)];
    const cut = stampsMismatch(
        progress,
        dueAts.length,
        Math.max(stream.progress?.records ?? 0, 1) + 1,
    );
    if (cut !== null) {
        return cutStream(stream, cut);
    }
    const received = answer.stickers.map(({ character, seat, stampMs, sticker }) => ({
        at: stampMs + paceOffset,
        character,
        lateMs: 0,
        seat,
        sticker,
    }));
    return stickersAt(
        {
            content,
            cut: null,
            delayMs: answer.delayMs,
            dueAts,
            ended: answer.ended,
            gone: false,
            next: answer.next,
            paceOffset,
            pendingStickers: [...stream.pendingStickers, ...received],
            pollAt: answer.ended ? null : at + OBSERVE_POLL_MS,
            progress,
            shownStickers: stream.shownStickers,
        },
        at,
    );
}

/** The stream's records read for the page, cut where it refused an answer. */
export function streamReplay({ cut, progress }: ObserveStream): ReplayRead {
    const read: ReplayRead =
        progress === null
            ? { ok: false, unshowable: { kind: "empty" } }
            : replayOfTimeline(progress.read);
    if (cut === null) {
        return read;
    }
    if (read.ok) {
        return { ok: true, replay: { ...read.replay, damage: read.replay.damage ?? cut } };
    }
    return awaitsPlayable(read.unshowable)
        ? { ok: false, unshowable: { damage: cut, kind: "no_deal" } }
        : read;
}

/** The stream after a request that failed: what it holds kept, asked again after the poll's wait, or gone on a 404. */
export function failedStream(
    stream: ObserveStream,
    status: number | null,
    at: number,
): ObserveStream {
    return status === HTTP_NOT_FOUND
        ? { ...stream, gone: true, pollAt: null }
        : { ...stream, pollAt: at + OBSERVE_POLL_MS };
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

/** An observe request's outcome: its answer with where the game opens, or the status it failed with, null offline. */
export type ObserveOutcome =
    | { readonly ok: true; readonly answer: ObserveAnswer; readonly opening: ObserveOpening }
    | { readonly ok: false; readonly status: number | null };

export function outcomeOf(event: ObserveEvent): ObserveOutcome {
    if (event.kind === "observe_unreachable") {
        return { ok: false, status: null };
    }
    const { fetched, opening } = event;
    return fetched.ok ? { answer: fetched.answer, ok: true, opening } : fetched;
}
