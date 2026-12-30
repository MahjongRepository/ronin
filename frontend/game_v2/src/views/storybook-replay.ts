import { encode } from "@msgpack/msgpack";

import {
    DEFAULT_AUTO_WIN_SETTING,
    DEFAULT_INPUT_SETTING,
    DEFAULT_STICKER_SETTING,
    type GameSound,
    motionSettingStore,
} from "@/entities/client";
import { DEFAULT_REPLAY_PREFS, type ReplayPrefs } from "@/entities/replay";
import { type LoadReplay, type ReplayFetch } from "@/shared/api";
import { type Clock, browserClock } from "@/shared/clock";
import { getLobbyHistoryUrl, getLobbyUrl, replayPageUrl } from "@/shared/config";
import { FOUR_PLAYER } from "@/shared/game-mode";
import { applyPageLocale, applyWindScript } from "@/shared/i18n";
import { applyBoardAppearanceChange, shortcutKeysOf } from "@/shared/lib";
import { GAME_TYPE, REPLAY_VERSION, WIRE_KEY } from "@/shared/protocol";
import { type OpenObserve } from "@/shared/websocket";

/** A storybook replay plays no sound, with the sound off. */
const SILENT: GameSound = {
    play: () => {},
    setting: { load: () => ({ sound_on: false }), save: () => true },
};

/** The replay page's stories: positions of generated replays, and every way a replay may fail to show. */
const REPLAY_STORIES = [
    "start",
    "seating",
    "mid",
    "autoplay",
    "viewpoint_hidden",
    "double_ron",
    "triple_ron",
    "four_kans",
    "result_hidden",
    "game_end",
    "round_list",
    "incomplete",
    "live",
    "observe_countdown",
    "ends_on_result",
    "damaged",
    "loading",
    "waiting",
    "not_found",
    "unreachable",
    "unsupported",
    "no_round",
] as const;

type ReplayStory = (typeof REPLAY_STORIES)[number];

interface StorySetup {
    readonly load: LoadReplay;
    /** Watches the replay as a game still being played: its observe stream brings every record of `load` at once. */
    readonly observed?: boolean;
    /** How long an observed game's countdown has left; none when omitted. */
    readonly availableInMs?: number;
    /** The page's query: the position the story opens at. */
    readonly search: string;
    readonly roundListOpen?: boolean;
    /** Opens with autoplay running; on `STILL_CLOCK` it holds its stop. */
    readonly autoplay?: boolean;
    /**
     * The clock the view runs on: the browser's, so its input keeps its real timing (a click never lasts as long as a
     * held button's delay), unless the story needs its timers hurried or stilled.
     */
    readonly clock?: Clock;
    readonly prefs?: ReplayPrefs;
}

type FixtureImport = () => Promise<{ readonly default: string }>;

const NEVER = new Promise<ReplayFetch>(() => {});
const NOT_FOUND: ReplayFetch = { ok: false, status: 404 };

function paoReplay(): Promise<{ readonly default: string }> {
    return import("@/fixtures/replays/pao.msgpack?inline");
}

function midRoundReplay(): Promise<{ readonly default: string }> {
    return import("@/fixtures/replays/truncated_mid_round.msgpack?inline");
}

/** A load answered with a generated replay, which its story's own chunk carries, rewritten by `edit`. */
function servesFixture(
    fixture: FixtureImport,
    edit = (content: Uint8Array) => content,
): LoadReplay {
    return async () => {
        const loaded = await fixture();
        const [, encoded] = loaded.default.split(",");
        if (encoded === undefined) {
            throw new Error("The replay fixture is no data URL");
        }
        const content = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
        return { content: edit(content), ok: true };
    };
}

function serves(content: Uint8Array): LoadReplay {
    return () => Promise.resolve({ content, ok: true });
}

const NEVER_VALID_MSGPACK_BYTE = 193;

/** A replay whose next record is broken: a damaged replay that still opens, every move of `content` in it. */
function withBrokenLine(content: Uint8Array): Uint8Array {
    return new Uint8Array([...content, NEVER_VALID_MSGPACK_BYTE]);
}

function versionRecord(version: string): Uint8Array {
    return new Uint8Array([0x81, WIRE_KEY.REPLAY_VERSION, ...encode(version)]);
}

function notFoundThen(next: Promise<ReplayFetch>): LoadReplay {
    let calls = 0;
    return () => {
        calls += 1;
        return calls === 1 ? Promise.resolve(NOT_FOUND) : next;
    };
}

/** A clock whose timers never fire: autoplay's story stays on the stop it opened on. */
const STILL_CLOCK: Clock = { now: browserClock.now, setTimer: () => () => {} };

/** A clock whose timers fire at once, so a story's retries are spent before it is looked at. */
const HURRIED_CLOCK: Clock = {
    now: browserClock.now,
    setTimer: (_delayMs, callback) => {
        const handle = setTimeout(callback, 0);
        return () => clearTimeout(handle);
    },
};

const STORIES: Readonly<Record<ReplayStory, StorySetup>> = {
    autoplay: {
        autoplay: true,
        clock: STILL_CLOCK,
        load: servesFixture(paoReplay),
        prefs: { ...DEFAULT_REPLAY_PREFS, hideHands: false },
        search: "?round=0&step=14",
    },
    damaged: {
        load: servesFixture(midRoundReplay, withBrokenLine),
        search: "?round=0&step=23",
    },
    double_ron: {
        load: servesFixture(() => import("@/fixtures/replays/double_ron.msgpack?inline")),
        search: "?round=0&step=10",
    },
    ends_on_result: {
        load: servesFixture(
            () => import("@/fixtures/replays/truncated_after_round.msgpack?inline"),
        ),
        search: "?round=1&step=140",
    },
    four_kans: {
        load: servesFixture(() => import("@/fixtures/replays/four_kans.msgpack?inline")),
        search: "?round=0&step=13",
    },
    game_end: { load: servesFixture(paoReplay), search: "?round=0&step=24" },
    incomplete: {
        load: servesFixture(midRoundReplay),
        search: "?round=0&step=23",
    },
    live: { load: servesFixture(midRoundReplay), observed: true, search: "" },
    loading: { load: () => NEVER, search: "" },
    mid: { load: servesFixture(paoReplay), search: "?round=0&step=14" },
    no_round: { load: serves(versionRecord(REPLAY_VERSION)), search: "" },
    not_found: { clock: HURRIED_CLOCK, load: () => Promise.resolve(NOT_FOUND), search: "" },
    observe_countdown: {
        availableInMs: 218_000,
        clock: STILL_CLOCK,
        load: serves(new Uint8Array()),
        observed: true,
        search: "",
    },
    result_hidden: {
        load: servesFixture(() => import("@/fixtures/replays/double_ron.msgpack?inline")),
        prefs: { ...DEFAULT_REPLAY_PREFS, hideHands: true },
        search: "?round=0&step=10",
    },
    round_list: {
        load: servesFixture(() => import("@/fixtures/replays/ai_replacements.msgpack?inline")),
        roundListOpen: true,
        search: "?round=1&step=3",
    },
    seating: { load: servesFixture(paoReplay), search: "" },
    start: { load: servesFixture(paoReplay), search: "?round=0&step=0" },
    triple_ron: {
        load: servesFixture(() => import("@/fixtures/replays/triple_ron.msgpack?inline")),
        search: "?round=0&step=2",
    },
    unreachable: { load: () => Promise.reject(new TypeError("Failed to fetch")), search: "" },
    unsupported: { load: serves(versionRecord("0.1")), search: "" },
    viewpoint_hidden: {
        load: servesFixture(paoReplay),
        prefs: { ...DEFAULT_REPLAY_PREFS, hideHands: true },
        search: "?seat=2&round=0&step=18",
    },
    waiting: { load: notFoundThen(NEVER), search: "" },
};

const OBSERVED_PLAYERS = ["Alice", "Bob", "Charlie", "Diana"];

/** An observe stream that brings every record `load` serves in one message, and nothing more. */
function observesOnce(load: LoadReplay, availableInMs: number): OpenObserve {
    return (gameId, from, { onAnswer, onLost }) => {
        const abort = new AbortController();
        async function answer(): Promise<void> {
            const loaded = await load(gameId, abort.signal);
            if (abort.signal.aborted) {
                return;
            }
            if (!loaded.ok) {
                onLost(true);
                return;
            }
            onAnswer({
                availableInMs,
                delayMs: 300_000,
                ended: false,
                gameType: GAME_TYPE.HANCHAN,
                handByHand: false,
                mode: FOUR_PLAYER,
                next: 1,
                players: OBSERVED_PLAYERS,
                records: loaded.content,
                stickers: [],
            });
        }
        if (from === 0) {
            void answer();
        }
        return () => abort.abort();
    };
}

function parseStory(search: string): ReplayStory {
    const param = new URLSearchParams(search).get("state");
    return REPLAY_STORIES.find((key) => key === param) ?? "start";
}

/**
 * Mount the replay page's storybook: the replay view itself, whole-page as on its route and from its route's own
 * chunk, in the story the page's `?state=` names, its loads answered from generated replays (each loaded with its
 * story) and its address kept to itself. The index page links every story.
 */
export function mountStorybookReplay(host: HTMLElement): () => void {
    const story = STORIES[parseStory(window.location.search)];
    let dispose: (() => void) | null = null;
    let disposed = false;
    async function mount(): Promise<void> {
        const { mountReplayView } = await import("@/views/replay");
        if (disposed) {
            return;
        }
        dispose = mountReplayView(host, "story", {
            autoWinSetting: { load: () => DEFAULT_AUTO_WIN_SETTING, save: () => true },
            autoplay: story.autoplay ?? false,
            clock: story.clock ?? browserClock,
            copyText: (text) => navigator.clipboard.writeText(text),
            inputSetting: { load: () => DEFAULT_INPUT_SETTING, save: () => true },
            links: {
                aiReview: "data:application/json,%7B%7D",
                history: getLobbyHistoryUrl(),
                lobby: getLobbyUrl(),
                replay: replayPageUrl("story", null),
            },
            location: { onPageHide: () => () => {}, replaceSearch: () => {}, search: story.search },
            motionSetting: { load: motionSettingStore().load, save: () => true },
            openUrl: (url) => {
                window.open(url, "_blank", "noopener");
            },
            prefs: { load: () => story.prefs ?? DEFAULT_REPLAY_PREFS, save: () => {} },
            roundListOpen: story.roundListOpen ?? false,
            setBoardAppearance: applyBoardAppearanceChange,
            setLanguage: applyPageLocale,
            setWinds: applyWindScript,
            shortcuts: shortcutKeysOf(navigator.userAgent),
            sound: SILENT,
            source:
                story.observed === true
                    ? {
                          kind: "observe",
                          openObserve: observesOnce(story.load, story.availableInMs ?? 0),
                      }
                    : { kind: "archive", loadReplay: story.load },
            stickerSetting: { load: () => DEFAULT_STICKER_SETTING, save: () => true },
        });
    }
    void mount();
    return () => {
        disposed = true;
        dispose?.();
    };
}
