import { type TemplateResult, html, nothing } from "lit-html";

import { t } from "@/i18n";
import { type EmailEdit, type EmailState } from "@/settings/email";

export interface EmailActions {
    readonly reload: () => void;
    readonly edit: (editing: EmailEdit | null) => void;
    readonly remove: (email: string, password: string) => void;
    readonly send: (email: string, password: string) => void;
}

export const EMAIL_INPUT_ID = "account-email";
export const PASSWORD_INPUT_ID = "account-email-password";

const ERROR_ID = "account-email-error";

function onSubmit(
    act: (fields: { readonly email: string; readonly password: string }) => void,
): (event: SubmitEvent) => void {
    return (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        if (form instanceof HTMLFormElement) {
            const data = new FormData(form);
            act({
                email: String(data.get("email") ?? ""),
                password: String(data.get("password") ?? ""),
            });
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

function passwordField(state: EmailState): TemplateResult {
    return html`<label for=${PASSWORD_INPUT_ID}
        >${t("settings.email.password_label")}
        <input
            type="password"
            id=${PASSWORD_INPUT_ID}
            name="password"
            required
            autocomplete="current-password"
            aria-describedby=${state.error === null ? nothing : ERROR_ID}
        />
    </label>`;
}

function cancelButton(state: EmailState, actions: EmailActions): TemplateResult {
    return html`<button
        type="button"
        class="outline secondary"
        ?disabled=${state.busy !== null}
        @click=${() => actions.edit(null)}
    >
        ${t("settings.email.cancel")}
    </button>`;
}

function addressForm(state: EmailState, actions: EmailActions): TemplateResult {
    const replacesConfirmed = state.status?.confirmed === true;
    return html`<form @submit=${onSubmit(({ email, password }) => actions.send(email, password))}>
        <label for=${EMAIL_INPUT_ID}
            >${t(replacesConfirmed ? "settings.email.new_address_label" : "settings.email.address_label")}
            <input
                type="email"
                id=${EMAIL_INPUT_ID}
                name="email"
                required
                autocomplete="email"
                aria-describedby=${state.error === null ? nothing : ERROR_ID}
            />
        </label>
        ${
            replacesConfirmed
                ? html`${passwordField(state)}
                      <p class="lobby-muted settings-email__note">${t("settings.email.change_note")}</p>`
                : nothing
        }
        <div class="lobby-button-row">
            <button type="submit" ?disabled=${state.busy !== null}>
                ${sendLabel(state, t("settings.email.send_link"))}
            </button>
            ${state.editing === null ? nothing : cancelButton(state, actions)}
        </div>
    </form>`;
}

function removalForm(state: EmailState, actions: EmailActions, address: string): TemplateResult {
    return html`<form @submit=${onSubmit(({ password }) => actions.remove(address, password))}>
        <p class="lobby-muted settings-email__note">
            ${t("settings.email.remove_note", { email: address })}
        </p>
        ${passwordField(state)}
        <div class="lobby-button-row">
            <button type="submit" ?disabled=${state.busy !== null}>
                ${t("settings.email.remove_email")}
            </button>
            ${cancelButton(state, actions)}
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
                @click=${() => actions.edit("change")}
            >
                ${t("settings.email.change")}
            </button>
            <button
                type="button"
                class="outline secondary lobby-small-btn"
                ?disabled=${busy}
                @click=${() => (confirmed ? actions.edit("remove") : actions.remove(address, ""))}
            >
                ${t("settings.email.remove")}
            </button>
        </div>
    </div>`;
}

function linkTemplate(
    state: EmailState,
    actions: EmailActions,
    address: string,
    linkSent: boolean,
): TemplateResult {
    return html`<p class="lobby-muted">${t(linkSent ? "settings.email.link_hint" : "settings.email.no_link_hint")}</p>
        <div class="lobby-button-row">
            <button
                type="button"
                class=${linkSent ? "outline secondary" : ""}
                ?disabled=${state.busy !== null}
                @click=${() => actions.send(address, "")}
            >
                ${sendLabel(state, t(linkSent ? "settings.email.send_again" : "settings.email.send_link"))}
            </button>
        </div>`;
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
    if (status.email === null || state.editing === "change") {
        return addressForm(state, actions);
    }
    if (state.editing === "remove") {
        return removalForm(state, actions, status.email);
    }
    const saved = savedAddress(state, actions, status.email, status.confirmed);
    return status.confirmed
        ? saved
        : html`${saved} ${linkTemplate(state, actions, status.email, status.linkSent)}`;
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
