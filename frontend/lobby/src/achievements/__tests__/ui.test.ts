import { afterEach, describe, expect, it, vi } from "vitest";

import { mountAchievementsView } from "@/achievements";

const HALF_DONE = {
    grades: [
        { id: 2001, new: true, target: 1, tier: "bronze", unlocked: true },
        { id: 2002, new: false, target: 50, tier: "bronze", unlocked: false },
        { id: 2003, new: false, target: 500, tier: "silver", unlocked: false },
    ],
    id: 2001,
    value: 37,
};

const FINISHED = {
    grades: [
        { id: 2016, new: false, target: 1, tier: "bronze", unlocked: true },
        { id: 2017, new: true, target: 10, tier: "silver", unlocked: true },
    ],
    id: 2016,
    value: 12,
};

const NEW_SINGLE = {
    id: 2055,
    new: true,
    target: 1,
    tier: "bronze",
    unlocked: true,
    value: 3,
};

const ANSWER = {
    groups: [
        { id: 2, series: [HALF_DONE, FINISHED], singles: [NEW_SINGLE] },
        { id: 4, series: [], singles: [{ secret: true }] },
    ],
    total: 7,
    unlocked: 4,
};

const DEV_SESSION = { user: { character: 1, is_guest: false, username: "dev" } };
const SEEN = "/api/lobby/achievements/seen";
const SUMMARY = new URL("http://localhost/achievements");
const ARTS = new URL("http://localhost/achievements?category=2");

interface Request {
    readonly body: unknown;
    readonly path: string;
}

const SLOW_SESSION: Request = { body: null, path: "the shell's session" };

function stubApi(seenAnswer: Response): Request[] {
    const requests: Request[] = [];
    const answers: Readonly<Record<string, Response>> = {
        "/api/lobby/achievements": Response.json(ANSWER),
        "/api/lobby/session": Response.json(DEV_SESSION),
        [SEEN]: seenAnswer,
    };
    vi.stubGlobal("fetch", (path: string, init: RequestInit) => {
        requests.push({
            body: typeof init.body === "string" ? JSON.parse(init.body) : null,
            path,
        });
        return Promise.resolve(answers[path]);
    });
    return requests;
}

function settled(): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
}

function newHost(): HTMLElement {
    const host = document.createElement("main");
    document.body.append(host);
    return host;
}

afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("mountAchievementsView", () => {
    it("waits for the session, marks exactly the new ids, asks for the session again and changes category in place", async () => {
        const requests = stubApi(Response.json({ has_new_achievements: false }));
        const reported = vi.spyOn(console, "error");
        const host = newHost();
        const sessionLoaded = settled().then(() => requests.push(SLOW_SESSION));

        const view = mountAchievementsView(host, sessionLoaded, SUMMARY);
        await sessionLoaded;
        await settled();

        view.update?.(ARTS);

        expect(host.querySelectorAll("details")).toHaveLength(2);
        expect(reported).not.toHaveBeenCalled();
        expect(requests).toEqual([
            SLOW_SESSION,
            { body: null, path: "/api/lobby/achievements" },
            { body: { ids: [2001, 2017, 2055] }, path: SEEN },
            { body: null, path: "/api/lobby/session" },
        ]);
    });

    it("asks for no session when marking the new ids fails", async () => {
        const requests = stubApi(Response.json({ error: "http_500" }, { status: 500 }));
        vi.spyOn(console, "error").mockImplementation(() => {});

        mountAchievementsView(newHost(), Promise.resolve(), SUMMARY);
        await settled();

        expect(requests.at(-1)?.path).toBe(SEEN);
    });
});
