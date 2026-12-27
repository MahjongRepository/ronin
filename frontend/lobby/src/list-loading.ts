import { type TemplateResult, html, nothing } from "lit-html";

import { type MessageKey, t } from "@/i18n";

export type ListLoadingShape = "rows" | "compact-rows" | "cards" | "entries";

function rowTemplate(): TemplateResult {
    return html`<div class="list-loading-row">
        <span class="list-loading-bar list-loading-bar--lead"></span>
        <span class="list-loading-bar list-loading-bar--body"></span>
        <span class="list-loading-bar list-loading-bar--tail"></span>
    </div>`;
}

function cardTemplate(): TemplateResult {
    return html`<div class="list-loading-card">
        <span class="list-loading-bar list-loading-bar--lead"></span>
        ${[1, 2, 3, 4].map(() => html`<span class="list-loading-bar list-loading-bar--body"></span>`)}
        <span class="list-loading-bar list-loading-bar--tail"></span>
    </div>`;
}

export function listLoadingTemplate(shape: ListLoadingShape, count: number): TemplateResult {
    const items = Array.from({ length: count }, () =>
        shape === "cards" ? cardTemplate() : rowTemplate(),
    );
    return html`<div class="list-loading list-loading--${shape}" role="status">
        <span class="lobby-visually-hidden">${t("common.loading")}</span>
        <div class="list-loading-items" aria-hidden="true">${items}</div>
    </div>`;
}

export function loadFailedTemplate(title: MessageKey, retry: () => void): TemplateResult {
    return html`<div class="lobby-empty lobby-empty--boxed" role="alert">
        <p class="lobby-empty-title">${t(title)}</p>
        <p class="lobby-empty-hint">
            <button type="button" class="lobby-empty-retry" @click=${retry}>
                ${t("current_games.retry")}
            </button>
        </p>
    </div>`;
}

export function lateLoadingLabel(label: string, isLoading: boolean): TemplateResult {
    return html`<span class="late-loading${isLoading ? " late-loading--on" : ""}"
        ><span class="late-loading-label">${label}</span>${
            isLoading
                ? html`<span class="late-loading-text">${t("common.loading")}</span>`
                : nothing
        }</span
    >`;
}
