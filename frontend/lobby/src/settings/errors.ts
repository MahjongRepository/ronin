import { type ApiResult } from "@/api";
import { type MessageKey } from "@/i18n";

export const ACCOUNT_CHANGED = "account_changed";

export const ACCOUNT_CHANGED_TEXT: MessageKey = "settings.email.error.account_changed";

const EMAIL_ERROR_TEXT: ReadonlyMap<string, MessageKey> = new Map([
    ["email_invalid", "settings.email.error.email_invalid"],
    ["email_not_sent", "settings.email.error.email_not_sent"],
    ["email_rate_limited", "settings.email.error.email_rate_limited"],
    ["password_rate_limited", "settings.email.error.password_rate_limited"],
    ["wrong_password", "settings.email.error.wrong_password"],
    [ACCOUNT_CHANGED, ACCOUNT_CHANGED_TEXT],
]);

export function describeEmailFailure(result: ApiResult): MessageKey {
    const error = result.ok ? "invalid answer" : result.error;
    const known = EMAIL_ERROR_TEXT.get(error);
    if (known === undefined) {
        console.error("email request failed", error);
    }
    return known ?? "settings.email.error.failed";
}
