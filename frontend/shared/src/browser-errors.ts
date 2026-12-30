type ReportingApp = "game" | "lobby";

export type BrowserErrorCode =
    | "answer_invalid"
    | "game_draw_failed"
    | "game_failed"
    | "game_protocol_failure"
    | "page_failed"
    | "replay_damaged"
    | "replay_draw_failed"
    | "replay_failed"
    | "replay_unreadable"
    | "room_message_invalid"
    | "socket_message_invalid"
    | "uncaught_error"
    | "unhandled_rejection";

export const REPORTS_PER_PAGE = 5;
const MAX_ERROR_LENGTH = 300;
const MAX_STACK_LENGTH = 1500;
const STACK_FRAMES_PAST_THE_TEMPLATE_LIBRARY = 40;
const URL_QUERY_OR_FRAGMENT = /(?<address>https?:\/\/[^\s?#)]+)[?#][^\s:)]*/gu;
const SCRIPT_FOLDER = /https?:\/\/[^\s()]*\/(?=[\w-]+\.js:\d)/gu;

let reportingApp: ReportingApp | null = null;
const reported = new Set<string>();

function cut(text: string, length: number): string {
    return text.replaceAll(URL_QUERY_OR_FRAGMENT, "$<address>").slice(0, length);
}

function pageWithoutPlayerName(app: ReportingApp): string {
    const { pathname } = window.location;
    return app === "game" ? pathname : pathname.split("/").slice(0, 3).join("/");
}

function send(app: ReportingApp, code: BrowserErrorCode, error: string, stack: string): void {
    fetch("/api/lobby/browser-errors", {
        body: JSON.stringify({ app, code, error, page: pageWithoutPlayerName(app), stack }),
        headers: { "Content-Type": "application/json" },
        keepalive: true,
        method: "POST",
    }).catch(() => {});
}

export function reportBrowserError(code: BrowserErrorCode, error: unknown): void {
    const text = cut(String(error), MAX_ERROR_LENGTH);
    const key = `${code} ${text}`;
    if (reportingApp === null || reported.has(key) || reported.size >= REPORTS_PER_PAGE) {
        return;
    }
    reported.add(key);
    const stack = error instanceof Error ? (error.stack ?? "") : "";
    send(reportingApp, code, text, cut(stack.replaceAll(SCRIPT_FOLDER, ""), MAX_STACK_LENGTH));
}

function isFromOwnScript(error: unknown): boolean {
    return error instanceof Error && error.stack?.includes(`${window.location.origin}/`) === true;
}

export function watchBrowserErrors(app: ReportingApp): void {
    Object.assign(Error, { stackTraceLimit: STACK_FRAMES_PAST_THE_TEMPLATE_LIBRARY });
    reportingApp = app;
    window.addEventListener("error", ({ error }: ErrorEvent) => {
        if (isFromOwnScript(error)) {
            reportBrowserError("uncaught_error", error);
        }
    });
    window.addEventListener("unhandledrejection", ({ reason }) => {
        if (isFromOwnScript(reason)) {
            reportBrowserError("unhandled_rejection", reason);
        }
    });
}
