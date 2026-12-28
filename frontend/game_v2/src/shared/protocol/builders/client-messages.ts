import {
    CLIENT_MESSAGE_TYPE,
    type FreezeCause,
    type FreezeLink,
    type FreezeOutcome,
    GAME_ACTION,
    type KanType,
} from "@/shared/protocol/constants";
import { WIRE_KEY } from "@/shared/protocol/wire-keys";

// --- Session messages ---

/** A handoff's seat and this tab's claim on it, sent alike on every join and reconnect of the handoff. */
export interface SeatClaim {
    readonly claimId: string;
    readonly gameTicket: string;
    readonly seatVersion: number;
}

export function buildJoinGameMessage({ claimId, gameTicket, seatVersion }: SeatClaim) {
    return {
        [WIRE_KEY.GAME_TICKET]: gameTicket,
        [WIRE_KEY.EVENT_TYPE]: CLIENT_MESSAGE_TYPE.JOIN_GAME,
        [WIRE_KEY.SEAT_VERSION]: seatVersion,
        [WIRE_KEY.CLAIM_ID]: claimId,
    } as const;
}

export function buildReconnectMessage({ claimId, gameTicket, seatVersion }: SeatClaim) {
    return {
        [WIRE_KEY.GAME_TICKET]: gameTicket,
        [WIRE_KEY.EVENT_TYPE]: CLIENT_MESSAGE_TYPE.RECONNECT,
        [WIRE_KEY.SEAT_VERSION]: seatVersion,
        [WIRE_KEY.CLAIM_ID]: claimId,
    } as const;
}

/**
 * Ask the server, on the socket that holds the seat, for the seat's snapshot and its pending wait again, after the
 * client lost step with the server's messages.
 */
export function buildResyncMessage() {
    return { [WIRE_KEY.EVENT_TYPE]: CLIENT_MESSAGE_TYPE.RESYNC } as const;
}

/**
 * Ask the server for a `pong` at once, which carries `pingId` back, so it is never taken for a later ping's answer; it
 * touches no session.
 */
export function buildPingMessage(pingId: number) {
    return {
        [WIRE_KEY.EVENT_TYPE]: CLIENT_MESSAGE_TYPE.PING,
        [WIRE_KEY.PING_ID]: pingId,
    } as const;
}

/** A freeze the player sat through; a page freeze says nothing of its link. */
export interface Freeze {
    readonly cause: FreezeCause;
    readonly link: FreezeLink | null;
    readonly durationMs: number;
    readonly outcome: FreezeOutcome;
}

/** The longest freeze the server takes, and the longest ago it may have ended. */
const MAX_FREEZE_MS = 3_600_000;
const MAX_FREEZE_AGE_MS = 86_400_000;

function withinRange(value: number, least: number, most: number): number {
    return Math.min(Math.max(Math.round(value), least), most);
}

/**
 * Tell the server's log of a freeze that ended `endedAgoMs` ago, with how many before it the page had no room to keep;
 * it is answered by nothing and is no game action.
 */
export function buildFreezeMessage(
    { cause, durationMs, link, outcome }: Freeze,
    endedAgoMs: number,
    omitted: number,
) {
    return {
        ...(link === null ? {} : { [WIRE_KEY.FREEZE_LINK]: link }),
        [WIRE_KEY.EVENT_TYPE]: CLIENT_MESSAGE_TYPE.FREEZE,
        [WIRE_KEY.FREEZE_CAUSE]: cause,
        [WIRE_KEY.FREEZE_ENDED_AGO_MS]: withinRange(endedAgoMs, 0, MAX_FREEZE_AGE_MS),
        [WIRE_KEY.FREEZE_MS]: withinRange(durationMs, 1, MAX_FREEZE_MS),
        [WIRE_KEY.FREEZE_OUTCOME]: outcome,
        [WIRE_KEY.FREEZES_OMITTED]: omitted,
    } as const;
}

/** Show one of the seat's own character's stickers to every seated player; it answers no decision. */
export function buildStickerMessage(sticker: number) {
    return {
        [WIRE_KEY.EVENT_TYPE]: CLIENT_MESSAGE_TYPE.STICKER,
        [WIRE_KEY.STICKER]: sticker,
    } as const;
}

export function buildDecisionStepMessage(waitId: number) {
    return {
        [WIRE_KEY.EVENT_TYPE]: CLIENT_MESSAGE_TYPE.DECISION_STEP,
        [WIRE_KEY.WAIT_ID]: waitId,
    } as const;
}

// --- Game action messages ---

export function buildDiscardAction(tileId: number, waitId: number) {
    return {
        [WIRE_KEY.ACTION]: GAME_ACTION.DISCARD,
        [WIRE_KEY.EVENT_TYPE]: CLIENT_MESSAGE_TYPE.GAME_ACTION,
        [WIRE_KEY.TILE_ID]: tileId,
        [WIRE_KEY.WAIT_ID]: waitId,
    } as const;
}

export function buildRiichiAction(tileId: number, waitId: number) {
    return {
        [WIRE_KEY.ACTION]: GAME_ACTION.DECLARE_RIICHI,
        [WIRE_KEY.EVENT_TYPE]: CLIENT_MESSAGE_TYPE.GAME_ACTION,
        [WIRE_KEY.TILE_ID]: tileId,
        [WIRE_KEY.WAIT_ID]: waitId,
    } as const;
}

export function buildTsumoAction(waitId: number) {
    return {
        [WIRE_KEY.ACTION]: GAME_ACTION.DECLARE_TSUMO,
        [WIRE_KEY.EVENT_TYPE]: CLIENT_MESSAGE_TYPE.GAME_ACTION,
        [WIRE_KEY.WAIT_ID]: waitId,
    } as const;
}

export function buildRonAction(waitId: number) {
    return {
        [WIRE_KEY.ACTION]: GAME_ACTION.CALL_RON,
        [WIRE_KEY.EVENT_TYPE]: CLIENT_MESSAGE_TYPE.GAME_ACTION,
        [WIRE_KEY.WAIT_ID]: waitId,
    } as const;
}

export function buildPonAction(
    tileId: number,
    handTiles: readonly [number, number],
    waitId: number,
) {
    return {
        [WIRE_KEY.ACTION]: GAME_ACTION.CALL_PON,
        [WIRE_KEY.SEQUENCE_TILES]: handTiles,
        [WIRE_KEY.EVENT_TYPE]: CLIENT_MESSAGE_TYPE.GAME_ACTION,
        [WIRE_KEY.TILE_ID]: tileId,
        [WIRE_KEY.WAIT_ID]: waitId,
    } as const;
}

export function buildChiAction(tileId: number, sequenceTiles: [number, number], waitId: number) {
    return {
        [WIRE_KEY.ACTION]: GAME_ACTION.CALL_CHI,
        [WIRE_KEY.SEQUENCE_TILES]: sequenceTiles,
        [WIRE_KEY.EVENT_TYPE]: CLIENT_MESSAGE_TYPE.GAME_ACTION,
        [WIRE_KEY.TILE_ID]: tileId,
        [WIRE_KEY.WAIT_ID]: waitId,
    } as const;
}

export function buildKanAction(tileId: number, kanType: KanType, waitId: number) {
    return {
        [WIRE_KEY.ACTION]: GAME_ACTION.CALL_KAN,
        [WIRE_KEY.ACTION_KAN_TYPE]: kanType,
        [WIRE_KEY.EVENT_TYPE]: CLIENT_MESSAGE_TYPE.GAME_ACTION,
        [WIRE_KEY.TILE_ID]: tileId,
        [WIRE_KEY.WAIT_ID]: waitId,
    } as const;
}

export function buildKyuushuAction(waitId: number) {
    return {
        [WIRE_KEY.ACTION]: GAME_ACTION.CALL_KYUUSHU,
        [WIRE_KEY.EVENT_TYPE]: CLIENT_MESSAGE_TYPE.GAME_ACTION,
        [WIRE_KEY.WAIT_ID]: waitId,
    } as const;
}

export function buildNukiAction(tileId: number, waitId: number) {
    return {
        [WIRE_KEY.ACTION]: GAME_ACTION.NUKI,
        [WIRE_KEY.EVENT_TYPE]: CLIENT_MESSAGE_TYPE.GAME_ACTION,
        [WIRE_KEY.TILE_ID]: tileId,
        [WIRE_KEY.WAIT_ID]: waitId,
    } as const;
}

export function buildPassAction(waitId: number) {
    return {
        [WIRE_KEY.ACTION]: GAME_ACTION.PASS,
        [WIRE_KEY.EVENT_TYPE]: CLIENT_MESSAGE_TYPE.GAME_ACTION,
        [WIRE_KEY.WAIT_ID]: waitId,
    } as const;
}

export function buildConfirmRoundAction(waitId: number) {
    return {
        [WIRE_KEY.ACTION]: GAME_ACTION.CONFIRM_ROUND,
        [WIRE_KEY.EVENT_TYPE]: CLIENT_MESSAGE_TYPE.GAME_ACTION,
        [WIRE_KEY.WAIT_ID]: waitId,
    } as const;
}

/** Every message the client sends, as the builders above construct it. */
export type ClientMessage = ReturnType<
    | typeof buildJoinGameMessage
    | typeof buildReconnectMessage
    | typeof buildResyncMessage
    | typeof buildPingMessage
    | typeof buildFreezeMessage
    | typeof buildStickerMessage
    | typeof buildDecisionStepMessage
    | typeof buildDiscardAction
    | typeof buildRiichiAction
    | typeof buildTsumoAction
    | typeof buildRonAction
    | typeof buildPonAction
    | typeof buildChiAction
    | typeof buildKanAction
    | typeof buildKyuushuAction
    | typeof buildNukiAction
    | typeof buildPassAction
    | typeof buildConfirmRoundAction
>;
