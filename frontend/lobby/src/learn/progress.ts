import { type LocalStore, localStore } from "@ronin/shared/local-store";

import { apiPost, isRecord } from "@/api";
import { type Session, type SessionUser, lastKnownUser, shareNewAchievements } from "@/app/session";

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

interface Answer {
    readonly completed: readonly string[];
    readonly username: string;
}

let lastAnswer: Answer | null = null;

async function postProgress(
    { username }: SessionUser,
    completed: readonly string[],
): Promise<Progress | null> {
    const result = await apiPost("/api/lobby/learn/progress", { completed });
    const answer = result.ok ? parseProgress(result.data) : null;
    if (answer === null) {
        console.error("learn progress not saved", result.ok ? "invalid answer" : result.error);
    } else {
        lastAnswer = { completed: answer.completed, username };
    }
    return answer;
}

function registeredUser({ user }: Session): SessionUser | null {
    return user === null || user.isGuest ? null : user;
}

export function knownCompleted(): readonly string[] {
    const answered = lastAnswer?.username === lastKnownUser()?.username ? lastAnswer : null;
    return [...learnStore().load(), ...(answered?.completed ?? [])];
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
    const user = registeredUser(session);
    if (user === null) {
        return browserProgress();
    }
    const answer = await postProgress(user, learnStore().load());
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
    const user = registeredUser(session);
    if (user === null) {
        const store = learnStore();
        store.save([...store.load(), lesson]);
        return browserProgress();
    }
    const answer = await postProgress(user, [lesson]);
    if (answer === null || !answer.completed.includes(lesson)) {
        return null;
    }
    forgetSaved(answer);
    await shareNewAchievements(answer.hasNewAchievements);
    return answer;
}
