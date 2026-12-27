import { claimGameSession, getGameSession, storeGameSession } from "@ronin/shared/session-storage";
import { afterEach, describe, expect, it, vi } from "vitest";

import { startGuestSession, submitCredentials } from "@/auth/handlers";
import { type AuthPage, createAuthState } from "@/auth/state";
import { renderAuth } from "@/auth/ui";
import { t } from "@/i18n";

function setMetaToken(token: string): void {
    const meta = document.createElement("meta");
    meta.name = "csrf-token";
    meta.content = token;
    document.head.append(meta);
}

function mockFetch(...answers: { body: unknown; status: number }[]): ReturnType<typeof vi.fn> {
    const fetchMock = vi.fn();
    for (const { body, status } of answers) {
        fetchMock.mockResolvedValueOnce(Response.json(body, { status }));
    }
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
}

function setUpForm(page: AuthPage) {
    const host = document.createElement("main");
    document.body.append(host);
    const state = createAuthState(page, new URL("http://localhost/login?next=%2Fgames"), null);
    const actions = { startGuest: () => {}, submit: () => {} };
    function render(): void {
        renderAuth(host, state, actions);
    }
    render();
    return { context: { isDisposed: () => false, render, showError: render }, host, state };
}

function alertText(host: HTMLElement): string | undefined {
    return host.querySelector("[role=alert]")?.textContent?.trim();
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    sessionStorage.clear();
    document.head.replaceChildren();
    document.body.replaceChildren();
});

describe("submitCredentials", () => {
    it("shows an auth_error by its translated code and params and marks its field", async () => {
        setMetaToken("token");
        mockFetch({
            body: {
                code: "username_taken",
                error: "auth_error",
                field: "username",
                params: { username: "dev" },
            },
            status: 400,
        });
        const { context, host, state } = setUpForm("register");

        await submitCredentials(state, context, {
            confirmPassword: "secret-password",
            email: "",
            password: "secret-password",
            username: "dev",
        });

        expect(alertText(host)).toBe(t("auth.error.username_taken", { username: "dev" }));
        expect(host.querySelector("#username")?.getAttribute("aria-invalid")).toBe("true");
        expect(host.querySelector("#password")?.hasAttribute("aria-invalid")).toBe(false);
    });

    it("forgets every game handoff of the tab before sending the sign-in", async () => {
        setMetaToken("token");
        storeGameSession("game-1", claimGameSession("ws://game", "ticket-of-previous-account", 0));
        const handoffsAtSend: unknown[] = [];
        const fetchMock = vi.fn(() => {
            handoffsAtSend.push(getGameSession("game-1"));
            return Promise.resolve(Response.json({ next: "/games" }, { status: 200 }));
        });
        vi.stubGlobal("fetch", fetchMock);
        const replace = vi.spyOn(window.location, "replace").mockImplementation(() => {});
        const { context, state } = setUpForm("login");

        await submitCredentials(state, context, {
            confirmPassword: null,
            email: "",
            password: "secret-password",
            username: "dev",
        });

        expect(handoffsAtSend).toEqual([null]);
        expect(replace).toHaveBeenCalledWith("/games");
    });

    it("does not navigate when the sign-in succeeds after the view is gone", async () => {
        setMetaToken("token");
        mockFetch({ body: { next: "/games" }, status: 200 }, { body: { user: null }, status: 200 });
        const replace = vi.spyOn(window.location, "replace").mockImplementation(() => {});
        const { context, state } = setUpForm("login");
        let disposed = false;

        const submitted = submitCredentials(
            state,
            { ...context, isDisposed: () => disposed },
            { confirmPassword: null, email: "", password: "secret-password", username: "dev" },
        );
        disposed = true;
        await submitted;

        expect(replace).not.toHaveBeenCalled();
    });
});

describe("password recovery", () => {
    afterEach(() => {
        window.history.replaceState(null, "", "/");
    });

    it("sends the link's token with the new password, and offers only a new link once it is refused", async () => {
        setMetaToken("token");
        window.history.replaceState(null, "", "/reset-password#link-token");
        const fetchMock = mockFetch({ body: { error: "reset_link_expired" }, status: 400 });
        const { context, host, state } = setUpForm("reset");

        await submitCredentials(state, context, {
            confirmPassword: "new-password",
            email: "",
            password: "new-password",
            username: "",
        });

        const init: unknown = fetchMock.mock.lastCall?.[1];
        expect(init).toMatchObject({ body: expect.stringContaining('"token":"link-token"') });
        expect(alertText(host)).toBe(t("auth.reset.expired"));
        expect(host.querySelector("form")).toBeNull();
        expect(host.querySelector('a[href="/forgot-password"]')).not.toBeNull();
    });

    it("names the address the link was asked for when the form is sent again meanwhile", async () => {
        setMetaToken("token");
        const fetchMock = mockFetch({ body: {}, status: 200 });
        const { context, host, state } = setUpForm("forgot");
        const fields = { confirmPassword: null, password: "", username: "" };

        const first = submitCredentials(state, context, { ...fields, email: "tpyo@example.com" });
        await submitCredentials(state, context, { ...fields, email: "typo@example.com" });
        await first;

        expect(fetchMock).toHaveBeenCalledOnce();
        expect(host.querySelector("[role=status]")?.textContent).toContain("tpyo@example.com");
    });
});

describe("startGuestSession", () => {
    it("shows the guest button busy until the answer, then its own label again beside the refusal", async () => {
        setMetaToken("token");
        mockFetch({ body: { error: "guest_rate_limited" }, status: 429 });
        const { context, host, state } = setUpForm("login");
        function guestButton(): HTMLButtonElement | null {
            return host.querySelector<HTMLButtonElement>(".auth-guest button");
        }

        const started = startGuestSession(state, context);
        const busy = {
            disabled: guestButton()?.getAttribute("aria-disabled"),
            label: guestButton()?.textContent,
        };
        await started;

        expect(busy).toEqual({ disabled: "true", label: t("auth.guest.starting") });
        expect(guestButton()?.textContent).toBe(t("auth.guest.button"));
        expect(guestButton()?.getAttribute("aria-disabled")).toBe("false");
        expect(alertText(host)).toBe(t("auth.form.guest_rate_limited"));
    });
});
