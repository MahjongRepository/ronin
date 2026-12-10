import { type MessageKey, t } from "@/i18n";

const COPY_STATUS_MS = 2000;

type CopyOutcome = "copied" | "failed";

const COPY_STATUS_TEXT: Readonly<Record<CopyOutcome, MessageKey>> = {
    copied: "history.copy.copied",
    failed: "history.copy.failed",
};

const clearStatusTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

async function fetchLogText(url: string): Promise<Blob> {
    const response = await fetch(url);
    if (!response.ok) {
        throw new Error(`log export answered ${response.status}`);
    }
    return new Blob([await response.text()], { type: "text/plain" });
}

async function copyFetchedText(url: string): Promise<CopyOutcome> {
    try {
        await navigator.clipboard.write([new ClipboardItem({ "text/plain": fetchLogText(url) })]);
        return "copied";
    } catch {
        return "failed";
    }
}

function clearStatusLater(status: HTMLElement): void {
    clearTimeout(clearStatusTimers.get(status));
    const timer = setTimeout(() => {
        clearStatusTimers.delete(status);
        status.textContent = "";
        delete status.dataset.outcome;
    }, COPY_STATUS_MS);
    clearStatusTimers.set(status, timer);
}

function showCopyOutcome(btn: HTMLButtonElement, outcome: CopyOutcome): void {
    const status = btn
        .closest(".games-card-footer")
        ?.querySelector<HTMLElement>(".games-copy-status");
    if (!status) {
        return;
    }
    status.textContent = t(COPY_STATUS_TEXT[outcome]);
    status.dataset.outcome = outcome;
    clearStatusLater(status);
}

export async function copyAiReviewLog(event: Event): Promise<void> {
    const btn = event.currentTarget;
    if (!(btn instanceof HTMLButtonElement)) {
        return;
    }
    const { logUrl } = btn.dataset;
    if (!logUrl) {
        return;
    }
    showCopyOutcome(btn, await copyFetchedText(logUrl));
}
