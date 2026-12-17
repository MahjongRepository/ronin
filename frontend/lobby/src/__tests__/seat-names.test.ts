import { render } from "lit-html";
import { describe, expect, it } from "vitest";

import { seatNamesTemplate } from "@/seat-names";

describe("seatNamesTemplate", () => {
    it("links an account's name to its stats card, but not a guest's, who has none", () => {
        const host = document.createElement("div");
        render(seatNamesTemplate(["50%", "Nanashi-4821", null, "ai-tsumogiri-1"]), host);

        const links = [...host.querySelectorAll("a")].map((link) => link.getAttribute("href"));

        expect(links).toEqual(["/stats/players/50%25", "/stats/players/ai-tsumogiri-1"]);
        expect(host.textContent).toContain("Nanashi-4821");
    });
});
