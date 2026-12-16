import {
    DesyncError,
    MAX_REPLAY_BYTES,
    type ReplayFileLine,
    type ReplayFileLines,
    type ReplayLineError,
    type ReplayRecordFailure,
    type ReplayRefusal,
    decodeRecordsFrom,
    readReplayFile,
    recordFailureError,
} from "@/entities/table";
import { assertNever } from "@/shared/lib";
import { type ReplayOrigin } from "@/shared/protocol";

import { startReplayClient, traceReplayClient } from "./replay-dispatch";
import { type ClientTimeline, type TimelineEntry } from "./timeline";
import { type ReplayClient } from "./types";

/** The logical time of every replay line: a replay records no times, and its client waits on no deadline. */
const REPLAY_TIME = 0;

/**
 * A replay read into a timeline, up to its first line that could not be shown (`damage`: unreadable, or impossible
 * on the table it reaches), since every later state would build on a table that missed it; or refused by its version
 * line.
 */
export type ReplayTimelineRead =
    | {
          readonly ok: true;
          readonly timeline: ClientTimeline<ReplayClient>;
          readonly damage: ReplayLineError | null;
      }
    | { readonly ok: false; readonly refusal: ReplayRefusal };

interface LineSteps {
    readonly entries: readonly TimelineEntry<ReplayClient>[];
    readonly damage: string | null;
}

/**
 * The timeline entries one line makes, or why it cannot be shown: it does not parse, or the table refuses it (a
 * `DesyncError`). Any other error is the client's own and propagates to the view's failure screen.
 */
function stepLine(state: ReplayClient, line: ReplayFileLine, origin: ReplayOrigin): LineSteps {
    const event = { at: REPLAY_TIME, kind: "replay_line", raw: line.raw } as const;
    try {
        const step = traceReplayClient(state, event, origin);
        const refused = step.effects.find((effect) => effect.type === "report_protocol_failure");
        if (refused !== undefined) {
            return { damage: refused.detail, entries: [] };
        }
        return {
            damage: null,
            entries: [{ effects: step.effects, event, parsed: step.parsed, state: step.state }],
        };
    } catch (error: unknown) {
        if (!(error instanceof DesyncError)) {
            throw error;
        }
        return { damage: `Cannot be played: ${error.message}`, entries: [] };
    }
}

interface SteppedLines {
    readonly entries: readonly TimelineEntry<ReplayClient>[];
    readonly damage: ReplayLineError | null;
}

/** The entries of every line in order from `start`, up to the first that cannot be shown, which is the damage. */
function stepLines(
    start: ReplayClient,
    lines: readonly ReplayFileLine[],
    origin: ReplayOrigin,
): SteppedLines {
    const entries: TimelineEntry<ReplayClient>[] = [];
    let state = start;
    for (const line of lines) {
        const stepped = stepLine(state, line, origin);
        if (stepped.damage !== null) {
            return { damage: { detail: stepped.damage, lineNumber: line.lineNumber }, entries };
        }
        entries.push(...stepped.entries);
        state = entries.at(-1)?.state ?? state;
    }
    return { damage: null, entries };
}

/**
 * A replay's records read from their start, kept to read on as more of the same records arrive (an observe stream's):
 * the read, the bytes it covers and the records it decoded (the version record included), and where the decoding
 * stopped: at the end of the bytes, at a record cut short, which more bytes may complete, or at a record it cannot read
 * (an invalid one, or a version record it refuses), after which it reads nothing.
 */
export interface ReplayTimelineProgress {
    readonly read: ReplayTimelineRead;
    readonly length: number;
    readonly records: number;
    readonly stop: "end" | "cut_short" | "unreadable";
}

type TimelineRead = Extract<ReplayTimelineRead, { readonly ok: true }>;

function decodingStop(failure: ReplayRecordFailure | null): ReplayTimelineProgress["stop"] {
    if (failure === null) {
        return "end";
    }
    return failure.kind === "incomplete_record" ? "cut_short" : "unreadable";
}

function refusalStop(refusal: ReplayRefusal): ReplayTimelineProgress["stop"] {
    if (refusal.kind === "empty") {
        return "end";
    }
    return refusal.kind === "incomplete_record" ? "cut_short" : "unreadable";
}

/** The timeline stepped on from `timeline`'s last state over `decoded`'s lines, up to the first that cannot be shown. */
function steppedOn(
    timeline: ClientTimeline<ReplayClient>,
    decoded: ReplayFileLines,
    origin: ReplayOrigin,
): TimelineRead {
    const last = timeline.entries.at(-1)?.state ?? timeline.start;
    const stepped = stepLines(last, decoded.lines, origin);
    const unreadable = decoded.failure === null ? null : recordFailureError(decoded.failure);
    return {
        damage: stepped.damage ?? unreadable,
        ok: true,
        timeline: { entries: [...timeline.entries, ...stepped.entries], start: timeline.start },
    };
}

function readWhole(content: Uint8Array, origin: ReplayOrigin): ReplayTimelineProgress {
    const file = readReplayFile(content);
    if (!file.ok) {
        return { length: content.length, read: file, records: 0, stop: refusalStop(file.refusal) };
    }
    return {
        length: content.length,
        read: steppedOn({ entries: [], start: startReplayClient(REPLAY_TIME) }, file, origin),
        records: file.lines.length + 1,
        stop: decodingStop(file.failure),
    };
}

/**
 * The records after the bytes `previous` read, which it decoded whole: decoded to count them, and stepped on from its
 * timeline's last state unless a line before them could not be shown, whose damage stands.
 */
function readTail(
    previous: ReplayTimelineProgress,
    read: TimelineRead,
    { content, origin }: { readonly content: Uint8Array; readonly origin: ReplayOrigin },
): ReplayTimelineProgress {
    const decoded = decodeRecordsFrom(content.subarray(previous.length), previous.records + 1);
    return {
        length: content.length,
        read: read.damage === null ? steppedOn(read.timeline, decoded, origin) : read,
        records: previous.records + decoded.lines.length,
        stop: decodingStop(decoded.failure),
    };
}

/**
 * Read on from `previous`, the read of the first bytes of `content`, to what `readReplayTimeline` reads of `content`
 * whole: where it decoded every byte into whole records, only the bytes after it are decoded and stepped; one stopped
 * at a record it cannot read stays as it was; any other (none yet, refused, cut short, or past the size limit) reads
 * `content` whole.
 */
export function readReplayTimelineOn(
    previous: ReplayTimelineProgress | null,
    content: Uint8Array,
    origin: ReplayOrigin,
): ReplayTimelineProgress {
    if (previous === null || !previous.read.ok || content.length > MAX_REPLAY_BYTES) {
        return readWhole(content, origin);
    }
    switch (previous.stop) {
        case "end": {
            return readTail(previous, previous.read, { content, origin });
        }
        case "unreadable": {
            return { ...previous, length: content.length };
        }
        case "cut_short": {
            return readWhole(content, origin);
        }
        default: {
            return assertNever(previous.stop);
        }
    }
}

/**
 * Read a replay file into the dispatcher's timeline: each event line is a replay line event, parsed by the
 * dispatcher, of a client with no session and no viewer, so every hand the file records is known. A line the
 * dispatcher takes in parts makes an entry per part. Reading stops at the first line that is not a MessagePack map, does
 * not parse, or is impossible on the table so far. The records' origin decides whether the game start must carry its seed.
 */
export function readReplayTimeline(content: Uint8Array, origin: ReplayOrigin): ReplayTimelineRead {
    return readWhole(content, origin).read;
}
