import { type TemplateResult, html, nothing } from "lit-html";

import {
    type AuthActions,
    credentialsButton,
    describedBy,
    errorAlert,
    errorId,
    headingTemplate,
    invalid,
    newPasswordInput,
    onSubmit,
    otherPageLink,
    passwordHelp,
} from "@/auth/form-ui";
import { AUTH_FIELD, type AuthState } from "@/auth/state";
import { t } from "@/i18n";

function forgotForm(state: AuthState, actions: AuthActions): TemplateResult {
    return html`<form @submit=${onSubmit(actions)}>
        <label for="email"
            >${t("auth.field.email")}
            <input
                type="email"
                id="email"
                name="email"
                .value=${state.email}
                required
                autocomplete="email"
                aria-invalid=${invalid(state, AUTH_FIELD.EMAIL)}
                aria-describedby=${describedBy(errorId(state, AUTH_FIELD.EMAIL))}
                autofocus
            />
        </label>
        ${credentialsButton(state, "auth.forgot.submit", "auth.forgot.submitting")}
    </form>`;
}

function linkSentTemplate(state: AuthState): TemplateResult {
    return html`<div role="status">
        <p>${t("auth.forgot.sent", { email: state.email })}</p>
        <p class="auth-note">${t("auth.forgot.sent_hint")}</p>
    </div>`;
}

export function forgotTemplate(state: AuthState, actions: AuthActions): TemplateResult {
    return html`<article class="auth-card">
        ${headingTemplate(
            t("auth.forgot.title"),
            otherPageLink("/login", t("auth.register.log_in_link")),
            state.linkSent ? null : t("auth.forgot.subtitle"),
        )}
        ${errorAlert(state)} ${state.linkSent ? linkSentTemplate(state) : forgotForm(state, actions)}
    </article>`;
}

export function resetTemplate(state: AuthState, actions: AuthActions): TemplateResult {
    return html`<article class="auth-card">
        ${headingTemplate(
            t("auth.reset.title"),
            otherPageLink("/forgot-password", t("auth.reset.new_link")),
            state.linkExpired ? null : t("auth.reset.subtitle"),
        )}
        ${errorAlert(state)}
        ${
            state.linkExpired
                ? nothing
                : html`<form @submit=${onSubmit(actions)}>
                      <label for="password"
                          >${t("auth.field.new_password")}
                          ${newPasswordInput(state, AUTH_FIELD.PASSWORD, "password-help")}
                          <small id="password-help">${passwordHelp(state)}</small>
                      </label>
                      <label for="confirm_password"
                          >${t("auth.field.confirm_password")}
                          ${newPasswordInput(state, AUTH_FIELD.CONFIRM_PASSWORD, null)}
                      </label>
                      ${credentialsButton(state, "auth.reset.submit", "auth.reset.submitting")}
                  </form>`
        }
    </article>`;
}
