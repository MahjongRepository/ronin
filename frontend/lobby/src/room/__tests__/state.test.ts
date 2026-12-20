import { describe, expect, test } from "vitest";

import { createRoomState, getMyReadyState } from "@/room/state";

describe("getMyReadyState", () => {
    test("finds the human player among bots with same name", () => {
        const state = createRoomState(true);
        state.currentPlayerName = "Alice";
        state.players = [
            { is_bot: true, is_owner: false, name: "Alice", ready: true },
            { is_bot: false, is_owner: false, name: "Alice", ready: false },
        ];
        expect(getMyReadyState(state)).toBe(false);
    });
});
