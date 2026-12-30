import { afterEach, describe, expect, it, vi } from "vitest";

import { isRecord } from "@/api";
import { type Session, rememberSession } from "@/app/session";
import { mountLearnView } from "@/learn";
import { COURSES } from "@/learn/courses";
import { parseLesson } from "@/learn/lesson-markdown";
import { type LessonStep, isTask } from "@/learn/lesson-state";
import source from "@/learn/lessons/how-to-win/en.md?raw";

const LEARN_KEY = "ronin.v2.learn";
const PROGRESS_API = "/api/lobby/learn/progress";
const VISITOR: Session = { user: null };
const GUEST: Session = { user: { character: 1, isGuest: true, username: "Nanashi-4821" } };
const REGISTERED: Session = { user: { character: 1, isGuest: false, username: "dev" } };

const HOW_TO_WIN = parseLesson(source);
const CLOSING_STEPS = HOW_TO_WIN.steps.filter((step) => isTask(step) && step.isClosing);
const FIRST_CLOSING_STEP = HOW_TO_WIN.steps.length - CLOSING_STEPS.length + 1;

interface Request {
    readonly body: unknown;
    readonly path: string;
}

function postedLessons(body: unknown): readonly string[] {
    return isRecord(body) && Array.isArray(body.completed) ? body.completed : [];
}

function stubApi({ failsFirst = false } = {}): Request[] {
    const requests: Request[] = [];
    const completed = new Set<string>();
    vi.stubGlobal("fetch", (path: string, init: RequestInit) => {
        if (!path.startsWith("/api/")) {
            return Promise.resolve(new Response(null, { status: 404 }));
        }
        const body: unknown = typeof init.body === "string" ? JSON.parse(init.body) : null;
        requests.push({ body, path });
        if (failsFirst && requests.length === 1) {
            return Promise.resolve(Response.json({ error: "server_error" }, { status: 500 }));
        }
        for (const lesson of postedLessons(body)) {
            completed.add(lesson);
        }
        return Promise.resolve(
            Response.json({ completed: [...completed], has_new_achievements: true }),
        );
    });
    return requests;
}

async function settle(): Promise<void> {
    await new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
}

async function openPage(session: Session, lesson?: string): Promise<HTMLElement> {
    const host = document.createElement("main");
    document.body.append(host);
    mountLearnView(
        host,
        lesson === undefined ? { course: "basics" } : { course: "basics", lesson },
        session,
    );
    await settle();
    return host;
}

function press(page: HTMLElement, selector: string, index: number): void {
    page.querySelectorAll<HTMLButtonElement>(selector)[index]?.click();
}

function tone(page: HTMLElement): string | undefined {
    return page.querySelector<HTMLElement>('[role="status"]')?.dataset.tone;
}

function showsRecap(page: HTMLElement): boolean {
    return page.querySelector(".lesson-recap") !== null;
}

function goToRecap(page: HTMLElement): void {
    for (let left = HOW_TO_WIN.steps.length; left > 0 && !showsRecap(page); left -= 1) {
        press(page, ".lesson-moves button", 1);
    }
    expect(showsRecap(page)).toBe(true);
}

function answerStep(page: HTMLElement, step: LessonStep): void {
    if (!isTask(step)) {
        return;
    }
    const items = [...page.querySelectorAll(".lesson-tiles button").keys()];
    const listed = [...step.answers, ...step.parts.flatMap((part) => part.items)];
    expect(listed.toSorted((one, other) => one - other)).toEqual(items);
    for (const item of items.filter((tile) => !step.answers.includes(tile))) {
        press(page, ".lesson-tiles button", item);
        expect(tone(page)).toBe("wrong");
    }
    for (const item of step.answers) {
        press(page, ".lesson-tiles button", item);
        expect(tone(page)).toBe("right");
    }
}

async function answerClosingSteps(session: Session): Promise<void> {
    window.history.replaceState(null, "", `/?step=${FIRST_CLOSING_STEP}`);
    const page = await openPage(session, "how-to-win");
    for (const step of CLOSING_STEPS) {
        answerStep(page, step);
        press(page, ".lesson-moves button", 1);
    }
    await settle();
}

afterEach(() => {
    rememberSession(null);
    localStorage.clear();
    window.history.replaceState(null, "", "/");
    document.body.replaceChildren();
    vi.unstubAllGlobals();
});

describe("mountLearnView", () => {
    it("moves a visitor's finished lesson to the account at the first registered visit", async () => {
        const requests = stubApi();
        localStorage.setItem(LEARN_KEY, JSON.stringify(["how-to-win"]));

        await openPage(REGISTERED);
        const page = await openPage(REGISTERED);

        expect(requests).toEqual([
            { body: { completed: ["how-to-win"] }, path: PROGRESS_API },
            { body: { completed: [] }, path: PROGRESS_API },
        ]);
        expect(page.querySelectorAll('[data-status="done"]')).toHaveLength(1);
    });

    it.each([
        ["visitor", VISITOR],
        ["guest", GUEST],
    ])("keeps a %s's finished lesson in the browser only", async (_who, session) => {
        const requests = stubApi();

        await answerClosingSteps(session);
        const page = await openPage(session);

        expect(localStorage.getItem(LEARN_KEY)).toBe('["how-to-win"]');
        expect(page.querySelectorAll('[data-status="done"]')).toHaveLength(1);
        expect(requests).toEqual([]);
    });

    it.each([
        ["visitor", VISITOR],
        ["registered player", REGISTERED],
    ])(
        "shows a %s's finished lesson as done while the session loads and if it fails",
        async (_who, session) => {
            stubApi();
            rememberSession(session);
            await answerClosingSteps(session);

            const page = document.createElement("main");
            mountLearnView(page, { course: "basics" }, null);

            expect(page.querySelectorAll('[data-status="done"]')).toHaveLength(1);
            await settle();
            expect(page.querySelectorAll('[data-status="done"]')).toHaveLength(1);
        },
    );

    it("drops one player's finished lesson once the session names another", async () => {
        stubApi();
        rememberSession(REGISTERED);
        await answerClosingSteps(REGISTERED);
        vi.stubGlobal("fetch", (path: string) =>
            path === "/api/lobby/session"
                ? Promise.resolve(
                      Response.json({
                          user: { character: 1, is_guest: false, username: "other" },
                      }),
                  )
                : new Promise(() => {}),
        );

        const page = document.createElement("main");
        mountLearnView(page, { course: "basics" }, null);
        await settle();

        expect(page.querySelector(".learn-entry")).not.toBeNull();
        expect(page.querySelectorAll('[data-status="done"]')).toHaveLength(0);
    });

    it("saves the lesson once, after the last of the three closing questions", async () => {
        const requests = stubApi();
        const page = await openPage(REGISTERED, "how-to-win");
        const { steps } = HOW_TO_WIN;
        const answeredLater = CLOSING_STEPS.slice(0, 2);
        requests.length = 0;

        for (const step of steps) {
            if (!answeredLater.includes(step)) {
                answerStep(page, step);
            }
            press(page, ".lesson-moves button", 1);
        }
        for (const step of answeredLater) {
            await settle();
            expect(requests).toEqual([]);
            press(page, ".lesson-moves button", 1);
            answerStep(page, step);
            goToRecap(page);
        }
        await settle();

        expect(CLOSING_STEPS).toHaveLength(3);
        expect(requests).toEqual([{ body: { completed: ["how-to-win"] }, path: PROGRESS_API }]);
        expect(page.querySelector('[data-tone="right"]')).not.toBeNull();
    });

    it("clears the right tiles picked so far when a wrong one is tapped", async () => {
        stubApi();
        window.history.replaceState(null, "", "/?step=5");
        const page = await openPage(VISITOR, "how-to-win");
        const right = '.lesson-tiles [data-mark="right"]';

        press(page, ".lesson-tiles button", 3);
        press(page, ".lesson-tiles button", 4);
        expect(page.querySelectorAll(right)).toHaveLength(2);
        press(page, ".lesson-tiles button", 0);

        expect(page.querySelectorAll(right)).toHaveLength(0);
        expect(tone(page)).toBe("wrong");
    });

    it("lets a finished answer be changed and never saves the lesson twice", async () => {
        const requests = stubApi();
        window.history.replaceState(null, "", `/?step=${FIRST_CLOSING_STEP}`);
        const page = await openPage(REGISTERED, "how-to-win");
        for (const step of CLOSING_STEPS) {
            answerStep(page, step);
            if (step !== CLOSING_STEPS.at(-1)) {
                press(page, ".lesson-moves button", 1);
            }
        }
        const chosen = page.querySelector<HTMLButtonElement>('.lesson-tiles [data-mark="right"]');
        await settle();

        chosen?.click();
        expect(page.querySelector('.lesson-tiles [data-mark="right"]')).toBeNull();
        expect(tone(page)).toBeUndefined();
        chosen?.click();
        page.querySelector<HTMLButtonElement>('.lesson-tiles [aria-pressed="false"]')?.click();
        expect(page.querySelector('.lesson-tiles [data-mark="right"]')).toBeNull();
        expect(tone(page)).toBe("wrong");
        chosen?.click();
        await settle();

        expect(tone(page)).toBe("right");
        expect(requests.map(({ body }) => body)).toEqual([
            { completed: [] },
            { completed: ["how-to-win"] },
        ]);
    });

    it("saves a lesson finished again after its first upload failed", async () => {
        const requests = stubApi({ failsFirst: true });
        localStorage.setItem(LEARN_KEY, JSON.stringify(["how-to-win"]));

        await answerClosingSteps(REGISTERED);

        const upload = { body: { completed: ["how-to-win"] }, path: PROGRESS_API };
        expect(requests).toEqual([upload, upload]);
        expect(localStorage.getItem(LEARN_KEY)).toBe("[]");
    });

    it("saves nothing when the recap is opened by its address", async () => {
        const requests = stubApi();
        window.history.replaceState(null, "", `/?step=${HOW_TO_WIN.steps.length + 1}`);

        await openPage(REGISTERED, "how-to-win");
        const page = await openPage(VISITOR, "how-to-win");

        expect(showsRecap(page)).toBe(true);
        expect(requests).toEqual([{ body: { completed: [] }, path: PROGRESS_API }]);
        expect(localStorage.getItem(LEARN_KEY) ?? "[]").toBe("[]");
    });

    it("announces the course's achievement only once every lesson is finished", async () => {
        stubApi();
        window.history.replaceState(null, "", `/?step=${HOW_TO_WIN.steps.length + 1}`);
        const achievementsLink = '[role="status"] a[href="/achievements"]';
        const lessons = COURSES.find(({ id }) => id === "basics")?.lessons ?? [];

        localStorage.setItem(LEARN_KEY, JSON.stringify(["how-to-win"]));
        const afterOne = await openPage(REGISTERED, "how-to-win");
        localStorage.setItem(LEARN_KEY, JSON.stringify(lessons.map(({ id }) => id)));
        const afterAll = await openPage(REGISTERED, "how-to-win");

        expect(tone(afterOne)).toBe("right");
        expect(afterOne.querySelector(achievementsLink)).toBeNull();
        expect(afterAll.querySelector(achievementsLink)).not.toBeNull();
    });
});
