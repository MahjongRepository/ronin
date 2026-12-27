import { type TemplateResult } from "lit-html";

import { type ApiResult, apiGet, apiPost, isRecord } from "@/api";
import { lastKnownUser } from "@/app/session";
import { type MessageKey } from "@/i18n";
import { EMAIL_INPUT_ID, emailTemplate } from "@/settings/email-ui";

export interface EmailStatus {
    readonly confirmed: boolean;
    readonly email: string | null;
    readonly linkSent: boolean;
    readonly username: string;
}

export type EmailAction = "remove" | "send";

export interface EmailState {
    busy: EmailAction | null;
    changing: boolean;
    error: MessageKey | null;
    loadFailed: boolean;
    loading: boolean;
    status: EmailStatus | null;
}

interface EmailContext {
    readonly isDisposed: () => boolean;
    readonly render: () => void;
}

const EMAIL_API: Readonly<Record<EmailAction, string>> = {
    remove: "/api/lobby/email/remove",
    send: "/api/lobby/email",
};

const ACCOUNT_CHANGED = "account_changed";

const EMAIL_ERROR_TEXT: ReadonlyMap<string, MessageKey> = new Map([
    ["email_invalid", "settings.email.error.email_invalid"],
    ["email_not_sent", "settings.email.error.email_not_sent"],
    ["email_rate_limited", "settings.email.error.email_rate_limited"],
    [ACCOUNT_CHANGED, "settings.email.error.account_changed"],
]);

function parseEmailStatus(data: unknown): EmailStatus | null {
    if (!isRecord(data)) {
        return null;
    }
    const { confirmed, email, link_sent: linkSent, username } = data;
    if (
        typeof linkSent !== "boolean" ||
        typeof confirmed !== "boolean" ||
        typeof username !== "string"
    ) {
        return null;
    }
    return email === null || typeof email === "string"
        ? { confirmed, email, linkSent, username }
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
}

function awaitsLink({ busy, changing, status }: EmailState): boolean {
    return busy === null && !changing && status?.confirmed === false && status.email !== null;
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
        isDisposed: () => disposed,
        render,
    };
    function setChanging(changing: boolean): void {
        state.changing = changing;
        state.error = null;
        render();
        if (changing) {
            host.querySelector<HTMLInputElement>(`#${EMAIL_INPUT_ID}`)?.focus();
        }
    }
    const actions = {
        reload: () => void loadEmail(state, context),
        remove: () => void request(state, context, "remove", {}),
        send: (email: string) => void request(state, context, "send", { email }),
        setChanging,
    };
    function reloadWhenSeenAgain(): void {
        if (document.visibilityState === "visible" && awaitsLink(state)) {
            void loadEmail(state, context);
        }
    }
    document.addEventListener("visibilitychange", reloadWhenSeenAgain);
    void loadEmail(state, context);
    return {
        available: () => state.status !== null || state.loadFailed,
        dispose: () => {
            disposed = true;
            document.removeEventListener("visibilitychange", reloadWhenSeenAgain);
        },
        loading: () => state.loading,
        template: () => emailTemplate(state, actions),
    };
}
