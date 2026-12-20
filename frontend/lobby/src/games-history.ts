export type CopyOutcome = "copied" | "failed";

async function fetchLogText(url: string): Promise<Blob> {
    const response = await fetch(url);
    if (!response.ok) {
        throw new Error(`log export answered ${response.status}`);
    }
    return new Blob([await response.text()], { type: "text/plain" });
}

export async function copyAiReviewLog(url: string): Promise<CopyOutcome> {
    try {
        await navigator.clipboard.write([new ClipboardItem({ "text/plain": fetchLogText(url) })]);
        return "copied";
    } catch (error) {
        console.error("log export not copied", error);
        return "failed";
    }
}
