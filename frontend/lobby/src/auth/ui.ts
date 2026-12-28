import { type TemplateResult, html, nothing, render } from "lit-html";

import { LEARN_SHOWN } from "@/app/learn-shown";
import {
    type AuthActions,
    autofocused,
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
import { forgotTemplate, resetTemplate } from "@/auth/recovery-ui";
import { AUTH_FIELD, type AuthPage, type AuthState, nextQuery } from "@/auth/state";
import { type MessageKey, t, tParts } from "@/i18n";

function onGuest(actions: AuthActions): (event: SubmitEvent) => void {
    return (event) => {
        event.preventDefault();
        actions.startGuest();
    };
}

function legalNotice(): TemplateResult {
    return html`<p class="auth-legal">
        ${tParts("auth.legal.notice", {
            privacy: html`<a href="/privacy">${t("auth.legal.privacy_link")}</a>`,
            terms: html`<a href="/terms">${t("auth.legal.terms_link")}</a>`,
        })}
    </p>`;
}

function loginForm(state: AuthState, actions: AuthActions): TemplateResult {
    const { limits } = state;
    return html`<form @submit=${onSubmit(actions)}>
        <label for="username"
            >${t("auth.field.username")}
            <input
                type="text"
                id="username"
                name="username"
                .value=${state.username}
                required
                minlength=${limits?.usernameMinLength ?? nothing}
                maxlength=${limits?.usernameMaxLength ?? nothing}
                autocomplete="username"
                autocapitalize="none"
                spellcheck="false"
                aria-invalid=${invalid(state, AUTH_FIELD.USERNAME)}
                aria-describedby=${describedBy(errorId(state, AUTH_FIELD.USERNAME))}
                ?autofocus=${autofocused(state, AUTH_FIELD.USERNAME)}
        /></label>
        <label for="password"
            >${t("auth.field.password")}
            <input
                type="password"
                id="password"
                name="password"
                required
                autocomplete="current-password"
                aria-invalid=${invalid(state, AUTH_FIELD.PASSWORD)}
                aria-describedby=${describedBy(errorId(state, AUTH_FIELD.PASSWORD))}
                ?autofocus=${autofocused(state, AUTH_FIELD.PASSWORD)}
        /></label>
        <p class="auth-forgot"><a href="/forgot-password">${t("auth.login.forgot_link")}</a></p>
        ${credentialsButton(state, "auth.login.submit", "auth.login.submitting")}
    </form>`;
}

function guestForm(state: AuthState, actions: AuthActions): TemplateResult {
    return html`<form class="auth-guest" @submit=${onGuest(actions)}>
        <button
            type="submit"
            class="outline"
            aria-describedby="guest-note"
            aria-busy=${state.startingGuest ? "true" : "false"}
            aria-disabled=${state.submitting ? "true" : "false"}
            >${state.startingGuest ? t("auth.guest.starting") : t("auth.guest.button")}</button
        >
        <p class="auth-note" id="guest-note">${t("auth.guest.note")}</p>
    </form>`;
}

function learnNotice(): TemplateResult | typeof nothing {
    if (!LEARN_SHOWN) {
        return nothing;
    }
    return html`<p class="auth-learn">
        ${tParts("auth.login.learn", {
            learn: html`<a href="/learn">${t("auth.login.learn_link")}</a>`,
        })}
    </p>`;
}

function loginTemplate(state: AuthState, actions: AuthActions): TemplateResult {
    return html`<article class="auth-card">
        ${headingTemplate(
            t("auth.login.title"),
            otherPageLink(`/register${nextQuery(state)}`, t("auth.login.register_link")),
            null,
        )}
        ${learnNotice()} ${errorAlert(state)}
        ${loginForm(state, actions)} ${guestForm(state, actions)} ${legalNotice()}
    </article>`;
}

function usernameHelp(state: AuthState): string | typeof nothing {
    const { limits } = state;
    return limits
        ? t("auth.register.username_help", {
              max: limits.usernameMaxLength,
              min: limits.usernameMinLength,
          })
        : nothing;
}

function registerForm(state: AuthState, actions: AuthActions): TemplateResult {
    const { limits } = state;
    return html`<form @submit=${onSubmit(actions)}>
        <label for="username"
            >${t("auth.field.username")}
            <input
                type="text"
                id="username"
                name="username"
                .value=${state.username}
                required
                minlength=${limits?.usernameMinLength ?? nothing}
                maxlength=${limits?.usernameMaxLength ?? nothing}
                autocomplete="username"
                autocapitalize="none"
                spellcheck="false"
                aria-invalid=${invalid(state, AUTH_FIELD.USERNAME)}
                aria-describedby=${describedBy(
                    "username-help",
                    errorId(state, AUTH_FIELD.USERNAME),
                )}
                ?autofocus=${autofocused(state, AUTH_FIELD.USERNAME)}
            />
            <small id="username-help">${usernameHelp(state)}</small>
        </label>
        <label for="password"
            >${t("auth.field.password")} ${newPasswordInput(state, AUTH_FIELD.PASSWORD, "password-help")}
            <small id="password-help">${passwordHelp(state)}</small>
        </label>
        <label for="confirm_password"
            >${t("auth.field.confirm_password")}
            ${newPasswordInput(state, AUTH_FIELD.CONFIRM_PASSWORD, null)}
        </label>
        <label for="email"
            >${t("auth.field.email_optional")}
            <input
                type="email"
                id="email"
                name="email"
                .value=${state.email}
                autocomplete="email"
                aria-invalid=${invalid(state, AUTH_FIELD.EMAIL)}
                aria-describedby=${describedBy("email-help", errorId(state, AUTH_FIELD.EMAIL))}
                ?autofocus=${autofocused(state, AUTH_FIELD.EMAIL)}
            />
            <small id="email-help">${t("auth.register.email_help")}</small>
        </label>
        ${errorAlert(state, "email")}
        ${credentialsButton(state, "auth.register.submit", "auth.register.submitting")}
    </form>`;
}

function registerTemplate(state: AuthState, actions: AuthActions): TemplateResult {
    return html`<article class="auth-card">
        ${headingTemplate(
            t("auth.register.title"),
            otherPageLink(`/login${nextQuery(state)}`, t("auth.register.log_in_link")),
            t("auth.register.subtitle"),
        )}
        ${errorAlert(state)} ${registerForm(state, actions)} ${legalNotice()}
    </article>`;
}

interface AuthPageView {
    readonly template: (state: AuthState, actions: AuthActions) => TemplateResult;
    readonly title: MessageKey;
}

const AUTH_PAGES: Readonly<Record<AuthPage, AuthPageView>> = {
    forgot: { template: forgotTemplate, title: "auth.forgot.title" },
    login: { template: loginTemplate, title: "auth.login.title" },
    register: { template: registerTemplate, title: "auth.register.title" },
    reset: { template: resetTemplate, title: "auth.reset.title" },
};

export function renderAuth(host: HTMLElement, state: AuthState, actions: AuthActions): void {
    const { template, title } = AUTH_PAGES[state.page];
    document.title = t("page.title.with_page", { page: t(title) });
    render(template(state, actions), host);
}
