import { achievementSettingStore } from "@ronin/shared/achievement-setting";
import {
    AUTO_WIN_SETTING_KEY,
    DEFAULT_AUTO_WIN_SETTING,
    readAutoWinSetting,
} from "@ronin/shared/auto-win-setting";
import {
    type BoardAppearanceChange,
    applyBoardAppearanceChange,
    restoreBoardSettings,
} from "@ronin/shared/board-colours";
import { HelpRows } from "@ronin/shared/controls-help";
import {
    DEFAULT_INPUT_SETTING,
    INPUT_SETTING_KEY,
    readInputSetting,
} from "@ronin/shared/input-setting";
import { localStore } from "@ronin/shared/local-store";
import { type Locale } from "@ronin/shared/locale";
import { motionSettingStore } from "@ronin/shared/motion-setting";
import { type MountedView } from "@ronin/shared/router";
import {
    DEFAULT_SOUND_SETTING,
    SOUND_SETTING_KEY,
    readSoundSetting,
} from "@ronin/shared/sound-setting";
import {
    DEFAULT_STICKER_SETTING,
    STICKER_SETTING_KEY,
    readStickerSetting,
} from "@ronin/shared/sticker-setting";
import { cancelTableImageLoads } from "@ronin/shared/table-image";
import { type WindScript, applyWindScript, restoreWindScript } from "@ronin/shared/winds";
import { nothing, render as renderTemplate } from "lit-html";

import { playVolumeSample } from "@/lobby-sounds";
import { type ApiTokenSection, startApiTokenSection } from "@/settings/api-token";
import { type DormSection, startDormSection } from "@/settings/dorm";
import { type EmailSection, startEmailSection } from "@/settings/email";
import {
    type SettingsPresentation,
    type SettingsTab,
    type SettingsTabViews,
    renderSettings,
} from "@/settings/ui";

export interface SettingsViewDeps {
    readonly presentation?: SettingsPresentation;
    readonly showApiToken?: boolean;
    readonly onAchievementsChanged: () => void;
    readonly setLanguage: (locale: Locale) => void;
}

interface AccountSections {
    readonly apiToken: ApiTokenSection | null;
    readonly dispose: () => void;
    readonly dorm: DormSection;
    readonly email: EmailSection;
}

function startAccountSections(
    host: HTMLElement,
    render: () => void,
    showApiToken: boolean,
): AccountSections {
    const apiToken = showApiToken ? startApiTokenSection(render) : null;
    const dorm = startDormSection(render);
    const email = startEmailSection(host, render);
    return {
        apiToken,
        dispose: () => {
            apiToken?.dispose();
            dorm.dispose();
            email.dispose();
        },
        dorm,
        email,
    };
}

function accountTabs(
    sections: AccountSections,
    current: SettingsTab,
    onSelect: (tab: SettingsTab) => void,
): SettingsTabViews {
    const { apiToken, dorm, email } = sections;
    return {
        account:
            email.available() || (current === "account" && email.loading())
                ? email.template()
                : null,
        api: apiToken?.available() === true ? apiToken.template() : null,
        current,
        dorm: dorm.available() ? dorm.template() : null,
        onSelect,
    };
}

const soundStore = localStore(SOUND_SETTING_KEY, readSoundSetting, DEFAULT_SOUND_SETTING);
const motionStore = motionSettingStore();
const stickerStore = localStore(STICKER_SETTING_KEY, readStickerSetting, DEFAULT_STICKER_SETTING);
const achievementStore = achievementSettingStore();
const inputStore = localStore(INPUT_SETTING_KEY, readInputSetting, DEFAULT_INPUT_SETTING);
const autoWinStore = localStore(AUTO_WIN_SETTING_KEY, readAutoWinSetting, DEFAULT_AUTO_WIN_SETTING);

function isLinkedTab(tab: string | null): tab is "account" | "board" {
    return tab === "account" || tab === "board";
}

function showTabInUrl(tab: SettingsTab): void {
    const url = new URL(window.location.href);
    if (isLinkedTab(tab)) {
        url.searchParams.set("tab", tab);
    } else {
        url.searchParams.delete("tab");
    }
    window.history.replaceState(window.history.state, "", url);
}

function initialTab(url: URL): SettingsTab {
    const tab = url.searchParams.get("tab");
    return isLinkedTab(tab) ? tab : "game";
}

export function mountSettingsView(
    host: HTMLElement,
    url: URL,
    deps: SettingsViewDeps,
): MountedView {
    const presentation = deps.presentation ?? "page";

    function saveAndRender(save: () => void): () => void {
        return () => {
            save();
            render();
        };
    }

    function render(): void {
        const sound = soundStore.load();
        const motion = motionStore.load();
        const stickers = stickerStore.load();
        const input = inputStore.load();
        const autoWin = autoWinStore.load();
        renderSettings(host, {
            board: {
                onBoardAppearance: (change: BoardAppearanceChange) => {
                    applyBoardAppearanceChange(change);
                    render();
                },
                onWinds: (script: WindScript) => {
                    applyWindScript(script);
                    render();
                },
            },
            game: {
                achievements: {
                    onChange: (setting) => {
                        achievementStore.save(setting);
                        render();
                        deps.onAchievementsChanged();
                    },
                    setting: achievementStore.load(),
                },
                animations: {
                    on: motion.animations,
                    onToggle: saveAndRender(() =>
                        motionStore.save({ animations: !motion.animations }),
                    ),
                },
                controlsHelp: HelpRows({
                    input,
                    onToggle: () => {
                        helpOpen = !helpOpen;
                        render();
                    },
                    open: helpOpen,
                }),
                input: {
                    onChange: (setting) => {
                        inputStore.save(setting);
                        render();
                    },
                    setting: input,
                },
                keepAutoWin: {
                    on: autoWin.keepBetweenRounds,
                    onToggle: saveAndRender(() =>
                        autoWinStore.save({ keepBetweenRounds: !autoWin.keepBetweenRounds }),
                    ),
                },
                onLanguage: deps.setLanguage,
                sound: {
                    on: sound.sound_on,
                    onToggle: saveAndRender(() => soundStore.save({ sound_on: !sound.sound_on })),
                    onVolumeSample: playVolumeSample,
                },
                stickers: {
                    on: stickers.stickers,
                    onToggle: saveAndRender(() =>
                        stickerStore.save({ stickers: !stickers.stickers }),
                    ),
                },
            },
            presentation,
            tabs: accountTabs(sections, tab, (next) => {
                tab = next;
                if (presentation === "page") {
                    showTabInUrl(next);
                }
                render();
            }),
        });
    }

    restoreWindScript();
    restoreBoardSettings();
    let tab = initialTab(url);
    let helpOpen = false;
    const sections = startAccountSections(host, render, deps.showApiToken ?? false);
    render();
    return {
        rerender: render,
        unmount: () => {
            sections.dispose();
            cancelTableImageLoads();
            renderTemplate(nothing, host);
        },
    };
}
