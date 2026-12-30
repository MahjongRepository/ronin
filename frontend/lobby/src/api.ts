import { reportBrowserError } from "@ronin/shared/browser-errors";

import { readCsrfToken, storeCsrfToken } from "@/app/page-meta";
import { noticeSlowAnswer } from "@/connection-notice";

export type ApiResult =
    | { readonly ok: true; readonly data: unknown }
    | { readonly ok: false; readonly error: string; readonly data?: unknown };

export const API_ERROR = {
    CSRF_INVALID: "csrf_invalid",
    NETWORK: "network_error",
    UNAUTHORIZED: "unauthorized",
} as const;

const HTTP_UNAUTHORIZED = 401;
const DEFAULT_ANSWER_TIMEOUT_MS = 30_000;
const NETWORK_FAILURE: ApiResult = { error: API_ERROR.NETWORK, ok: false };

export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isCount(value: unknown): value is number {
    return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

export function readString(message: Record<string, unknown>, key: string): string | null {
    const value = message[key];
    return typeof value === "string" && value !== "" ? value : null;
}

async function readText(response: Response, path: string): Promise<string | null> {
    try {
        return await response.text();
    } catch (error: unknown) {
        console.error(`${path} answer not read`, error);
        return null;
    }
}

function parseBody(text: string): unknown {
    try {
        return JSON.parse(text) as unknown;
    } catch (error: unknown) {
        if (error instanceof SyntaxError) {
            return null;
        }
        throw error;
    }
}

function errorCode(body: unknown, status: number): string {
    return isRecord(body) && typeof body.error === "string" ? body.error : `http_${String(status)}`;
}

function sendToLogin(): void {
    const next = window.location.pathname + window.location.search;
    window.location.replace(`/login?next=${encodeURIComponent(next)}`);
}

function keepFreshCsrfToken(body: unknown): void {
    if (isRecord(body) && typeof body.csrf_token === "string") {
        storeCsrfToken(body.csrf_token);
    }
}

async function fetchResponse(path: string, init: RequestInit): Promise<Response | null> {
    try {
        return await fetch(path, { ...init, credentials: "same-origin" });
    } catch (error: unknown) {
        console.error(`${init.method ?? "GET"} ${path} failed`, error);
        return null;
    }
}

function unauthorizedResult(): ApiResult {
    sendToLogin();
    return { error: API_ERROR.UNAUTHORIZED, ok: false };
}

function failedResult(response: Response, body: unknown): ApiResult {
    const error = errorCode(body, response.status);
    if (error === API_ERROR.CSRF_INVALID) {
        keepFreshCsrfToken(body);
    }
    return { data: body, error, ok: false };
}

async function send(path: string, init: RequestInit): Promise<ApiResult> {
    const signal = init.signal ?? AbortSignal.timeout(DEFAULT_ANSWER_TIMEOUT_MS);
    const response = await fetchResponse(path, { ...init, signal });
    if (response === null) {
        return NETWORK_FAILURE;
    }
    if (response.status === HTTP_UNAUTHORIZED) {
        return unauthorizedResult();
    }
    const text = await readText(response, path);
    if (text === null) {
        return NETWORK_FAILURE;
    }
    const body = parseBody(text);
    return response.ok ? { data: body, ok: true } : failedResult(response, body);
}

let pendingPosts = 0;

/** Whether an answer to a POST, from any part of the page, is still awaited. */
export function hasPendingPost(): boolean {
    return pendingPosts > 0;
}

async function postOnce(path: string, body: unknown, signal?: AbortSignal): Promise<ApiResult> {
    pendingPosts += 1;
    try {
        return await send(path, {
            body: JSON.stringify(body),
            headers: { "Content-Type": "application/json", "X-CSRF-Token": readCsrfToken() },
            method: "POST",
            signal,
        });
    } finally {
        pendingPosts -= 1;
    }
}

export async function fetchPageHtml(path: string): Promise<string | null> {
    const response = await fetchResponse(path, {
        headers: { Accept: "text/html" },
        method: "GET",
        signal: AbortSignal.timeout(DEFAULT_ANSWER_TIMEOUT_MS),
    });
    if (response === null) {
        return null;
    }
    if (!response.ok) {
        console.error(`GET ${path} answered ${String(response.status)}`);
        return null;
    }
    return readText(response, path);
}

export function logFailedRequest(what: string, result: ApiResult): void {
    if (!result.ok) {
        console.error(what, result.error);
        return;
    }
    console.error(what, "invalid answer");
    reportBrowserError("answer_invalid", new Error(what));
}

export function apiGet(path: string): Promise<ApiResult> {
    return noticeSlowAnswer(send(path, { method: "GET" }));
}

export async function apiPost(
    path: string,
    body: unknown,
    signal?: AbortSignal,
): Promise<ApiResult> {
    const result = await postOnce(path, body, signal);
    if (!result.ok && result.error === API_ERROR.CSRF_INVALID) {
        return postOnce(path, body, signal);
    }
    return result;
}
