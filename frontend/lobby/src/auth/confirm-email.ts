import { type MountedView } from "@ronin/shared/router";
import { type TemplateResult, html, render as renderTemplate } from "lit-html";

import { type ApiResult, apiPost, isRecord } from "@/api";
import { lastKnownUser } from "@/app/session";
import { t } from "@/i18n";

const ACCOUNT_SETTINGS = "/settings?tab=account";

function accountSettingsLink(): string {
    return lastKnownUser()?.isGuest === true
        ? `/login?next=${encodeURIComponent(ACCOUNT_SETTINGS)}`
        : ACCOUNT_SETTINGS;
}

type Confirmation =
    | { readonly email: string; readonly step: "confirmed"; readonly username: string }
    | { readonly step: "confirming" | "expired" | "failed" };

function describeAnswer(result: ApiResult): Confirmation {
    if (!result.ok) {
        return { step: result.error === "email_link_expired" ? "expired" : "failed" };
    }
    const { email, username } = isRecord(result.data) ? result.data : {};
    return typeof email === "string" && typeof username === "string"
        ? { email, step: "confirmed", username }
        : { step: "failed" };
}

function confirmationTemplate(confirmation: Confirmation, retry: () => void): TemplateResult {
    switch (confirmation.step) {
        case "confirmed": {
            const { email, username } = confirmation;
            return html`<p role="status">${t("auth.confirm_email.confirmed", { email, username })}</p>
                <a href="/" class="lobby-link-btn">${t("auth.confirm_email.open_lobby")}</a>`;
        }
        case "confirming": {
            return html`<p role="status">${t("auth.confirm_email.confirming")}</p>`;
        }
        case "expired": {
            return html`<div class="lobby-alert" role="alert"><p>${t("auth.confirm_email.expired")}</p></div>
                <a href=${accountSettingsLink()} class="lobby-link-btn">${t("auth.confirm_email.open_settings")}</a>`;
        }
        case "failed": {
            return html`<div class="lobby-alert" role="alert"><p>${t("settings.email.error.failed")}</p></div>
                <button type="button" @click=${retry}>${t("settings.email.retry")}</button>`;
        }
    }
}

export function mountConfirmEmailView(host: HTMLElement): MountedView {
    let confirmation: Confirmation = { step: "confirming" };
    let disposed = false;

    function render(): void {
        const title = t("auth.confirm_email.title");
        document.title = t("page.title.with_page", { page: title });
        renderTemplate(
            html`<article class="auth-card">
                <div class="auth-head"><div class="auth-head-row"><h1>${title}</h1></div></div>
                ${confirmationTemplate(confirmation, () => void confirm())}
            </article>`,
            host,
        );
    }

    async function confirm(): Promise<void> {
        confirmation = { step: "confirming" };
        render();
        const token = window.location.hash.slice(1);
        const answer = await apiPost("/api/lobby/email/confirm", { token });
        if (!disposed) {
            confirmation = describeAnswer(answer);
            render();
        }
    }

    void confirm();
    return {
        rerender: render,
        unmount: () => {
            disposed = true;
        },
    };
}
