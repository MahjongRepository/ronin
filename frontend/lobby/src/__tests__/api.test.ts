import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { apiGet, apiPost } from "@/api";
import { SLOW_REQUEST_MS } from "@/connection-notice";

function jsonResponse(status: number, body: unknown): Response {
    return Response.json(body, { status });
}

function setMetaToken(token: string): void {
    const meta = document.createElement("meta");
    meta.name = "csrf-token";
    meta.content = token;
    document.head.append(meta);
}

function sentCsrfTokens(fetchMock: ReturnType<typeof vi.fn>): unknown[] {
    return fetchMock.mock.calls.map(([, init]) => {
        const { headers } = init as RequestInit;
        return (headers as Record<string, string>)["X-CSRF-Token"];
    });
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.head.replaceChildren();
    history.replaceState(null, "", "/");
});

describe("apiPost", () => {
    it("retries once with the fresh token a csrf_invalid answer carries", async () => {
        setMetaToken("stale");
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(
                jsonResponse(403, { csrf_token: "fresh", error: "csrf_invalid" }),
            )
            .mockResolvedValueOnce(jsonResponse(201, { room_id: "r1" }));
        vi.stubGlobal("fetch", fetchMock);

        const result = await apiPost("/api/lobby/rooms", {});

        expect(result).toEqual({ data: { room_id: "r1" }, ok: true });
        expect(sentCsrfTokens(fetchMock)).toEqual(["stale", "fresh"]);
    });
});

describe("apiGet", () => {
    it("says that the connection is slow while an answer is long in coming, and stops once it is here", async () => {
        vi.useFakeTimers();
        onTestFinished(() => void vi.useRealTimers());
        const answerMs = SLOW_REQUEST_MS + 1000;
        const pending = new Promise<Response>((resolve) => {
            setTimeout(() => resolve(jsonResponse(200, {})), answerMs);
        });
        vi.stubGlobal("fetch", vi.fn().mockReturnValue(pending));

        const result = apiGet("/api/lobby/rooms");
        vi.advanceTimersByTime(SLOW_REQUEST_MS);
        expect(document.querySelector(".connection-notice")?.textContent).toBe("Slow connection");

        vi.advanceTimersByTime(answerMs - SLOW_REQUEST_MS);
        await result;
        expect(document.querySelector(".connection-notice")).toBeNull();
    });

    it("answers a network error when the body breaks off after the headers", async () => {
        const brokenBody = new Response(
            new ReadableStream({
                start(controller) {
                    controller.error(new TypeError("connection lost"));
                },
            }),
        );
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(brokenBody));
        vi.spyOn(console, "error").mockImplementation(() => {});

        expect(await apiGet("/api/lobby/rooms")).toEqual({ error: "network_error", ok: false });
    });

    it("answers a network error when the server never answers", async () => {
        const deadline = new AbortController();
        vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
        vi.stubGlobal(
            "fetch",
            vi.fn(
                (_path: string, init?: RequestInit) =>
                    new Promise<Response>((_resolve, reject) => {
                        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
                    }),
            ),
        );
        vi.spyOn(console, "error").mockImplementation(() => {});

        const result = apiGet("/api/lobby/rooms");
        deadline.abort();

        expect(await result).toEqual({ error: "network_error", ok: false });
    });

    it("sends a 401 to the login page with the current path and query as next", async () => {
        history.replaceState(null, "", "/games?page=2");
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(401, { error: "x" })));
        const replace = vi.spyOn(window.location, "replace").mockImplementation(() => {});

        const result = await apiGet("/api/lobby/rooms");

        expect(result).toEqual({ error: "unauthorized", ok: false });
        expect(replace).toHaveBeenCalledExactlyOnceWith("/login?next=%2Fgames%3Fpage%3D2");
    });
});
