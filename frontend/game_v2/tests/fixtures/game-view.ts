import { onTestFinished, vi } from "vitest";

import { ManualClock, steadyClockOn } from "#tests/fixtures/clock";
import { GAME_ID, HANDOFF } from "#tests/fixtures/scenario";
import { loadSeatScenario, receivedThrough } from "#tests/fixtures/seat-transcripts";
import { WIRE_GAME_JOINED, WIRE_GAME_STARTED, WIRE_ROUND_STARTED } from "#tests/fixtures/wire";
import {
    DEFAULT_ACHIEVEMENT_SETTING,
    DEFAULT_AUTO_WIN_SETTING,
    DEFAULT_INPUT_SETTING,
    DEFAULT_STICKER_SETTING,
    type FullscreenOffer,
    type SoundCue,
    type SoundSetting,
} from "@/entities/client";
import { type TileSprite, type TileSpriteStatus } from "@/entities/tile";
import { type PageHandlers } from "@/shared/lib";
import { type ClientMessage, arrivalClassOf, buildJoinGameMessage } from "@/shared/protocol";
import { type GameConnection, type SocketHandlers } from "@/shared/websocket";
import { type BrowserBars, type GameViewDeps, mountGameView } from "@/views/game";

export const CONTINUE_URL = `/games/${GAME_ID}/continue`;

/** The server's least gap between a discard and the next move in normal play, which the arrival pacer passes through. */
const SERVER_PACE_MS = 150;

export class FakeConnection implements GameConnection {
    readonly sent: ClientMessage[] = [];
    disconnected = false;
    probes = 0;
    silenceLimitMs: number | null = null;

    constructor(
        readonly url: string,
        readonly handlers: SocketHandlers,
        private readonly clock: ManualClock,
    ) {}

    /**
     * Receive `payloads` as the server sends them in normal play: each tile move `SERVER_PACE_MS` after the message
     * before it, any other message with the one before.
     */
    receiveAtServerPace(payloads: readonly Readonly<Record<string, unknown>>[]): void {
        for (const payload of payloads) {
            if (arrivalClassOf(payload).kind === "move") {
                this.clock.advanceTo(this.clock.elapsedNow() + SERVER_PACE_MS);
            }
            this.handlers.onMessage(payload);
        }
    }

    send(message: ClientMessage): void {
        this.sent.push(message);
    }

    disconnect(): void {
        this.disconnected = true;
    }

    probe(): void {
        this.probes += 1;
    }

    setSilenceLimit(limitMs: number): void {
        this.silenceLimitMs = limitMs;
    }
}

/** A tile sprite whose load a test moves by hand. */
class FakeTileSprite implements TileSprite {
    private current: TileSpriteStatus = "ready";
    private readonly listeners = new Set<(status: TileSpriteStatus) => void>();

    status = (): TileSpriteStatus => this.current;

    subscribe = (listener: (status: TileSpriteStatus) => void): (() => void) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    };

    moveTo(status: TileSpriteStatus): void {
        this.current = status;
        for (const listener of this.listeners) {
            listener(status);
        }
    }
}

class FakeBrowserBars implements BrowserBars {
    private current = false;
    private readonly listeners = new Set<() => void>();
    private fullscreen = false;
    readonly enterFullscreen = vi.fn<BrowserBars["enterFullscreen"]>();
    readonly leaveFullscreen = vi.fn<BrowserBars["leaveFullscreen"]>();

    constructor(
        private readonly fullscreenAvailable: boolean,
        private readonly landscapeAvailable: boolean,
    ) {}

    fullscreenOffer = (): FullscreenOffer | null => {
        if (!this.fullscreenAvailable) {
            return null;
        }
        return this.fullscreen ? "leave" : "enter";
    };

    canEnterLandscape = (): boolean => this.landscapeAvailable;

    shown = (): boolean => this.current;

    subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    };

    moveTo(shown: boolean): void {
        this.current = shown;
        this.notify();
    }

    turnFullscreen(on: boolean): void {
        this.fullscreen = on;
        this.notify();
    }

    private notify(): void {
        for (const listener of this.listeners) {
            listener();
        }
    }
}

export interface FakeOverrides {
    readonly hasFullscreen?: boolean;
    readonly canEnterLandscape?: boolean;
    readonly connect?: GameViewDeps["connect"];
    readonly copyText?: GameViewDeps["copyText"];
    readonly debug?: boolean;
    readonly clearHandoff?: () => void;
    readonly handoff?: GameViewDeps["handoff"];
    readonly recoverHandoff?: GameViewDeps["recoverHandoff"];
    readonly soundSetting?: SoundSetting;
    readonly inputSetting?: GameViewDeps["inputSetting"];
    readonly achievementSetting?: GameViewDeps["achievementSetting"];
    readonly motionSetting?: GameViewDeps["motionSetting"];
    readonly stickerSetting?: GameViewDeps["stickerSetting"];
    readonly pageLoaderShownMs?: number;
    readonly autoWinSetting?: GameViewDeps["autoWinSetting"];
    readonly setLanguage?: GameViewDeps["setLanguage"];
    readonly setWinds?: GameViewDeps["setWinds"];
    readonly setBoardAppearance?: GameViewDeps["setBoardAppearance"];
}

/** The game's sounds as a test hears them: each cue played, and the setting as this browser would keep it. */
interface FakeSound {
    readonly played: SoundCue[];
    setting: SoundSetting;
}

/** A socket factory that keeps every connection it opens. */
function fakeConnector(clock: ManualClock): {
    connections: FakeConnection[];
    connect: GameViewDeps["connect"];
} {
    const connections: FakeConnection[] = [];
    function connect(url: string, handlers: SocketHandlers): FakeConnection {
        const connection = new FakeConnection(url, handlers, clock);
        connections.push(connection);
        return connection;
    }
    return { connect, connections };
}

export function mountWithFakes(overrides: FakeOverrides = {}): {
    page: PageHandlers;
    browserBars: FakeBrowserBars;
    clock: ManualClock;
    connections: FakeConnection[];
    host: HTMLElement;
    sink: GameViewDeps["sink"];
    sound: FakeSound;
    tileSprite: FakeTileSprite;
    throwOnDraws: (count: number) => void;
    dispose: () => void;
    hasEnded: () => boolean;
} {
    const clock = new ManualClock();
    const tileSprite = new FakeTileSprite();
    const browserBars = new FakeBrowserBars(
        overrides.hasFullscreen ?? false,
        overrides.canEnterLandscape ?? false,
    );
    const draws = { throwing: 0 };
    const pages: PageHandlers[] = [];
    const { connect, connections } = fakeConnector(clock);
    const sink = {
        clearHandoff: vi.fn(overrides.clearHandoff),
        leaveToLobby: vi.fn(),
        openGame: vi.fn(),
        reload: vi.fn(),
        storeHandoff: vi.fn(),
    };
    const sound: FakeSound = { played: [], setting: overrides.soundSetting ?? { sound_on: true } };
    const host = document.createElement("div");
    const { dispose, hasEnded } = mountGameView(host, GAME_ID, {
        achievementSetting: overrides.achievementSetting ?? {
            load: () => DEFAULT_ACHIEVEMENT_SETTING,
        },
        autoWinSetting: overrides.autoWinSetting ?? {
            load: () => DEFAULT_AUTO_WIN_SETTING,
            save: () => true,
        },
        browserBars,
        clock: steadyClockOn(clock),
        connect: overrides.connect ?? connect,
        copyText: overrides.copyText ?? (() => Promise.resolve()),
        debug: overrides.debug ?? false,
        handoff: overrides.handoff === undefined ? HANDOFF : overrides.handoff,
        inputSetting: overrides.inputSetting ?? {
            load: () => DEFAULT_INPUT_SETTING,
            save: () => true,
        },
        links: {
            achievements: "/achievements",
            confirm: CONTINUE_URL,
            replay: (seat) => {
                if (draws.throwing > 0) {
                    draws.throwing -= 1;
                    throw new Error("the board broke");
                }
                return `/play/history/${GAME_ID}?seat=${String(seat)}`;
            },
        },
        motionSetting: overrides.motionSetting ?? {
            load: () => ({ animations: true }),
            save: () => true,
        },
        pageLoaderShownMs: overrides.pageLoaderShownMs ?? 1000,
        recoverHandoff:
            overrides.recoverHandoff ??
            (() => Promise.reject(new Error("the tab holds a handoff"))),
        setBoardAppearance: overrides.setBoardAppearance ?? (() => {}),
        setLanguage: overrides.setLanguage ?? (() => {}),
        setWinds: overrides.setWinds ?? (() => {}),
        sink,
        sound: {
            play: (cue) => sound.played.push(cue),
            setting: {
                load: () => sound.setting,
                save: (setting) => {
                    sound.setting = setting;
                    return true;
                },
            },
        },
        stickerSetting: overrides.stickerSetting ?? {
            load: () => DEFAULT_STICKER_SETTING,
            save: () => true,
        },
        tileSprite,
        watchPage: (handlers) => {
            pages.push(handlers);
            return () => {};
        },
    });
    /** Make the next `count` draws throw, as a bug the view meets mid-draw would: every draw asks for the replay link. */
    function throwOnDraws(count: number): void {
        draws.throwing = count;
    }
    return {
        browserBars,
        clock,
        connections,
        dispose,
        hasEnded,
        host,
        page: pages[0],
        sink,
        sound,
        throwOnDraws,
        tileSprite,
    };
}

/** The server's answer to the join, then the game's start. */
export function seeGameStart(socket: FakeConnection): void {
    socket.handlers.onMessage(WIRE_GAME_JOINED);
    socket.handlers.onMessage(WIRE_GAME_STARTED);
}

/** Join, see the game start, then its first deal, which brings the board in. */
export function seeFirstDeal(socket: FakeConnection): void {
    socket.handlers.onOpen();
    seeGameStart(socket);
    socket.handlers.onMessage(WIRE_ROUND_STARTED);
}

export function waitingNotices(host: HTMLElement): (string | null)[] {
    return [...host.querySelectorAll(".game__play .waiting-screen__notice-text")].map(
        (notice) => notice.textContent,
    );
}

/** Join, then receive what the generated call prompt scenario's seat did up to its prompt (a 5 s meld timer). */
export function openCallPrompt(socket: FakeConnection): void {
    const { transcript } = loadSeatScenario("call_prompt_seat_1");
    socket.handlers.onOpen();
    socket.receiveAtServerPace(receivedThrough(transcript, "prompt"));
}

export function press(host: HTMLElement, selector: string): void {
    const element = host.querySelector(`.game__play ${selector}`);
    if (element === null) {
        throw new Error(`nothing matches ${selector}`);
    }
    element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

export function pressKey(host: HTMLElement, selector: string, key: string): void {
    host.querySelector(`.game__play ${selector}`)?.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, key }),
    );
}

export const JOIN = buildJoinGameMessage(HANDOFF);
export const FULL_TURN_TILE = 128;
export const PROMPT_WAIT_ID = 2;

/** Mount into the document, where focus works; the test's end disposes it and takes it out. */
export function mountInDocument(overrides: FakeOverrides = {}): ReturnType<typeof mountWithFakes> {
    const mounted = mountWithFakes(overrides);
    document.body.append(mounted.host);
    onTestFinished(() => {
        mounted.dispose();
        mounted.host.remove();
    });
    return mounted;
}

/** Mount into the document at the call prompt. */
export function mountInDocumentAtCallPrompt(overrides: FakeOverrides = {}): {
    clock: ManualClock;
    connections: FakeConnection[];
    host: HTMLElement;
    lobby: HTMLElement;
    sound: FakeSound;
} {
    const { clock, connections, host, sound } = mountInDocument(overrides);
    openCallPrompt(connections[0]);
    return { clock, connections, host, lobby: rotateLeave(host), sound };
}

/** The rotate panel's way back to the lobby. */
export function rotateLeave(host: HTMLElement): HTMLElement {
    const lobby = host.querySelector<HTMLElement>(".game__rotate .rotate-panel__leave");
    if (lobby === null) {
        throw new Error("no Lobby button");
    }
    return lobby;
}

export function riverTile(host: HTMLElement, tileId: number): number {
    return host.querySelectorAll(
        `.game__play [data-area="bottom-discards"] [data-tile-id="${tileId}"]`,
    ).length;
}

export function openFullTurn(
    connection: FakeConnection,
): readonly Readonly<Record<string, unknown>>[] {
    const { transcript } = loadSeatScenario("full_turn_seat_1");
    const sentAt = transcript.events.findIndex((event) => event.label === "discarded");
    function receivedPayloads(
        events: typeof transcript.events,
    ): readonly Readonly<Record<string, unknown>>[] {
        return events.filter((event) => event.kind === "received").map((event) => event.payload);
    }
    connection.handlers.onOpen();
    connection.receiveAtServerPace(receivedPayloads(transcript.events.slice(0, sentAt)));
    return receivedPayloads(transcript.events.slice(sentAt));
}
