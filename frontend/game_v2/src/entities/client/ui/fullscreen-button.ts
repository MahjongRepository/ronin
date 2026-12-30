import { type TemplateResult, html } from "lit-html";

import { t } from "@/shared/i18n";

interface FullscreenButtonProps {
    readonly onEnter: () => void;
}

function FullscreenIcon(): TemplateResult {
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
        <path d="M2.5 6v-3.5h3.5M10 2.5h3.5v3.5M13.5 10v3.5h-3.5M6 13.5h-3.5v-3.5" />
    </svg>`;
}

function keepFocusOnBoard(event: MouseEvent): void {
    event.preventDefault();
}

export function FullscreenButton({ onEnter }: FullscreenButtonProps): TemplateResult {
    const label = t("game.fullscreen.enter");
    return html`<button
        type="button"
        class="secondary fullscreen-button"
        title=${label}
        aria-label=${label}
        @mousedown=${keepFocusOnBoard}
        @click=${onEnter}
    >${FullscreenIcon()}</button>`;
}
