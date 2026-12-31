import "@ronin/shared/copying-array-methods";
import { watchBrowserErrors } from "@ronin/shared/browser-errors";
import { CHARACTER_IDS, type CharacterName, characterName } from "@ronin/shared/characters";
import { type Route, lazyRoute, startRouter } from "@ronin/shared/router";

import "@/zod-setup";

import "@/styles/game-app.scss";
import { soundGain } from "@ronin/shared/sound-volume";
import { fetchTileSprite } from "@ronin/shared/tile-sprite";
import { type TemplateResult, html, render } from "lit-html";

import hiroshiChiUrl from "@/assets/audio/calls/hiroshi/chi.mp3?no-inline";
import hiroshiKanUrl from "@/assets/audio/calls/hiroshi/kan.mp3?no-inline";
import hiroshiKitaUrl from "@/assets/audio/calls/hiroshi/kita.mp3?no-inline";
import hiroshiPonUrl from "@/assets/audio/calls/hiroshi/pon.mp3?no-inline";
import hiroshiRiichiUrl from "@/assets/audio/calls/hiroshi/riichi.mp3?no-inline";
import hiroshiRonUrl from "@/assets/audio/calls/hiroshi/ron.mp3?no-inline";
import hiroshiTsumoUrl from "@/assets/audio/calls/hiroshi/tsumo.mp3?no-inline";
import hiroshiYakumanUrl from "@/assets/audio/calls/hiroshi/yakuman.mp3?no-inline";
import yukiChiUrl from "@/assets/audio/calls/yuki/chi.mp3?no-inline";
import yukiKanUrl from "@/assets/audio/calls/yuki/kan.mp3?no-inline";
import yukiKitaUrl from "@/assets/audio/calls/yuki/kita.mp3?no-inline";
import yukiPonUrl from "@/assets/audio/calls/yuki/pon.mp3?no-inline";
import yukiRiichiUrl from "@/assets/audio/calls/yuki/riichi.mp3?no-inline";
import yukiRonUrl from "@/assets/audio/calls/yuki/ron.mp3?no-inline";
import yukiTsumoUrl from "@/assets/audio/calls/yuki/tsumo.mp3?no-inline";
import yukiYakumanUrl from "@/assets/audio/calls/yuki/yakuman.mp3?no-inline";
import countdownUrl from "@/assets/audio/countdown-soft-reply.flac?no-inline";
import decisionUrl from "@/assets/audio/decision-radar-reply.flac?no-inline";
import discardUrl from "@/assets/audio/discard-resin.flac?no-inline";
import drawUrl from "@/assets/audio/draw-airy-tick.flac?no-inline";
import tileBodies from "@/assets/tiles/sprites/bodies.svg?raw";
import {
    AUTO_WIN_SETTING_KEY,
    DEFAULT_AUTO_WIN_SETTING,
    DEFAULT_INPUT_SETTING,
    DEFAULT_SOUND_SETTING,
    DEFAULT_STICKER_SETTING,
    type FullscreenOffer,
    type GameSound,
    INPUT_SETTING_KEY,
    SOUND_SETTING_KEY,
    STICKER_SETTING_KEY,
    type SoundCue,
    VOICE_KINDS,
    type VoiceCue,
    type VoiceKind,
    achievementSettingStore,
    motionSettingStore,
    readAutoWinSetting,
    readInputSetting,
    readSoundSetting,
    readStickerSetting,
} from "@/entities/client";
import {
    type TileSprite,
    injectTileBodies,
    injectTileSprite,
    loadTileSprites,
} from "@/entities/tile";
import { fetchGameHandoff, isAbortError } from "@/shared/api";
import { browserClock } from "@/shared/clock";
import {
    achievementsPageUrl,
    gameContinueUrl,
    gamePageUrl,
    getLobbyUrl,
    isDebugRequested,
    replayPageUrl,
} from "@/shared/config";
import {
    applyPageLocale,
    applyWindScript,
    resolveLocale,
    restoreWindScript,
    t,
} from "@/shared/i18n";
import {
    type SoundSource,
    applyBoardAppearanceChange,
    applyTileSet,
    blockDownwardDrags,
    createSoundPlayer,
    keepPageRested,
    localStore,
    mountOutsideCache,
    pageTileSet,
    restoreBoardSettings,
    subscribeTileSet,
    supportsBoardCss,
    unlockOnGesture,
    watchPage,
    webAudioOutput,
} from "@/shared/lib";
import { type ReplayOrigin } from "@/shared/protocol";
import {
    type GameSessionData,
    clearGameSession,
    getGameSession,
    storeGameSession,
} from "@/shared/session";
import { GameSocket } from "@/shared/websocket";
import { type BrowserBars, type GameViewDeps, mountGameView } from "@/views/game";
import type * as StorybookRoutes from "@/views/storybook-routes";
import { unsupportedBrowserTemplate } from "@/views/unsupported-browser";

const VOICE_VOLUME = 0.2;
const DISCARD_VOLUME = 0.25 * 10 ** (-3 / 20);
const DRAW_VOLUME = 0.016 * 10 ** (8 / 20);
const CALL_VOICE_URLS: Readonly<Record<CharacterName, Readonly<Record<VoiceKind, string>>>> = {
    hiroshi: {
        chi: hiroshiChiUrl,
        kan: hiroshiKanUrl,
        kita: hiroshiKitaUrl,
        pon: hiroshiPonUrl,
        riichi: hiroshiRiichiUrl,
        ron: hiroshiRonUrl,
        tsumo: hiroshiTsumoUrl,
        yakuman: hiroshiYakumanUrl,
    },
    yuki: {
        chi: yukiChiUrl,
        kan: yukiKanUrl,
        kita: yukiKitaUrl,
        pon: yukiPonUrl,
        riichi: yukiRiichiUrl,
        ron: yukiRonUrl,
        tsumo: yukiTsumoUrl,
        yakuman: yukiYakumanUrl,
    },
};
const CALL_VOICES = Object.fromEntries(
    CHARACTER_IDS.map(characterName).flatMap((character) =>
        VOICE_KINDS.map((kind) => [
            `${character}.${kind}`,
            { kind: "file", url: CALL_VOICE_URLS[character][kind], volume: VOICE_VOLUME },
        ]),
    ),
) as Readonly<Record<VoiceCue, SoundSource>>;
const GAME_SOUNDS: Readonly<Record<SoundCue, SoundSource>> = {
    ...CALL_VOICES,
    beep: { kind: "file", url: countdownUrl, volume: VOICE_VOLUME },
    decision: { kind: "file", url: decisionUrl, volume: VOICE_VOLUME },
    discard: { kind: "file", url: discardUrl, volume: DISCARD_VOLUME },
    draw: { kind: "file", url: drawUrl, volume: DRAW_VOLUME },
};

/**
 * The game's sounds for a page, their audio unlocked inside the page's first gesture (the opening screen's OK, a tap
 * anywhere), as iOS Safari requires, and played only after it.
 */
function gameSound(): GameSound {
    const output = webAudioOutput(navigator.userActivation, document);
    unlockOnGesture(window, output.unlock);
    const player = createSoundPlayer(GAME_SOUNDS, output, {
        gain: soundGain,
        now: browserClock.now,
    });
    return {
        play: (cue) => void player.play(cue),
        setting: localStore(SOUND_SETTING_KEY, readSoundSetting, DEFAULT_SOUND_SETTING),
    };
}

function leaveToLobby(): void {
    window.location.replace(getLobbyUrl());
}

/** Keep a recovered handoff for a reload, as the lobby would have; storage that refuses it only costs a refetch. */
function storeHandoff(gameId: string, handoff: GameSessionData): void {
    try {
        storeGameSession(gameId, handoff);
    } catch (error: unknown) {
        console.warn("The recovered game session holds for this page only:", error);
    }
}

function openGame(gameId: string, gameClientUrl: string): void {
    window.location.replace(gamePageUrl(gameClientUrl, gameId, window.location.search));
}

function onOnline(listener: () => void): () => void {
    window.addEventListener("online", listener);
    return () => window.removeEventListener("online", listener);
}

function onVisibilityChange(listener: () => void): () => void {
    document.addEventListener("visibilitychange", listener);
    return () => document.removeEventListener("visibilitychange", listener);
}

/** Load the chosen tile set's sprite and each set picked later over it. */
function startTileSprite(): TileSprite {
    const sprites = loadTileSprites(
        {
            fetchSprite: fetchTileSprite,
            inject: injectTileSprite,
            keepShown: applyTileSet,
            onOnline,
            reportFailure: (error) => console.warn("The tile sprite failed to load:", error),
            setTimer: browserClock.setTimer,
        },
        pageTileSet(),
    );
    subscribeTileSet(sprites.show);
    return sprites;
}

/** The large viewport's height (`100lvh`, what a phone browser leaves once its bars collapse), off a probe of it. */
function largeViewportHeight(): number {
    const probe = document.createElement("div");
    probe.style.cssText =
        "position: fixed; top: 0; left: 0; width: 0; height: 100lvh; visibility: hidden; pointer-events: none;";
    document.body.append(probe);
    const large = probe.offsetHeight;
    probe.remove();
    return large;
}

/** Whether the browser's bars take part of the screen: the viewport stands shorter than the large viewport. */
function browserBarsShown(): boolean {
    return largeViewportHeight() > window.innerHeight + 1;
}

const PAGE_SCROLL_QUIET_MS = 150;

/** How far down the page rests, which its stylesheet says where it keeps scroll room for the bars (`--page-rest`). */
function pageRest(): number {
    const rest = getComputedStyle(document.documentElement).getPropertyValue("--page-rest");
    return Number.parseFloat(rest) || 0;
}

/** Whether a swipe down can reload the page whatever `overscroll-behavior` says: every browser on iOS is WebKit. */
function isIosWebKit(): boolean {
    return CSS.supports("-webkit-touch-callout", "none");
}

type LockableOrientation = ScreenOrientation & {
    readonly lock: (orientation: "landscape") => Promise<void>;
};

function lockableOrientation(): LockableOrientation | null {
    const orientation: Partial<LockableOrientation> | undefined = window.screen.orientation;
    return typeof orientation?.lock === "function" ? (orientation as LockableOrientation) : null;
}

function hasTouchFullscreen(): boolean {
    return document.fullscreenEnabled === true && window.matchMedia("(pointer: coarse)").matches;
}

function fullscreenOffer(): FullscreenOffer | null {
    if (!hasTouchFullscreen()) {
        return null;
    }
    return document.fullscreenElement === null ? "enter" : "leave";
}

function canEnterLandscape(): boolean {
    return hasTouchFullscreen() && lockableOrientation() !== null;
}

async function enterFullscreen(onLandscapeRefused: () => void): Promise<void> {
    try {
        await document.documentElement.requestFullscreen({ navigationUI: "hide" });
    } catch (error) {
        console.warn("The page could not enter full screen:", error);
        return;
    }
    try {
        await lockableOrientation()?.lock("landscape");
    } catch (error) {
        console.warn("The page could not turn to landscape:", error);
        if (!isAbortError(error)) {
            onLandscapeRefused();
        }
    }
}

async function leaveFullscreen(): Promise<void> {
    try {
        await document.exitFullscreen();
    } catch (error) {
        console.warn("The page could not leave full screen:", error);
    }
}

/**
 * Keep the page at its rest, part way down the scroll room it keeps around the large viewport: off its top, where a
 * phone browser brings its bars back and the next swipe down reloads the page, and with room left below, so a swipe
 * up scrolls far enough to collapse them. The board is sticky and does not move. The page returns there whenever its
 * body changes height (the first draw, a rotation, leaving full screen), which a collapse of the bars does not do, and
 * once a scroll settles. On iOS a downward drag is refused as well. Returns its stop.
 */
function keepPageRestedPastItsTop(): () => void {
    const page = keepPageRested(window, {
        clock: browserClock,
        quietMs: PAGE_SCROLL_QUIET_MS,
        restAt: pageRest,
    });
    const bodyResize = new ResizeObserver(page.rest);
    bodyResize.observe(document.body);
    const stopBlockingDrags = isIosWebKit() ? blockDownwardDrags(document) : null;
    return () => {
        bodyResize.disconnect();
        page.stop();
        stopBlockingDrags?.();
    };
}

/** The browser's bars over the page, read again as the viewport resizes, which a collapse does, and as the page enters or leaves full screen; the page kept rested. */
function browserBars(): BrowserBars {
    return {
        canEnterLandscape,
        enterFullscreen: (onLandscapeRefused) => void enterFullscreen(onLandscapeRefused),
        fullscreenOffer,
        leaveFullscreen: () => void leaveFullscreen(),
        shown: browserBarsShown,
        subscribe(listener) {
            const stopRestingPage = keepPageRestedPastItsTop();
            window.addEventListener("resize", listener);
            document.addEventListener("fullscreenchange", listener);
            return () => {
                window.removeEventListener("resize", listener);
                document.removeEventListener("fullscreenchange", listener);
                stopRestingPage();
            };
        },
    };
}

function liveGameDeps(gameId: string, tileSprite: TileSprite, sound: GameSound): GameViewDeps {
    return {
        achievementSetting: achievementSettingStore(),
        autoWinSetting: localStore(
            AUTO_WIN_SETTING_KEY,
            readAutoWinSetting,
            DEFAULT_AUTO_WIN_SETTING,
        ),
        browserBars: browserBars(),
        clock: browserClock,
        connect: (url, handlers) => new GameSocket(url, handlers),
        copyText: (text) => navigator.clipboard.writeText(text),
        debug: isDebugRequested(window.location.search),
        handoff: getGameSession(gameId),
        inputSetting: localStore(INPUT_SETTING_KEY, readInputSetting, DEFAULT_INPUT_SETTING),
        links: {
            achievements: achievementsPageUrl(),
            confirm: gameContinueUrl(gameId),
            replay: (seat) => replayPageUrl(gameId, seat),
        },
        motionSetting: motionSettingStore(),
        pageLoaderShownMs: pageLoaderShownMs(),
        recoverHandoff: fetchGameHandoff,
        setBoardAppearance: applyBoardAppearanceChange,
        setLanguage: applyPageLocale,
        setWinds: applyWindScript,
        sink: {
            clearHandoff: clearGameSession,
            leaveToLobby,
            openGame,
            reload: () => window.location.reload(),
            storeHandoff,
        },
        sound,
        stickerSetting: localStore(
            STICKER_SETTING_KEY,
            readStickerSetting,
            DEFAULT_STICKER_SETTING,
        ),
        tileSprite,
        watchPage: (handlers) =>
            watchPage(
                {
                    clock: browserClock,
                    elapsedNow: () => performance.now(),
                    hidden: () => document.visibilityState === "hidden",
                    onOnline,
                    onVisibilityChange,
                },
                handlers,
            ),
    };
}

/**
 * How long `index.html`'s loader has shown, by its endless draw's clock, which starts with the page's first style
 * rather than its navigation; the navigation's clock only where the browser lists no such animation (the Animations switch off).
 */
function pageLoaderShownMs(): number {
    const draw = document
        .getAnimations()
        .find(
            (animation) =>
                animation instanceof CSSAnimation && animation.animationName === "page-loader-draw",
        );
    const elapsed = draw === undefined ? performance.now() : draw.currentTime;
    return typeof elapsed === "number" ? elapsed : 0;
}

function markPageLoaderMotion(): void {
    if (!motionSettingStore().load().animations) {
        document.getElementById("page-loader")?.setAttribute("data-motion", "off");
    }
}

function pageFailedView(): TemplateResult {
    return html`<p class="route-error">${t("common.page_failed")}</p>`;
}

function gameIdOf({ gameId }: Readonly<Record<string, string>>): string {
    if (gameId === undefined) {
        throw new Error("The route's pattern names no gameId");
    }
    return gameId;
}

/** A game's replay page, saved or observed, loaded with the replay's own chunk the first time one is opened. */
function replayRoute(pattern: RegExp, origin: ReplayOrigin): Route {
    return lazyRoute(
        pattern,
        async () => {
            const { mountReplay } = await import("@/replay-entry");
            return (host, params) =>
                mountReplay(host, gameIdOf(params), {
                    keepPageRested: keepPageRestedPastItsTop,
                    origin,
                    sound: gameSound(),
                });
        },
        pageFailedView,
    );
}

/** A storybook page, loaded with the rest of the storybook the first time one is opened. */
function storybookRoute(
    pattern: RegExp,
    pick: (routes: typeof StorybookRoutes) => Route["mount"],
): Route {
    return lazyRoute(
        pattern,
        async () => pick(await import("@/views/storybook-routes")),
        pageFailedView,
    );
}

function createStorybookRoutes(): Route[] {
    return [
        lazyRoute(
            /^\/play\/storybook\/sounds$/,
            async () => {
                const { mountStorybookSounds } = await import("@/views/storybook-sounds");
                return (host) =>
                    mountStorybookSounds(host, {
                        play: gameSound().play,
                        sounds: GAME_SOUNDS,
                    });
            },
            pageFailedView,
        ),
        storybookRoute(/^\/play\/storybook\/board$/, (routes) => routes.mountStorybookBoard),
        storybookRoute(
            /^\/play\/storybook\/decisions$/,
            (routes) => routes.mountStorybookDecisions,
        ),
        storybookRoute(/^\/play\/storybook\/discards$/, (routes) => routes.mountStorybookDiscards),
        storybookRoute(/^\/play\/storybook\/hand$/, (routes) => routes.mountStorybookHand),
        storybookRoute(/^\/play\/storybook\/melds$/, (routes) => routes.mountStorybookMelds),
        storybookRoute(/^\/play\/storybook\/replay$/, (routes) => routes.mountStorybookReplay),
        storybookRoute(/^\/play\/storybook\/rotate$/, (routes) => routes.mountStorybookRotate),
        storybookRoute(/^\/play\/storybook\/stickers$/, (routes) => routes.mountStorybookStickers),
        storybookRoute(/^\/play\/storybook\/system$/, (routes) => routes.mountStorybookSystem),
        storybookRoute(/^\/play\/storybook$/, (routes) => routes.mountStorybookIndex),
    ];
}

watchBrowserErrors("game");
document.documentElement.lang = resolveLocale(document.cookie, navigator.languages);
restoreWindScript();
restoreBoardSettings();
document.title = t("game.page.title");
if (import.meta.env.DEV && new URLSearchParams(location.search).has("zones")) {
    void import("@/zones-overlay").then(({ startZones }) => startZones());
}

const app = document.getElementById("app");
if (app && !supportsBoardCss()) {
    document.getElementById("page-loader")?.remove();
    render(unsupportedBrowserTemplate(getLobbyUrl()), app);
} else if (app) {
    markPageLoaderMotion();
    injectTileBodies(tileBodies);
    const tileSprite = startTileSprite();
    startRouter(
        app,
        [
            ...(import.meta.env.DEV ? createStorybookRoutes() : []),
            replayRoute(/^\/play\/history\/(?<gameId>[^/]+)$/, "archive"),
            replayRoute(/^\/play\/observe\/(?<gameId>[^/]+)$/, "observe"),
            {
                mount: (host, params) => {
                    const gameId = gameIdOf(params);
                    const sound = gameSound();
                    return mountOutsideCache(window, () =>
                        mountGameView(host, gameId, liveGameDeps(gameId, tileSprite, sound)),
                    );
                },
                pattern: /^\/play\/(?<gameId>[^/]+)$/,
            },
        ],
        leaveToLobby,
    );
}
