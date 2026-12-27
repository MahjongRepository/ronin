import { type TemplateResult, html } from "lit-html";
import { styleMap } from "lit-html/directives/style-map.js";

export function barTemplate(value: number, target: number): TemplateResult {
    const filled = `${String(Math.min(value / target, 1) * 100)}%`;
    return html`<span class="lobby-progress-bar" aria-hidden="true"
        ><span class="lobby-progress-bar-fill" style=${styleMap({ width: filled })}></span
    ></span>`;
}
