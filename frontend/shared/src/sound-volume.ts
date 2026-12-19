import { localStore } from "./local-store";

export const MIN_SOUND_VOLUME = 10;
export const MAX_SOUND_VOLUME = 100;
export const SOUND_VOLUME_STEP = 5;
const DEFAULT_SOUND_VOLUME = 50;
const LOUDEST_GAIN_BEFORE_CLIPPING = 4;

function readSoundVolume(stored: unknown): number {
    return typeof stored === "number" && stored >= MIN_SOUND_VOLUME && stored <= MAX_SOUND_VOLUME
        ? stored
        : DEFAULT_SOUND_VOLUME;
}

const store = localStore("ronin.v2.sound-volume", readSoundVolume, DEFAULT_SOUND_VOLUME);

export const soundVolume = store.load;
export const saveSoundVolume = store.save;

export function soundGain(): number {
    return LOUDEST_GAIN_BEFORE_CLIPPING * (soundVolume() / MAX_SOUND_VOLUME) ** 2;
}
