import { type TemplateResult, html, nothing, render } from "lit-html";

import {
    AUTH_FIELD,
    type AuthField,
    type AuthFields,
    type AuthState,
    errorField,
    nextQuery,
} from "@/auth/state";
import { type MessageKey, t, tParts } from "@/i18n";

export interface AuthActions {
    readonly startGuest: () => void;
    readonly submit: (fields: AuthFields) => void;
}

const FORM_ERROR_ID = "form-error";

function readFields(event: SubmitEvent): AuthFields | null {
    const form = event.currentTarget;
    if (!(form instanceof HTMLFormElement)) {
        return null;
    }
    const data = new FormData(form);
    const confirmPassword = data.get(AUTH_FIELD.CONFIRM_PASSWORD);
    return {
        confirmPassword: typeof confirmPassword === "string" ? confirmPassword : null,
        email: String(data.get(AUTH_FIELD.EMAIL) ?? ""),
        password: String(data.get(AUTH_FIELD.PASSWORD) ?? ""),
        username: String(data.get(AUTH_FIELD.USERNAME) ?? ""),
    };
}

function onSubmit(actions: AuthActions): (event: SubmitEvent) => void {
    return (event) => {
        event.preventDefault();
        const fields = readFields(event);
        if (fields !== null) {
            actions.submit(fields);
        }
    };
}

function onGuest(actions: AuthActions): (event: SubmitEvent) => void {
    return (event) => {
        event.preventDefault();
        actions.startGuest();
    };
}

function describedBy(...ids: (string | null)[]): string | typeof nothing {
    const present = ids.filter((id) => id !== null);
    return present.length > 0 ? present.join(" ") : nothing;
}

function errorId(state: AuthState, field: AuthField): string | null {
    return errorField(state) === field ? FORM_ERROR_ID : null;
}

function invalid(state: AuthState, field: AuthField): "true" | typeof nothing {
    return state.error?.field === field ? "true" : nothing;
}

function autofocused(state: AuthState, field: AuthField): boolean {
    return (errorField(state) ?? AUTH_FIELD.USERNAME) === field;
}

function errorAlert(state: AuthState, place: "email" | "top"): TemplateResult | typeof nothing {
    const errorPlace = state.error?.field === AUTH_FIELD.EMAIL ? "email" : "top";
    if (state.error === null || errorPlace !== place) {
        return nothing;
    }
    return html`<div class="lobby-alert" role="alert" id=${FORM_ERROR_ID}>
        <p>${t(state.error.key, state.error.params)}</p>
    </div>`;
}

function headingTemplate(
    title: string,
    otherPage: TemplateResult,
    subtitle: string | null,
): TemplateResult {
    return html`<div class="auth-head">
        <div class="auth-head-row"><h1>${title}</h1>${otherPage}</div>
        ${subtitle === null ? nothing : html`<p class="auth-subtitle">${subtitle}</p>`}
    </div>`;
}

function otherPageLink(href: string, label: string): TemplateResult {
    return html`<a class="auth-switch" href=${href}>${label}</a>`;
}

function legalNotice(): TemplateResult {
    return html`<p class="auth-legal">
        ${tParts("auth.legal.notice", {
            privacy: html`<a href="/privacy">${t("auth.legal.privacy_link")}</a>`,
            terms: html`<a href="/terms">${t("auth.legal.terms_link")}</a>`,
        })}
    </p>`;
}

function credentialsButton(
    state: AuthState,
    label: MessageKey,
    busyLabel: MessageKey,
): TemplateResult {
    const busy = state.submitting && !state.startingGuest;
    return html`<button
        type="submit"
        aria-busy=${busy ? "true" : "false"}
        aria-disabled=${state.submitting ? "true" : "false"}
    >
        ${t(busy ? busyLabel : label)}
    </button>`;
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

function loginTemplate(state: AuthState, actions: AuthActions): TemplateResult {
    return html`<article class="auth-card">
        ${headingTemplate(
            t("auth.login.title"),
            otherPageLink(`/register${nextQuery(state)}`, t("auth.login.register_link")),
            null,
        )}
        ${errorAlert(state, "top")}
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

function passwordHelp(state: AuthState): string | typeof nothing {
    return state.limits
        ? t("auth.register.password_help", { count: state.limits.passwordMinLength })
        : nothing;
}

function newPasswordInput(
    state: AuthState,
    field: AuthField,
    helpId: string | null,
): TemplateResult {
    const { limits } = state;
    return html`<input
        type="password"
        id=${field}
        name=${field}
        required
        minlength=${limits?.passwordMinLength ?? nothing}
        maxlength=${limits?.passwordMaxLength ?? nothing}
        autocomplete="new-password"
        aria-invalid=${invalid(state, field)}
        aria-describedby=${describedBy(helpId, errorId(state, field))}
        ?autofocus=${autofocused(state, field)}
    />`;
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
        ${errorAlert(state, "top")} ${registerForm(state, actions)} ${legalNotice()}
    </article>`;
}

export function renderAuth(host: HTMLElement, state: AuthState, actions: AuthActions): void {
    const titleKey = state.page === "login" ? "auth.login.title" : "auth.register.title";
    document.title = t("page.title.with_page", { page: t(titleKey) });
    const template =
        state.page === "login" ? loginTemplate(state, actions) : registerTemplate(state, actions);
    render(template, host);
}
