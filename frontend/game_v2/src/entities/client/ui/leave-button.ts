import { type TemplateResult, html, nothing } from "lit-html";

import { LeaveIcon } from "./leave-icon";

/** A page's way out, which its button on the board and its settings menu both offer. */
export interface LeaveControlProps {
    readonly label: string;
    /** Whether a press asks first, in a dialog. */
    readonly asks: boolean;
    readonly onLeave: () => void;
}

function keepFocusOnBoard(event: MouseEvent): void {
    event.preventDefault();
}

/** The way out on the board itself, the cog's twin; a pointer's press takes no focus, so Space never presses it again. */
function LeaveButton({ asks, label, onLeave }: LeaveControlProps): TemplateResult {
    return html`<button
        type="button"
        class="secondary leave-button"
        title=${label}
        aria-label=${label}
        aria-haspopup=${asks ? "dialog" : nothing}
        @mousedown=${keepFocusOnBoard}
        @click=${onLeave}
    >${LeaveIcon("leave-button__icon")}</button>`;
}

export { LeaveButton };
