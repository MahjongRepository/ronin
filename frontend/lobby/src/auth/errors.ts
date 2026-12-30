import { type Params } from "@ronin/shared/i18n";

import { API_ERROR, type ApiResult, isRecord, logFailedRequest } from "@/api";
import { AUTH_FIELD, type AuthField, type AuthFormError } from "@/auth/state";
import { type MessageKey, reportI18nError } from "@/i18n";

const AUTH_ERROR_TEXT: ReadonlyMap<string, MessageKey> = new Map([
    ["account_not_saved", "auth.error.account_not_saved"],
    ["bot_name_pattern", "auth.error.bot_name_pattern"],
    ["email_invalid", "auth.error.email_invalid"],
    ["human_account", "auth.error.human_account"],
    ["password_bytes", "auth.error.password_bytes"],
    ["password_length", "auth.error.password_length"],
    ["username_length", "auth.error.username_length"],
    ["username_pattern", "auth.error.username_pattern"],
    ["username_reserved_prefix", "auth.error.username_reserved_prefix"],
    ["username_taken", "auth.error.username_taken"],
    ["wrong_credentials", "auth.error.wrong_credentials"],
]);

const FAILED: AuthFormError = { field: null, key: "auth.form.failed", params: {} };

function parseParams(value: unknown): Params | null {
    if (!isRecord(value)) {
        return null;
    }
    const params: Record<string, string | number> = {};
    for (const [name, param] of Object.entries(value)) {
        if (typeof param !== "string" && typeof param !== "number") {
            return null;
        }
        params[name] = param;
    }
    return params;
}

function parseField(value: unknown): AuthField | null {
    return Object.values(AUTH_FIELD).find((field) => field === value) ?? null;
}

function authErrorOf(data: unknown): AuthFormError {
    const code = isRecord(data) ? data.code : undefined;
    const key = typeof code === "string" ? AUTH_ERROR_TEXT.get(code) : undefined;
    const params = isRecord(data) ? parseParams(data.params) : null;
    if (key === undefined || params === null) {
        reportI18nError(`auth.error.${String(code)}`, "unknown auth error code");
        return FAILED;
    }
    return { field: isRecord(data) ? parseField(data.field) : null, key, params };
}

export const RESET_LINK_EXPIRED: AuthFormError = {
    field: null,
    key: "auth.reset.expired",
    params: {},
};

export function describeAuthFailure(result: ApiResult): AuthFormError {
    if (result.ok) {
        logFailedRequest("sign-in failed", result);
        return FAILED;
    }
    switch (result.error) {
        case "auth_error": {
            return authErrorOf(result.data);
        }
        case "passwords_mismatch": {
            return {
                field: AUTH_FIELD.CONFIRM_PASSWORD,
                key: "auth.form.passwords_mismatch",
                params: {},
            };
        }
        case "guest_rate_limited": {
            return { field: null, key: "auth.form.guest_rate_limited", params: {} };
        }
        case "email_invalid": {
            return {
                field: AUTH_FIELD.EMAIL,
                key: "settings.email.error.email_invalid",
                params: {},
            };
        }
        case "email_rate_limited": {
            return { field: null, key: "auth.forgot.rate_limited", params: {} };
        }
        case "reset_link_expired": {
            return RESET_LINK_EXPIRED;
        }
        case API_ERROR.CSRF_INVALID: {
            return { field: null, key: "auth.form.session_expired", params: {} };
        }
        default: {
            console.error("sign-in failed", result.error);
            return FAILED;
        }
    }
}
