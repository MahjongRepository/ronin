import { encode } from "@msgpack/msgpack";
import { CHARACTERS, CHARACTER_IDS } from "@ronin/shared/characters";
import { describe, expect, expectTypeOf, it } from "vitest";

import { joinBytes } from "#tests/fixtures/replay-records";
import {
    FREEZE_CAUSE,
    FREEZE_LINK,
    FREEZE_OUTCOME,
    SESSION_MESSAGE_TYPE,
    WIRE_KEY,
    buildFreezeMessage,
    buildPingMessage,
    buildStickerMessage,
    decodeWireMessage,
    encodeWireMessage,
} from "@/shared/protocol";
import { MAX_WIRE_BYTES } from "@/shared/protocol/wire-codec";

// eslint-disable-next-line import/no-relative-parent-imports -- Shared backend golden pins the cross-language wire contract.
import golden from "../../../../../backend/game/internal/wire/testdata/live-protocol-golden.json";

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
    return Uint8Array.from(hex.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16));
}

function goldenHex(name: string): string {
    return golden.frames.find((frame) => frame.name === name)?.hex ?? "";
}

describe("live protocol codec", () => {
    it("knows every character of the game server's catalogue by its id", () => {
        expect(
            Object.fromEntries(
                CHARACTER_IDS.map((id) => [
                    String(id),
                    { name: CHARACTERS[id].name, stickers: CHARACTERS[id].stickers.length },
                ]),
            ),
        ).toEqual(golden.characters);
    });

    it("uses the Python field IDs and restores all golden messages, nested metadata and score-seat keys", () => {
        expect(WIRE_KEY).toMatchObject(golden.named_keys);
        for (const frame of golden.frames) {
            const decoded = decodeWireMessage(fromHex(frame.hex));
            expect(decoded, frame.name).toEqual(frame.payload);
            expect(decodeWireMessage(encodeWireMessage(frame.payload)), frame.name).toEqual(
                frame.payload,
            );
            expectTypeOf(decoded).toEqualTypeOf<Record<string, unknown>>();
        }
        expect(encodeWireMessage(buildPingMessage(7))).toEqual(fromHex(goldenHex("tagged_ping")));
        const freeze = {
            cause: FREEZE_CAUSE.NETWORK,
            durationMs: 9200.4,
            link: FREEZE_LINK.ONE_WAY,
            outcome: FREEZE_OUTCOME.RECONNECTED,
        };
        expect(encodeWireMessage(buildFreezeMessage(freeze, 40, 0))).toEqual(
            fromHex(goldenHex("freeze")),
        );
        expect(encodeWireMessage(buildStickerMessage(3))).toEqual(fromHex(goldenHex("sticker")));
        const pong = fromHex(goldenHex("pong"));
        expect(decodeWireMessage(pong)).toEqual({
            [WIRE_KEY.SESSION_TYPE]: SESSION_MESSAGE_TYPE.PONG,
        });
    });

    it.each([
        ["string metadata key", encode({ t: 1 })],
        [
            "duplicate metadata",
            new Uint8Array([130, WIRE_KEY.EVENT_TYPE, 1, WIRE_KEY.EVENT_TYPE, 2]),
        ],
        ["boolean key", new Uint8Array([129, 195, 1])],
        ["integer seat key", new Uint8Array([129, WIRE_KEY.SCORES, 129, 0, 1])],
        ["noninteger score", new Uint8Array([129, WIRE_KEY.SCORES, 129, 161, 48, 195])],
        [
            "duplicate seat",
            joinBytes([
                new Uint8Array([129, WIRE_KEY.SCORES, 130]),
                encode("0"),
                encode(250),
                encode("0"),
                encode(240),
            ]),
        ],
        ["non-object message", encode([1, 2])],
        ["truncated message", new Uint8Array([129, WIRE_KEY.EVENT_TYPE])],
        ["replay-only key", new Uint8Array([129, WIRE_KEY.REPLAY_VERSION, 1])],
    ])("rejects %s before exposing a message", (_name, content) => {
        expect(() => decodeWireMessage(content)).toThrow();
    });

    it("skips a key it does not know, at any depth and whatever it holds", () => {
        const content = new Uint8Array([
            130,
            WIRE_KEY.TIMER_SETTINGS,
            130,
            204,
            254,
            1,
            WIRE_KEY.BANK_SECONDS,
            20,
            204,
            255,
            129,
            161,
            120,
            1,
        ]);

        expect(decodeWireMessage(content)).toEqual({
            [WIRE_KEY.TIMER_SETTINGS]: { [WIRE_KEY.BANK_SECONDS]: 20 },
        });
    });

    it("rejects excessive frame size and nesting", () => {
        expect(() => decodeWireMessage(new Uint8Array(MAX_WIRE_BYTES + 1))).toThrow("size limit");
        const nested = new Uint8Array([
            ...Array.from({ length: 34 }, () => [129, WIRE_KEY.ROUND_RESULT]).flat(),
            192,
        ]);
        expect(() => decodeWireMessage(nested)).toThrow("nesting limit");
    });

    it("refuses unknown outgoing fields instead of writing string metadata", () => {
        expect(() => encodeWireMessage({ unexpected: 1 })).toThrow("Unknown protocol field");
    });
});
