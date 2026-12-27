import { type LocalStore, localStore } from "@ronin/shared/local-store";

import { apiPost, isRecord } from "@/api";
import { type Session, shareNewAchievements } from "@/app/session";

function readLessonIds(stored: unknown): readonly string[] {
    return Array.isArray(stored) ? stored.filter((id) => typeof id === "string") : [];
}

export function learnStore(): LocalStore<readonly string[]> {
    return localStore("ronin.v2.learn", readLessonIds, []);
}

export interface Progress {
    readonly completed: readonly string[];
    readonly hasNewAchievements: boolean;
}

function parseProgress(data: unknown): Progress | null {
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

async function postProgress(completed: readonly string[]): Promise<Progress | null> {
    const result = await apiPost("/api/lobby/learn/progress", { completed });
    const answer = result.ok ? parseProgress(result.data) : null;
    if (answer === null) {
        console.error("learn progress not saved", result.ok ? "invalid answer" : result.error);
    }
    return answer;
}

function isRegistered({ user }: Session): boolean {
    return user !== null && !user.isGuest;
}

function browserProgress(): Progress {
    return { completed: learnStore().load(), hasNewAchievements: false };
}

function forgetSaved({ completed }: Progress): void {
    const store = learnStore();
    store.save(store.load().filter((id) => !completed.includes(id)));
}

export async function syncProgress(session: Session | null): Promise<Progress | null> {
    if (session === null) {
        return null;
    }
    if (!isRegistered(session)) {
        return browserProgress();
    }
    const answer = await postProgress(learnStore().load());
    if (answer === null) {
        return null;
    }
    forgetSaved(answer);
    await shareNewAchievements(answer.hasNewAchievements);
    return answer;
}

export async function saveFinishedLesson(
    session: Session | null,
    lesson: string,
): Promise<Progress | null> {
    if (session === null) {
        return null;
    }
    if (!isRegistered(session)) {
        const store = learnStore();
        store.save([...store.load(), lesson]);
        return browserProgress();
    }
    const answer = await postProgress([lesson]);
    if (answer === null || !answer.completed.includes(lesson)) {
        return null;
    }
    forgetSaved(answer);
    await shareNewAchievements(answer.hasNewAchievements);
    return answer;
}
