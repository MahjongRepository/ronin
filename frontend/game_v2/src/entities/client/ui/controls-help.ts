import { ControlsHelpKeys } from "@ronin/shared/controls-help";
import { type InputSetting } from "@ronin/shared/input-setting";
import { type TemplateResult, html } from "lit-html";

import { type PlayCommand } from "@/entities/client/model/play-ui";
import { PANEL_CONTROL_FOCUS_KEY } from "@/entities/table";
import { t } from "@/shared/i18n";
import { focusOnFirstRender, keepTabInside } from "@/shared/ui";

const CLOSE: PlayCommand = { kind: "close_controls" };

/**
 * The help over the board, opened from the settings menu: the keyboard and mouse controls (`ControlsHelpKeys`). Modal
 * while the page makes the rest inert: Close, in its head beside the title, takes the focus, so a short screen opens it
 * at its top; Tab stays on it, and Escape closes.
 */
export function ControlsHelp(
    input: InputSetting,
    onCommand: (command: PlayCommand) => void,
): TemplateResult {
    function onKeydown(event: KeyboardEvent): void {
        if (event.key === "Tab") {
            keepTabInside(event);
            return;
        }
        if (event.key === "Escape") {
            event.preventDefault();
            onCommand(CLOSE);
        }
    }
    return html`<div
        class="controls-help"
        role="dialog"
        aria-modal="true"
        aria-label=${t("game.help.title")}
        @keydown=${onKeydown}
    >
        <header class="controls-help__head">
            <p class="controls-help__title">${t("game.help.title")}</p>
            <button type="button" data-focus-key=${PANEL_CONTROL_FOCUS_KEY} class="secondary controls-help__close" ${focusOnFirstRender()} @click=${() => onCommand(CLOSE)}>
                ${t("common.close")}
            </button>
        </header>
        ${ControlsHelpKeys(input)}
    </div>`;
}
