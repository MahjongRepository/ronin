import { afterEach, describe, expect, it, vi } from "vitest";

import { type Session, rememberSession } from "@/app/session";
import { mountLearnView } from "@/learn";

const LEARN_KEY = "ronin.v2.learn";
const PROGRESS_API = "/api/lobby/learn/progress";
const VISITOR: Session = { user: null };
const GUEST: Session = { user: { character: 1, isGuest: true, username: "Nanashi-4821" } };
const REGISTERED: Session = { user: { character: 1, isGuest: false, username: "dev" } };

interface Request {
    readonly body: unknown;
    readonly path: string;
}

function stubApi(): Request[] {
    const requests: Request[] = [];
    vi.stubGlobal("fetch", (path: string, init: RequestInit) => {
        requests.push({
            body: typeof init.body === "string" ? JSON.parse(init.body) : null,
            path,
        });
        return Promise.resolve(
            Response.json({ completed: ["how-to-win"], has_new_achievements: true }),
        );
    });
    return requests;
}

async function openCoursePage(session: Session): Promise<HTMLElement> {
    const host = document.createElement("main");
    document.body.append(host);
    mountLearnView(host, { course: "basics" }, session);
    await new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
    return host;
}

afterEach(() => {
    rememberSession(null);
    localStorage.clear();
    document.body.replaceChildren();
    vi.unstubAllGlobals();
});

describe("mountLearnView", () => {
    it("moves a visitor's finished lesson to the account at the first registered visit", async () => {
        const requests = stubApi();
        localStorage.setItem(LEARN_KEY, JSON.stringify(["how-to-win"]));

        await openCoursePage(REGISTERED);
        const page = await openCoursePage(REGISTERED);

        expect(requests).toEqual([
            { body: { completed: ["how-to-win"] }, path: PROGRESS_API },
            { body: { completed: [] }, path: PROGRESS_API },
        ]);
        expect(page.querySelectorAll('[data-status="done"]')).toHaveLength(1);
    });

    it.each([
        ["visitor", VISITOR],
        ["guest", GUEST],
    ])("shows a %s the browser's progress without asking the server", async (_who, session) => {
        const requests = stubApi();
        localStorage.setItem(LEARN_KEY, JSON.stringify(["how-to-win"]));

        const page = await openCoursePage(session);

        expect(page.querySelectorAll('[data-status="done"]')).toHaveLength(1);
        expect(requests).toEqual([]);
    });
});
