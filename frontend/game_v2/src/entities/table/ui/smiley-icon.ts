import { type TemplateResult, html, nothing, svg } from "lit-html";

/** A smiling face, the stickers' icon, in `className`; `crossed` strikes it through, for stickers hidden. */
function SmileyIcon(className: string, crossed = false): TemplateResult {
    return html`<svg class=${className} viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2" />
        <circle cx="9" cy="10" r="1.4" fill="currentColor" />
        <circle cx="15" cy="10" r="1.4" fill="currentColor" />
        <path
            d="M8 14.2c1 1.6 2.4 2.4 4 2.4s3-.8 4-2.4"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
        />
        ${
            crossed
                ? svg`<path d="M3.5 20.5L20.5 3.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" />`
                : nothing
        }
    </svg>`;
}

export { SmileyIcon };
