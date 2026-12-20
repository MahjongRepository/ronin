import { CLIENT_MESSAGE_TYPE, GAME_ACTION, type KanType } from "@/shared/protocol/constants";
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

/** Ask the server for a `pong` at once, which times the connection's round trip; it touches no session. */
export function buildPingMessage() {
    return { [WIRE_KEY.EVENT_TYPE]: CLIENT_MESSAGE_TYPE.PING } as const;
}

/** Show one of the seat's own character's stickers to every seated player; it answers no decision. */
export function buildStickerMessage(sticker: number) {
    return {
        [WIRE_KEY.EVENT_TYPE]: CLIENT_MESSAGE_TYPE.STICKER,
        [WIRE_KEY.STICKER]: sticker,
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
    | typeof buildStickerMessage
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
