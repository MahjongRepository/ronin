import { afterEach, describe, expect, it, vi } from "vitest";

import { mountAchievementsView } from "@/achievements";
import {
    type Session,
    fetchSession,
    parseSession,
    rememberSession,
    watchLoadedSessions,
} from "@/app/session";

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
        { day: "2026-12-01", id: 2016, new: false, target: 1, tier: "bronze", unlocked: true },
        { day: "2027-01-05", id: 2017, new: true, target: 10, tier: "silver", unlocked: true },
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

const MADE_OF_PARTS = {
    id: 2083,
    new: false,
    parts: [2017, 2003, 2055],
    target: 3,
    tier: "gold",
    unlocked: false,
    value: 2,
};

const NAMING_ITS_PARTS = { ...MADE_OF_PARTS, id: 2080, parts: [2003, 2055], target: 2, value: 1 };

const ANSWER = {
    groups: [
        {
            id: 2,
            private: false,
            series: [HALF_DONE, FINISHED],
            singles: [NEW_SINGLE, MADE_OF_PARTS, NAMING_ITS_PARTS],
        },
        { id: 4, private: false, series: [], singles: [{ secret: true }] },
    ],
    guest: false,
    medals: { bronze: 3, gold: 0, silver: 1 },
    own: true,
    total: 9,
    unlocked: 4,
    username: "dev",
};

const GUEST_ANSWER = {
    groups: [
        {
            id: 2,
            private: false,
            series: [],
            singles: [{ ...NEW_SINGLE, new: false, unlocked: false, value: 0 }],
        },
        { id: 4, private: false, series: [], singles: [{ secret: true }] },
    ],
    guest: true,
    medals: { bronze: 0, gold: 0, silver: 0 },
    own: true,
    total: 2,
    unlocked: 0,
    username: "Nanashi-4821",
};

const OTHER_PLAYER_ANSWER = {
    groups: [
        {
            id: 2,
            private: false,
            series: [],
            singles: [
                { ...NEW_SINGLE, new: false },
                { ...MADE_OF_PARTS, unlocked: true },
            ],
        },
        {
            id: 4,
            private: false,
            series: [],
            singles: [{ secret: true, tier: "bronze" }, { secret: true }],
        },
    ],
    guest: false,
    medals: { bronze: 2, gold: 1, silver: 0 },
    own: false,
    total: 4,
    unlocked: 3,
    username: "bob",
};

const DEV_SESSION = { user: { character: 1, is_guest: false, username: "dev" } };
const SEEN = "/api/lobby/achievements/seen";
const DEV_API = "/api/lobby/stats/players/dev/achievements";
const SUMMARY = new URL("http://localhost/stats/players/dev/achievements");
const ARTS = new URL("http://localhost/stats/players/dev/achievements?category=2");

interface Request {
    readonly body: unknown;
    readonly path: string;
}

const SLOW_SESSION: Request = { body: null, path: "the shell's session" };

function stubApi(seenAnswer: Response, answer: object = ANSWER): Request[] {
    const requests: Request[] = [];
    const answers: Readonly<Record<string, Response>> = {
        "/api/lobby/achievements": Response.json(answer),
        "/api/lobby/session": Response.json(DEV_SESSION),
        "/api/lobby/stats/players/bob/achievements": Response.json(answer),
        [DEV_API]: Response.json(answer),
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
    rememberSession(null);
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe("mountAchievementsView", () => {
    it("shows the UTC day of an unlock in a zone behind UTC, with the year only when it is another one", async () => {
        vi.stubEnv("TZ", "America/Los_Angeles");
        vi.useFakeTimers({ now: new Date("2027-01-10"), toFake: ["Date"] });
        stubApi(Response.json({ has_new_achievements: false }));
        const host = newHost();

        mountAchievementsView(host, Promise.resolve(), ARTS, "dev");
        await settled();

        const shown = [...host.querySelectorAll("time")].map(({ dateTime, textContent }) => [
            dateTime,
            textContent,
        ]);
        expect(shown).toEqual([
            ["2026-12-01", "Dec 1, 2026"],
            ["2027-01-05", "Jan 5"],
            ["2027-01-05", "Jan 5"],
        ]);
    });

    it("waits for the session, marks exactly the new ids and changes category in place", async () => {
        const requests = stubApi(Response.json({ has_new_achievements: false }));
        const reported = vi.spyOn(console, "error");
        const host = newHost();
        const sessionLoaded = settled().then(() => requests.push(SLOW_SESSION));

        const view = mountAchievementsView(host, sessionLoaded, SUMMARY, "dev");
        await sessionLoaded;
        await settled();

        view.update?.(ARTS);

        const opened = [...host.querySelectorAll("details")].map((card) =>
            [...card.querySelectorAll("li")].map((row) => row.dataset.unlocked),
        );
        expect(opened).toEqual([
            ["true", "false", "false"],
            ["true", "true"],
            ["true", "false", "true"],
        ]);
        expect(host.querySelectorAll('.achievement-part [role="tooltip"]')).toHaveLength(2);
        expect(reported).not.toHaveBeenCalled();
        expect(requests).toEqual([
            SLOW_SESSION,
            { body: null, path: DEV_API },
            { body: { ids: [2001, 2017, 2055] }, path: SEEN },
        ]);
    });

    it("clears the new mark in the header even when an older session answer arrives after the ids were marked", async () => {
        const userWithNew = { ...DEV_SESSION.user, has_new_achievements: true };
        const olderAnswer = settled()
            .then(settled)
            .then(() => Response.json({ user: userWithNew }));
        stubApi(Response.json({ has_new_achievements: false }));
        const answerApi = fetch;
        vi.stubGlobal("fetch", (path: string, init: RequestInit) =>
            path === "/api/lobby/session" ? olderAnswer : answerApi(path, init),
        );
        const shared: Session[] = [];
        const stopWatching = watchLoadedSessions((session) => shared.push(session));

        mountAchievementsView(newHost(), Promise.resolve(), SUMMARY, "dev");
        await fetchSession();
        await settled();
        stopWatching();

        expect(shared.map(({ user }) => user?.hasNewAchievements)).toEqual([true, false]);
    });

    it("asks again when its link is followed after a failed load", async () => {
        const requests = stubApi(Response.json({ has_new_achievements: false }));
        const answerApi = fetch;
        vi.stubGlobal("fetch", () => Promise.resolve(Response.json({}, { status: 500 })));
        vi.spyOn(console, "error").mockImplementation(() => {});
        const host = newHost();
        const view = mountAchievementsView(host, Promise.resolve(), SUMMARY, "dev");
        await settled();
        expect(host.querySelector(".achievement-item")).toBeNull();

        vi.stubGlobal("fetch", answerApi);
        view.update?.(SUMMARY);
        await settled();

        expect(host.querySelector(".achievement-item")).not.toBeNull();
        expect(requests[0]?.path).toBe(DEV_API);
    });

    it("holds the cards' heights when one opens and lets them go when the language changes", async () => {
        stubApi(Response.json({ has_new_achievements: false }));
        const host = newHost();
        const view = mountAchievementsView(host, Promise.resolve(), ARTS, "dev");
        await settled();
        const card = host.querySelector<HTMLElement>(".achievement-item:has(details)");

        card?.querySelector("summary")?.click();
        expect(card?.style.minHeight).not.toBe("");

        view.rerender();
        expect(card?.style.minHeight).toBe("");
    });

    it("shows a guest where to register, in the summary and above a category's achievements", async () => {
        stubApi(Response.json({ error: "guest_account" }, { status: 403 }), GUEST_ANSWER);
        const host = newHost();

        const summary = new URL("http://localhost/achievements");

        const view = mountAchievementsView(host, Promise.resolve(), summary, null);
        await settled();
        expect(host.querySelector("a[href^='/register']")).not.toBeNull();

        view.update?.(new URL("?category=2", summary));
        expect(host.querySelector("a[href^='/register']")).not.toBeNull();
        expect(host.querySelectorAll(".achievement-item")).toHaveLength(1);
    });

    it("shows another player's best achievements, gold first, and marks nothing as seen, without waiting for the session", async () => {
        const requests = stubApi(Response.json({}), OTHER_PLAYER_ANSWER);
        const host = newHost();
        const bobsPage = new URL("http://localhost/stats/players/bob/achievements");
        rememberSession(parseSession(DEV_SESSION));

        const view = mountAchievementsView(host, new Promise(() => {}), bobsPage, "bob");
        await settled();

        const tiers = [...host.querySelectorAll<HTMLElement>(".achievement-item")].map(
            (card) => card.dataset.tier,
        );
        expect(tiers).toEqual(["gold", "bronze"]);
        expect(requests.map(({ path }) => path)).toEqual([
            "/api/lobby/stats/players/bob/achievements",
        ]);

        view.update?.(new URL("?category=4", bobsPage));
        const secrets = [...host.querySelectorAll<HTMLElement>(".achievement-item")].map(
            (card) => card.dataset.tier,
        );
        expect(secrets).toEqual(["bronze", "none"]);
    });

    it("asks for no session when marking the new ids fails", async () => {
        const requests = stubApi(Response.json({ error: "http_500" }, { status: 500 }));
        vi.spyOn(console, "error").mockImplementation(() => {});

        mountAchievementsView(newHost(), Promise.resolve(), SUMMARY, "dev");
        await settled();

        expect(requests.at(-1)?.path).toBe(SEEN);
    });
});
