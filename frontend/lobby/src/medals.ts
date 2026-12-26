import { isCount, isRecord } from "@/api";

export const TIERS = ["bronze", "silver", "gold"] as const;

export type Tier = (typeof TIERS)[number];

export type Medals = Readonly<Record<Tier, number>>;

export function parseMedals(value: unknown): Medals | null {
    if (!isRecord(value)) {
        return null;
    }
    const { bronze, gold, silver } = value;
    return isCount(bronze) && isCount(gold) && isCount(silver) ? { bronze, gold, silver } : null;
}
