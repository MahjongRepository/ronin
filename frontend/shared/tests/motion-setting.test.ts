import { MOTION_SETTING_KEY, motionSettingStore } from "@ronin/shared/motion-setting";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
});

describe("motionSettingStore", () => {
    it("starts with animations on when the system reduces motion, until the player turns them off", () => {
        const query = matchMedia("(prefers-reduced-motion: reduce)");
        vi.spyOn(query, "matches", "get").mockReturnValue(true);
        vi.spyOn(window, "matchMedia").mockReturnValue(query);

        expect(motionSettingStore().load()).toEqual({ animations: true });

        localStorage.setItem(MOTION_SETTING_KEY, JSON.stringify({ animations: false }));

        expect(motionSettingStore().load()).toEqual({ animations: false });
    });
});
