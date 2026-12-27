import { type TemplateResult, html } from "lit-html";

export interface GuestWarning {
    readonly hint: (register: TemplateResult) => unknown;
    readonly registerLabel: string;
    readonly title: string;
}

export function guestWarningTemplate({ hint, registerLabel, title }: GuestWarning): TemplateResult {
    const next = new URLSearchParams({ next: window.location.pathname + window.location.search });
    const register = html`<a href="/register?${next.toString()}">${registerLabel}</a>`;
    return html`<div class="lobby-alert warning" role="status">
        <p>${title}</p>
        <p>${hint(register)}</p>
    </div>`;
}
