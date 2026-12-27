import { type TemplateResult, html, nothing } from "lit-html";

import { t } from "@/i18n";
import { type EmailState } from "@/settings/email";

export interface EmailActions {
    readonly confirm: (code: string) => void;
    readonly reload: () => void;
    readonly remove: () => void;
    readonly send: (email: string) => void;
    readonly setChanging: (changing: boolean) => void;
}

export const EMAIL_INPUT_ID = "account-email";
export const EMAIL_CODE_INPUT_ID = "account-email-code";

const ERROR_ID = "account-email-error";

function submitField(inputId: string, act: (value: string) => void): (event: SubmitEvent) => void {
    return (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const input =
            form instanceof HTMLFormElement
                ? form.querySelector<HTMLInputElement>(`#${inputId}`)
                : null;
        if (input !== null) {
            act(input.value);
        }
    };
}

function errorAlert(state: EmailState): TemplateResult | typeof nothing {
    return state.error === null
        ? nothing
        : html`<div class="lobby-alert" role="alert" id=${ERROR_ID}><p>${t(state.error)}</p></div>`;
}

function sendLabel(state: EmailState, label: string): string {
    return state.busy === "send" ? t("settings.email.sending") : label;
}

function addressForm(state: EmailState, actions: EmailActions): TemplateResult {
    const busy = state.busy !== null;
    return html`<form @submit=${submitField(EMAIL_INPUT_ID, actions.send)}>
        <label for=${EMAIL_INPUT_ID}
            >${t("settings.email.address_label")}
            <input
                type="email"
                id=${EMAIL_INPUT_ID}
                required
                autocomplete="email"
                aria-describedby=${state.error === null ? nothing : ERROR_ID}
            />
        </label>
        ${
            state.status?.confirmed === true
                ? html`<p class="lobby-muted settings-email__note">${t("settings.email.change_note")}</p>`
                : nothing
        }
        <div class="lobby-button-row">
            <button type="submit" ?disabled=${busy}>
                ${sendLabel(state, t("settings.email.send_code"))}
            </button>
            ${
                state.changing
                    ? html`<button
                          type="button"
                          class="outline secondary"
                          ?disabled=${busy}
                          @click=${() => actions.setChanging(false)}
                      >
                          ${t("settings.email.cancel")}
                      </button>`
                    : nothing
            }
        </div>
    </form>`;
}

function savedAddress(
    state: EmailState,
    actions: EmailActions,
    address: string,
    confirmed: boolean,
): TemplateResult {
    const busy = state.busy !== null;
    return html`<div class="settings-email__saved">
        <div class="settings-email__address">
            <strong>${address}</strong>
            <span class="settings-email__status ${confirmed ? "settings-email__status--confirmed" : ""}"
                >${t(confirmed ? "settings.email.confirmed" : "settings.email.unconfirmed")}</span
            >
        </div>
        <div class="settings-email__manage">
            <button
                type="button"
                class="outline secondary lobby-small-btn"
                ?disabled=${busy}
                @click=${() => actions.setChanging(true)}
            >
                ${t("settings.email.change")}
            </button>
            <button
                type="button"
                class="outline secondary lobby-small-btn"
                ?disabled=${busy}
                @click=${actions.remove}
            >
                ${t("settings.email.remove")}
            </button>
        </div>
    </div>`;
}

function codeForm(
    state: EmailState,
    actions: EmailActions,
    address: string,
    codeSent: boolean,
): TemplateResult {
    const busy = state.busy !== null;
    return html`<p class="lobby-muted" id="account-email-code-hint">${t(codeSent ? "settings.email.code_hint" : "settings.email.no_code_hint")}</p>
        <form @submit=${submitField(EMAIL_CODE_INPUT_ID, actions.confirm)}>
            <label for=${EMAIL_CODE_INPUT_ID}
                >${t("settings.email.code_label")}
                <input
                    type="text"
                    id=${EMAIL_CODE_INPUT_ID}
                    class="settings-email__code"
                    required
                    inputmode="numeric"
                    autocomplete="one-time-code"
                    aria-describedby="account-email-code-hint ${state.error === null ? "" : ERROR_ID}"
                />
            </label>
            <div class="lobby-button-row">
                <button type="submit" class=${codeSent ? "" : "outline secondary"} ?disabled=${busy}>${t("settings.email.confirm")}</button>
                <button
                    type="button"
                    class=${codeSent ? "outline secondary" : ""}
                    ?disabled=${busy}
                    @click=${() => actions.send(address)}
                >
                    ${sendLabel(state, t(codeSent ? "settings.email.send_again" : "settings.email.send_code"))}
                </button>
            </div>
        </form>`;
}

function emailBody(state: EmailState, actions: EmailActions): TemplateResult | typeof nothing {
    const { status } = state;
    if (state.loadFailed) {
        return html`<div class="lobby-alert" role="alert"><p>${t("settings.email.load_failed")}</p></div>
            <div class="lobby-button-row">
                <button type="button" @click=${actions.reload}>${t("settings.email.retry")}</button>
            </div>`;
    }
    if (status === null) {
        return nothing;
    }
    if (status.email === null || state.changing) {
        return addressForm(state, actions);
    }
    const saved = savedAddress(state, actions, status.email, status.confirmed);
    return status.confirmed
        ? saved
        : html`${saved} ${codeForm(state, actions, status.email, status.codeSent)}`;
}

export function emailTemplate(state: EmailState, actions: EmailActions): TemplateResult {
    return html`<div class="settings-email">
        <div>
            <h3>${t("settings.email.title")}</h3>
            <p class="lobby-muted">${t("settings.email.purpose")}</p>
        </div>
        ${errorAlert(state)} ${emailBody(state, actions)}
    </div>`;
}
