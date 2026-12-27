import { type TemplateResult, html } from "lit-html";

export function checkIcon(): TemplateResult {
    return html`<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M3 8.5l3.25 3.25L13 5" />
    </svg>`;
}

export function crossIcon(): TemplateResult {
    return html`<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M4 4l8 8M12 4l-8 8" />
    </svg>`;
}
