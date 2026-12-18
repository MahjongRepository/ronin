import { MOTION_SETTING_KEY, motionSettingStore } from "@ronin/shared/motion-setting";
import { afterEach, describe, expect, it, vi } from "vitest";

function systemReducesMotion(reduce: boolean): void {
    const query = matchMedia("(prefers-reduced-motion: reduce)");
    vi.spyOn(query, "matches", "get").mockReturnValue(reduce);
    vi.spyOn(window, "matchMedia").mockReturnValue(query);
}

afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
});

describe("motionSettingStore", () => {
    it.each([true, false])(
        "follows the system until the player chooses (system reduces motion: %s)",
        (reduce) => {
            systemReducesMotion(reduce);

            expect(motionSettingStore().load()).toEqual({ animations: !reduce });
        },
    );

    it.each([true, false])(
        "keeps the player's choice of animations %s whatever the system asks",
        (animations) => {
            systemReducesMotion(animations);
            localStorage.setItem(MOTION_SETTING_KEY, JSON.stringify({ animations }));

            expect(motionSettingStore().load()).toEqual({ animations });
        },
    );
});
