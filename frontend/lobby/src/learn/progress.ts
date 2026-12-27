import { type LocalStore, localStore } from "@ronin/shared/local-store";

import { apiPost, isRecord } from "@/api";
import { type Session, shareNewAchievements } from "@/app/session";

function readLessonIds(stored: unknown): readonly string[] {
    return Array.isArray(stored) ? stored.filter((id) => typeof id === "string") : [];
}

export function learnStore(): LocalStore<readonly string[]> {
    return localStore("ronin.v2.learn", readLessonIds, []);
}

interface ProgressAnswer {
    readonly completed: readonly string[];
    readonly hasNewAchievements: boolean;
}

function parseProgress(data: unknown): ProgressAnswer | null {
    if (
        !isRecord(data) ||
        !Array.isArray(data.completed) ||
        typeof data.has_new_achievements !== "boolean"
    ) {
        return null;
    }
    return {
        completed: readLessonIds(data.completed),
        hasNewAchievements: data.has_new_achievements,
    };
}

async function postProgress(completed: readonly string[]): Promise<ProgressAnswer | null> {
    const result = await apiPost("/api/lobby/learn/progress", { completed });
    const answer = result.ok ? parseProgress(result.data) : null;
    if (answer === null) {
        console.error("learn progress not saved", result.ok ? "invalid answer" : result.error);
    }
    return answer;
}

export async function syncProgress(session: Session | null): Promise<readonly string[] | null> {
    const user = session?.user ?? null;
    if (user === null || user.isGuest) {
        return null;
    }
    const store = learnStore();
    const answer = await postProgress(store.load());
    if (answer === null) {
        return null;
    }
    store.save(store.load().filter((id) => !answer.completed.includes(id)));
    await shareNewAchievements(answer.hasNewAchievements);
    return answer.completed;
}
