import { clearAllGameSessions } from "@ronin/shared/session-storage";

import { type ApiResult, apiGet, apiPost } from "@/api";
import { fetchSession } from "@/app/session";
import { RESET_LINK_EXPIRED, describeAuthFailure } from "@/auth/errors";
import {
    type AuthFields,
    type AuthState,
    parseAccountLimits,
    parseSignedInNext,
} from "@/auth/state";

export interface AuthViewContext {
    readonly isDisposed: () => boolean;
    readonly render: () => void;
    readonly showError: () => void;
}

const AUTH_API = {
    forgot: "/api/lobby/auth/forgot-password",
    guest: "/api/lobby/auth/guest",
    login: "/api/lobby/auth/login",
    register: "/api/lobby/auth/register",
    reset: "/api/lobby/auth/reset-password",
} as const;

export async function loadLimits(state: AuthState, context: AuthViewContext): Promise<void> {
    const result = await apiGet("/api/lobby/session");
    if (context.isDisposed()) {
        return;
    }
    const limits = result.ok ? parseAccountLimits(result.data) : null;
    if (limits === null) {
        console.error("account limits not loaded", result.ok ? "invalid answer" : result.error);
        return;
    }
    state.limits = limits;
    context.render();
}

interface SignInRequest {
    readonly body: Readonly<Record<string, string | null>>;
    readonly path: string;
}

function finishSignIn(state: AuthState, context: AuthViewContext, result: ApiResult): void {
    const next = result.ok ? parseSignedInNext(result.data) : null;
    if (context.isDisposed()) {
        if (next !== null) {
            void fetchSession();
        }
        return;
    }
    if (next !== null) {
        window.location.replace(next);
        return;
    }
    state.submitting = false;
    state.startingGuest = false;
    state.error = describeAuthFailure(result);
    state.linkExpired = state.error === RESET_LINK_EXPIRED;
    context.showError();
}

async function signIn(
    state: AuthState,
    context: AuthViewContext,
    request: SignInRequest,
): Promise<void> {
    if (state.submitting) {
        return;
    }
    state.submitting = true;
    context.render();
    clearAllGameSessions();
    const result = await apiPost(request.path, { ...request.body, next: state.next });
    finishSignIn(state, context, result);
}

function resetToken(): string {
    return window.location.hash.slice(1);
}

export function refuseMissingResetToken(state: AuthState): void {
    if (state.page === "reset" && resetToken() === "") {
        state.linkExpired = true;
        state.error = RESET_LINK_EXPIRED;
    }
}

async function requestResetLink(state: AuthState, context: AuthViewContext): Promise<void> {
    state.submitting = true;
    context.render();
    const result = await apiPost(AUTH_API.forgot, { email: state.email });
    if (context.isDisposed()) {
        return;
    }
    state.submitting = false;
    state.linkSent = result.ok;
    state.error = result.ok ? null : describeAuthFailure(result);
    context.showError();
}

export function submitCredentials(
    state: AuthState,
    context: AuthViewContext,
    fields: AuthFields,
): Promise<void> {
    if (state.submitting) {
        return Promise.resolve();
    }
    state.username = fields.username;
    state.email = fields.email;
    const { confirmPassword, email, password, username } = fields;
    switch (state.page) {
        case "forgot": {
            return requestResetLink(state, context);
        }
        case "login": {
            return signIn(state, context, { body: { password, username }, path: AUTH_API.login });
        }
        case "register": {
            return signIn(state, context, {
                body: { confirm_password: confirmPassword, email, password, username },
                path: AUTH_API.register,
            });
        }
        case "reset": {
            return signIn(state, context, {
                body: { confirm_password: confirmPassword, password, token: resetToken() },
                path: AUTH_API.reset,
            });
        }
    }
}

export async function startGuestSession(state: AuthState, context: AuthViewContext): Promise<void> {
    if (state.submitting) {
        return;
    }
    state.startingGuest = true;
    await signIn(state, context, { body: {}, path: AUTH_API.guest });
}
