import { type TemplateResult, html } from "lit-html";

export function chevronIcon(): TemplateResult {
    return html`<svg
        class="lobby-menu-chevron"
        viewBox="0 0 16 16"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round"
    >
        <path d="M4 6l4 4 4-4" />
    </svg>`;
}
