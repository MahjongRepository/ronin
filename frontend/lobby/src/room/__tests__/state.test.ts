import { describe, expect, test } from "vitest";

import { createRoomState, describeStartBlocker, getMyReadyState } from "@/room/state";

describe("getMyReadyState", () => {
    test("returns true when the player is ready", () => {
        const state = createRoomState();
        state.currentPlayerName = "Alice";
        state.players = [{ is_bot: false, is_owner: false, name: "Alice", ready: true }];
        expect(getMyReadyState(state)).toBe(true);
    });

    test("finds the human player among bots with same name", () => {
        const state = createRoomState();
        state.currentPlayerName = "Alice";
        state.players = [
            { is_bot: true, is_owner: false, name: "Alice", ready: true },
            { is_bot: false, is_owner: false, name: "Alice", ready: false },
        ];
        expect(getMyReadyState(state)).toBe(false);
    });
});

describe("describeStartBlocker", () => {
    test("names the seats nobody picked, then every guest who is not ready, ignoring the host and bots", () => {
        const state = createRoomState();
        state.players = [
            { is_bot: false, is_owner: true, name: "host", ready: false },
            { is_bot: false, is_owner: false, name: "dev2", ready: false },
            { is_bot: true, is_owner: false, name: "Bot", ready: true },
            { is_bot: false, is_owner: false, name: "dev3", ready: false },
        ];
        expect(describeStartBlocker(state)).toBe("1 seat open. Add a bot or wait for a player");

        state.players = state.players.map((player) =>
            player.is_bot ? { ...player, bot: "tsumogiri" } : player,
        );
        expect(describeStartBlocker(state)).toBe("Waiting for dev2 and dev3 to get ready.");

        state.players = state.players.map((player) => ({ ...player, ready: true }));
        state.canStart = true;
        expect(describeStartBlocker(state)).toBeNull();
    });
});
