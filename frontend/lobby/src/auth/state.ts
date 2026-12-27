import { type Params } from "@ronin/shared/i18n";

import { isRecord } from "@/api";
import { type MessageKey } from "@/i18n";

export type AuthPage = "forgot" | "login" | "register" | "reset";

export const AUTH_FIELD = {
    CONFIRM_PASSWORD: "confirm_password",
    EMAIL: "email",
    PASSWORD: "password",
    USERNAME: "username",
} as const;

export type AuthField = (typeof AUTH_FIELD)[keyof typeof AUTH_FIELD];

export interface AccountLimits {
    readonly passwordMaxLength: number;
    readonly passwordMinLength: number;
    readonly usernameMaxLength: number;
    readonly usernameMinLength: number;
}

export interface AuthFormError {
    readonly field: AuthField | null;
    readonly key: MessageKey;
    readonly params: Params;
}

export interface AuthState {
    email: string;
    error: AuthFormError | null;
    limits: AccountLimits | null;
    linkExpired: boolean;
    linkSent: boolean;
    readonly next: string | null;
    readonly page: AuthPage;
    startingGuest: boolean;
    submitting: boolean;
    username: string;
}

export interface AuthFields {
    readonly confirmPassword: string | null;
    readonly email: string;
    readonly password: string;
    readonly username: string;
}

const DEFAULT_ERROR_FIELD: Readonly<Record<AuthPage, AuthField>> = {
    forgot: AUTH_FIELD.EMAIL,
    login: AUTH_FIELD.PASSWORD,
    register: AUTH_FIELD.USERNAME,
    reset: AUTH_FIELD.PASSWORD,
};

export function createAuthState(page: AuthPage, url: URL, sessionSeed: unknown): AuthState {
    return {
        email: "",
        error: null,
        limits: parseAccountLimits(sessionSeed),
        linkExpired: false,
        linkSent: false,
        next: url.searchParams.get("next"),
        page,
        startingGuest: false,
        submitting: false,
        username: "",
    };
}

export function nextQuery(state: AuthState): string {
    return state.next ? `?${new URLSearchParams({ next: state.next }).toString()}` : "";
}

export function errorField(state: AuthState): AuthField | null {
    if (state.error === null) {
        return null;
    }
    return state.error.field ?? DEFAULT_ERROR_FIELD[state.page];
}

function isLength(value: unknown): value is number {
    return Number.isInteger(value) && Number(value) > 0;
}

export function parseAccountLimits(data: unknown): AccountLimits | null {
    if (!isRecord(data) || !isRecord(data.limits)) {
        return null;
    }
    const {
        password_max_length: passwordMaxLength,
        password_min_length: passwordMinLength,
        username_max_length: usernameMaxLength,
        username_min_length: usernameMinLength,
    } = data.limits;
    if (
        !isLength(usernameMinLength) ||
        !isLength(usernameMaxLength) ||
        !isLength(passwordMinLength) ||
        !isLength(passwordMaxLength)
    ) {
        return null;
    }
    return { passwordMaxLength, passwordMinLength, usernameMaxLength, usernameMinLength };
}

export function parseSignedInNext(data: unknown): string | null {
    return isRecord(data) && typeof data.next === "string" && data.next.startsWith("/")
        ? data.next
        : null;
}
