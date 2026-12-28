import { type TemplateResult, html } from "lit-html";

export function turboIcon(): TemplateResult {
    return html`<svg class="turbo-icon" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
        <path d="M9.5 1 3 9h4.2L6.5 15 13 7H8.8z" />
    </svg>`;
}
