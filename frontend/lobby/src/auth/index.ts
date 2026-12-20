import { type MountedView } from "@ronin/shared/router";

import { loadLimits, startGuestSession, submitCredentials } from "@/auth/handlers";
import {
    AUTH_FIELD,
    type AuthFields,
    type AuthPage,
    type AuthState,
    createAuthState,
    errorField,
} from "@/auth/state";
import { renderAuth } from "@/auth/ui";

function focusUsername(host: HTMLElement): void {
    host.querySelector<HTMLInputElement>(`#${AUTH_FIELD.USERNAME}`)?.focus();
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
    focusUsername(host);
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

export function mountLoginView(host: HTMLElement, url: URL, sessionSeed: unknown): MountedView {
    return mountAuthView(host, "login", url, sessionSeed);
}

export function mountRegisterView(host: HTMLElement, url: URL, sessionSeed: unknown): MountedView {
    return mountAuthView(host, "register", url, sessionSeed);
}
