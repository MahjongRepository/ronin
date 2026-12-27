import { type TemplateResult, html } from "lit-html";

/** A door with an arrow out of it: leaving. */
export function LeaveIcon(className: string): TemplateResult {
    return html`<svg
        class=${className}
        viewBox="0 0 16 16"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
    >
        <path d="M6.5 2.5h-3.5v11h3.5" />
        <path d="M7 8h6.5M11 5.5l2.5 2.5-2.5 2.5" />
    </svg>`;
}
