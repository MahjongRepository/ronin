import { type LocalStore, localStore } from "@ronin/shared/local-store";

export interface MotionSetting {
    readonly animations: boolean;
}

export const MOTION_SETTING_KEY = "ronin.v2.motion";

/** The Animations switch before the player flips it: off where the system asks for reduced motion. */
export function systemMotionSetting(): MotionSetting {
    const reduced =
        typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    return { animations: !reduced };
}

export function readMotionSetting(stored: unknown, fallback: MotionSetting): MotionSetting {
    if (
        typeof stored !== "object" ||
        stored === null ||
        !("animations" in stored) ||
        typeof stored.animations !== "boolean"
    ) {
        return fallback;
    }
    return { animations: stored.animations };
}

/** The player's Animations switch: what they chose wins over the system, which decides only until they choose. */
export function motionSettingStore(): LocalStore<MotionSetting> {
    const fallback = systemMotionSetting();
    return localStore(
        MOTION_SETTING_KEY,
        (stored) => readMotionSetting(stored, fallback),
        fallback,
    );
}
