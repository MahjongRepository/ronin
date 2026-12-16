import { assert, describe, expect, test } from "vitest";

import { encodeReplayRecords, joinBytes } from "#tests/fixtures/replay-records";
import { engineReplayBytes } from "#tests/fixtures/replays";
import { type ReplayTimelineProgress, readReplayTimelineOn } from "@/entities/client";
import { type ReplayRead, readReplay, replayOfTimeline } from "@/entities/replay";
import { readReplayFile } from "@/entities/table";
import { EVENT_TYPE, REPLAY_VERSION, WIRE_KEY } from "@/shared/protocol";

const VERSION_RECORD = encodeReplayRecords([{ [WIRE_KEY.REPLAY_VERSION]: REPLAY_VERSION }]);

const INVALID_RECORD = new Uint8Array([129, 161, 49, 1]);

const RIICHI = readReplayFile(engineReplayBytes("riichi"));
assert(RIICHI.ok);

const RECORDS = RIICHI.lines.map(({ raw }) => encodeReplayRecords([raw]));
const FIRST_DISCARD = RIICHI.lines.findIndex(
    ({ raw }) => raw[WIRE_KEY.EVENT_TYPE] === EVENT_TYPE.DISCARD,
);
const KEPT = 10;

interface PartReads {
    readonly readOn: readonly ReplayRead[];
    readonly whole: readonly ReplayRead[];
}

/** The replay after each part arrives, read on from the read before it and read whole from the bytes so far. */
function readInParts(parts: readonly Uint8Array[]): PartReads {
    const start: {
        readonly progress: ReplayTimelineProgress | null;
        readonly content: Uint8Array;
    } & PartReads = { content: new Uint8Array(), progress: null, readOn: [], whole: [] };
    const { readOn, whole } = parts.reduce((reads, part) => {
        const content = joinBytes([reads.content, part]);
        const progress = readReplayTimelineOn(reads.progress, content, "archive");
        return {
            content,
            progress,
            readOn: [...reads.readOn, replayOfTimeline(progress.read)],
            whole: [...reads.whole, readReplay(content, "archive")],
        };
    }, start);
    return { readOn, whole };
}

function damageLine(read: ReplayRead | undefined): number | null {
    assert(read?.ok);
    return read.replay.damage?.lineNumber ?? null;
}

function lastStateIndex(read: ReplayRead): number | null {
    return read.ok ? (read.replay.navigation.stops.at(-1)?.stateIndex ?? null) : null;
}

describe("readReplayTimelineOn", () => {
    test("reads a stream on record by record to what a whole read of the same bytes gives, its last stop growing as a move's bookkeeping arrives", () => {
        const { readOn, whole } = readInParts([VERSION_RECORD, ...RECORDS]);
        const grown = whole.some((read, index) => {
            const before = whole[index - 1];
            return (
                index > 0 &&
                read.ok &&
                before.ok &&
                read.replay.navigation.stops.length === before.replay.navigation.stops.length &&
                (lastStateIndex(read) ?? 0) > (lastStateIndex(before) ?? 0)
            );
        });

        expect(grown).toBe(true);
        expect(readOn).toEqual(whole);
    });

    test.each([
        [
            "a record cut short, then completed",
            [
                RECORDS[KEPT].slice(0, 3),
                joinBytes([RECORDS[KEPT].slice(3), ...RECORDS.slice(KEPT + 1)]),
            ],
            [null, KEPT + 2, null],
        ],
        [
            "an invalid record, then whole ones",
            [INVALID_RECORD, joinBytes(RECORDS.slice(KEPT))],
            [null, KEPT + 2, KEPT + 2],
        ],
        [
            "a discard the table refuses, then playable records",
            [RECORDS[FIRST_DISCARD], joinBytes(RECORDS.slice(KEPT))],
            [null, KEPT + 2, KEPT + 2],
        ],
    ])("reads on past %s to what a whole read gives", (_name, tail, damage) => {
        const { readOn, whole } = readInParts([
            joinBytes([VERSION_RECORD, ...RECORDS.slice(0, KEPT)]),
            ...tail,
        ]);

        expect(whole.map(damageLine)).toEqual(damage);
        expect(readOn).toEqual(whole);
    });
});
