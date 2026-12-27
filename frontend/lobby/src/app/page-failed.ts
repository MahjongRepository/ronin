import { type TemplateResult, html } from "lit-html";

import { t } from "@/i18n";

export function pageFailedView(): TemplateResult {
    return html`<div class="lobby-alert" role="alert"><p>${t("common.page_failed")}</p></div>`;
}

/** For a page whose code did not load: only a new document asks for it again in every browser. */
export function pageCodeFailedView(): TemplateResult {
    return html`<div class="lobby-alert" role="alert">
        <p>${t("common.page_failed")}</p>
        <p>
            <button
                type="button"
                class="outline"
                @click=${() => window.location.reload()}
            >
                ${t("common.reload")}
            </button>
        </p>
    </div>`;
}
