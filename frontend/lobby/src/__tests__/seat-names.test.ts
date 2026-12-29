import { render } from "lit-html";
import { describe, expect, it } from "vitest";

import { FOUR_PLAYER, SANMA } from "@/game-modes";
import { seatNamesTemplate } from "@/seat-names";

function statsLinks(mode: typeof FOUR_PLAYER | typeof SANMA): (string | null)[] {
    const host = document.createElement("div");
    render(
        seatNamesTemplate(
            [
                "50%",
                "Nanashi-4821",
                null,
                "ai-medium-0",
                "ai-easy-12",
                "ai-easy-1",
                "ai-medium-2",
                "ai-hard-1",
                "ai-tsumogiri-4",
            ],
            mode,
        ),
        host,
    );
    expect(host.textContent).toContain("Nanashi-4821");
    return [...host.querySelectorAll("a")].map((link) => link.getAttribute("href"));
}

describe("seatNamesTemplate", () => {
    it("links an account's name to its stats card in the row's mode, but not a guest's or a server-run bot's, who have none", () => {
        expect(statsLinks(FOUR_PLAYER)).toEqual([
            "/stats/players/50%25?type=hanchan",
            "/stats/players/ai-medium-0?type=hanchan",
            "/stats/players/ai-easy-12?type=hanchan",
        ]);
        expect(statsLinks(SANMA)).toEqual([
            "/stats/players/50%25?type=sanma_hanchan",
            "/stats/players/ai-medium-0?type=sanma_hanchan",
            "/stats/players/ai-easy-12?type=sanma_hanchan",
        ]);
    });
});
