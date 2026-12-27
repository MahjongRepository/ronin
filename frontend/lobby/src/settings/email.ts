import { type TemplateResult } from "lit-html";

import { type ApiResult, apiGet, apiPost, isRecord } from "@/api";
import { fetchSession, lastKnownUser } from "@/app/session";
import { type MessageKey } from "@/i18n";
import { EMAIL_INPUT_ID, PASSWORD_INPUT_ID, emailTemplate } from "@/settings/email-ui";
import { ACCOUNT_CHANGED, ACCOUNT_CHANGED_TEXT, describeEmailFailure } from "@/settings/errors";

export interface EmailStatus {
    readonly confirmed: boolean;
    readonly email: string | null;
    readonly linkSent: boolean;
    readonly username: string;
}

export type EmailAction = "remove" | "send";

export type EmailEdit = "change" | "remove";

export interface EmailState {
    busy: EmailAction | null;
    editing: EmailEdit | null;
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

type EmailAnswer = EmailStatus | "failed" | "no_account";

async function fetchEmail(): Promise<EmailAnswer> {
    const result = await apiGet(EMAIL_API.send);
    if (result.ok && isRecord(result.data) && result.data.has_account === false) {
        return "no_account";
    }
    const status = result.ok ? parseEmailStatus(result.data) : null;
    if (status === null) {
        console.error("email not loaded", result.ok ? "invalid answer" : result.error);
    }
    return status ?? "failed";
}

async function loadEmail(state: EmailState, context: EmailContext): Promise<void> {
    const answer = await fetchEmail();
    if (context.isDisposed()) {
        return;
    }
    state.loading = false;
    state.loadFailed = answer === "failed" && lastKnownUser()?.isGuest !== true;
    state.status = typeof answer === "string" ? null : answer;
    context.render();
}

async function refreshEmail(state: EmailState, context: EmailContext): Promise<void> {
    const shown = state.status;
    const answer = await fetchEmail();
    if (
        context.isDisposed() ||
        answer === "failed" ||
        state.status !== shown ||
        !awaitsLink(state)
    ) {
        return;
    }
    const status = answer === "no_account" ? null : answer;
    if (status?.username !== shown?.username) {
        state.error = ACCOUNT_CHANGED_TEXT;
        void fetchSession();
    } else if (status?.confirmed === true) {
        state.error = null;
    }
    state.status = status;
    context.render();
}

function showAnswer(state: EmailState, result: ApiResult): void {
    state.busy = null;
    const status = result.ok ? parseEmailStatus(result.data) : null;
    if (status !== null) {
        state.status = status;
        state.loadFailed = false;
        state.editing = null;
        return;
    }
    state.error = describeEmailFailure(result);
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
        state.editing = null;
        void fetchSession();
        await loadEmail(state, context);
        return;
    }
    context.render();
}

function awaitsLink({ busy, editing, status }: EmailState): boolean {
    return (
        busy === null && editing === null && status?.confirmed === false && status.email !== null
    );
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
        editing: null,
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
    function edit(editing: EmailEdit | null): void {
        state.editing = editing;
        state.error = null;
        render();
        const first = editing === "remove" ? PASSWORD_INPUT_ID : EMAIL_INPUT_ID;
        host.querySelector<HTMLInputElement>(`#${first}`)?.focus();
    }
    const actions = {
        edit,
        reload: () => void loadEmail(state, context),
        remove: (email: string, password: string) =>
            void request(state, context, "remove", { email, password }),
        send: (email: string, password: string) =>
            void request(state, context, "send", { email, password }),
    };
    function reloadWhenSeenAgain(): void {
        if (document.visibilityState === "visible" && awaitsLink(state)) {
            void refreshEmail(state, context);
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
