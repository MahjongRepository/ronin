export const STALLED_AFTER_MS = 15_000;

async function readChunks(
    reader: ReadableStreamDefaultReader<Uint8Array>,
    onChunk: (chunk: Uint8Array) => void,
): Promise<void> {
    const { done, value } = await reader.read();
    if (done) {
        return;
    }
    onChunk(value);
    await readChunks(reader, onChunk);
}

export async function fetchTextUnlessStalled(url: string, init?: RequestInit): Promise<string> {
    const download = new AbortController();
    function giveUp(): void {
        download.abort(new DOMException(`${url} stalled`, "TimeoutError"));
    }
    let watchdog = setTimeout(giveUp, STALLED_AFTER_MS);
    function hearFromServer(): void {
        clearTimeout(watchdog);
        watchdog = setTimeout(giveUp, STALLED_AFTER_MS);
    }
    try {
        const response = await fetch(url, { ...init, signal: download.signal });
        if (!response.ok) {
            throw new Error(`${url} answered ${response.status}`);
        }
        if (response.body === null) {
            return "";
        }
        hearFromServer();
        const decoder = new TextDecoder();
        let text = "";
        await readChunks(response.body.getReader(), (chunk) => {
            hearFromServer();
            text += decoder.decode(chunk, { stream: true });
        });
        return text + decoder.decode();
    } finally {
        clearTimeout(watchdog);
    }
}
