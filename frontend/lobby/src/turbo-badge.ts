import { type TemplateResult, html } from "lit-html";

import { TURBO, timerLabel } from "@/table-settings";
import { turboIcon } from "@/turbo-icon";

export function turboBadge(): TemplateResult {
    return html`<span class="turbo-badge">${turboIcon()}${timerLabel(TURBO)}</span>`;
}
