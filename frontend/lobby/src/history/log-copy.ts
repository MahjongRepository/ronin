import { copyAiReviewLog } from "@/games-history";
import { type CopyStatus } from "@/history/state";

const COPY_STATUS_MS = 2000;

export interface LogCopy {
    readonly copy: (aiReviewUrl: string, gameId: string) => void;
    readonly dispose: () => void;
}

export function createLogCopy(show: (status: CopyStatus | null) => void): LogCopy {
    let disposed = false;
    let clearTimer: ReturnType<typeof setTimeout> | null = null;

    function cancelClear(): void {
        if (clearTimer !== null) {
            clearTimeout(clearTimer);
        }
    }

    async function copy(aiReviewUrl: string, gameId: string): Promise<void> {
        const outcome = await copyAiReviewLog(aiReviewUrl);
        if (disposed) {
            return;
        }
        cancelClear();
        clearTimer = setTimeout(() => show(null), COPY_STATUS_MS);
        show({ gameId, outcome });
    }

    return {
        copy: (aiReviewUrl, gameId) => void copy(aiReviewUrl, gameId),
        dispose: () => {
            disposed = true;
            cancelClear();
        },
    };
}
