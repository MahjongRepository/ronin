// --- Numeric constants ---

export const NUM_TILES = 136;
export const NUM_TILE_TYPES = 34;
export const MAX_SEATS = 4;
export const WIRE_SCORE_DIVISOR = 100;
/** A standing's final score crosses the wire in tenths of a point: 523 for +52.3. */
export const WIRE_FINAL_SCORE_DIVISOR = 10;
export const SEAT_TILE_SPACE = MAX_SEATS * NUM_TILES;
export const NUM_DISCARD_FLAGS = 4;

export const EVENT_TYPE = {
    CALL_PROMPT: 3,
    DISCARD: 2,
    DORA_REVEALED: 6,
    DRAW: 1,
    DRAW_NOTICE: 13,
    ERROR: 7,
    FURITEN: 11,
    GAME_END: 10,
    GAME_STARTED: 8,
    MELD: 0,
    NUKI: 15,
    PAO_ASSIGNED: 14,
    RIICHI_DECLARED: 5,
    ROUND_END: 4,
    ROUND_STARTED: 9,
    TURN: 12,
} as const;

export type EventType = (typeof EVENT_TYPE)[keyof typeof EVENT_TYPE];

export const REPLAY_VERSION = "0.7-dev";

export const REPLAY_LINE_TYPE = {
    SEAT_CONTROL: 101,
} as const;

export const SEAT_CONTROL_REASON = {
    ABSENT: 1,
    LEFT: 0,
} as const;

export type SeatControlReason = (typeof SEAT_CONTROL_REASON)[keyof typeof SEAT_CONTROL_REASON];

export const GAME_TYPE = {
    HANCHAN: 0,
    TONPUSEN: 1,
} as const;

/** The yaku ids a hand's dora count under, each han of them one yaku entry's han. */
export const DORA_YAKU_ID = {
    AKA: 121,
    DORA: 120,
    NORTH: 123,
    URA: 122,
} as const;

export type GameType = (typeof GAME_TYPE)[keyof typeof GAME_TYPE];

// --- Client message types (integer `t` field) ---

export const CLIENT_MESSAGE_TYPE = {
    DECISION_STEP: 12,
    FREEZE: 11,
    GAME_ACTION: 3,
    JOIN_GAME: 7,
    PING: 9,
    RECONNECT: 6,
    RESYNC: 8,
    STICKER: 10,
} as const;

export type ClientMessageType = (typeof CLIENT_MESSAGE_TYPE)[keyof typeof CLIENT_MESSAGE_TYPE];

/** What froze the game for the player: the server stopped answering, or the page's own event loop was stuck in view. */
export const FREEZE_CAUSE = {
    NETWORK: "network",
    PAGE: "page",
} as const;

export type FreezeCause = (typeof FREEZE_CAUSE)[keyof typeof FREEZE_CAUSE];

/**
 * What still came over the connection during a network freeze: nothing, messages but no answer to a ping (what the page
 * sends is stuck), or answers that came late.
 */
export const FREEZE_LINK = {
    DEAD: "dead",
    ONE_WAY: "one_way",
    SLOW: "slow",
} as const;

export type FreezeLink = (typeof FREEZE_LINK)[keyof typeof FREEZE_LINK];

/** How a freeze ended: the socket it began on carried on, or only a new one brought the seat back. */
export const FREEZE_OUTCOME = {
    RECONNECTED: "reconnected",
    RECOVERED: "recovered",
} as const;

export type FreezeOutcome = (typeof FREEZE_OUTCOME)[keyof typeof FREEZE_OUTCOME];

export const GAME_ACTION = {
    CALL_CHI: 5,
    CALL_KAN: 6,
    CALL_KYUUSHU: 7,
    CALL_PON: 4,
    CALL_RON: 3,
    CONFIRM_ROUND: 9,
    DECLARE_RIICHI: 1,
    DECLARE_TSUMO: 2,
    DISCARD: 0,
    NUKI: 10,
    PASS: 8,
} as const;

export type GameAction = (typeof GAME_ACTION)[keyof typeof GAME_ACTION];

// --- Session message types (string `type` field) ---

export const SESSION_MESSAGE_TYPE = {
    ACHIEVEMENTS_UNLOCKED: "achievements_unlocked",
    CALL_CLOSED: "call_closed",
    DECISION_STEP: "decision_step",
    ERROR: "session_error",
    GAME_JOINED: "game_joined",
    GAME_RECONNECTED: "game_reconnected",
    PONG: "pong",
    SEAT_CONTROL: "seat_control",
    START_CONFIRMED: "start_confirmed",
    STICKER: "sticker",
} as const;

export type SessionMessageType = (typeof SESSION_MESSAGE_TYPE)[keyof typeof SESSION_MESSAGE_TYPE];

// --- Player actions (integer, in draw event `aa` array) ---

export const PLAYER_ACTION = {
    ADDED_KAN: 4,
    DISCARD: 0,
    KAN: 3,
    KYUUSHU: 5,
    NUKI: 6,
    RIICHI: 1,
    TSUMO: 2,
} as const;

export type PlayerAction = (typeof PLAYER_ACTION)[keyof typeof PLAYER_ACTION];

// --- Call types (in call_prompt `clt` field) ---

export const CALL_TYPE = {
    CHANKAN: 2,
    MELD: 1,
    NUKI: 3,
    RON: 0,
} as const;

export type CallType = (typeof CALL_TYPE)[keyof typeof CALL_TYPE];

// --- Meld call types (in available_calls `clt` field) ---

export const MELD_CALL_TYPE = {
    CHI: 1,
    OPEN_KAN: 2,
    PON: 0,
} as const;

export type MeldCallType = (typeof MELD_CALL_TYPE)[keyof typeof MELD_CALL_TYPE];

/** How a round ended (the round end's `rt`); codes 2 (double ron) and 5 (nagashi mangan) are retired. */
export const ROUND_RESULT_TYPE = {
    ABORTIVE_DRAW: 4,
    EXHAUSTIVE_DRAW: 3,
    RON: 1,
    TSUMO: 0,
} as const;

export type RoundResultType = (typeof ROUND_RESULT_TYPE)[keyof typeof ROUND_RESULT_TYPE];

/** The limit the server paid a winning hand at; a kazoe yakuman is 13 han of ordinary yaku, told apart by the server. */
export const HAND_LIMIT = {
    BAIMAN: "baiman",
    HANEMAN: "haneman",
    KAZOE_YAKUMAN: "kazoe_yakuman",
    MANGAN: "mangan",
    NONE: "none",
    SANBAIMAN: "sanbaiman",
    YAKUMAN: "yakuman",
} as const;

export type HandLimit = (typeof HAND_LIMIT)[keyof typeof HAND_LIMIT];

/** How much of the pao yakuman its liable seat pays: all of it (a tsumo, or a ron it dealt in) or half. */
export const PAO_SHARE = {
    ALL: "all",
    HALF: "half",
} as const;

export type PaoShare = (typeof PAO_SHARE)[keyof typeof PAO_SHARE];

// --- Wind values (integer, 0-3) ---

export const WIND = {
    EAST: 0,
    NORTH: 3,
    SOUTH: 1,
    WEST: 2,
} as const;

export type Wind = (typeof WIND)[keyof typeof WIND];

// --- Kan types (string, client -> server) ---

export const KAN_TYPE = {
    ADDED: "added",
    CLOSED: "closed",
    OPEN: "open",
} as const;

export type KanType = (typeof KAN_TYPE)[keyof typeof KAN_TYPE];

// --- Meld types (string, decoded from IMME) ---

export const MELD_TYPE = {
    ADDED_KAN: "added_kan",
    CHI: "chi",
    CLOSED_KAN: "closed_kan",
    OPEN_KAN: "open_kan",
    PON: "pon",
} as const;

export type MeldType = (typeof MELD_TYPE)[keyof typeof MELD_TYPE];

// --- Connection status (client-only) ---

export const CONNECTION_STATUS = {
    CONNECTED: "connected",
    CONNECTING: "connecting",
    DISCONNECTED: "disconnected",
    ERROR: "error",
} as const;

export type ConnectionStatus = (typeof CONNECTION_STATUS)[keyof typeof CONNECTION_STATUS];

// --- Abortive draw types (string) ---

export const ABORTIVE_DRAW_TYPE = {
    FOUR_KANS: "four_kans",
    FOUR_RIICHI: "four_riichi",
    FOUR_WINDS: "four_winds",
    NINE_TERMINALS: "nine_terminals",
    TRIPLE_RON: "triple_ron",
} as const;

export type AbortiveDrawType = (typeof ABORTIVE_DRAW_TYPE)[keyof typeof ABORTIVE_DRAW_TYPE];

/**
 * The rule that ended a game (the game end's `ec`): a score under the tobi threshold, the primary wind completed, the
 * winning score reached in the extension, or the extension's last wind completed.
 */
export const GAME_END_CAUSE = {
    EXTENSION_LIMIT: "extension_limit",
    LENGTH: "length",
    TARGET_REACHED: "target_reached",
    TOBI: "tobi",
} as const;

export type GameEndCause = (typeof GAME_END_CAUSE)[keyof typeof GAME_END_CAUSE];

// --- Session error codes (string) ---

export const SESSION_ERROR_CODE = {
    ALREADY_IN_GAME: "already_in_game",
    GAME_NOT_STARTED: "game_not_started",
    INTERNAL_ERROR: "internal_error",
    INVALID_MESSAGE: "invalid_message",
    INVALID_TICKET: "invalid_ticket",
    JOIN_GAME_ALREADY_STARTED: "join_game_already_started",
    JOIN_GAME_NOT_FOUND: "join_game_not_found",
    JOIN_GAME_NO_SESSION: "join_game_no_session",
    NOT_IN_GAME: "not_in_game",
    RATE_LIMITED: "rate_limited",
    RECONNECT_ALREADY_ACTIVE: "reconnect_already_active",
    RECONNECT_GAME_MISMATCH: "reconnect_game_mismatch",
    RECONNECT_NO_SESSION: "reconnect_no_session",
    RECONNECT_RETRY_LATER: "reconnect_retry_later",
} as const;

export type SessionErrorCode = (typeof SESSION_ERROR_CODE)[keyof typeof SESSION_ERROR_CODE];

/**
 * The game `error` event codes the client tells apart (`backend/game/internal/messaging/errors.go`
 * `GameErrorCode`): every code refuses the action and changes nothing, and `stale_action` answers one that echoed
 * the id of a wait that ended.
 */
export const GAME_ERROR_CODE = {
    NOT_YOUR_TURN: "not_your_turn",
    STALE_ACTION: "stale_action",
} as const;

/**
 * The WebSocket close codes the client acts on, as `backend/game/internal/session/session.go` sends them, and
 * 1006, what a browser reports for a connection lost without a close frame, which the client reports for its own
 * failed connects.
 */
export const CLOSE_CODE = {
    ABNORMAL: 1006,
    INVALID_GAME_ACTION: 1008,
    NOT_OBSERVED: 4010,
    REPLACED_BY_NEW_CONNECTION: 4002,
} as const;

// --- Log type constants ---

export const LOG_TYPE_SYSTEM = "system";
export const LOG_TYPE_UNKNOWN = "unknown";
