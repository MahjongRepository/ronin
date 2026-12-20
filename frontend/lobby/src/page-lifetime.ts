export interface PageLifetime {
    release: () => void;
    restore: () => void;
}

export type Unbind = () => void;

type Presence = "here" | "leaving" | "left";

let presence: Presence = "here";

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
    function onBeforeUnload(): void {
        presence = "leaving";
        release();
    }
    function onPageHide(): void {
        presence = "left";
        release();
    }
    function returnToPage(): void {
        presence = "here";
        restore();
    }
    function onPageShow(event: PageTransitionEvent): void {
        if (event.persisted) {
            returnToPage();
        }
    }
    function restoreAfterStoppedNavigation(): void {
        if (presence === "leaving" && document.visibilityState === "visible") {
            returnToPage();
        }
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("focus", restoreAfterStoppedNavigation);
    window.addEventListener("visibilitychange", restoreAfterStoppedNavigation);
    return () => {
        presence = "here";
        window.removeEventListener("beforeunload", onBeforeUnload);
        window.removeEventListener("pagehide", onPageHide);
        window.removeEventListener("pageshow", onPageShow);
        window.removeEventListener("focus", restoreAfterStoppedNavigation);
        window.removeEventListener("visibilitychange", restoreAfterStoppedNavigation);
    };
}
