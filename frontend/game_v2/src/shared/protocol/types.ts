import { type z } from "zod/mini";

import { type gameOptionsSchema, type timerSettingsSchema } from "./schemas/common";
import {
    type discardSchema,
    type doraRevealedSchema,
    type drawNoticeSchema,
    type drawSchema,
    type errorEventSchema,
    type furitenSchema,
    type gameEndSchema,
    type gameStartedSchema,
    type meldSchema,
    type nukiSchema,
    type paoAssignedSchema,
    type riichiDeclaredSchema,
    type roundStartedSchema,
    type turnSchema,
} from "./schemas/events";
import { type RecordedDrawEvent } from "./schemas/replay";

// --- Game event types ---

export type GameStartedEvent = z.output<typeof gameStartedSchema>;
export type RoundStartedEvent = z.output<typeof roundStartedSchema>;
export type LiveDrawEvent = z.output<typeof drawSchema>;
export type DrawEvent = LiveDrawEvent | RecordedDrawEvent;
export type DrawNoticeEvent = z.output<typeof drawNoticeSchema>;
export type DiscardEvent = z.output<typeof discardSchema>;
export type MeldEvent = z.output<typeof meldSchema>;
/** A meld on another seat's tile, which names that seat and tile: every meld but a closed kan. */
export type ClaimedMeldEvent = Exclude<MeldEvent, { meldType: "closed_kan" }>;
export type NukiEvent = z.output<typeof nukiSchema>;
export type RiichiDeclaredEvent = z.output<typeof riichiDeclaredSchema>;
export type DoraRevealedEvent = z.output<typeof doraRevealedSchema>;
export type PaoAssignedEvent = z.output<typeof paoAssignedSchema>;
export type ErrorEvent = z.output<typeof errorEventSchema>;
export type FuritenEvent = z.output<typeof furitenSchema>;
export type GameEndEvent = z.output<typeof gameEndSchema>;
export type TurnEvent = z.output<typeof turnSchema>;
export type GameOptions = z.output<typeof gameOptionsSchema>;
export type TimerSettings = z.output<typeof timerSettingsSchema>;

// --- Call prompt types ---

export type {
    CallPromptEvent,
    ChankanPromptEvent,
    MeldPromptEvent,
    NukiPromptEvent,
    RonPromptEvent,
} from "./schemas/call-prompt";

// --- Round end types ---

export type {
    AbortiveDrawRoundEnd,
    ExhaustiveDrawRoundEnd,
    PaoLiability,
    RonRoundEnd,
    RoundEndEvent,
    TsumoRoundEnd,
} from "./schemas/round-results";

// --- Session message types ---

export type { SeatControlMessage, SessionErrorMessage, SessionMessage } from "./schemas/session";

// --- Reconnection types ---

export type { GameReconnectedEvent } from "./schemas/reconnect";

// --- Aggregate types ---

export type { GameEvent, ParsedServerMessage, ParseResult } from "./schemas/message";

export type { RuleChanges } from "./schemas/common";
