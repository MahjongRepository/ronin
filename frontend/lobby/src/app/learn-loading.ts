import { html, nothing, render } from "lit-html";

import { t } from "@/i18n";

export function renderLearnLoading(host: HTMLElement, isHub: boolean): void {
    const title = t("nav.learn");
    document.title = t("page.title.with_page", { page: title });
    render(
        html`<section class="lobby-section learn-page">${isHub ? html`<h1>${title}</h1>` : nothing}</section>`,
        host,
    );
}
