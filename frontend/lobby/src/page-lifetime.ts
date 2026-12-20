export interface PageLifetime {
    release: () => void;
    restore: () => void;
}

export type Unbind = () => void;

export const STOPPED_NAVIGATION_GRACE_MS = 3000;

type Presence = "here" | "leaving" | "left";

let presence: Presence = "here";

function isLeavingInView(): boolean {
    return presence === "leaving" && document.visibilityState === "visible";
}

export function bindToResume(resume: () => void, minHiddenMs: number): Unbind {
    let hiddenAt: number | null = null;
    function resumeUnlessReleased(): void {
        if (presence === "here") {
            resume();
        }
    }
    function onVisibilityChange(): void {
        if (document.visibilityState === "hidden") {
            hiddenAt = Date.now();
            return;
        }
        if (hiddenAt !== null && Date.now() - hiddenAt >= minHiddenMs) {
            resumeUnlessReleased();
        }
        hiddenAt = null;
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("online", resumeUnlessReleased);
    return () => {
        document.removeEventListener("visibilitychange", onVisibilityChange);
        window.removeEventListener("online", resumeUnlessReleased);
    };
}

export function bindToPageLifetime({ release, restore }: PageLifetime): Unbind {
    let graceTimer: ReturnType<typeof setTimeout> | null = null;
    function cancelGrace(): void {
        if (graceTimer !== null) {
            clearTimeout(graceTimer);
            graceTimer = null;
        }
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
    function returnToPage(): void {
        cancelGrace();
        presence = "here";
        restore();
    }
    function onPageShow(event: PageTransitionEvent): void {
        if (event.persisted) {
            returnToPage();
        }
    }
    function restoreUnlessNavigated(): void {
        if (graceTimer !== null || !isLeavingInView()) {
            return;
        }
        graceTimer = setTimeout(() => {
            graceTimer = null;
            if (isLeavingInView()) {
                returnToPage();
            }
        }, STOPPED_NAVIGATION_GRACE_MS);
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("focus", restoreUnlessNavigated);
    window.addEventListener("visibilitychange", restoreUnlessNavigated);
    return () => {
        cancelGrace();
        presence = "here";
        window.removeEventListener("beforeunload", onBeforeUnload);
        window.removeEventListener("pagehide", onPageHide);
        window.removeEventListener("pageshow", onPageShow);
        window.removeEventListener("focus", restoreUnlessNavigated);
        window.removeEventListener("visibilitychange", restoreUnlessNavigated);
    };
}
