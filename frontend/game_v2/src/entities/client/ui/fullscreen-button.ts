import { type TemplateResult, html } from "lit-html";

import { type FullscreenOffer, type PlayCommand } from "@/entities/client/model/play-ui";
import { type MessageKey, t } from "@/shared/i18n";

interface FullscreenControl {
    readonly command: PlayCommand;
    readonly corners: string;
    readonly label: MessageKey;
}

const CONTROLS: Readonly<Record<FullscreenOffer, FullscreenControl>> = {
    enter: {
        command: { kind: "enter_fullscreen" },
        corners: "M2.5 6v-3.5h3.5M10 2.5h3.5v3.5M13.5 10v3.5h-3.5M6 13.5h-3.5v-3.5",
        label: "game.fullscreen.enter",
    },
    leave: {
        command: { kind: "leave_fullscreen" },
        corners: "M5.5 2v3.5h-3.5M14 5.5h-3.5v-3.5M10.5 14v-3.5h3.5M2 10.5h3.5v3.5",
        label: "game.fullscreen.leave",
    },
};

function FullscreenIcon(corners: string): TemplateResult {
    return html`<svg
        class="fullscreen-button__icon"
        viewBox="0 0 16 16"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
    >
        <path d=${corners} />
    </svg>`;
}

function keepFocusOnBoard(event: MouseEvent): void {
    event.preventDefault();
}

export function FullscreenButton(
    offer: FullscreenOffer,
    onCommand: (command: PlayCommand) => void,
): TemplateResult {
    const { command, corners, label } = CONTROLS[offer];
    return html`<button
        type="button"
        class="secondary fullscreen-button"
        title=${t(label)}
        aria-label=${t(label)}
        @mousedown=${keepFocusOnBoard}
        @click=${() => onCommand(command)}
    >${FullscreenIcon(corners)}</button>`;
}
