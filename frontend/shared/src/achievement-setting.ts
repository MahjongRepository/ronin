import { type LocalStore, localStore } from "@ronin/shared/local-store";

export interface AchievementSetting {
    readonly shown: boolean;
    readonly newDot: boolean;
}

export const ACHIEVEMENT_SETTING_KEY = "ronin.v2.achievements";
export const DEFAULT_ACHIEVEMENT_SETTING: AchievementSetting = { newDot: true, shown: true };

export function readAchievementSetting(stored: unknown): AchievementSetting {
    if (
        typeof stored !== "object" ||
        stored === null ||
        !("shown" in stored) ||
        typeof stored.shown !== "boolean" ||
        !("newDot" in stored) ||
        typeof stored.newDot !== "boolean"
    ) {
        return DEFAULT_ACHIEVEMENT_SETTING;
    }
    return { newDot: stored.newDot, shown: stored.shown };
}

/** What this browser shows of achievements; the servers count them whatever it says. */
export function achievementSettingStore(): LocalStore<AchievementSetting> {
    return localStore(ACHIEVEMENT_SETTING_KEY, readAchievementSetting, DEFAULT_ACHIEVEMENT_SETTING);
}
