import { encode } from "@msgpack/msgpack";
import { assert, describe, expect, expectTypeOf, test } from "vitest";

import { encodeReplayLines, encodeReplayRecords, joinBytes } from "#tests/fixtures/replay-records";
import { readReplayFile } from "@/entities/table";
import {
    EVENT_TYPE,
    REPLAY_VERSION,
    REPLAY_WIRE_KEYS,
    WIRE_KEY,
    parseReplayLine,
} from "@/shared/protocol";

// eslint-disable-next-line import/no-relative-parent-imports -- Shared backend golden pins the cross-language wire contract.
import golden from "../../../../../../backend/game/internal/wire/testdata/replay-format-golden.json";

const VERSION_LINE = JSON.stringify({ [WIRE_KEY.REPLAY_VERSION]: REPLAY_VERSION });
const drawLine = JSON.stringify({
    [WIRE_KEY.PACKED_MOVE]: 136,
    [WIRE_KEY.EVENT_TYPE]: 1,
    [WIRE_KEY.TILES_REMAINING]: 69,
});

describe("readReplayFile - version", () => {
    test("refuses a replay of another version", () => {
        const read = readReplayFile(
            encodeReplayLines(
                `${JSON.stringify({ [WIRE_KEY.REPLAY_VERSION]: "0.2" })}\n${drawLine}`,
            ),
        );
        expect(read).toEqual({
            ok: false,
            refusal: { kind: "unsupported_version", version: '"0.2"' },
        });
    });

    test("refuses a replay that does not start with a version record", () => {
        const read = readReplayFile(encodeReplayLines(`${drawLine}\n${drawLine}`));
        expect(read).toEqual({ ok: false, refusal: { kind: "no_version_record" } });
    });

    test("refuses an empty replay", () => {
        expect(readReplayFile(new Uint8Array())).toEqual({
            ok: false,
            refusal: { kind: "empty" },
        });
    });

    test("refuses a replay whose version record does not decode, by its record number and cause", () => {
        const truncated = encodeReplayRecords([
            { [WIRE_KEY.REPLAY_VERSION]: REPLAY_VERSION },
        ]).slice(0, -1);
        expect(readReplayFile(truncated)).toEqual({
            ok: false,
            refusal: { kind: "incomplete_record", record: 1 },
        });
        const read = readReplayFile(new Uint8Array([129, 161, 49, 1]));
        assert(!read.ok && read.refusal.kind === "invalid_record");
        expect(read.refusal.record).toBe(1);
        expect(read.refusal.cause).toEqual(new Error("Unknown replay metadata key: 1"));
    });
});

describe("readReplayFile - records", () => {
    test("keeps the readable prefix and reports the first incomplete record", () => {
        const complete = encodeReplayLines([VERSION_LINE, drawLine].join("\n"));
        const partial = encodeReplayRecords([
            { [WIRE_KEY.PACKED_MOVE]: 5, [WIRE_KEY.EVENT_TYPE]: 1, [WIRE_KEY.TILES_REMAINING]: 68 },
        ]).slice(0, -1);
        const read = readReplayFile(joinBytes([complete, partial]));
        expect(read.ok && read.lines).toEqual([
            {
                lineNumber: 2,
                raw: {
                    [WIRE_KEY.PACKED_MOVE]: 136,
                    [WIRE_KEY.EVENT_TYPE]: 1,
                    [WIRE_KEY.TILES_REMAINING]: 69,
                },
            },
        ]);
        expect(read.ok && read.failure).toEqual({ kind: "incomplete_record", record: 3 });
    });

    test.each([
        ["string metadata", new Uint8Array([129, 161, 49, 1]), "Unknown replay metadata key: 1"],
        [
            "duplicate metadata",
            new Uint8Array([130, WIRE_KEY.EVENT_TYPE, 1, WIRE_KEY.EVENT_TYPE, 2]),
            `Duplicate replay map key: ${WIRE_KEY.EVENT_TYPE}`,
        ],
    ])("rejects %s before exposing the damaged record", (_name, record, detail) => {
        const read = readReplayFile(
            joinBytes([
                encodeReplayRecords([{ [WIRE_KEY.REPLAY_VERSION]: REPLAY_VERSION }]),
                record,
            ]),
        );
        expect(read.ok && read.failure).toEqual({
            cause: new Error(detail),
            kind: "invalid_record",
            record: 2,
        });
    });
});

describe("readReplayFile - shared format contract", () => {
    test("restores the golden records including seed, rules envelope, score seats and ordinary tile arrays, each a line the reader parses", () => {
        const content = Uint8Array.from(golden.hex.match(/../g) ?? [], (byte) =>
            Number.parseInt(byte, 16),
        );
        const read = readReplayFile(content);
        assert(read.ok);
        expectTypeOf(read.lines[0].raw).toEqualTypeOf<Readonly<Record<string, unknown>>>();
        expect(
            Object.fromEntries(
                Object.entries(WIRE_KEY).filter(([, id]) => REPLAY_WIRE_KEYS.has(id)),
            ),
        ).toEqual(golden.named_keys);
        expect(read.failure).toBeNull();
        expect(read.lines.map((line) => line.raw)).toEqual(golden.records.slice(1));
        expect(read.lines.map((line) => parseReplayLine(line.raw, "archive")[0])).toEqual(
            read.lines.map(() => null),
        );
    });

    test("refuses an archive's game start without its seed, which the observe stream may omit", () => {
        const content = Uint8Array.from(golden.hex.match(/../g) ?? [], (byte) =>
            Number.parseInt(byte, 16),
        );
        const read = readReplayFile(content);
        assert(read.ok);
        const start = read.lines.find(
            ({ raw }) => raw[WIRE_KEY.EVENT_TYPE] === EVENT_TYPE.GAME_STARTED,
        );
        assert(start !== undefined);
        const seedless = Object.fromEntries(
            Object.entries(start.raw).filter(([key]) => Number(key) !== WIRE_KEY.SEED),
        );

        const [archiveError] = parseReplayLine(seedless, "archive");
        expect(archiveError?.message).toMatch(/EVENT_TYPE=8/);
        expect(parseReplayLine(seedless, "observe")).toEqual(parseReplayLine(start.raw, "archive"));
    });

    test("refuses a stored deal that holds its wall and hash but no salt", () => {
        const deal = golden.records.find(
            (record) => record[WIRE_KEY.EVENT_TYPE] === EVENT_TYPE.ROUND_STARTED,
        );
        const unsalted = {
            ...deal,
            [WIRE_KEY.WALL]: Array.from({ length: 136 }, (_unused, id) => id),
            [WIRE_KEY.WALL_HASH]: "0".repeat(64),
        };

        const whole = { ...unsalted, [WIRE_KEY.WALL_SALT]: "0".repeat(32) };
        expect(parseReplayLine(whole, "archive")[0]).toBeNull();
        const [error] = parseReplayLine(unsalted, "archive");
        expect(error?.message).toMatch(/wall, salt and hash/);
    });

    test.each([new Uint8Array(95), "00".repeat(96)])(
        "refuses malformed seed representation",
        (seed) => {
            const record = new Uint8Array([129, 54, ...encode(seed)]);
            const read = readReplayFile(
                joinBytes([
                    encodeReplayRecords([{ [WIRE_KEY.REPLAY_VERSION]: REPLAY_VERSION }]),
                    record,
                ]),
            );
            assert(read.ok);
            expect(read.lines).toEqual([]);
            expect(read.failure).toEqual({
                cause: new Error("Replay seed must contain exactly 96 binary bytes"),
                kind: "invalid_record",
                record: 2,
            });
        },
    );
});
