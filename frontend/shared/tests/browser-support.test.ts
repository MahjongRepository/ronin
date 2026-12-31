import { supportsBoardCss } from "@ronin/shared/browser-support";
import { describe, expect, it } from "vitest";

function supportsAllButHas(condition: string): boolean {
    return !condition.includes(":has(");
}

describe("supportsBoardCss", () => {
    it("accepts a browser with :has(), container queries and dvh but no @property, as Firefox 121 to 127", () => {
        expect(supportsBoardCss({ supports: () => true })).toBe(true);
    });

    it("rejects a browser missing :has(), as Firefox before 121", () => {
        expect(supportsBoardCss({ supports: supportsAllButHas })).toBe(false);
    });
});
