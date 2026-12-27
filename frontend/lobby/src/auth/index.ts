import { type MountedView } from "@ronin/shared/router";

import {
    loadLimits,
    refuseMissingResetToken,
    startGuestSession,
    submitCredentials,
} from "@/auth/handlers";
import {
    type AuthFields,
    type AuthPage,
    type AuthState,
    createAuthState,
    errorField,
} from "@/auth/state";
import { renderAuth } from "@/auth/ui";

function focusFirstField(host: HTMLElement): void {
    host.querySelector<HTMLInputElement>("form input")?.focus();
}

function clearPasswordsAndFocusErrorField(host: HTMLElement, state: AuthState): void {
    for (const input of host.querySelectorAll<HTMLInputElement>("input[type=password]")) {
        input.value = "";
    }
    const field = errorField(state);
    if (field !== null) {
        host.querySelector<HTMLInputElement>(`#${field}`)?.focus();
    }
}

function mountAuthView(
    host: HTMLElement,
    page: AuthPage,
    url: URL,
    sessionSeed: unknown,
): MountedView {
    const state = createAuthState(page, url, sessionSeed);
    refuseMissingResetToken(state);
    let disposed = false;
    const context = {
        isDisposed: () => disposed,
        render,
        showError: () => {
            render();
            clearPasswordsAndFocusErrorField(host, state);
        },
    };
    const actions = {
        startGuest: () => void startGuestSession(state, context),
        submit: (fields: AuthFields) => void submitCredentials(state, context, fields),
    };

    function render(): void {
        renderAuth(host, state, actions);
    }

    render();
    focusFirstField(host);
    if (state.limits === null) {
        void loadLimits(state, context);
    }
    return {
        rerender: render,
        unmount: () => {
            disposed = true;
        },
    };
}

type AuthViewMount = (host: HTMLElement, url: URL, sessionSeed: unknown) => MountedView;

function authViewMount(page: AuthPage): AuthViewMount {
    return (host, url, sessionSeed) => mountAuthView(host, page, url, sessionSeed);
}

export const mountForgotPasswordView = authViewMount("forgot");
export const mountLoginView = authViewMount("login");
export const mountRegisterView = authViewMount("register");
export const mountResetPasswordView = authViewMount("reset");
export { mountConfirmEmailView } from "@/auth/confirm-email";
