import { type GameEndAchievement } from "@/entities/table";

export const UNLOCK_COUNTS = [0, 1, 3, 4, 12] as const;

const UNLOCKED: readonly GameEndAchievement[] = [
    { id: 2001, tier: "bronze" },
    { id: 4039, tier: "silver" },
    { id: 3014, tier: "gold" },
    { id: 2031, tier: "bronze" },
    { id: 4005, tier: "bronze" },
    { id: 2074, tier: "bronze" },
    { id: 2075, tier: "bronze" },
    { id: 2004, tier: "bronze" },
    { id: 4009, tier: "bronze" },
    { id: 4015, tier: "bronze" },
    { id: 4030, tier: "bronze" },
    { id: 4066, tier: "bronze" },
];

export function storyAchievements(count: number): readonly GameEndAchievement[] {
    return UNLOCKED.slice(0, count);
}

export function parseUnlockCount(value: string | null): number {
    return UNLOCK_COUNTS.find((count) => String(count) === value) ?? 0;
}
