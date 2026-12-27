import { type CharacterId, isCharacterId } from "@ronin/shared/characters";

import { apiGet, isRecord } from "@/api";

export interface SessionUser {
    readonly character: CharacterId | null;
    readonly hasNewAchievements?: boolean;
    readonly isGuest: boolean;
    readonly username: string;
}

export interface Session {
    readonly user: SessionUser | null;
}

function parseUser(value: unknown): SessionUser | undefined {
    if (!isRecord(value)) {
        return undefined;
    }
    const { character, is_guest: isGuest, username } = value;
    if (
        typeof username !== "string" ||
        typeof isGuest !== "boolean" ||
        (character !== null && !isCharacterId(character))
    ) {
        return undefined;
    }
    return {
        character,
        hasNewAchievements: value.has_new_achievements === true,
        isGuest,
        username,
    };
}

export function parseSession(data: unknown): Session | null {
    if (typeof data !== "object" || data === null || !("user" in data)) {
        return null;
    }
    if (data.user === null) {
        return { user: null };
    }
    const user = parseUser(data.user);
    return user === undefined ? null : { user };
}

let lastSession: Session | null = null;

export function rememberSession(session: Session | null): void {
    lastSession = session;
}

export function lastKnownUser(): SessionUser | null {
    return lastSession?.user ?? null;
}

const sessionWatchers = new Set<(session: Session) => void>();

export function watchLoadedSessions(watcher: (session: Session) => void): () => void {
    sessionWatchers.add(watcher);
    return () => sessionWatchers.delete(watcher);
}

function shareSession(session: Session): void {
    rememberSession(session);
    for (const watcher of sessionWatchers) {
        watcher(session);
    }
}

async function requestSession(): Promise<Session | null> {
    const result = await apiGet("/api/lobby/session");
    const session = result.ok ? parseSession(result.data) : null;
    if (session === null) {
        console.error("lobby session not loaded", result.ok ? "invalid answer" : result.error);
        return null;
    }
    shareSession(session);
    return session;
}

let sessionInFlight: Promise<Session | null> | null = null;

export function fetchSession(): Promise<Session | null> {
    if (sessionInFlight === null) {
        sessionInFlight = requestSession().finally(() => {
            sessionInFlight = null;
        });
    }
    return sessionInFlight;
}

export async function shareNewAchievements(hasNewAchievements: boolean): Promise<void> {
    await sessionInFlight;
    const user = lastKnownUser();
    if (user !== null) {
        shareSession({ user: { ...user, hasNewAchievements } });
    }
}

const SESSION_SEED_META = "ronin-session";

export function readSessionSeed(): unknown {
    const content = document.querySelector<HTMLMetaElement>(
        `meta[name="${SESSION_SEED_META}"]`,
    )?.content;
    if (content === undefined) {
        return null;
    }
    try {
        const seed: unknown = JSON.parse(content);
        return seed;
    } catch {
        console.error("lobby session seed is not JSON");
        return null;
    }
}
