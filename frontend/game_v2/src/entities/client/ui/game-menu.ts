import { BoardSettings } from "@ronin/shared/board-settings";
import { GameSettings, type InputRowsProps } from "@ronin/shared/game-settings";
import { SettingsHeader, SettingsTabs, sharedTabLabels } from "@ronin/shared/settings-frame";
import { type SwitchRowProps } from "@ronin/shared/settings-rows";
import { type TemplateResult, html, nothing } from "lit-html";

import { type CogAlert, type RoundTripDisplay } from "@/entities/client/model/round-trip";
import { SETTINGS_FOCUS_KEY, type SettingsTab } from "@/entities/client/model/settings-menu";
import { type SessionStatusDisplay } from "@/entities/session";
import { type Locale, type WindScript, t } from "@/shared/i18n";
import { type SetBoardAppearance, focusByKey, isField, isInputMethodKey } from "@/shared/lib";

interface GameMenuProps {
    /** The session's status, which a live game shows; null on a page without one (a replay). */
    readonly status: SessionStatusDisplay | null;
    /** The socket's round trip, shown beside the status; null while unmeasured or not connected. */
    readonly roundTrip?: RoundTripDisplay | null;
    /** The cog's mark, which the mapper chose; none on a page without a session (a replay). */
    readonly alert?: CogAlert | null;
    readonly open: boolean;
    readonly tab: SettingsTab;
    readonly onSelectTab: (tab: SettingsTab) => void;
    /** Whether a full-page backdrop catches a click outside the open menu; a live board's `playInput` handles it instead. */
    readonly backdrop: boolean;
    readonly soundOn: boolean;
    readonly animationsOn: boolean;
    readonly onToggleOpen: () => void;
    readonly onClose: () => void;
    readonly onToggleSound: () => void;
    readonly onVolumeSample: () => void;
    readonly onToggleAnimations: () => void;
    readonly onLanguage: (locale: Locale) => void;
    readonly onWinds: (script: WindScript) => void;
    readonly onBoardAppearance: SetBoardAppearance;
    readonly input: InputRowsProps;
    readonly keepAutoWin: SwitchRowProps;
    readonly stickers: SwitchRowProps;
    readonly onShowControls?: () => void;
    readonly onShowWallHash?: () => void;
    /** The way back to the lobby: a live game's leave, asking first when `asks`, or a replay's link. */
    readonly leave?:
        | { readonly kind: "leave"; readonly asks: boolean; readonly onLeave: () => void }
        | { readonly kind: "link"; readonly href: string };
    /** What the page adds before the settings (the debug log). */
    readonly extra?: TemplateResult;
}

/** What the menu renders, its cog included, so a click inside it is told from one outside. */
const GAME_MENU_SELECTOR = ".game-menu";

const SETTINGS_PANEL_SELECTOR = ".game-menu__panel";

/** A cog: the settings. */
function CogIcon(): TemplateResult {
    return html`<svg viewBox="0 0 24 24" aria-hidden="true">
        <circle
            cx="12"
            cy="12"
            r="8.5"
            fill="none"
            stroke="currentColor"
            stroke-width="3.5"
            stroke-dasharray="3.338 3.338"
        />
        <circle cx="12" cy="12" r="6" fill="none" stroke="currentColor" stroke-width="2.5" />
    </svg>`;
}

/** Signal bars and an exclamation mark on a warning badge: a slow connection, whatever its cause. */
function SlowBadge(): TemplateResult {
    return html`<svg class="game-menu__slow" viewBox="0 0 16 16" aria-hidden="true">
        <rect width="16" height="16" rx="4" class="game-menu__slow-plate" />
        <rect x="2.5" y="9.5" width="2" height="3.5" rx="0.5" />
        <rect x="5.5" y="6.5" width="2" height="6.5" rx="0.5" />
        <rect x="8.5" y="3.5" width="2" height="9.5" rx="0.5" />
        <rect x="12" y="3" width="2" height="6.5" rx="1" />
        <circle cx="13" cy="12" r="1.1" />
    </svg>`;
}

function CogMark(alert: CogAlert): TemplateResult {
    return alert.tone === "slow"
        ? SlowBadge()
        : html`<span class="game-menu__alert status-${alert.tone}"></span>`;
}

/** A door with an arrow out of it: leaving. */
function LeaveIcon(): TemplateResult {
    return html`<svg
        class="settings__icon"
        viewBox="0 0 16 16"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
    >
        <path d="M6.5 2.5h-3.5v11h3.5" />
        <path d="M7 8h6.5M11 5.5l2.5 2.5-2.5 2.5" />
    </svg>`;
}

function ConnectionStatus(
    status: SessionStatusDisplay,
    roundTrip: RoundTripDisplay | null,
): TemplateResult {
    const value =
        roundTrip === null
            ? html`<span class="game-menu__status-dot status-${status.tone}" aria-hidden="true"></span
                  ><span class="game-menu__status-text">${status.label}</span>`
            : html`<span class="game-menu__status-dot ${roundTrip.slow ? "status-slow" : "status-connected"}" aria-hidden="true"></span
                  ><span class=${roundTrip.slow ? "game-menu__round-trip game-menu__round-trip--slow" : "game-menu__round-trip"}
                      >${t("game.status.round_trip", { ms: Math.round(roundTrip.ms) })}</span
                  >`;
    return html`<span
        class="game-menu__status"
        role="group"
        aria-label=${t("game.settings.connection")}
        title=${roundTrip === null ? status.label : t("game.settings.connection")}
    >${value}</span>`;
}

function GameTab(props: GameMenuProps): TemplateResult {
    const { input, keepAutoWin, onLanguage, onShowControls, onShowWallHash, stickers } = props;
    return GameSettings({
        animations: { on: props.animationsOn, onToggle: props.onToggleAnimations },
        controlsHelp: onShowControls === undefined ? undefined : ControlsRow(onShowControls),
        input,
        keepAutoWin,
        onLanguage,
        sound: {
            on: props.soundOn,
            onToggle: props.onToggleSound,
            onVolumeSample: props.onVolumeSample,
        },
        stickers,
        wallHash: onShowWallHash === undefined ? undefined : WallHashRow(onShowWallHash),
    });
}

function SettingsPanel(props: GameMenuProps): TemplateResult {
    const {
        backdrop,
        leave,
        onBoardAppearance,
        onClose,
        onSelectTab,
        onWinds,
        roundTrip,
        status,
        tab,
    } = props;
    return html`${backdrop ? html`<div class="game-menu__backdrop" aria-hidden="true" @click=${onClose}></div>` : nothing}
        <div class="game-menu__panel" role="group" aria-label=${t("game.settings.title")}>
            ${SettingsHeader({
                onClose: (event) => closeFromHeader(event, onClose),
                status: status === null ? undefined : ConnectionStatus(status, roundTrip ?? null),
            })}
            <div class="game-menu__tabs">
                ${SettingsTabs({ current: tab, onSelect: onSelectTab, tabs: sharedTabLabels() })}
                ${leave === undefined ? nothing : LeaveControl(leave)}
            </div>
            <div class="game-menu__body">
                <div class="settings game-menu__tabpanel" role="group" data-tab=${tab} aria-labelledby="settings-tab-${tab}">
                    ${tab === "board" ? BoardSettings({ onBoardAppearance, onWinds }) : GameTab(props)}
                </div>
                <span class="game-menu__more" aria-hidden="true">${MoreIcon()}</span>
            </div>
        </div>`;
}

function closeFromHeader(event: MouseEvent, onClose: () => void): void {
    const nav =
        event.currentTarget instanceof Element
            ? event.currentTarget.closest<HTMLElement>(GAME_MENU_SELECTOR)
            : null;
    const focusWasInside = nav?.contains(nav.ownerDocument.activeElement) === true;
    onClose();
    if (nav !== null && focusWasInside) {
        focusByKey(nav, SETTINGS_FOCUS_KEY);
    }
}

/** A chevron at the panel's foot while rows stand below its scrolled view; the panel's end covers it. */
function MoreIcon(): TemplateResult {
    return html`<svg
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
    >
        <path d="M4 6l4 4 4-4" />
    </svg>`;
}

function LeaveControl(leave: NonNullable<GameMenuProps["leave"]>): TemplateResult {
    if (leave.kind === "link") {
        return html`<a
            href=${leave.href}
            role="button"
            class="secondary game-menu__leave"
        >${LeaveIcon()}<span>${t("common.back_to_lobby")}</span></a>`;
    }
    return html`<button
        type="button"
        class="secondary game-menu__leave"
        aria-haspopup=${leave.asks ? "dialog" : nothing}
        @click=${leave.onLeave}
    >${LeaveIcon()}<span>${t("game.settings.leave")}</span></button>`;
}

/** The row that opens the controls' help panel. */
function ControlsRow(onShowControls: () => void): TemplateResult {
    return html`<button
        type="button"
        class="secondary settings__row game-menu__controls"
        aria-haspopup="dialog"
        @click=${onShowControls}
    ><span class="settings__name">${t("game.help.title")}</span
        ><span class="settings__value" aria-hidden="true">›</span></button>`;
}

function WallHashRow(onShowWallHash: () => void): TemplateResult {
    return html`<button
        type="button"
        class="secondary settings__row game-menu__wall-hash"
        aria-haspopup="dialog"
        @click=${onShowWallHash}
    ><span class="settings__name">${t("game.wall_hash.title")}</span
        ><span class="settings__value" aria-hidden="true">›</span></button>`;
}

/**
 * A pointer's press on a control of the menu takes no focus, so the page's keys go on acting on the board: the focus
 * stays where it was, or, from the menu's own controls or the page's body, goes to the focusable element around the
 * menu that holds those keys. A field keeps its press, since it takes the keys it types.
 */
function keepFocusOffMenu(event: MouseEvent): void {
    const menu = event.currentTarget;
    const { target } = event;
    if (
        !(menu instanceof HTMLElement) ||
        !(target instanceof Element) ||
        isField(target) ||
        target.closest("button, a[href]") === null
    ) {
        return;
    }
    event.preventDefault();
    const { activeElement, body } = menu.ownerDocument;
    if (activeElement === null || activeElement === body || menu.contains(activeElement)) {
        focusBoardAround(menu);
    }
}

function focusBoardAround(menu: HTMLElement): void {
    menu.parentElement?.closest<HTMLElement>("[tabindex]")?.focus({ preventScroll: true });
}

function giveFocusBackFromSlider({ currentTarget, target }: PointerEvent): void {
    if (
        currentTarget instanceof HTMLElement &&
        target instanceof HTMLInputElement &&
        target.type === "range"
    ) {
        setTimeout(() => focusBoardAround(currentTarget), 0);
    }
}

/** An Escape an input method holds or one with Ctrl, Alt or Meta, which the browser's or the system's shortcut owns. */
function heldByOthers(event: KeyboardEvent): boolean {
    return isInputMethodKey(event) || event.ctrlKey || event.altKey || event.metaKey;
}

/**
 * The page's own controls in the board's corner: a cog that opens the settings (the sound, and a live game's session
 * status), marked while the status has a word to say (a drop, an end) or the round trip is slow, and the status read
 * out as it changes whether the menu is open or not. The menu never takes the focus from the board
 * (`keepFocusOffMenu`), and Tab still reaches its controls; Escape from inside it closes it and focuses the cog back.
 */
function GameMenu(props: GameMenuProps): TemplateResult {
    const { extra, onClose, onToggleOpen, open, status } = props;
    const alert = props.alert ?? null;
    function onKeydown(event: KeyboardEvent): void {
        if (
            event.key !== "Escape" ||
            !open ||
            event.defaultPrevented ||
            heldByOthers(event) ||
            !(event.currentTarget instanceof HTMLElement)
        ) {
            return;
        }
        event.preventDefault();
        const nav = event.currentTarget;
        onClose();
        focusByKey(nav, SETTINGS_FOCUS_KEY);
    }
    return html`<nav
        class="game-menu"
        aria-label=${t("game.menu.label")}
        @keydown=${onKeydown}
        @mousedown=${keepFocusOffMenu}
        @pointerup=${giveFocusBackFromSlider}
    >
        ${extra ?? nothing}
        ${
            status === null
                ? nothing
                : html`<span class="game-menu__status-label" role="status">${status.label}</span>`
        }
        <button
            type="button"
            class="secondary game-menu__toggle"
            title=${alert === null ? t("game.settings.title") : t("game.settings.title_with_status", { status: alert.word })}
            aria-label=${alert === null ? t("game.settings.title") : t("game.settings.title_with_status", { status: alert.word })}
            aria-expanded=${open ? "true" : "false"}
            data-focus-key=${SETTINGS_FOCUS_KEY}
            @click=${onToggleOpen}
        >
            ${CogIcon()}${alert === null ? nothing : CogMark(alert)}
        </button>
        ${open ? SettingsPanel(props) : nothing}
    </nav>`;
}

export { GAME_MENU_SELECTOR, GameMenu, SETTINGS_PANEL_SELECTOR };
export type { GameMenuProps };
