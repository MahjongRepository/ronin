import { type SoundOutput } from "./sound-player";

/** The rate files are decoded at; a clip plays resampled to its context's own. */
const DECODE_SAMPLE_RATE = 44_100;
const STALLED_CLOCK_MS = 1000;

interface ClockReading {
    readonly at: number;
    readonly audioTime: number;
}

/** A Web Audio output with the unlock iOS Safari needs: a context made and resumed inside a user gesture's handler. */
export interface WebAudioOutput extends SoundOutput<AudioBuffer> {
    /**
     * Make the playing context and resume it, called synchronously inside a user gesture's handler; resolves whether it
     * now runs. Before the page's first user gesture (`activation`) it makes nothing and resolves false.
     */
    readonly unlock: () => Promise<boolean>;
}

async function suspendReportingFailure(playing: AudioContext): Promise<void> {
    try {
        await playing.suspend();
    } catch (error: unknown) {
        console.error("The audio could not be suspended:", error);
    }
}

/**
 * The browser's Web Audio as a player's output: each file fetched and decoded once, each play a source of its own.
 * Files decode offline, and the playing context is made only after the page's first user gesture (`activation`, a
 * browser without `navigator.userActivation` counting as past it), by `unlock` inside a gesture or else at the first
 * play.
 */
export function webAudioOutput(
    activation: UserActivation | undefined,
    page: Pick<Document, "visibilityState" | "addEventListener">,
): WebAudioOutput {
    function hasBeenActive(): boolean {
        return activation?.hasBeenActive ?? true;
    }
    const decoder = new OfflineAudioContext(1, 1, DECODE_SAMPLE_RATE);
    const sounding = new Map<AudioBufferSourceNode, () => void>();
    let playsHoldingDevice = 0;
    let context: AudioContext | null = null;
    let lastReading: ClockReading | null = null;
    function claimsToRunOnStalledClock(playing: AudioContext): boolean {
        return (
            playing.state === "running" &&
            lastReading !== null &&
            playing.currentTime === lastReading.audioTime &&
            performance.now() - lastReading.at > STALLED_CLOCK_MS
        );
    }
    function dropSoundsStuckOnStalledClock(): void {
        for (const [source, settle] of sounding) {
            source.stop();
            settle();
        }
        sounding.clear();
    }
    /** Safari can lose the sound of a context left running in the background, for later page loads too (WebKit 276687). */
    function releaseDeviceWhileHiddenAndSilent(): void {
        if (context !== null && page.visibilityState === "hidden" && playsHoldingDevice === 0) {
            void suspendReportingFailure(context);
        }
    }
    async function running(): Promise<AudioContext> {
        if (!hasBeenActive()) {
            throw new DOMException("No user gesture yet", "NotAllowedError");
        }
        context ??= new AudioContext();
        const playing = context;
        if (claimsToRunOnStalledClock(playing)) {
            console.warn("The audio stopped while its context says it runs; restarting it");
            lastReading = null;
            dropSoundsStuckOnStalledClock();
            void suspendReportingFailure(playing);
        }
        await playing.resume();
        if (lastReading?.audioTime !== playing.currentTime) {
            lastReading = { at: performance.now(), audioTime: playing.currentTime };
        }
        return playing;
    }
    async function returnToVisiblePage(): Promise<void> {
        try {
            await running();
        } catch (error: unknown) {
            console.error("The audio could not be resumed:", error);
        }
    }
    page.addEventListener("visibilitychange", () => {
        if (page.visibilityState === "hidden") {
            releaseDeviceWhileHiddenAndSilent();
        } else if (context !== null) {
            void returnToVisiblePage();
        }
    });
    return {
        load: async (source) => {
            if (source.kind === "generated") {
                const buffer = decoder.createBuffer(1, source.samples.length, source.sampleRate);
                buffer.copyToChannel(source.samples, 0);
                return buffer;
            }
            const { url } = source;
            const response = await fetch(url);
            if (!response.ok) {
                throw new Error(`The sound file ${url} answered ${response.status}`);
            }
            return decoder.decodeAudioData(await response.arrayBuffer());
        },
        start: (clip, volume) => {
            if (context === null) {
                throw new Error("A sound started before its output was ready");
            }
            const playing = context;
            const gain = new GainNode(playing, { gain: volume });
            const source = new AudioBufferSourceNode(playing, { buffer: clip });
            source.connect(gain).connect(playing.destination);
            const ended = new Promise<void>((resolve) => {
                sounding.set(source, resolve);
                source.addEventListener(
                    "ended",
                    () => {
                        sounding.delete(source);
                        resolve();
                    },
                    { once: true },
                );
            });
            source.start();
            return ended;
        },
        unlock: async () => {
            if (!hasBeenActive()) {
                return false;
            }
            const playing = await running();
            return playing.state === "running";
        },
        whenReady: async (play) => {
            playsHoldingDevice += 1;
            try {
                await running();
                await play();
            } finally {
                playsHoldingDevice -= 1;
                releaseDeviceWhileHiddenAndSilent();
            }
        },
    };
}
