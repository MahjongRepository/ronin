import { CHARACTER_IDS, type CharacterId, characterName } from "@ronin/shared/characters";
import { type TemplateResult, html } from "lit-html";

import { StickerPicker } from "@/entities/client";
import { type StickerFace, characterStickerFaces } from "@/entities/table";
import { storybookNav } from "@/views/storybook-nav";

function StickerCard(name: string, { face, label, sticker }: StickerFace): TemplateResult {
    return html`<figure class="storybook-sticker">
        <div class="sticker-card sticker-card--${name}" role="img" aria-label=${label} dir="ltr">${face}</div>
        <figcaption><span class="storybook-sticker__id">${sticker}</span> ${label}</figcaption>
    </figure>`;
}

/** A character's set: each sticker as the board's card with its id and label, and the character's picker open. */
function CharacterStickers(character: CharacterId): TemplateResult {
    const name = characterName(character);
    const stickers = characterStickerFaces(character);
    return html`<section>
        <h2>${name}</h2>
        <div class="storybook-stickers">${stickers.map((sticker) => StickerCard(name, sticker))}</div>
        <div class="storybook-sticker-picker">
            ${StickerPicker({
                display: {
                    character: name,
                    cooldownUntil: null,
                    open: true,
                    ready: true,
                    stickers,
                },
                onSend: () => {},
                onToggleOpen: () => {},
            })}
        </div>
    </section>`;
}

/** Every character of the catalogue with its stickers and its picker. */
function storybookStickersView(): TemplateResult {
    return html`<div class="storybook">
        ${storybookNav("/play/storybook/stickers")} ${CHARACTER_IDS.map(CharacterStickers)}
    </div>`;
}

export { storybookStickersView };
