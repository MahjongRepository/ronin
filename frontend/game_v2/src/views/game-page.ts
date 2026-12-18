import { type TemplateResult, html, nothing } from "lit-html";
import { type Ref, ref } from "lit-html/directives/ref.js";

import {
    type LiveClient,
    type LiveEvent,
    PageRotatePanel,
    PlayBoard,
    type PlayCommand,
    type PlayDisplay,
    type PlayUi,
    RotatePanel,
    WaitingScreen,
    describeClientStatus,
    playDisplay,
} from "@/entities/client";
import { type HandoffRecovery } from "@/shared/api";
import { type Clock } from "@/shared/clock";
import { type Locale, type WindScript, t } from "@/shared/i18n";
import { type SetBoardAppearance, assertNever } from "@/shared/lib";
import { EVENT_TYPE, LOG_TYPE_SYSTEM, LOG_TYPE_UNKNOWN, WIRE_KEY } from "@/shared/protocol";

export const MAX_LOG_ENTRIES = 500;
export const LOG_TYPE_ERROR = "error";
export const LOG_TYPE_SENT = "sent";

const EVENT_NAMES: ReadonlyMap<number, string> = new Map(
    Object.entries(EVENT_TYPE).map(([name, type]) => [type, name.toLowerCase()]),
);

/** A line of the debug log, formatted once when it is added; it lives in the view, never in the client state. */
export interface LogEntry {
    readonly at: number;
    readonly kind: string;
    readonly text: string;
}

function wireTypeName(raw: Readonly<Record<string, unknown>>): string {
    const sessionType = raw[WIRE_KEY.SESSION_TYPE];
    if (typeof sessionType === "string") {
        return sessionType;
    }
    const eventType = raw[WIRE_KEY.EVENT_TYPE];
    return typeof eventType === "number"
        ? (EVENT_NAMES.get(eventType) ?? `t=${eventType}`)
        : LOG_TYPE_UNKNOWN;
}

/** What the lobby's answer for the player's game says, without the ticket it carries. */
function describeRecovery(recovery: HandoffRecovery): string {
    switch (recovery.kind) {
        case "found": {
            return `Game session found: ${recovery.gameId}`;
        }
        case "missing": {
            return "No game session";
        }
        case "failed": {
            return `Game session lookup failed: ${recovery.detail}`;
        }
        default: {
            return assertNever(recovery);
        }
    }
}

/** The system line of the debug log for the transport's events and the lobby's answer for the handoff. */
function systemLogText(
    event: Extract<
        LiveEvent,
        {
            kind:
                | "transport_opened"
                | "transport_closed"
                | "transport_error"
                | "frame_undecodable"
                | "handoff_recovered";
        }
    >,
): string {
    switch (event.kind) {
        case "transport_opened": {
            return "Connection opened";
        }
        case "transport_closed": {
            return `Connection closed (${event.code} ${event.reason})`;
        }
        case "transport_error": {
            return `Transport error: ${event.detail}`;
        }
        case "frame_undecodable": {
            return `Undecodable frame: ${event.detail}`;
        }
        case "handoff_recovered": {
            return describeRecovery(event.recovery);
        }
        default: {
            return assertNever(event);
        }
    }
}

/** The log line an event adds, or null for one that only moves time or carries an intent. */
export function logEntryFor(event: LiveEvent): LogEntry | null {
    const { at } = event;
    switch (event.kind) {
        case "server_message": {
            const text = JSON.stringify(event.raw, null, 2);
            return { at, kind: wireTypeName(event.raw), text };
        }
        case "transport_opened":
        case "transport_closed":
        case "transport_error":
        case "frame_undecodable":
        case "handoff_recovered": {
            return { at, kind: LOG_TYPE_SYSTEM, text: systemLogText(event) };
        }
        case "tick":
        case "intent": {
            return null;
        }
        default: {
            return assertNever(event);
        }
    }
}

function logEntryTemplate(entry: LogEntry): TemplateResult {
    return html`
        <div class="log-entry log-${entry.kind}">
            <span class="log-time">[${new Date(entry.at).toISOString().slice(11, 23)}]</span>
            <span class="log-type">${entry.kind}</span>
            <pre class="log-raw">${entry.text}</pre>
        </div>
    `;
}

export function logTemplate(
    log: readonly LogEntry[],
    panel: Ref<HTMLElement>,
    state: LiveClient,
): TemplateResult {
    return html`<details class="game-log">
        <summary>Log: ${describeClientStatus(state).label}</summary>
        <div class="log-panel" ${ref(panel)}>
            <div class="log-entries">${log.map(logEntryTemplate)}</div>
        </div>
    </details>`;
}
/** Where the game's end leads: the game history, and this game's replay from a seat. */
export interface GameLinks {
    readonly history: string;
    readonly replay: (seat: number | null) => string;
}

interface GameViewProps {
    readonly clock: Clock;
    readonly links: GameLinks;
    readonly log: readonly LogEntry[] | null;
    readonly state: LiveClient;
    readonly ui: PlayUi;
    readonly panel: Ref<HTMLElement>;
    readonly onCommand: (command: PlayCommand) => void;
    readonly onLanguage: (locale: Locale) => void;
    readonly onWinds: (script: WindScript) => void;
    readonly onBoardAppearance: SetBoardAppearance;
    /** The board is ready but stays under the loader until the loader's minimum showing ends. */
    readonly holdingBoard: boolean;
}

/**
 * The live game: its board, played from the viewer's seat, with the page's controls in its corner, and the rotate
 * panel the stylesheet shows in its place in a portrait viewport, rendered from the same state so its status
 * and countdown stay current while it is hidden.
 */
export function gameTemplate(props: GameViewProps): TemplateResult {
    const { links, log, onCommand, onLanguage, onBoardAppearance, onWinds, panel, state, ui } =
        props;
    const display: PlayDisplay = playDisplay(state, ui);
    const menuExtra = log === null ? undefined : logTemplate(log, panel, state);
    const waiting = display.awaitingTable || props.holdingBoard;
    const board = waiting
        ? WaitingScreen(display, onCommand, menuExtra)
        : PlayBoard({
              clock: props.clock,
              display,
              links: { history: links.history, replay: links.replay(state.viewerSeat) },
              menuExtra,
              onBoardAppearance,
              onCommand,
              onLanguage,
              onWinds,
          });
    return html`
        <div
            class="game ${waiting ? "game--loading page-loading" : ""}"
            data-motion=${waiting && !display.animationsOn ? "off" : nothing}
        >
            <div class="game__rotate">${RotatePanel(display, onCommand)}</div>
            <div class="game__play board-page">
                <div class="board-page__board">${board}</div>
            </div>
        </div>
    `;
}

/** The page once even its failed state could not be drawn: why, and a reload, with nothing of the board. */
export function brokenTemplate(onReload: () => void): TemplateResult {
    return html`
        ${PageRotatePanel()}
        <div class="game game--broken" role="alert">
            <p>${t("game.page.broken")}</p>
            <button type="button" @click=${onReload}>${t("common.reload")}</button>
        </div>
    `;
}
