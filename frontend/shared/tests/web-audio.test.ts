import { type WebAudioOutput, webAudioOutput } from "@ronin/shared/web-audio";
import { afterEach, describe, expect, it, vi } from "vitest";

class FakeAudioContext extends EventTarget {
    static made: FakeAudioContext[] = [];
    state: AudioContextState = "suspended";
    currentTime = 0;
    readonly destination = {};
    readonly suspend = vi.fn(async () => {
        this.state = "suspended";
    });
    readonly resume = vi.fn(async () => {
        this.state = "running";
    });

    constructor() {
        super();
        FakeAudioContext.made.push(this);
    }
}

class FakeSource extends EventTarget {
    static sounding: FakeSource[] = [];

    static endAll(): void {
        for (const source of FakeSource.sounding.splice(0)) {
            source.dispatchEvent(new Event("ended"));
        }
    }

    start(): void {
        FakeSource.sounding.push(this);
    }

    connect<Node>(node: Node): Node {
        return node;
    }
}

class FakePage extends EventTarget {
    visibilityState: DocumentVisibilityState = "visible";

    turn(visibilityState: DocumentVisibilityState): void {
        this.visibilityState = visibilityState;
        this.dispatchEvent(new Event("visibilitychange"));
    }
}

function outputOn(
    page: FakePage,
    activation: UserActivation | undefined = undefined,
): WebAudioOutput {
    FakeAudioContext.made = [];
    FakeSource.sounding = [];
    vi.stubGlobal("OfflineAudioContext", vi.fn());
    vi.stubGlobal("AudioContext", FakeAudioContext);
    vi.stubGlobal("AudioBufferSourceNode", FakeSource);
    vi.stubGlobal("GainNode", FakeSource);
    return webAudioOutput(activation, page);
}

const CLIP = {} as AudioBuffer;

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("webAudioOutput", () => {
    it("unlocks in a browser without navigator.userActivation, and waits for the first gesture in one that tracks it", async () => {
        const untracked = await outputOn(new FakePage()).unlock();
        const beforeGesture = await outputOn(new FakePage(), {
            hasBeenActive: false,
            isActive: false,
        }).unlock();

        expect(untracked).toBe(true);
        expect(beforeGesture).toBe(false);
    });

    it("holds the audio device on a hidden page from each play's request until it ends or is dropped, and takes it back once the page is seen", async () => {
        const page = new FakePage();
        const output = outputOn(page);
        await output.unlock();
        const [context] = FakeAudioContext.made;
        function play(): Promise<void> {
            return output.start(CLIP, 1);
        }

        page.turn("hidden");
        expect(context?.state).toBe("suspended");

        const first = output.whenReady(play);
        await vi.waitFor(() => expect(FakeSource.sounding).toHaveLength(1));
        const resumptions: (() => void)[] = [];
        context?.resume.mockReturnValueOnce(
            new Promise((resolve) => {
                resumptions.push(resolve);
            }),
        );
        const second = output.whenReady(play);
        FakeSource.endAll();
        await first;
        expect(context?.state).toBe("running");

        resumptions[0]?.();
        await vi.waitFor(() => expect(FakeSource.sounding).toHaveLength(1));
        FakeSource.endAll();
        await second;
        expect(context?.state).toBe("suspended");

        await output.whenReady(() => Promise.resolve());
        expect(context?.state).toBe("suspended");

        page.turn("visible");
        await vi.waitFor(() => expect(context?.state).toBe("running"));
    });

    it("restarts a context that says it runs while its clock stands still, and leaves one whose clock moves alone", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const now = vi.spyOn(performance, "now").mockReturnValue(0);
        const output = outputOn(new FakePage());
        await output.unlock();
        const [context] = FakeAudioContext.made;

        now.mockReturnValue(5000);
        if (context !== undefined) {
            context.currentTime = 5;
        }
        await output.whenReady(() => Promise.resolve());
        expect(context?.suspend).not.toHaveBeenCalled();

        now.mockReturnValue(10_000);
        await output.whenReady(() => Promise.resolve());
        expect(context?.suspend).toHaveBeenCalledOnce();
        expect(context?.state).toBe("running");
    });
});
