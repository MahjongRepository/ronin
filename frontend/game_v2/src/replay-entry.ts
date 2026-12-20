import {
    AUTO_WIN_SETTING_KEY,
    DEFAULT_AUTO_WIN_SETTING,
    DEFAULT_INPUT_SETTING,
    DEFAULT_STICKER_SETTING,
    type GameSound,
    INPUT_SETTING_KEY,
    STICKER_SETTING_KEY,
    motionSettingStore,
    readAutoWinSetting,
    readInputSetting,
    readStickerSetting,
} from "@/entities/client";
import { DEFAULT_REPLAY_PREFS, readReplayPrefs } from "@/entities/replay";
import { fetchReplay } from "@/shared/api";
import { browserClock } from "@/shared/clock";
import {
    aiReviewDownloadUrl,
    getLobbyHistoryUrl,
    getLobbyUrl,
    replayPageUrl,
} from "@/shared/config";
import { applyPageLocale, applyWindScript } from "@/shared/i18n";
import { applyBoardAppearanceChange, localStore, shortcutKeysOf } from "@/shared/lib";
import { type ReplayOrigin } from "@/shared/protocol";
import { openObserve } from "@/shared/websocket";
import { type ReplayViewSource, mountReplayView } from "@/views/replay";

const REPLAY_PREFS_KEY = "ronin.v2.replay-prefs";

function replaceSearch(search: string): void {
    const { hash, pathname } = window.location;
    window.history.replaceState(window.history.state, "", `${pathname}${search}${hash}`);
}

/** Call `listener` as the page is hidden or left, when a waiting address write must land. */
function onPageHide(listener: () => void): () => void {
    function onHidden(): void {
        if (document.visibilityState === "hidden") {
            listener();
        }
    }
    window.addEventListener("pagehide", listener);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
        window.removeEventListener("pagehide", listener);
        document.removeEventListener("visibilitychange", onHidden);
    };
}

/** What the page's entry hands the replay: the game's sounds, and the rest that lets a swipe collapse a phone's bars. */
export interface ReplayPage {
    /** Whether the page shows the game's saved replay or watches it as it is played. */
    readonly origin: ReplayOrigin;
    readonly sound: GameSound;
    /** Keep the page resting past its top while the replay is mounted; returns its stop. */
    readonly keepPageRested: () => () => void;
}

const SOURCES: Readonly<Record<ReplayOrigin, ReplayViewSource>> = {
    archive: { kind: "archive", loadReplay: fetchReplay },
    observe: { kind: "observe", openObserve },
};

export function mountReplay(host: HTMLElement, gameId: string, page: ReplayPage): () => void {
    const stopRestingPage = page.keepPageRested();
    const dispose = mountReplayView(host, gameId, {
        autoWinSetting: localStore(
            AUTO_WIN_SETTING_KEY,
            readAutoWinSetting,
            DEFAULT_AUTO_WIN_SETTING,
        ),
        clock: browserClock,
        copyText: (text) => navigator.clipboard.writeText(text),
        inputSetting: localStore(INPUT_SETTING_KEY, readInputSetting, DEFAULT_INPUT_SETTING),
        links: {
            aiReview: aiReviewDownloadUrl(gameId),
            history: getLobbyHistoryUrl(),
            lobby: getLobbyUrl(),
            replay: replayPageUrl(gameId, null),
        },
        location: { onPageHide, replaceSearch, search: window.location.search },
        motionSetting: motionSettingStore(),
        openUrl: (url) => {
            window.open(url, "_blank", "noopener");
        },
        prefs: localStore(REPLAY_PREFS_KEY, readReplayPrefs, DEFAULT_REPLAY_PREFS),
        setBoardAppearance: applyBoardAppearanceChange,
        setLanguage: applyPageLocale,
        setWinds: applyWindScript,
        shortcuts: shortcutKeysOf(navigator.userAgent),
        sound: page.sound,
        source: SOURCES[page.origin],
        stickerSetting: localStore(
            STICKER_SETTING_KEY,
            readStickerSetting,
            DEFAULT_STICKER_SETTING,
        ),
    });
    return () => {
        dispose();
        stopRestingPage();
    };
}
