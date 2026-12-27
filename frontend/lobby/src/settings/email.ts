import { type TemplateResult } from "lit-html";

import { type ApiResult, apiGet, apiPost, isRecord } from "@/api";
import { lastKnownUser } from "@/app/session";
import { type MessageKey } from "@/i18n";
import { EMAIL_CODE_INPUT_ID, EMAIL_INPUT_ID, emailTemplate } from "@/settings/email-ui";

export interface EmailStatus {
    readonly codeSent: boolean;
    readonly confirmed: boolean;
    readonly email: string | null;
    readonly username: string;
}

export type EmailAction = "confirm" | "remove" | "send";

export interface EmailState {
    busy: EmailAction | null;
    changing: boolean;
    error: MessageKey | null;
    loadFailed: boolean;
    loading: boolean;
    status: EmailStatus | null;
}

interface EmailContext {
    readonly focusEmpty: (inputId: string) => void;
    readonly isDisposed: () => boolean;
    readonly render: () => void;
}

const EMAIL_API: Readonly<Record<EmailAction, string>> = {
    confirm: "/api/lobby/email/confirm",
    remove: "/api/lobby/email/remove",
    send: "/api/lobby/email",
};

const ACCOUNT_CHANGED = "account_changed";
const CODE_EXPIRED = "email_code_expired";

const EMAIL_ERROR_TEXT: ReadonlyMap<string, MessageKey> = new Map([
    ["email_code_wrong", "settings.email.error.email_code_wrong"],
    ["email_invalid", "settings.email.error.email_invalid"],
    ["email_not_sent", "settings.email.error.email_not_sent"],
    ["email_rate_limited", "settings.email.error.email_rate_limited"],
    [ACCOUNT_CHANGED, "settings.email.error.account_changed"],
    [CODE_EXPIRED, "settings.email.error.email_code_expired"],
]);

function parseEmailStatus(data: unknown): EmailStatus | null {
    if (!isRecord(data)) {
        return null;
    }
    const { code_sent: codeSent, confirmed, email, username } = data;
    if (
        typeof codeSent !== "boolean" ||
        typeof confirmed !== "boolean" ||
        typeof username !== "string"
    ) {
        return null;
    }
    return email === null || typeof email === "string"
        ? { codeSent, confirmed, email, username }
        : null;
}

async function loadEmail(state: EmailState, context: EmailContext): Promise<void> {
    const result = await apiGet(EMAIL_API.send);
    if (context.isDisposed() || (result.ok && isRecord(result.data) && !result.data.has_account)) {
        return;
    }
    state.status = result.ok ? parseEmailStatus(result.data) : null;
    state.loading = false;
    state.loadFailed = state.status === null && lastKnownUser()?.isGuest !== true;
    if (state.status === null) {
        console.error("email not loaded", result.ok ? "invalid answer" : result.error);
    }
    context.render();
}

function describeFailure(result: ApiResult): MessageKey {
    const error = result.ok ? "invalid answer" : result.error;
    const known = EMAIL_ERROR_TEXT.get(error);
    if (known === undefined) {
        console.error("email request failed", error);
    }
    return known ?? "settings.email.error.failed";
}

function showAnswer(state: EmailState, result: ApiResult): void {
    state.busy = null;
    const status = result.ok ? parseEmailStatus(result.data) : null;
    if (status !== null) {
        state.status = status;
        state.changing = false;
        return;
    }
    state.error = describeFailure(result);
    if (!result.ok && result.error === CODE_EXPIRED && state.status !== null) {
        state.status = { ...state.status, codeSent: false };
    }
}

async function request(
    state: EmailState,
    context: EmailContext,
    action: EmailAction,
    body: Readonly<Record<string, string>>,
): Promise<void> {
    if (state.busy !== null || state.status === null) {
        return;
    }
    state.busy = action;
    state.error = null;
    context.render();
    const result = await apiPost(EMAIL_API[action], {
        ...body,
        username: state.status.username,
    });
    if (context.isDisposed()) {
        return;
    }
    showAnswer(state, result);
    if (!result.ok && result.error === ACCOUNT_CHANGED) {
        state.changing = false;
        await loadEmail(state, context);
        return;
    }
    context.render();
    if (action === "send" && result.ok) {
        context.focusEmpty(EMAIL_CODE_INPUT_ID);
    }
}

function digitsOf(code: string): string {
    return code.normalize("NFKC").replaceAll(/\D/gu, "");
}

export interface EmailSection {
    readonly available: () => boolean;
    readonly dispose: () => void;
    readonly loading: () => boolean;
    readonly template: () => TemplateResult;
}

export function startEmailSection(host: HTMLElement, render: () => void): EmailSection {
    const state: EmailState = {
        busy: null,
        changing: false,
        error: null,
        loadFailed: false,
        loading: true,
        status: null,
    };
    let disposed = false;
    const context: EmailContext = {
        focusEmpty: (inputId) => {
            const input = host.querySelector<HTMLInputElement>(`#${inputId}`);
            if (input !== null) {
                input.value = "";
                input.focus();
            }
        },
        isDisposed: () => disposed,
        render,
    };
    function setChanging(changing: boolean): void {
        state.changing = changing;
        state.error = null;
        render();
        if (changing) {
            context.focusEmpty(EMAIL_INPUT_ID);
        }
    }
    const actions = {
        confirm: (code: string) =>
            void request(state, context, "confirm", { code: digitsOf(code) }),
        reload: () => void loadEmail(state, context),
        remove: () => void request(state, context, "remove", {}),
        send: (email: string) => void request(state, context, "send", { email }),
        setChanging,
    };
    void loadEmail(state, context);
    return {
        available: () => state.status !== null || state.loadFailed,
        dispose: () => {
            disposed = true;
        },
        loading: () => state.loading,
        template: () => emailTemplate(state, actions),
    };
}
