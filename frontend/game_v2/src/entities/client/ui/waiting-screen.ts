import { type TemplateResult, html } from "lit-html";

import { type PlayNotice } from "@/entities/client/model/board-notices";
import { type WaitingScreenView } from "@/entities/client/model/play-display";
import { type PlayCommand } from "@/entities/client/model/play-ui";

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
 * What the live page shows in the board's place until its table holds a game, under the page loader's tiles and line:
 * the notices whole, each with its action, and the debug log, if any. A failure ends on its own panel, with its way back.
 */
export function WaitingScreen(
    { notices }: WaitingScreenView,
    onCommand: (command: PlayCommand) => void,
    extra?: TemplateResult,
): TemplateResult {
    return html`<div class="waiting-screen">
        <div class="waiting-screen__notices" aria-live="polite">${notices.map((notice) => noticeLine(notice, onCommand))}</div>
        ${extra ?? ""}
    </div>`;
}
