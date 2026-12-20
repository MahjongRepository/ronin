import "@/styles/storybook-page.scss";
import { CHARACTER_IDS, type CharacterName, characterName } from "@ronin/shared/characters";
import { html, render } from "lit-html";

import { type SoundCue } from "@/entities/client";
import { storybookNav } from "@/views/storybook-nav";

interface SoundGroup {
    readonly title: string;
    readonly description: string;
    readonly sounds: readonly { readonly cue: SoundCue; readonly label: string }[];
}

const GAME_CUES: SoundGroup = {
    description:
        "A tile discard, a tile draw, a new call, riichi or win opportunity, and the final seconds of a decision.",
    sounds: [
        { cue: "discard", label: "Tile clack" },
        { cue: "draw", label: "Tile draw · Airy tick" },
        { cue: "decision", label: "Call, riichi or win prompt · Radar reply" },
        { cue: "beep", label: "Soft countdown" },
    ],
    title: "Game cues",
};

function characterVoices(character: CharacterName): readonly SoundGroup[] {
    return [
        {
            description: `${character}'s voices for declared calls and riichi.`,
            sounds: [
                { cue: `${character}.chi`, label: "Chi" },
                { cue: `${character}.pon`, label: "Pon" },
                { cue: `${character}.kan`, label: "Kan" },
                { cue: `${character}.kita`, label: "Kita" },
                { cue: `${character}.riichi`, label: "Riichi" },
            ],
            title: `Calls · ${character}`,
        },
        {
            description: `${character}'s winning declarations and the additional yakuman announcement.`,
            sounds: [
                { cue: `${character}.ron`, label: "Ron" },
                { cue: `${character}.tsumo`, label: "Tsumo" },
                { cue: `${character}.yakuman`, label: "Yakuman" },
            ],
            title: `Wins · ${character}`,
        },
    ];
}

const SOUND_GROUPS: readonly SoundGroup[] = [
    GAME_CUES,
    ...CHARACTER_IDS.map(characterName).flatMap(characterVoices),
];

interface SoundPreviewDeps {
    readonly sounds: Readonly<Record<SoundCue, { readonly volume: number }>>;
    readonly play: (cue: SoundCue) => void;
}

export function mountStorybookSounds(
    host: HTMLElement,
    { sounds, play }: SoundPreviewDeps,
): () => void {
    render(
        html`
        <main class="storybook">
            ${storybookNav("/play/storybook/sounds")}
            <p>Tap a sound to hear it at its in-game volume. Repeated taps overlap just as they do in play.</p>
            ${SOUND_GROUPS.map(
                (group) => html`
                <section>
                    <h2>${group.title}</h2>
                    <p>${group.description}</p>
                    <div class="storybook-tile-row">
                        ${group.sounds.map(
                            ({ cue, label }) => html`
                            <button type="button" @click=${() => play(cue)}>
                                ${label} · ${Math.round(sounds[cue].volume * 100)}%
                            </button>
                        `,
                        )}
                    </div>
                </section>
                `,
            )}
        </main>
    `,
        host,
    );
    return () => render(null, host);
}
