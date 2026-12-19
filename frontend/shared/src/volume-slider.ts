import { type TemplateResult, html } from "lit-html";
import { live } from "lit-html/directives/live.js";

import { t } from "./shared-i18n";
import {
    MAX_SOUND_VOLUME,
    MIN_SOUND_VOLUME,
    SOUND_VOLUME_STEP,
    saveSoundVolume,
    soundVolume,
} from "./sound-volume";

interface VolumeSliderProps {
    readonly enabled: boolean;
    readonly onSample: () => void;
}

function filledShare(volume: number): string {
    return String((volume - MIN_SOUND_VOLUME) / (MAX_SOUND_VOLUME - MIN_SOUND_VOLUME));
}

function keepVolume({ currentTarget }: Event): void {
    if (!(currentTarget instanceof HTMLInputElement)) {
        return;
    }
    const volume = currentTarget.valueAsNumber;
    saveSoundVolume(volume);
    currentTarget.style.setProperty("--filled", filledShare(volume));
}

export function VolumeSlider({ enabled, onSample }: VolumeSliderProps): TemplateResult {
    const volume = soundVolume();
    return html`<input
        type="range"
        class="settings__volume"
        aria-label=${t("settings.sound_volume")}
        min=${MIN_SOUND_VOLUME}
        max=${MAX_SOUND_VOLUME}
        step=${SOUND_VOLUME_STEP}
        style="--filled: ${filledShare(volume)}"
        .value=${live(String(volume))}
        ?disabled=${!enabled}
        @input=${keepVolume}
        @change=${onSample}
    />`;
}
