import { unlockOnGesture } from "@ronin/shared/gesture-unlock";
import { localStore } from "@ronin/shared/local-store";
import { type SoundPlayer, type SoundSource, createSoundPlayer } from "@ronin/shared/sound-player";
import {
    DEFAULT_SOUND_SETTING,
    SOUND_SETTING_KEY,
    readSoundSetting,
} from "@ronin/shared/sound-setting";
import { soundGain } from "@ronin/shared/sound-volume";
import { webAudioOutput } from "@ronin/shared/web-audio";

import chatMessageUrl from "@/assets/audio/chat-message.flac";
import gameStartUrl from "@/assets/audio/game-start.flac";

const LOBBY_SOUND_VOLUME = 0.2;
const LONGEST_SOUND_WAIT_MS = 1500;

const LOBBY_SOUNDS = {
    chatMessage: { kind: "file", url: chatMessageUrl, volume: LOBBY_SOUND_VOLUME },
    gameStart: { kind: "file", url: gameStartUrl, volume: LOBBY_SOUND_VOLUME },
} satisfies Record<string, SoundSource>;

type LobbyCue = keyof typeof LOBBY_SOUNDS;

const soundSetting = localStore(SOUND_SETTING_KEY, readSoundSetting, DEFAULT_SOUND_SETTING);
let player: SoundPlayer<LobbyCue> | null = null;

/**
 * Load the lobby's chat and game start sounds, their audio unlocked inside the page's first gesture as iOS Safari
 * requires. A browser without Web Audio gets none, and one whose audio fails to start reports it and goes on silent.
 */
export function startLobbySounds(): void {
    if (player !== null || typeof OfflineAudioContext === "undefined") {
        return;
    }
    try {
        const output = webAudioOutput(navigator.userActivation, document);
        unlockOnGesture(window, output.unlock);
        player = createSoundPlayer(LOBBY_SOUNDS, output, {
            gain: soundGain,
            now: () => performance.now(),
        });
    } catch (error: unknown) {
        console.error("The lobby sounds could not start:", error);
    }
}

function pageHasAttention(): boolean {
    return document.visibilityState === "visible" && document.hasFocus();
}

function playSound(cue: LobbyCue): Promise<void> | null {
    if (player === null || !soundSetting.load().sound_on) {
        return null;
    }
    return player.play(cue);
}

/** Play the chat sound for a chat line, the user's own included, with sound on, whether or not the user is on the page. */
export function playChatSound(): void {
    void playSound("chatMessage");
}

export function playVolumeSample(): void {
    void playSound("chatMessage");
}

/**
 * Run `next`, the handoff to a started game, after the game start sound that calls back a user away from the page
 * (another tab or application): at once for a user on the page or with sound off, otherwise once the sound has played
 * out so leaving does not cut it off, or by a `LONGEST_SOUND_WAIT_MS` fallback timer should the end never come, which
 * a background tab's throttling can stretch by about a second and a frozen page holds until it thaws.
 */
export function afterGameStartSound(next: () => void): void {
    const playing = pageHasAttention() ? null : playSound("gameStart");
    if (playing === null) {
        next();
        return;
    }
    const longestWait = new Promise<void>((resolve) => {
        setTimeout(resolve, LONGEST_SOUND_WAIT_MS);
    });
    void Promise.race([playing, longestWait]).then(next);
}
