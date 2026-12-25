import { z } from "zod/mini";

import { SETTLED_SEAT_MS } from "@/entities/session";
import { assertNever } from "@/shared/lib";
import {
    CLIENT_MESSAGE_TYPE,
    CLOSE_CODE,
    type ClientMessage,
    EVENT_TYPE,
    GAME_ACTION,
    KAN_TYPE,
    MAX_SEATS,
    NUM_TILES,
    SESSION_MESSAGE_TYPE,
    WIRE_KEY,
} from "@/shared/protocol";
import { type GameSessionData } from "@/shared/session";

import { nextDeadline, startGameClient, stepGameClient } from "./dispatch";
import { type ScenarioStep, type SeatScenario } from "./scenario";
import { type ClientEffect, type LiveClient, type LocalIntent, type Offer } from "./types";

/** What a transcript writes for the game ticket of a JOIN_GAME or RECONNECT, which the lobby's handoff holds. */
const GAME_TICKET_PLACEHOLDER = "<game ticket>";
const CLAIM_ID_PLACEHOLDER = "<claim id>";

/**
 * The closes after which the client must not reconnect, as `docs/architecture.md` (Game client contract) names
 * them: kept here apart from the session's own policy, so a scenario checks the session against the contract.
 */
const TERMINAL_CLOSE_CODES: ReadonlySet<number> = new Set([
    CLOSE_CODE.INVALID_GAME_ACTION,
    CLOSE_CODE.REPLACED_BY_NEW_CONNECTION,
]);

const tileIdSchema = z.int().check(z.gte(0), z.lte(NUM_TILES - 1));
const actionBase = {
    [WIRE_KEY.EVENT_TYPE]: z.literal(CLIENT_MESSAGE_TYPE.GAME_ACTION),
    [WIRE_KEY.WAIT_ID]: z.int().check(z.gte(0)),
};

/**
 * A game action exactly as the seat sent it: strict, so a key the client's builders never write fails the parse,
 * and each shape is one of the builders' `ClientMessage` shapes.
 */
const sentActionSchema = z.discriminatedUnion(String(WIRE_KEY.ACTION), [
    z.strictObject({
        ...actionBase,
        [WIRE_KEY.ACTION]: z.literal(GAME_ACTION.DISCARD),
        [WIRE_KEY.TILE_ID]: tileIdSchema,
    }),
    z.strictObject({
        ...actionBase,
        [WIRE_KEY.ACTION]: z.literal(GAME_ACTION.DECLARE_RIICHI),
        [WIRE_KEY.TILE_ID]: tileIdSchema,
    }),
    z.strictObject({ ...actionBase, [WIRE_KEY.ACTION]: z.literal(GAME_ACTION.DECLARE_TSUMO) }),
    z.strictObject({ ...actionBase, [WIRE_KEY.ACTION]: z.literal(GAME_ACTION.CALL_RON) }),
    z.strictObject({
        ...actionBase,
        [WIRE_KEY.ACTION]: z.literal(GAME_ACTION.CALL_PON),
        [WIRE_KEY.SEQUENCE_TILES]: z.tuple([tileIdSchema, tileIdSchema]),
        [WIRE_KEY.TILE_ID]: tileIdSchema,
    }),
    z.strictObject({
        ...actionBase,
        [WIRE_KEY.ACTION]: z.literal(GAME_ACTION.CALL_CHI),
        [WIRE_KEY.SEQUENCE_TILES]: z.tuple([tileIdSchema, tileIdSchema]),
        [WIRE_KEY.TILE_ID]: tileIdSchema,
    }),
    z.strictObject({
        ...actionBase,
        [WIRE_KEY.ACTION]: z.literal(GAME_ACTION.CALL_KAN),
        [WIRE_KEY.ACTION_KAN_TYPE]: z.enum([KAN_TYPE.ADDED, KAN_TYPE.CLOSED, KAN_TYPE.OPEN]),
        [WIRE_KEY.TILE_ID]: tileIdSchema,
    }),
    z.strictObject({ ...actionBase, [WIRE_KEY.ACTION]: z.literal(GAME_ACTION.CALL_KYUUSHU) }),
    z.strictObject({
        ...actionBase,
        [WIRE_KEY.ACTION]: z.literal(GAME_ACTION.NUKI),
        [WIRE_KEY.TILE_ID]: tileIdSchema,
    }),
    z.strictObject({ ...actionBase, [WIRE_KEY.ACTION]: z.literal(GAME_ACTION.PASS) }),
    z.strictObject({ ...actionBase, [WIRE_KEY.ACTION]: z.literal(GAME_ACTION.CONFIRM_ROUND) }),
]);

const claimBase = {
    [WIRE_KEY.CLAIM_ID]: z.literal(CLAIM_ID_PLACEHOLDER),
    [WIRE_KEY.GAME_TICKET]: z.literal(GAME_TICKET_PLACEHOLDER),
    [WIRE_KEY.SEAT_VERSION]: z.int().check(z.nonnegative()),
};

/** A JOIN_GAME or RECONNECT exactly as the seat sent it, its ticket and claim id replaced by placeholders. */
const sentIdentitySchema = z.discriminatedUnion(String(WIRE_KEY.EVENT_TYPE), [
    z.strictObject({
        ...claimBase,
        [WIRE_KEY.EVENT_TYPE]: z.literal(CLIENT_MESSAGE_TYPE.JOIN_GAME),
    }),
    z.strictObject({
        ...claimBase,
        [WIRE_KEY.EVENT_TYPE]: z.literal(CLIENT_MESSAGE_TYPE.RECONNECT),
    }),
]);

/** A RESYNC exactly as the seat sent it. */
const sentResyncSchema = z.strictObject({
    [WIRE_KEY.EVENT_TYPE]: z.literal(CLIENT_MESSAGE_TYPE.RESYNC),
});

type SentAction = z.output<typeof sentActionSchema>;
type SentIdentity = z.output<typeof sentIdentitySchema>;
type SentResync = z.output<typeof sentResyncSchema>;

const atSchema = z.int().check(z.gte(0));
const labelSchema = z.optional(z.string().check(z.minLength(1)));
const payloadSchema = z.record(z.string(), z.unknown());
const sentMessageSchema = z.union([sentIdentitySchema, sentResyncSchema, sentActionSchema]);

const transcriptEventSchema = z.discriminatedUnion("kind", [
    z.strictObject({ at: atSchema, kind: z.literal("opened"), label: labelSchema }),
    z.strictObject({
        at: atSchema,
        code: z.int(),
        kind: z.literal("closed"),
        label: labelSchema,
        reason: z.string(),
    }),
    z.strictObject({
        at: atSchema,
        kind: z.literal("received"),
        label: labelSchema,
        payload: payloadSchema,
    }),
    z.strictObject({
        at: atSchema,
        kind: z.literal("sent"),
        label: labelSchema,
        message: sentMessageSchema,
    }),
]);

type TranscriptEvent = z.output<typeof transcriptEventSchema>;

function inTimeOrder(events: readonly { readonly at: number }[]): boolean {
    return events.every((event, index) => {
        const previous = events[index - 1];
        return previous === undefined || event.at >= previous.at;
    });
}

const transcriptEventsSchema = z
    .array(transcriptEventSchema)
    .check(z.refine(inTimeOrder, "a transcript's times never go back"));

const nameSchema = z.string().check(z.minLength(1));
const seatSchema = z.int().check(z.gte(0), z.lte(MAX_SEATS - 1));

const seatTranscriptSchema = z.pipe(
    z.strictObject({
        events: transcriptEventsSchema,
        game_id: nameSchema,
        scenario: nameSchema,
        seat: seatSchema,
    }),
    z.transform(({ events, game_id: gameId, scenario, seat }) => ({
        events,
        gameId,
        scenario,
        seat,
    })),
);

/**
 * What the server met of one seat's client in a scenario the backend generated (`make generate-fixtures`),
 * in order with logical times in milliseconds: the sockets it opened, each message its socket received as raw wire
 * payload, each message it sent (its JOIN_GAME and RECONNECT with the ticket left out), and each close it saw.
 */
export type SeatTranscript = z.output<typeof seatTranscriptSchema>;

/** Parse a seat transcript at the boundary it arrives at, as JSON. */
export function parseSeatTranscript(raw: unknown): [Error, null] | [null, SeatTranscript] {
    const result = seatTranscriptSchema.safeParse(raw);
    return result.success ? [null, result.data] : [result.error, null];
}

type SentMessage = SentIdentity | SentResync | SentAction;

function isIdentity(message: SentMessage): message is SentIdentity {
    return (
        message[WIRE_KEY.EVENT_TYPE] === CLIENT_MESSAGE_TYPE.JOIN_GAME ||
        message[WIRE_KEY.EVENT_TYPE] === CLIENT_MESSAGE_TYPE.RECONNECT
    );
}

function isResync(message: SentMessage): message is SentResync {
    return message[WIRE_KEY.EVENT_TYPE] === CLIENT_MESSAGE_TYPE.RESYNC;
}

/** What a transcript's frame that did not decode says, the frame no transcript can record. */
const UNDECODED_FRAME_DETAIL = "A frame the transcript cannot record did not decode";

type ChosenAction = Exclude<
    SentAction,
    {
        [WIRE_KEY.ACTION]:
            | typeof GAME_ACTION.DISCARD
            | typeof GAME_ACTION.PASS
            | typeof GAME_ACTION.CONFIRM_ROUND;
    }
>;

/** The offer whose choice sends `action`. */
function chosenOffer(action: ChosenAction): Offer {
    const { [WIRE_KEY.ACTION]: actionType } = action;
    switch (actionType) {
        case GAME_ACTION.DECLARE_RIICHI: {
            return { kind: "riichi", tileId: action[WIRE_KEY.TILE_ID] };
        }
        case GAME_ACTION.DECLARE_TSUMO: {
            return { kind: "tsumo" };
        }
        case GAME_ACTION.CALL_RON: {
            return { kind: "ron" };
        }
        case GAME_ACTION.CALL_PON: {
            return {
                kind: "pon",
                pair: action[WIRE_KEY.SEQUENCE_TILES],
                tileId: action[WIRE_KEY.TILE_ID],
            };
        }
        case GAME_ACTION.CALL_CHI: {
            return {
                kind: "chi",
                sequence: action[WIRE_KEY.SEQUENCE_TILES],
                tileId: action[WIRE_KEY.TILE_ID],
            };
        }
        case GAME_ACTION.CALL_KAN: {
            return {
                kanType: action[WIRE_KEY.ACTION_KAN_TYPE],
                kind: "kan",
                tileId: action[WIRE_KEY.TILE_ID],
            };
        }
        case GAME_ACTION.CALL_KYUUSHU: {
            return { kind: "kyuushu" };
        }
        case GAME_ACTION.NUKI: {
            return { kind: "nuki", tileId: action[WIRE_KEY.TILE_ID] };
        }
        default: {
            return assertNever(action);
        }
    }
}

/**
 * What a round confirm sent at `index` confirms, by the last deal, round end or snapshot the seat received before it:
 * the game's start (a deal, or a snapshot with no round result) or a round result.
 */
function confirmsStart(events: readonly TranscriptEvent[], index: number): boolean {
    const shown = events
        .slice(0, index)
        .findLast(
            (event) =>
                event.kind === "received" &&
                (event.payload[WIRE_KEY.EVENT_TYPE] === EVENT_TYPE.ROUND_STARTED ||
                    event.payload[WIRE_KEY.EVENT_TYPE] === EVENT_TYPE.ROUND_END ||
                    event.payload[WIRE_KEY.SESSION_TYPE] === SESSION_MESSAGE_TYPE.GAME_RECONNECTED),
        );
    if (shown?.kind !== "received") {
        return false;
    }
    const { payload } = shown;
    return (
        payload[WIRE_KEY.EVENT_TYPE] === EVENT_TYPE.ROUND_STARTED ||
        (payload[WIRE_KEY.SESSION_TYPE] === SESSION_MESSAGE_TYPE.GAME_RECONNECTED &&
            payload[WIRE_KEY.ROUND_RESULT] === undefined)
    );
}

/**
 * The intent that sends `action`: the answer to a decision, or the player's confirm of a round result or, by the
 * opening screen's OK, of the game's start (`startConfirm`).
 */
function answeringIntent(action: SentAction, startConfirm: boolean): LocalIntent {
    const { [WIRE_KEY.ACTION]: actionType } = action;
    switch (actionType) {
        case GAME_ACTION.DISCARD: {
            return { tileId: action[WIRE_KEY.TILE_ID], type: "discard" };
        }
        case GAME_ACTION.PASS: {
            return { type: "pass" };
        }
        case GAME_ACTION.CONFIRM_ROUND: {
            return startConfirm ? { type: "confirm_opening" } : { type: "confirm_result" };
        }
        default: {
            return { offer: chosenOffer(action), type: "choose" };
        }
    }
}

/**
 * A sent message as the client sends it: a JOIN_GAME or RECONNECT with the handoff's ticket and claim, an action or a RESYNC as
 * recorded. A recorded RESYNC is always taken as asked after a frame that did not decode (`sentStep`): a transcript the
 * server makes cannot show any other loss of step, and a repeated request is a hand-written branch.
 */
function sentEffect(message: SentMessage, handoff: GameSessionData): ClientEffect {
    const sent: ClientMessage = isIdentity(message)
        ? {
              ...message,
              [WIRE_KEY.CLAIM_ID]: handoff.claimId,
              [WIRE_KEY.GAME_TICKET]: handoff.gameTicket,
              [WIRE_KEY.SEAT_VERSION]: handoff.seatVersion,
          }
        : message;
    return { message: sent, type: "send" };
}

/**
 * A sent message as the step that makes the client send it: the intent choosing it (an answer, a round or start confirm), or,
 * for a message the client sends on its own (a JOIN_GAME or RECONNECT resent on its open socket), the tick at its
 * recorded time. A RESYNC is the ask of a client that lost step with the server's messages; the one loss no transcript
 * can record is a frame that did not decode, so it is that frame at its recorded time, reported for the console, and
 * the RESYNC sent at once.
 */
function sentStep(
    { at, label, message }: Extract<TranscriptEvent, { kind: "sent" }>,
    handoff: GameSessionData,
    startConfirm: boolean,
): ScenarioStep {
    if (isResync(message)) {
        const detail = UNDECODED_FRAME_DETAIL;
        return {
            effects: [{ detail, type: "report_protocol_failure" }, sentEffect(message, handoff)],
            event: { at, detail, kind: "frame_undecodable" },
            label,
        };
    }
    const effects = [sentEffect(message, handoff)];
    if (isIdentity(message)) {
        return { effects, event: { at, kind: "tick" }, label };
    }
    const intent = answeringIntent(message, startConfirm);
    return { effects, event: { at, intent, kind: "intent" }, label };
}

/**
 * A close as the step the client takes it in: after one the contract makes terminal the client stops reconnecting and
 * forgets the handoff, staying on the page to say why.
 */
function closedStep(
    { at, code, label, reason }: Extract<TranscriptEvent, { kind: "closed" }>,
    gameId: string,
): ScenarioStep {
    const effects: ClientEffect[] = TERMINAL_CLOSE_CODES.has(code)
        ? [{ gameId, type: "clear_handoff" }]
        : [];
    return { effects, event: { at, code, kind: "transport_closed", reason }, label };
}

/**
 * A server message as the step the client takes it in: after the game's end the seat's ticket will never hold it
 * again, so the client forgets the handoff and a return to the page joins with no dead ticket.
 */
function receivedStep(
    { at, label, payload }: Extract<TranscriptEvent, { kind: "received" }>,
    gameId: string,
): ScenarioStep {
    const effects: ClientEffect[] =
        payload[WIRE_KEY.EVENT_TYPE] === EVENT_TYPE.GAME_END
            ? [{ gameId, type: "clear_handoff" }]
            : [];
    return { effects, event: { at, kind: "server_message", raw: payload }, label };
}

/** Where the converter is in a transcript: its events and the index of the next one to take. */
interface Cursor {
    readonly events: readonly TranscriptEvent[];
    readonly index: number;
}

function currentEvent({ events, index }: Cursor): TranscriptEvent {
    const event = events[index];
    if (event === undefined) {
        throw new Error(`A transcript of ${events.length} events has no event ${index}`);
    }
    return event;
}

interface DriveContext {
    readonly gameId: string;
    readonly handoff: GameSessionData;
    /** When the last opened socket first won the seat, or null before it did. */
    readonly heldFrom: number | null;
    /** Whether the client asks for the socket the transcript opens next only then, as after a drop of a fresh seat. */
    readonly asksAsItOpens: boolean;
}

const ADMISSIONS: ReadonlySet<unknown> = new Set([
    SESSION_MESSAGE_TYPE.GAME_JOINED,
    SESSION_MESSAGE_TYPE.GAME_RECONNECTED,
]);

function lostSettledSeat({ heldFrom }: DriveContext, closedAt: number): boolean {
    return heldFrom !== null && closedAt - heldFrom >= SETTLED_SEAT_MS;
}

function contextAfter(context: DriveContext, event: TranscriptEvent): DriveContext {
    if (event.kind === "opened") {
        return { ...context, heldFrom: null };
    }
    if (event.kind === "closed") {
        return { ...context, asksAsItOpens: !lostSettledSeat(context, event.at) };
    }
    const admits =
        event.kind === "received" && ADMISSIONS.has(event.payload[WIRE_KEY.SESSION_TYPE]);
    return admits ? { ...context, heldFrom: context.heldFrom ?? event.at } : context;
}

/** The tick at which the client asks for the socket it reopens. */
function reopeningStep(at: number, { handoff }: DriveContext): ScenarioStep {
    return {
        effects: [{ type: "open_socket", url: handoff.wsUrl }],
        event: { at, kind: "tick" },
    };
}

/** The steps a transcript event is taken in, and how many events they cover. */
interface Taken {
    readonly steps: readonly ScenarioStep[];
    readonly covered: number;
}

/**
 * A socket's open as the steps the client takes it in, with how many transcript events they cover: a socket opened
 * after the first is the client's own reopen, so a tick at its recorded time must ask to open it, unless the drop before
 * it did at once and the open only took its time (`lostSettledSeat`); the open then
 * sends the JOIN_GAME or RECONNECT the transcript records right after it.
 */
function openedSteps(cursor: Cursor, context: DriveContext): Taken {
    const { at, label } = currentEvent(cursor);
    const next = cursor.events[cursor.index + 1];
    const identity =
        next?.kind === "sent" && next.at === at && isIdentity(next.message) ? next : null;
    const opening: ScenarioStep = {
        effects: identity === null ? [] : [sentEffect(identity.message, context.handoff)],
        event: { at, kind: "transport_opened" },
        label: label ?? identity?.label,
    };
    const reopening = context.asksAsItOpens ? [reopeningStep(at, context)] : [];
    return { covered: identity === null ? 1 : 2, steps: [...reopening, opening] };
}

/**
 * The ticks the live driver takes before `at`: one at each deadline the client holds that falls due earlier, each
 * expected to describe no effect, since everything the client sent on its own is in the transcript at its time.
 */
function ticksBefore(
    state: LiveClient,
    at: number,
): { readonly state: LiveClient; readonly steps: ScenarioStep[] } {
    const steps: ScenarioStep[] = [];
    let current = state;
    for (let due = nextDeadline(current); due !== null && due < at; due = nextDeadline(current)) {
        const step: ScenarioStep = { event: { at: due, kind: "tick" } };
        current = stepGameClient(current, step.event).state;
        if (nextDeadline(current) === due) {
            throw new Error(`A tick at ${due} left the client's deadline where it was`);
        }
        steps.push(step);
    }
    return { state: current, steps };
}

function advance(state: LiveClient, steps: readonly ScenarioStep[]): LiveClient {
    return steps.reduce((current, step) => stepGameClient(current, step.event).state, state);
}

/** The steps the transcript event at the cursor is taken in. */
function eventSteps(cursor: Cursor, context: DriveContext): Taken {
    const event = currentEvent(cursor);
    switch (event.kind) {
        case "opened": {
            return openedSteps(cursor, context);
        }
        case "received": {
            return { covered: 1, steps: [receivedStep(event, context.gameId)] };
        }
        case "sent": {
            const startConfirm = confirmsStart(cursor.events, cursor.index);
            return {
                covered: 1,
                steps: [sentStep(event, context.handoff, startConfirm)],
            };
        }
        case "closed": {
            const reopens = cursor.events.slice(cursor.index).some(({ kind }) => kind === "opened");
            const reopening =
                reopens && lostSettledSeat(context, event.at)
                    ? [reopeningStep(event.at, context)]
                    : [];
            return { covered: 1, steps: [closedStep(event, context.gameId), ...reopening] };
        }
        default: {
            return assertNever(event);
        }
    }
}

interface Driven extends Taken {
    readonly state: LiveClient;
}

/** Drive the client to the transcript event at `index` and through it: the ticks due before it, then its steps. */
function driveEvent(state: LiveClient, cursor: Cursor, context: DriveContext): Driven {
    const ticks = ticksBefore(state, currentEvent(cursor).at);
    const taken = eventSteps(cursor, context);
    return {
        covered: taken.covered,
        state: advance(ticks.state, taken.steps),
        steps: [...ticks.steps, ...taken.steps],
    };
}

/** Drive the client through the transcript from its start, returning the steps it is taken in. */
function drivenSteps(transcript: SeatTranscript, handoff: GameSessionData): ScenarioStep[] {
    const { events, gameId } = transcript;
    let { state } = startGameClient(gameId, handoff, events[0]?.at ?? 0);
    let context: DriveContext = { asksAsItOpens: false, gameId, handoff, heldFrom: null };
    const steps: ScenarioStep[] = [];
    for (let index = 0; index < events.length;) {
        const cursor = { events, index };
        const driven = driveEvent(state, cursor, context);
        ({ state } = driven);
        context = contextAfter(context, currentEvent(cursor));
        steps.push(...driven.steps);
        index += driven.covered;
    }
    return steps;
}

/**
 * The seat scenario a transcript describes. The converter drives the client as the live driver does, ticking at
 * each deadline the client holds before the transcript's next event; the effects it expects come only from the
 * transcript and the contract, never from the client under test: every message the transcript records sent, at its
 * recorded time (an answer or a round confirm as the intent choosing it, a message the client sends on its own as a
 * tick then, a JOIN_GAME or RECONNECT as the effect of the open before it, a RESYNC as the effect of a frame that did
 * not decode, reported), a socket reopened at its recorded open,
 * the handoff forgotten after a terminal close, and nothing else. An automatic send the client makes early, late or never is a
 * mismatch.
 */
export function seatScenarioFromTranscript(
    transcript: SeatTranscript,
    handoff: GameSessionData,
): SeatScenario {
    const { events, gameId, scenario, seat } = transcript;
    return {
        gameId,
        handoff,
        name: `${scenario} (seat ${seat})`,
        seat,
        startAt: events[0]?.at ?? 0,
        startEffects: [{ type: "open_socket", url: handoff.wsUrl }],
        steps: drivenSteps(transcript, handoff),
    };
}
