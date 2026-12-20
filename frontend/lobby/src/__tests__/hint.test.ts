import { render } from "lit-html";
import { afterEach, describe, expect, it } from "vitest";

import { hintedText } from "@/hint";

afterEach(() => {
    document.body.replaceChildren();
});

describe("hintedText", () => {
    it("puts the shown hint away on Escape while its button keeps focus", () => {
        render(hintedText("Riichi rate", "How often you declare riichi"), document.body);
        const button = document.querySelector("button");
        const hint = document.querySelector<HTMLElement>('[role="tooltip"]');

        button?.focus();
        expect(hint?.hidden).toBe(false);
        button?.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));

        expect(hint?.hidden).toBe(true);
        expect(document.activeElement).toBe(button);
    });
});
