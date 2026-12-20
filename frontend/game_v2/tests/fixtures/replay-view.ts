import { ManualClock, steadyClockOn } from "#tests/fixtures/clock";
import { engineReplayBytes } from "#tests/fixtures/replays";
import {
    AUTO_WIN_SETTING_KEY,
    DEFAULT_AUTO_WIN_SETTING,
    DEFAULT_INPUT_SETTING,
    DEFAULT_STICKER_SETTING,
    type GameSound,
    INPUT_SETTING_KEY,
    STICKER_SETTING_KEY,
    type SoundCue,
    type SoundSetting,
    motionSettingStore,
    readAutoWinSetting,
    readInputSetting,
    readStickerSetting,
} from "@/entities/client";
import {
    DEFAULT_REPLAY_PREFS,
    type ReplayLinks,
    type ReplayPrefs,
    type ReplayPrefsStore,
} from "@/entities/replay";
import { type LoadReplay, type ReplayFetch } from "@/shared/api";
import { type Locale } from "@/shared/i18n";
import { applyBoardAppearanceChange, localStore } from "@/shared/lib";
import { type OpenObserve } from "@/shared/websocket";
import { type ReplayLocation, mountReplayView } from "@/views/replay";

export interface MountedReplay {
    readonly host: HTMLElement;
    readonly clock: ManualClock;
    readonly dispose: () => void;
    readonly written: string[];
    readonly hidePage: () => void;
    /** Make every later address write throw, as a browser refusing a history write would. */
    readonly failWrites: () => void;
    /** Make every later settings read throw `error`. */
    readonly failPrefsLoad: (error: Error) => void;
    readonly signals: AbortSignal[];
    /** Every settings write, the last one what the reader keeps. */
    readonly savedPrefs: ReplayPrefs[];
    /** Answer the load waiting now. */
    readonly answer: (fetched: ReplayFetch) => Promise<void>;
    /** Every sound played, in order, and the sound setting as this browser would keep it. */
    readonly sound: { readonly played: SoundCue[]; setting: SoundSetting };
    /** Every text put on the clipboard. */
    readonly copied: string[];
    /** Make every later clipboard write reject, as a browser refusing it would. */
    readonly refuseCopies: () => void;
    /** Every address opened in a new tab. */
    readonly opened: string[];
}

export const mounts: MountedReplay[] = [];

export const LINKS = {
    aiReview: "/api/replays/g1/tenhou.json",
    history: "/games",
    lobby: "/",
    replay: "/play/history/g1",
};

/**
 * The page's links, which each draw of the board reads for the game end's panel: counting those reads, throwing on
 * the next few.
 */
export function drawnLinks(): {
    readonly links: ReplayLinks;
    readonly reads: { count: number; throwing: number };
} {
    const reads = { count: 0, throwing: 0 };
    return {
        links: {
            aiReview: LINKS.aiReview,
            history: LINKS.history,
            get lobby(): string {
                reads.count += 1;
                if (reads.throwing > 0) {
                    reads.throwing -= 1;
                    throw new Error("the board failed to draw");
                }
                return LINKS.lobby;
            },
            replay: LINKS.replay,
        },
        reads,
    };
}

export async function settle(turns = 6): Promise<void> {
    for (let turn = 0; turn < turns; turn += 1) {
        await Promise.resolve();
    }
}

interface FakeLocation {
    readonly location: ReplayLocation;
    readonly written: string[];
    readonly hidePage: () => void;
    readonly failWrites: () => void;
}

function fakeLocation(search: string): FakeLocation {
    const written: string[] = [];
    let hideListener: (() => void) | null = null;
    const writes = { failing: false };
    return {
        failWrites: () => {
            writes.failing = true;
        },
        hidePage: () => hideListener?.(),
        location: {
            onPageHide: (listener) => {
                hideListener = listener;
                return () => {
                    hideListener = null;
                };
            },
            replaceSearch: (next) => {
                if (writes.failing) {
                    throw new Error("the history write was refused");
                }
                written.push(next);
            },
            search,
        },
        written,
    };
}

interface FakeLoader {
    readonly loadReplay: LoadReplay;
    readonly signals: AbortSignal[];
    readonly answer: (fetched: ReplayFetch) => Promise<void>;
}

/** A loader whose every load waits until the test answers it. */
function fakeLoader(): FakeLoader {
    const signals: AbortSignal[] = [];
    const pending: ((fetched: ReplayFetch) => void)[] = [];
    return {
        async answer(fetched) {
            await settle();
            pending.shift()?.(fetched);
            await settle();
        },
        loadReplay: (_gameId, signal) => {
            signals.push(signal);
            return new Promise((resolve) => {
                pending.push(resolve);
            });
        },
        signals,
    };
}

/** A settings store holding `prefs`, recording every write, whose reads throw once `failPrefsLoad` is called. */
function fakePrefsStore(prefs: ReplayPrefs): {
    readonly store: ReplayPrefsStore;
    readonly savedPrefs: ReplayPrefs[];
    readonly failPrefsLoad: (error: Error) => void;
} {
    const savedPrefs: ReplayPrefs[] = [];
    let loadError: Error | null = null;
    const store: ReplayPrefsStore = {
        load: () => {
            if (loadError !== null) {
                throw loadError;
            }
            return prefs;
        },
        save: (saved) => savedPrefs.push(saved),
    };
    return {
        failPrefsLoad: (error) => {
            loadError = error;
        },
        savedPrefs,
        store,
    };
}

/** A clipboard recording every text put on it, whose writes reject once `refuseCopies` is called. */
function fakeClipboard(): {
    readonly copied: string[];
    readonly copyText: (text: string) => Promise<void>;
    readonly refuseCopies: () => void;
} {
    const copied: string[] = [];
    const writes = { refused: false };
    return {
        copied,
        copyText: async (text) => {
            if (writes.refused) {
                throw new Error("the clipboard write was refused");
            }
            copied.push(text);
        },
        refuseCopies: () => {
            writes.refused = true;
        },
    };
}

/** The game's sounds, on or off, recording every cue played and every setting kept. */
function fakeSound(soundOn: boolean): {
    readonly sound: MountedReplay["sound"];
    readonly deps: GameSound;
} {
    const sound: MountedReplay["sound"] = { played: [], setting: { sound_on: soundOn } };
    const deps: GameSound = {
        play: (cue) => sound.played.push(cue),
        setting: {
            load: () => sound.setting,
            save: (setting) => {
                sound.setting = setting;
                return true;
            },
        },
    };
    return { deps, sound };
}

interface MountOptions {
    /** Watch the game through this stream rather than load its saved replay. */
    readonly openObserve?: OpenObserve;
    readonly links?: ReplayLinks;
    readonly prefs?: ReplayPrefs;
    readonly soundOn?: boolean;
    readonly setLanguage?: (locale: Locale) => void;
}

/** Mount a replay view at `search` whose every load waits until the test answers it. */
export function mountReplay(
    search = "",
    {
        links = LINKS,
        openObserve,
        prefs = DEFAULT_REPLAY_PREFS,
        setLanguage = () => {},
        soundOn = false,
    }: MountOptions = {},
): MountedReplay {
    const host = document.body.appendChild(document.createElement("div"));
    const clock = new ManualClock();
    const { failPrefsLoad, savedPrefs, store } = fakePrefsStore(prefs);
    const { failWrites, hidePage, location, written } = fakeLocation(search);
    const { answer, loadReplay, signals } = fakeLoader();
    const { deps, sound } = fakeSound(soundOn);
    const { copied, copyText, refuseCopies } = fakeClipboard();
    const opened: string[] = [];
    const dispose = mountReplayView(host, "g1", {
        autoWinSetting: localStore(
            AUTO_WIN_SETTING_KEY,
            readAutoWinSetting,
            DEFAULT_AUTO_WIN_SETTING,
        ),
        clock: steadyClockOn(clock),
        copyText,
        inputSetting: localStore(INPUT_SETTING_KEY, readInputSetting, DEFAULT_INPUT_SETTING),
        links,
        location,
        motionSetting: motionSettingStore(),
        openUrl: (url) => opened.push(url),
        prefs: store,
        setBoardAppearance: applyBoardAppearanceChange,
        setLanguage,
        setWinds: () => {},
        shortcuts: "other",
        sound: deps,
        source:
            openObserve === undefined
                ? { kind: "archive", loadReplay }
                : { kind: "observe", openObserve },
        stickerSetting: localStore(
            STICKER_SETTING_KEY,
            readStickerSetting,
            DEFAULT_STICKER_SETTING,
        ),
    });
    const mounted: MountedReplay = {
        answer,
        clock,
        copied,
        dispose,
        failPrefsLoad,
        failWrites,
        hidePage,
        host,
        opened,
        refuseCopies,
        savedPrefs,
        signals,
        sound,
        written,
    };
    mounts.push(mounted);
    return mounted;
}

export async function mountLoadedReplay(
    name = "riichi",
    search = "",
    options: MountOptions = {},
): Promise<MountedReplay> {
    const mounted = mountReplay(search, options);
    await mounted.answer({ content: engineReplayBytes(name), ok: true });
    return mounted;
}

export function rootOf(host: HTMLElement): Element {
    const root = host.querySelector(".replay-board-mode");
    if (root === null) {
        throw new Error("The replay view rendered no root");
    }
    return root;
}

export function button(host: HTMLElement, selector: string): HTMLButtonElement {
    const found = host.querySelector<HTMLButtonElement>(selector);
    if (found === null) {
        throw new Error(`No ${selector}`);
    }
    return found;
}

export function textOf(host: HTMLElement, selector: string): string | undefined {
    return host.querySelector(selector)?.textContent?.replaceAll(/\s+/g, " ").trim();
}

/** Whether the page keeps `index.html`'s loader up: every element the view draws asks for it, as its stylesheet reads. */
export function loaderKept(host: HTMLElement): boolean {
    const drawn = [...host.children];
    return drawn.length > 0 && drawn.every((child) => child.classList.contains("page-loading"));
}

export function position(host: HTMLElement): string | undefined {
    return textOf(host, ".replay-status__position");
}

/** Press `key` on `target` and say whether the page prevented its default. */
export function pressKey(target: EventTarget, key: string, init: KeyboardEventInit = {}): boolean {
    return !target.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key, ...init }),
    );
}

/** Fire the earliest live timer, and say whether there was one. */
function fireNextTimer(clock: ManualClock): boolean {
    const live = clock.timers.filter((timer) => !timer.cancelled);
    if (live.length === 0) {
        return false;
    }
    clock.advanceTo(Math.min(...live.map((timer) => timer.at)));
    return true;
}

/** Fire timers until none is left, at most `limit`, and return how many fired. */
export function runTimers(clock: ManualClock, limit = 50): number {
    let fired = 0;
    while (fired < limit && fireNextTimer(clock)) {
        fired += 1;
    }
    return fired;
}

export function playing(host: HTMLElement): boolean {
    return button(host, ".replay-controls__play").getAttribute("aria-pressed") === "true";
}

export function pointer(type: string, init: PointerEventInit = {}): PointerEvent {
    return new PointerEvent(type, {
        bubbles: true,
        button: 0,
        buttons: 1,
        detail: 1,
        isPrimary: true,
        pointerId: 1,
        ...init,
    });
}

/** Click with a count of `detail`: 0 for a keyboard's or an assistive technology's click, 1 for a pointer's. */
export function click(target: EventTarget, detail: number): void {
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, detail }));
}

/** Turn the wheel over `target` and return whether the page took it, so it did not scroll. */
export function wheel(target: EventTarget, deltaY: number): boolean {
    const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY });
    target.dispatchEvent(event);
    return event.defaultPrevented;
}

export function element(host: HTMLElement, selector: string): HTMLElement {
    const found = host.querySelector<HTMLElement>(selector);
    if (found === null) {
        throw new Error(`No ${selector}`);
    }
    return found;
}
