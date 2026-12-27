import { type TemplateResult, html, nothing } from "lit-html";

import {
    AUTH_FIELD,
    type AuthField,
    type AuthFields,
    type AuthState,
    errorField,
} from "@/auth/state";
import { type MessageKey, t } from "@/i18n";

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

export function onSubmit(actions: AuthActions): (event: SubmitEvent) => void {
    return (event) => {
        event.preventDefault();
        const fields = readFields(event);
        if (fields !== null) {
            actions.submit(fields);
        }
    };
}

export function describedBy(...ids: (string | null)[]): string | typeof nothing {
    const present = ids.filter((id) => id !== null);
    return present.length > 0 ? present.join(" ") : nothing;
}

export function errorId(state: AuthState, field: AuthField): string | null {
    return errorField(state) === field ? FORM_ERROR_ID : null;
}

export function invalid(state: AuthState, field: AuthField): "true" | typeof nothing {
    return state.error?.field === field ? "true" : nothing;
}

export function autofocused(state: AuthState, field: AuthField): boolean {
    return (errorField(state) ?? AUTH_FIELD.USERNAME) === field;
}

export function errorAlert(
    state: AuthState,
    place: "email" | "top" = "top",
): TemplateResult | typeof nothing {
    const errorPlace =
        state.page === "register" && state.error?.field === AUTH_FIELD.EMAIL ? "email" : "top";
    if (state.error === null || errorPlace !== place) {
        return nothing;
    }
    return html`<div class="lobby-alert" role="alert" id=${FORM_ERROR_ID}>
        <p>${t(state.error.key, state.error.params)}</p>
    </div>`;
}

export function headingTemplate(
    title: string,
    otherPage: TemplateResult,
    subtitle: string | null,
): TemplateResult {
    return html`<div class="auth-head">
        <div class="auth-head-row"><h1>${title}</h1>${otherPage}</div>
        ${subtitle === null ? nothing : html`<p class="auth-subtitle">${subtitle}</p>`}
    </div>`;
}

export function otherPageLink(href: string, label: string): TemplateResult {
    return html`<a class="auth-switch" href=${href}>${label}</a>`;
}

export function credentialsButton(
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

export function passwordHelp(state: AuthState): string | typeof nothing {
    return state.limits
        ? t("auth.register.password_help", { count: state.limits.passwordMinLength })
        : nothing;
}

export function newPasswordInput(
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
