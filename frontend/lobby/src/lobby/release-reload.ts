import { dialogIsOpen, servedRelease } from "@ronin/shared/replaced-release";

import { hasPendingPost } from "@/api";

export const MAX_CHECK_DELAY_MS = 5000;
export const BUSY_RETRY_MS = 2000;
export const UNANSWERED_RETRY_MS = 30_000;

export interface ReleaseReload {
    /** Check the server's release, after a random delay that keeps all open tabs from asking at once. */
    readonly checkSoon: () => void;
    readonly stop: () => void;
}

/**
 * Reloads a page that runs an older release than the server's. It asks again until the server answers, and holds off
 * while `isBusy`, a dialog is open or a POST is unanswered. Leaving the page drops the check.
 */
export function createReleaseReload(isBusy: () => boolean): ReleaseReload {
    let latest = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    function mustWait(): boolean {
        return isBusy() || dialogIsOpen() || hasPendingPost();
    }

    function drop(): void {
        latest += 1;
        if (timer !== null) {
            clearTimeout(timer);
            timer = null;
        }
    }

    function checkAfter(delayMs: number): void {
        drop();
        const current = latest;
        timer = setTimeout(() => void check(current), delayMs);
    }

    async function check(current: number): Promise<void> {
        if (mustWait()) {
            checkAfter(BUSY_RETRY_MS);
            return;
        }
        const release = await servedRelease();
        if (current !== latest || release === "same") {
            return;
        }
        if (release === "unknown") {
            checkAfter(UNANSWERED_RETRY_MS);
        } else if (mustWait()) {
            checkAfter(BUSY_RETRY_MS);
        } else {
            window.location.reload();
        }
    }

    window.addEventListener("beforeunload", drop);
    window.addEventListener("pagehide", drop);
    return {
        checkSoon: () => checkAfter(Math.random() * MAX_CHECK_DELAY_MS),
        stop: () => {
            drop();
            window.removeEventListener("beforeunload", drop);
            window.removeEventListener("pagehide", drop);
        },
    };
}
