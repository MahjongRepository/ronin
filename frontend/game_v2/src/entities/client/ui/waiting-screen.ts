import { type TemplateResult, html, nothing } from "lit-html";

import { type PlayNotice } from "@/entities/client/model/board-notices";
import { type WaitingScreenView } from "@/entities/client/model/play-display";
import { type PlayCommand } from "@/entities/client/model/play-ui";
import { t } from "@/shared/i18n";

import { LeaveConfirm } from "./session-panels";

function noticeLine(
    { action, kind, text, tone }: PlayNotice,
    onCommand: (command: PlayCommand) => void,
): TemplateResult {
    const button =
        action === undefined
            ? ""
            : html`<button
                  type="button"
                  class="secondary waiting-screen__action"
                  @click=${() => onCommand(action.command)}
              >
                  ${action.label}
              </button>`;
    return html`<p class="waiting-screen__notice waiting-screen__notice--${tone}" data-notice=${kind}>
        <span class="waiting-screen__notice-text">${text}</span>${button}
    </p>`;
}

/**
 * When the waiting screen shows, from its mount: the rest of the page loader's delay, negative once the loader has
 * shown that long, so the screen comes in step with the loader's own fade; and the debug log it holds, if any.
 */
export interface WaitingScreenOptions {
    readonly delayMs: number;
    readonly extra?: TemplateResult;
}

/**
 * What the live page shows in the board's place until its table holds a game, under the page loader's tiles and line:
 * the notices whole, each with its action, and the way back. It shows when the loader does, so a quick start shows
 * neither; the leave question leaves nothing else to press.
 */
export function WaitingScreen(
    { leave, notices }: WaitingScreenView,
    onCommand: (command: PlayCommand) => void,
    { delayMs, extra }: WaitingScreenOptions,
): TemplateResult {
    return html`<div class="waiting-screen" style="--waiting-delay: ${delayMs}ms">
        <div class="waiting-screen__notices" aria-live="polite" ?inert=${leave.confirming}>${notices.map((notice) => noticeLine(notice, onCommand))}</div>
        ${leave.confirming ? LeaveConfirm(onCommand) : ""}
        <button
            type="button"
            class="secondary waiting-screen__leave"
            ?hidden=${leave.confirming}
            aria-haspopup=${leave.command.kind === "ask_leave" ? "dialog" : nothing}
            @click=${() => onCommand(leave.command)}
        >
            ${t("common.back_to_lobby")}
        </button>
        ${extra ?? ""}
    </div>`;
}
