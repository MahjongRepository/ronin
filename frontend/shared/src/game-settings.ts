import { type TemplateResult, html, nothing, svg } from "lit-html";

import { type AchievementSetting } from "./achievement-setting";
import { DISCARD_CLICKS, type DiscardClicks, type InputSetting } from "./input-setting";
import { LANGUAGE_NAMES, LOCALES, type Locale, pageLocale } from "./locale";
import { ChoiceRow, SettingsGroup, SwitchRow, type SwitchRowProps } from "./settings-rows";
import { t } from "./shared-i18n";
import { VolumeSlider } from "./volume-slider";

export interface InputRowsProps {
    readonly setting: InputSetting;
    readonly onChange: (setting: InputSetting) => void;
}

export interface AchievementRowsProps {
    readonly setting: AchievementSetting;
    readonly onChange: (setting: AchievementSetting) => void;
}

export interface SoundRowProps extends SwitchRowProps {
    readonly onVolumeSample: () => void;
}

export interface GameSettingsProps {
    readonly sound: SoundRowProps;
    readonly animations: SwitchRowProps;
    readonly stickers: SwitchRowProps;
    readonly keepAutoWin: SwitchRowProps;
    /** The lobby's settings only: a game's own menus leave achievements out. */
    readonly achievements?: AchievementRowsProps;
    readonly input: InputRowsProps;
    readonly controlsHelp?: TemplateResult;
    readonly gameInfo?: TemplateResult;
    readonly onLanguage: (locale: Locale) => void;
}

function SoundIcon(on: boolean): TemplateResult {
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
        <path d="M2.5 6h2.5l3.5-3v10l-3.5-3h-2.5z" />
        ${
            on
                ? svg`<path d="M11 5.5a3.5 3.5 0 0 1 0 5M12.8 3.5a6 6 0 0 1 0 9" />`
                : svg`<path d="M11 6l3.5 4M14.5 6l-3.5 4" />`
        }
    </svg>`;
}

const DISCARD_CLICK_NAMES = {
    one: "settings.discard_clicks.one",
    two: "settings.discard_clicks.two",
} as const satisfies Readonly<Record<DiscardClicks, string>>;

function DiscardClicksRow({ onChange, setting }: InputRowsProps): TemplateResult {
    return ChoiceRow({
        choices: DISCARD_CLICKS.map(
            (clicks) => html`<button
                type="button"
                class="secondary settings__option"
                aria-current=${clicks === setting.discardClicks ? "true" : nothing}
                @click=${() => onChange({ ...setting, discardClicks: clicks })}
            >${t(DISCARD_CLICK_NAMES[clicks])}</button>`,
        ),
        name: t("settings.discard_clicks"),
        setting: "discardClicks",
    });
}

function inputFlag(
    { onChange, setting }: InputRowsProps,
    name: "doubleClick" | "rightClick" | "keyHints",
): SwitchRowProps {
    return { on: setting[name], onToggle: () => onChange({ ...setting, [name]: !setting[name] }) };
}

function MouseRows(input: InputRowsProps): readonly TemplateResult[] {
    return [
        DiscardClicksRow(input),
        SwitchRow(
            { name: t("settings.double_click"), setting: "doubleClick" },
            inputFlag(input, "doubleClick"),
        ),
        SwitchRow(
            { name: t("settings.right_click"), setting: "rightClick" },
            inputFlag(input, "rightClick"),
        ),
    ];
}

function KeyHintsRow(input: InputRowsProps): TemplateResult {
    return SwitchRow(
        { name: t("settings.key_hints"), setting: "keyHints" },
        inputFlag(input, "keyHints"),
    );
}

function AchievementRows({ onChange, setting }: AchievementRowsProps): readonly TemplateResult[] {
    return [
        SwitchRow(
            {
                hint: t("settings.achievements.hint"),
                name: t("settings.achievements"),
                setting: "achievements",
            },
            {
                on: setting.shown,
                onToggle: () => onChange({ newDot: !setting.shown, shown: !setting.shown }),
            },
        ),
        SwitchRow(
            {
                hint: t(
                    setting.shown
                        ? "settings.achievements_dot.hint"
                        : "settings.achievements_dot.hidden_hint",
                ),
                name: t("settings.achievements_dot"),
                setting: "achievementsDot",
            },
            {
                disabled: !setting.shown,
                on: setting.shown && setting.newDot,
                onToggle: () => onChange({ ...setting, newDot: !setting.newDot }),
            },
        ),
    ];
}

function LanguageRow(onLanguage: (locale: Locale) => void): TemplateResult {
    const current = pageLocale();
    return ChoiceRow({
        choices: LOCALES.map(
            (locale) => html`<button
                type="button"
                class="secondary settings__option"
                lang=${locale}
                aria-current=${locale === current ? "true" : nothing}
                @click=${() => onLanguage(locale)}
            >${LANGUAGE_NAMES[locale]}</button>`,
        ),
        name: t("settings.language"),
        setting: "language",
    });
}

export function GameSettings(props: GameSettingsProps): TemplateResult {
    const {
        achievements,
        animations,
        controlsHelp,
        gameInfo,
        input,
        keepAutoWin,
        onLanguage,
        sound,
        stickers,
    } = props;
    return html`${SettingsGroup([
        SwitchRow(
            {
                icon: SoundIcon(sound.on),
                name: t("settings.sound"),
                setting: "sound",
                slider: VolumeSlider({ enabled: sound.on, onSample: sound.onVolumeSample }),
            },
            sound,
        ),
        SwitchRow({ name: t("settings.animations"), setting: "animations" }, animations),
        SwitchRow({ name: t("settings.stickers"), setting: "stickers" }, stickers),
    ])}${SettingsGroup([
        SwitchRow({ name: t("settings.keep_auto_win"), setting: "keepAutoWin" }, keepAutoWin),
    ])}${SettingsGroup(MouseRows(input), t("settings.group.mouse"))}${SettingsGroup(
        [KeyHintsRow(input), controlsHelp ?? nothing],
        t("settings.group.keyboard"),
    )}${achievements === undefined ? nothing : SettingsGroup(AchievementRows(achievements), t("settings.group.achievements"))}${SettingsGroup([gameInfo ?? nothing])}${SettingsGroup([LanguageRow(onLanguage)])}`;
}
