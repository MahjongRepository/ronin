import { type TemplateResult, html, nothing } from "lit-html";

import {
    REPLAY_COPY_KEY,
    REPLAY_KEYS,
    type ReplayKeyNames,
} from "@/entities/replay/model/replay-keys";
import { t } from "@/shared/i18n";
import { type ShortcutKeys } from "@/shared/lib";

import { REPLAY_TOOLS_ID, shownKey } from "./replay-controls";

export interface ReplayToolsProps {
    /** Whether a hand shows to copy or analyse: none under the seating. */
    readonly showsHand: boolean;
    readonly hideHands: boolean;
    /** Whose shortcut names the menu shows: Apple's ⌘ or the others' Ctrl. */
    readonly shortcuts: ShortcutKeys;
    readonly showHints: boolean;
    readonly showRonpai: boolean;
    readonly showTsumogiri: boolean;
    /** The game's log to download for AI review; null where the menu offers none. */
    readonly aiReviewUrl: string | null;
    readonly onOpenWall: (() => void) | null;
    readonly onCopyHand: () => void;
    readonly onAnalyzeHand: () => void;
    readonly onToggleHands: () => void;
    readonly onToggleHints: () => void;
    readonly onToggleRonpai: () => void;
    readonly onToggleTsumogiri: () => void;
    readonly onClose: () => void;
}

/** The focus key the menu's first item that can act renders, so the page focuses it as the menu opens. */
export const TOOLS_FIRST_FOCUS_KEY = "replay-tools-first";

/** What the tools' menu renders, so a click inside it is told from one outside that closes it. */
export const TOOLS_SELECTOR = "[data-replay-tools]";

/** Escape closes the menu and goes no further; every other key stays the page's. */
function onToolsKeydown(event: KeyboardEvent, onClose: () => void): void {
    if (event.key !== "Escape") {
        return;
    }
    event.preventDefault();
    event.stopPropagation();
    onClose();
}

/** A tool's key, shown at its row's end on a screen with a keyboard and named for assistive technology. */
function KeyHint(keys: ReplayKeyNames | null): TemplateResult | typeof nothing {
    return keys === null
        ? nothing
        : html`<span class="replay-tools__key" aria-hidden="true">${shownKey(keys)}</span>`;
}

function onOff(on: boolean): string {
    return t(on ? "game.settings.on" : "game.settings.off");
}

interface ToolSwitchProps {
    readonly kind: string;
    readonly label: string;
    readonly on: boolean;
    readonly onToggle: () => void;
    readonly focusKey: string | null;
    readonly keys: ReplayKeyNames | null;
}

/** A switch of the menu, its key and state at its row's end. */
function ToolSwitch({
    focusKey,
    keys,
    kind,
    label,
    on,
    onToggle,
}: ToolSwitchProps): TemplateResult {
    return html`<button
        type="button"
        class="secondary replay-tools__item replay-tools__${kind}"
        role="switch"
        aria-checked=${String(on)}
        aria-keyshortcuts=${keys?.aria ?? nothing}
        data-focus-key=${focusKey ?? nothing}
        @click=${onToggle}
    >
        <span>${label}</span
        ><span class="replay-tools__end">${KeyHint(keys)}<span class="replay-tools__value">${onOff(on)}</span></span>
    </button>`;
}

function AiReviewLink(url: string | null, first: boolean): TemplateResult | typeof nothing {
    return url === null
        ? nothing
        : html`<a
              class="secondary replay-tools__item replay-tools__ai-review"
              href=${url}
              download
              data-focus-key=${first ? TOOLS_FIRST_FOCUS_KEY : nothing}
          >
              <span>${t("replay.tools.ai_review")}</span>
          </a>`;
}

function WallItem(onOpen: (() => void) | null): TemplateResult | typeof nothing {
    return onOpen === null
        ? nothing
        : html`<button
              type="button"
              class="secondary replay-tools__item replay-tools__wall"
              data-wall-opener
              @click=${onOpen}
          >
              <span>${t("replay.wall.title")}</span>
          </button>`;
}

/**
 * The replay's tools by the options, a menu that stays open while its switches turn: the bottom seat's closed hand
 * copied (Ctrl+C or Cmd+C on a keyboard) or opened in the hand analysis page (A), the game's log downloaded for AI
 * review, the round's wall opened, the other hands hidden (H), the rivers' tsumogiri marked and the hand's hints shown.
 */
export function ReplayTools(props: ReplayToolsProps): TemplateResult {
    const copyKeys = REPLAY_COPY_KEY.names[props.shortcuts];
    const aiReviewFirst = !props.showsHand && props.aiReviewUrl !== null;
    return html`<section
        class="replay-tools"
        data-replay-tools
        id=${REPLAY_TOOLS_ID}
        aria-label=${t("replay.tools.title")}
        @keydown=${(event: KeyboardEvent) => onToolsKeydown(event, props.onClose)}
    >
        <button
            type="button"
            class="secondary replay-tools__item replay-tools__copy"
            aria-keyshortcuts=${copyKeys.aria}
            data-focus-key=${props.showsHand ? TOOLS_FIRST_FOCUS_KEY : nothing}
            ?disabled=${!props.showsHand}
            @click=${props.onCopyHand}
        >
            <span>${t("replay.tools.copy_hand")}</span>${KeyHint(copyKeys)}
        </button>
        <button
            type="button"
            class="secondary replay-tools__item replay-tools__analyze"
            aria-keyshortcuts=${REPLAY_KEYS.analyze.aria}
            ?disabled=${!props.showsHand}
            @click=${props.onAnalyzeHand}
        >
            <span>${t("replay.tools.analyze_hand")}</span>${KeyHint(REPLAY_KEYS.analyze)}
        </button>
        ${AiReviewLink(props.aiReviewUrl, aiReviewFirst)}
        ${WallItem(props.onOpenWall)}
        ${ToolSwitch({
            focusKey: props.showsHand || aiReviewFirst ? null : TOOLS_FIRST_FOCUS_KEY,
            keys: REPLAY_KEYS.hands,
            kind: "hands",
            label: t("replay.options.hide_hands"),
            on: props.hideHands,
            onToggle: props.onToggleHands,
        })}
        ${ToolSwitch({
            focusKey: null,
            keys: null,
            kind: "tsumogiri",
            label: t("replay.tools.show_tsumogiri"),
            on: props.showTsumogiri,
            onToggle: props.onToggleTsumogiri,
        })}
        ${ToolSwitch({
            focusKey: null,
            keys: null,
            kind: "hints",
            label: t("replay.tools.show_hints"),
            on: props.showHints,
            onToggle: props.onToggleHints,
        })}
        ${ToolSwitch({
            focusKey: null,
            keys: null,
            kind: "ronpai",
            label: t("replay.tools.show_ronpai"),
            on: props.showRonpai,
            onToggle: props.onToggleRonpai,
        })}
    </section>`;
}
