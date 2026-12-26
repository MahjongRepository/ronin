import { formatNumber } from "@ronin/shared/format";
import { type TemplateResult, html, nothing } from "lit-html";
import { styleMap } from "lit-html/directives/style-map.js";

import { type MessageKey, catalogueText, t } from "@/achievements/i18n";
import {
    type Grade,
    type OpenSingle,
    type Series,
    type Single,
    type Tier,
    hasNewGrade,
    isSeries,
    latestUnlockedGrade,
    nextOrLastGrade,
} from "@/achievements/state";

export const TIER_NAMES: Readonly<Record<Tier, MessageKey>> = {
    bronze: "tier.bronze",
    gold: "tier.gold",
    silver: "tier.silver",
};

interface Plate {
    readonly condition: string | null;
    readonly isNew: boolean;
    readonly name: string;
    readonly progress: TemplateResult | typeof nothing;
    readonly tier: Tier | null;
    readonly trailing: TemplateResult | typeof nothing;
}

export function newMark(isNew: boolean): TemplateResult | typeof nothing {
    return isNew
        ? html`<span class="lobby-new-dot"
              ><span class="lobby-visually-hidden">${t("achievements.new")}</span></span
          >`
        : nothing;
}

export function coinTemplate(): TemplateResult {
    return html`<svg class="achievement-coin" viewBox="0 0 48 48" aria-hidden="true">
        <path
            class="achievement-coin-face"
            fill-rule="evenodd"
            d="M24 1a23 23 0 1 0 0 46a23 23 0 1 0 0-46zM17 17h14v14h-14z"
        />
        <path
            class="achievement-coin-relief"
            d="M24 6a18 18 0 1 0 0 36a18 18 0 1 0 0-36zM15.5 15.5h17v17h-17z"
        />
        <circle class="achievement-coin-rim" cx="24" cy="24" r="22" />
    </svg>`;
}

export function barTemplate(value: number, target: number): TemplateResult {
    const filled = `${String(Math.min(value / target, 1) * 100)}%`;
    return html`<span class="achievement-bar" aria-hidden="true"
        ><span class="achievement-bar-fill" style=${styleMap({ width: filled })}></span
    ></span>`;
}

function progressTemplate(value: number, { target, unlocked }: Grade): Plate["progress"] {
    if (unlocked || target === 1) {
        return nothing;
    }
    return html`<span class="achievement-progress"
        >${barTemplate(value, target)}<span class="achievement-count"
            >${formatNumber(value)} / ${formatNumber(target)}</span
        ></span
    >`;
}

export function pip({ tier, unlocked }: Pick<Grade, "tier" | "unlocked">): TemplateResult {
    return html`<span
        class="achievement-pip"
        data-tier=${tier}
        data-unlocked=${unlocked ? "true" : "false"}
        aria-hidden="true"
    ></span>`;
}

function unlockedText(tier: Tier | null): TemplateResult | typeof nothing {
    return tier === null
        ? nothing
        : html`<span class="lobby-visually-hidden"
              >${t("achievements.unlocked")}, ${t(TIER_NAMES[tier])}</span
          >`;
}

function plateContent(plate: Plate): TemplateResult {
    return html`${coinTemplate()}
        <span class="achievement-name"
            >${plate.name}${newMark(plate.isNew)}${unlockedText(plate.tier)}</span
        >
        ${plate.trailing}
        ${
            plate.condition === null
                ? nothing
                : html`<span class="achievement-condition">${plate.condition}</span>`
        }
        ${plate.progress}`;
}

function flatPlate(plate: Plate): TemplateResult {
    return html`<li class="achievement-item" data-tier=${plate.tier ?? "none"}>
        <div class="achievement-plate">${plateContent(plate)}</div>
    </li>`;
}

function tierLabel(tier: Tier): TemplateResult {
    return html`<span class="achievement-tier" data-tier=${tier} aria-hidden="true"
        >${t(TIER_NAMES[tier])}</span
    >`;
}

export function earnedPlate(grade: Grade): TemplateResult {
    return flatPlate({
        condition: catalogueText("condition", grade.id),
        isNew: grade.isNew,
        name: catalogueText("name", grade.id),
        progress: nothing,
        tier: grade.tier,
        trailing: tierLabel(grade.tier),
    });
}

function openSinglePlate(single: OpenSingle): TemplateResult {
    return flatPlate({
        condition: catalogueText("condition", single.id),
        isNew: single.isNew,
        name: catalogueText("name", single.id),
        progress: progressTemplate(single.value, single),
        tier: single.unlocked ? single.tier : null,
        trailing: html`<span class="achievement-pips">${pip(single)}</span>`,
    });
}

export function singlePlate(single: Single): TemplateResult {
    return single === "locked_secret"
        ? flatPlate({
              condition: null,
              isNew: false,
              name: t("achievements.secret"),
              progress: nothing,
              tier: null,
              trailing: nothing,
          })
        : openSinglePlate(single);
}

function gradeRow(grade: Grade): TemplateResult {
    return html`<li data-unlocked=${grade.unlocked ? "true" : "false"}>
        ${pip(grade)}
        <span class="achievement-grade-name"
            >${catalogueText("name", grade.id)}${newMark(grade.isNew)}</span
        >
        ${unlockedText(grade.unlocked ? grade.tier : null)}
        <span class="achievement-count">${formatNumber(grade.target)}</span>
    </li>`;
}

export function seriesPlate(series: Series): TemplateResult {
    const next = nextOrLastGrade(series);
    const tier = latestUnlockedGrade(series)?.tier ?? null;
    return html`<li class="achievement-item" data-tier=${tier ?? "none"}>
        <details>
            <summary class="achievement-plate">
                ${plateContent({
                    condition: catalogueText("condition", next.id),
                    isNew: hasNewGrade(series),
                    name: catalogueText("series", series.id),
                    progress: progressTemplate(series.value, next),
                    tier,
                    trailing: html`<span class="achievement-pips">${series.grades.map(pip)}</span>`,
                })}
            </summary>
            <ol class="achievement-grades">
                ${series.grades.map(gradeRow)}
            </ol>
        </details>
    </li>`;
}

export function entryPlate(entry: Series | OpenSingle): TemplateResult {
    return isSeries(entry) ? seriesPlate(entry) : openSinglePlate(entry);
}

export function platesTemplate(plates: readonly TemplateResult[]): TemplateResult {
    return html`<ul class="achievement-plates">
        ${plates}
    </ul>`;
}
