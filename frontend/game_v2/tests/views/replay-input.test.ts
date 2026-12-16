import { describe, expect, it } from "vitest";

import { keyCommand } from "@/views/replay-input";

function command(key: string, code = ""): ReturnType<typeof keyCommand> {
    return keyCommand(new KeyboardEvent("keydown", { code, key }));
}

describe("keyCommand", () => {
    it("takes the letters by their key's position, whatever letters the layout types", () => {
        expect([command("р", "KeyH"), command("м", "KeyV"), command(" ", "Space")]).toEqual([
            "hands",
            "view",
            "play",
        ]);
    });
});
