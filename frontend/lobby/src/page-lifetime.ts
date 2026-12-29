/** Back on the page through the browser's history, or by a navigation away from it that never went through. */
export type RestoreCause = "reopened" | "stayed";

export interface PageLifetime {
    readonly release: () => void;
    readonly restore: (cause: RestoreCause) => void;
    readonly resume: () => void;
}

export interface PageBinding {
    readonly stay: () => void;
    readonly unbind: () => void;
}

export const RESUME_AFTER_HIDDEN_MS = 20_000;
export const STOPPED_NAVIGATION_GRACE_MS = 3000;

type Presence = "here" | "leaving" | "left";

function bindToResume(resume: () => void): () => void {
    let hiddenAt: number | null = null;
    function onVisibilityChange(): void {
        if (document.visibilityState === "hidden") {
            hiddenAt = Date.now();
            return;
        }
        if (hiddenAt !== null && Date.now() - hiddenAt >= RESUME_AFTER_HIDDEN_MS) {
            resume();
        }
        hiddenAt = null;
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("online", resume);
    return () => {
        document.removeEventListener("visibilitychange", onVisibilityChange);
        window.removeEventListener("online", resume);
    };
}

export function bindToPageLifetime({ release, restore, resume }: PageLifetime): PageBinding {
    let presence: Presence = "here";
    let graceTimer: ReturnType<typeof setTimeout> | null = null;
    function cancelGrace(): void {
        if (graceTimer !== null) {
            clearTimeout(graceTimer);
            graceTimer = null;
        }
    }
    function stay(): void {
        cancelGrace();
        presence = "here";
    }
    function onBeforeUnload(): void {
        cancelGrace();
        presence = "leaving";
        release();
    }
    function onPageHide(): void {
        cancelGrace();
        presence = "left";
        release();
    }
    function returnToPage(cause: RestoreCause): void {
        stay();
        restore(cause);
    }
    function onPageShow(event: PageTransitionEvent): void {
        if (event.persisted) {
            returnToPage("reopened");
        }
    }
    function isLeavingInView(): boolean {
        return presence === "leaving" && document.visibilityState === "visible";
    }
    function restoreUnlessNavigated(): void {
        if (graceTimer !== null || !isLeavingInView()) {
            return;
        }
        graceTimer = setTimeout(() => {
            graceTimer = null;
            if (isLeavingInView()) {
                returnToPage("stayed");
            }
        }, STOPPED_NAVIGATION_GRACE_MS);
    }
    const unbindResume = bindToResume(() => {
        if (presence === "here") {
            resume();
        }
    });
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("focus", restoreUnlessNavigated);
    window.addEventListener("visibilitychange", restoreUnlessNavigated);
    return {
        stay,
        unbind: () => {
            cancelGrace();
            unbindResume();
            window.removeEventListener("beforeunload", onBeforeUnload);
            window.removeEventListener("pagehide", onPageHide);
            window.removeEventListener("pageshow", onPageShow);
            window.removeEventListener("focus", restoreUnlessNavigated);
            window.removeEventListener("visibilitychange", restoreUnlessNavigated);
        },
    };
}
