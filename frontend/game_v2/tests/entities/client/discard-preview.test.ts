import { describe, expect, it } from "vitest";

import { clientEvent } from "#tests/fixtures/scenario";
import {
    checkpointState,
    loadSeatScenario,
    receivedPayload,
} from "#tests/fixtures/seat-transcripts";
import { type WirePayload, wireGameError, wireSessionError } from "#tests/fixtures/wire";
import {
    type LiveClient,
    type LiveEvent,
    NO_PLAY_UI,
    type PlayUi,
    stepPlayUi,
    stepPreviewedClient,
} from "@/entities/client";
import { EVENT_TYPE, NUM_TILES, WIRE_KEY } from "@/shared/protocol";

const TURN_WAIT = 3;
const TEDASHI_TILE = 116;
const RIICHI_WAIT = 2;
const RIICHI_TILE = 120;
const VIEWER_SEAT = 1;
const SENT_AT = 8000;

interface Played {
    readonly state: LiveClient;
    readonly ui: PlayUi;
}

interface DiscardFlags {
    readonly tsumogiri?: boolean;
    readonly riichi?: boolean;
}

function wireDiscard(
    tileId: number,
    { riichi = false, tsumogiri = false }: DiscardFlags,
): WirePayload {
    const flags = (riichi ? 2 : 0) + (tsumogiri ? 1 : 0);
    return {
        [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.DISCARD,
        [WIRE_KEY.PACKED_MOVE]: (flags * 4 + VIEWER_SEAT) * NUM_TILES + tileId,
    };
}

function play(played: Played, event: LiveEvent, motion = true): Played {
    const { preview, state } = stepPreviewedClient(played.state, event);
    const ui = stepPlayUi(state, played.ui, { ...preview, kind: "discard_preview", motion });
    return { state, ui };
}

function sent(tileId: number, motion = true): Played {
    const start = { state: checkpointState("call_prompt_seat_1", "turn re-sent"), ui: NO_PLAY_UI };
    return play(
        start,
        { at: SENT_AT, intent: { tileId, type: "discard" }, kind: "intent" },
        motion,
    );
}

function sentRiichi(): Played {
    const start = { state: checkpointState("riichi_kan_seat_1", "riichi offer"), ui: NO_PLAY_UI };
    const intent = { offer: { kind: "riichi", tileId: RIICHI_TILE }, type: "choose" } as const;
    return play(start, { at: SENT_AT, intent, kind: "intent" });
}

function answered(played: Played, raw: WirePayload): Played {
    return play(played, clientEvent.message(SENT_AT + 100, raw));
}

function resolved({ ui }: Played): readonly unknown[] {
    return [ui.discardPreview?.waitId ?? null, ui.previewOutcome];
}

function resolvedBy(event: LiveEvent): readonly unknown[] {
    return resolved(play(sent(TEDASHI_TILE), event));
}

function answeredBy(raw: WirePayload): readonly unknown[] {
    return resolvedBy(clientEvent.message(SENT_AT + 100, raw));
}

describe("stepDiscardPreview", () => {
    it("starts on a sent discard with its wait, time, seat, tile and flags, and never with the motion gate off", () => {
        expect([sent(TEDASHI_TILE).ui.discardPreview, sent(TEDASHI_TILE, false).ui]).toEqual([
            {
                at: SENT_AT,
                isRiichi: false,
                isTsumogiri: false,
                seat: VIEWER_SEAT,
                sequence: checkpointState("call_prompt_seat_1", "turn re-sent").boardMotion
                    .sequence,
                tileId: TEDASHI_TILE,
                waitId: TURN_WAIT,
            },
            NO_PLAY_UI,
        ]);
    });

    it.each([false, true])("adopts the identical discard, tsumogiri flag %s alike", (tsumogiri) => {
        const discard = wireDiscard(TEDASHI_TILE, { tsumogiri });
        expect(answeredBy(discard)).toEqual([null, "adopted"]);
    });

    it("adopts a riichi declaration's discard and replaces it by the same tile without riichi", () => {
        const declaration = wireDiscard(RIICHI_TILE, { riichi: true, tsumogiri: true });
        const unflagged = wireDiscard(RIICHI_TILE, { tsumogiri: true });
        const declared = answered(sentRiichi(), declaration);
        const plain = answered(sentRiichi(), unflagged);
        expect([
            sentRiichi().ui.discardPreview?.waitId,
            resolved(declared),
            resolved(plain),
        ]).toEqual([RIICHI_WAIT, [null, "adopted"], [null, "replaced"]]);
    });

    it("replaces it by another tile of the seat", () => {
        const discard = wireDiscard(12, {});
        expect(answeredBy(discard)).toEqual([null, "replaced"]);
    });

    it.each([
        ["a refusal naming its wait", wireGameError("invalid_action", TURN_WAIT)],
        ["a rate limit naming its wait", wireSessionError("rate_limited", TURN_WAIT)],
        ["a stale answer of its wait", wireGameError("stale_action", TURN_WAIT)],
        [
            "another seat's draw",
            { [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.DRAW_NOTICE, [WIRE_KEY.SEAT]: 2 },
        ],
        [
            "a reconnect's snapshot",
            receivedPayload(loadSeatScenario("call_prompt_seat_1").transcript, "reconnected"),
        ],
    ])("replaces it on %s", (_case, raw) => {
        expect(answeredBy(raw)).toEqual([null, "replaced"]);
    });

    it("replaces it when the socket drops", () => {
        const dropped = clientEvent.closed(SENT_AT + 100, 1006);
        expect(resolvedBy(dropped)).toEqual([null, "replaced"]);
    });

    it("keeps it through an error of an older wait", () => {
        const older = wireGameError("invalid_action", TURN_WAIT - 1);
        expect(answeredBy(older)).toEqual([TURN_WAIT, "none"]);
    });
});
