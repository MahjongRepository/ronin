import {
    claimGameSession,
    clearAllGameSessions,
    clearGameSession,
    getGameSession,
    storeGameSession,
} from "@ronin/shared/session-storage";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
});

describe("game session", () => {
    it("makes a new claim for every handoff of the same seat", () => {
        const first = claimGameSession("ws://a", "ticket-a", 0);
        const second = claimGameSession("ws://a", "ticket-a", 0);
        expect(first.claimId).not.toBe(second.claimId);
    });

    it("returns null when stored JSON is malformed", () => {
        sessionStorage.setItem("game_session:bad", "not-json{{{");
        expect(getGameSession("bad")).toBeNull();
    });

    it("returns null when fields have wrong types", () => {
        sessionStorage.setItem(
            "game_session:wrong",
            JSON.stringify({ claimId: "c", gameTicket: "t", seatVersion: -1, wsUrl: "ws://x" }),
        );
        expect(getGameSession("wrong")).toBeNull();
    });

    it("clearAllGameSessions removes every game's handoff and keeps the tab's other keys", () => {
        storeGameSession("game-a", claimGameSession("ws://a", "ticket-a", 0));
        storeGameSession("game-b", claimGameSession("ws://b", "ticket-b", 0));
        sessionStorage.setItem("other", "kept");
        clearAllGameSessions();
        expect(getGameSession("game-a")).toBeNull();
        expect(getGameSession("game-b")).toBeNull();
        expect(sessionStorage.getItem("other")).toBe("kept");
    });

    it("keeps, reads and clears nothing, without throwing, when the browser refuses session storage", () => {
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        vi.spyOn(globalThis, "sessionStorage", "get").mockImplementation(() => {
            throw new DOMException("refused", "SecurityError");
        });
        storeGameSession("game-1", claimGameSession("ws://a", "ticket-a", 0));
        clearGameSession("game-1");
        expect(getGameSession("game-1")).toBeNull();
    });
});
