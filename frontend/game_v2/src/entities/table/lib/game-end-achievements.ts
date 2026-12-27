export type AchievementTier = "bronze" | "silver" | "gold";

export interface GameEndAchievement {
    readonly id: number;
    readonly tier: AchievementTier;
}

const NAMED_ROWS = 4;
const TIER_ORDER: readonly AchievementTier[] = ["gold", "silver", "bronze"];

export function namedAchievements(achievements: readonly GameEndAchievement[]): {
    readonly named: readonly GameEndAchievement[];
    readonly rest: readonly GameEndAchievement[];
} {
    const ranked = TIER_ORDER.flatMap((tier) =>
        achievements.filter((achievement) => achievement.tier === tier),
    );
    const shown = ranked.length > NAMED_ROWS ? NAMED_ROWS - 1 : ranked.length;
    return { named: ranked.slice(0, shown), rest: ranked.slice(shown) };
}
