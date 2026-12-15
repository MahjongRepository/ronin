import { type TemplateResult, html } from "lit-html";

export function hintedText(text: string, hint: string): TemplateResult {
    const lastWord = text.lastIndexOf(" ") + 1;
    return html`${text.slice(0, lastWord)}<span class="hint-tail"
            >${text.slice(lastWord)}<button type="button" class="hint" aria-label=${hint}></button
        ></span>`;
}
