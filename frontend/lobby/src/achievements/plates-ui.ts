import { formatNumber } from "@ronin/shared/format";
import { type TemplateResult, html, nothing } from "lit-html";
import { styleMap } from "lit-html/directives/style-map.js";

import { COIN_DISC, COIN_HOLE } from "@/achievements/coin-shape";
import {
    type MessageKey,
    catalogueText,
    conditionNamesParts,
    conditionWithParts,
    t,
} from "@/achievements/i18n";
import {
    type Achievements,
    type Grade,
    type OpenSingle,
    type Part,
    type Series,
    type Single,
    type Tier,
    hasNewGrade,
    isSeries,
    latestUnlockedGrade,
    nextOrLastGrade,
    partsOf,
} from "@/achievements/state";
import { chevronIcon } from "@/chevron";
import { hintedText } from "@/hint";

export const TIER_NAMES: Readonly<Record<Tier, MessageKey>> = {
    bronze: "tier.bronze",
    gold: "tier.gold",
    silver: "tier.silver",
};

type Condition = string | readonly (string | TemplateResult)[];

interface Plate {
    readonly condition: Condition | null;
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
        <g transform="rotate(-10 24 24)">
            <path class="achievement-coin-face" fill-rule="evenodd" d=${COIN_DISC + COIN_HOLE} />
            <path
                class="achievement-coin-relief"
                d="M24 6a18 18 0 1 0 0 36a18 18 0 1 0 0-36zM15.5 15.5h17v17h-17z"
            />
            <circle class="achievement-coin-rim" cx="24" cy="24" r="22" />
        </g>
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

function nameWithChevron(name: string): TemplateResult {
    const lastWord = name.lastIndexOf(" ") + 1;
    return html`${name.slice(0, lastWord)}<span class="achievement-name-tail"
            >${name.slice(lastWord)}${chevronIcon()}</span
        >`;
}

function plateContent(plate: Plate, name: string | TemplateResult = plate.name): TemplateResult {
    return html`${coinTemplate()}
        <span class="achievement-name"
            >${name}${newMark(plate.isNew)}${unlockedText(plate.tier)}</span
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

function tierLabel({ tier, unlocked }: Pick<Grade, "tier" | "unlocked">): TemplateResult {
    return html`<span class="achievement-tier" data-tier=${tier} aria-hidden=${unlocked ? "true" : "false"}
        >${t(TIER_NAMES[tier])}</span
    >`;
}

function partCount({ target, unlocked, value }: Part): string | null {
    return unlocked || target === 1 ? null : `${formatNumber(value)} / ${formatNumber(target)}`;
}

function namedPart(part: Part): TemplateResult {
    const condition = catalogueText("condition", part.id);
    const standing = part.unlocked ? t("achievements.unlocked") : partCount(part);
    const hint = standing === null ? condition : `${condition} · ${standing}`;
    return html`<span class="achievement-part">${pip(part)}${hintedText(catalogueText("name", part.id), hint)}</span>`;
}

function conditionOf(achievements: Achievements, id: number): Condition {
    return conditionNamesParts(id)
        ? conditionWithParts(id, html`${partsOf(achievements, id).map(namedPart)}`)
        : catalogueText("condition", id);
}

export function earnedPlate(achievements: Achievements, grade: Grade): TemplateResult {
    return flatPlate({
        condition: conditionOf(achievements, grade.id),
        isNew: grade.isNew,
        name: catalogueText("name", grade.id),
        progress: nothing,
        tier: grade.tier,
        trailing: tierLabel(grade),
    });
}

function holdCardHeights({ currentTarget }: Event): void {
    const list =
        currentTarget instanceof Element
            ? currentTarget.closest<HTMLElement>(".achievement-plates")
            : null;
    if (list === null || "held" in list.dataset || list.querySelector("details[open]") !== null) {
        return;
    }
    const cards = [...list.querySelectorAll<HTMLElement>(".achievement-item")];
    const heights = cards.map((card) => card.getBoundingClientRect().height);
    for (const [index, card] of cards.entries()) {
        card.style.minHeight = `${String(heights[index])}px`;
    }
    list.dataset.held = "";
    window.addEventListener(
        "resize",
        () => {
            delete list.dataset.held;
            for (const card of cards) {
                card.style.minHeight = "";
            }
        },
        { once: true },
    );
}

function openablePlate(plate: Plate, rows: readonly TemplateResult[]): TemplateResult {
    return html`<li class="achievement-item" data-tier=${plate.tier ?? "none"}>
        <details>
            <summary class="achievement-plate" @click=${holdCardHeights}>
                ${plateContent(plate, nameWithChevron(plate.name))}
            </summary>
            <ol class="achievement-grades">
                ${rows}
            </ol>
        </details>
    </li>`;
}

function listRow(
    grade: Grade,
    count: string | null,
    condition: string | null = null,
): TemplateResult {
    return html`<li data-unlocked=${grade.unlocked ? "true" : "false"}>
        ${pip(grade)}
        <span class="achievement-grade-name"
            >${catalogueText("name", grade.id)}${newMark(grade.isNew)}</span
        >
        ${unlockedText(grade.unlocked ? grade.tier : null)}
        ${count === null ? nothing : html`<span class="achievement-count">${count}</span>`}
        ${
            condition === null
                ? nothing
                : html`<span class="achievement-condition">${condition}</span>`
        }
    </li>`;
}

function partRow(part: Part): TemplateResult {
    return listRow(part, partCount(part), catalogueText("condition", part.id));
}

function openSinglePlate(achievements: Achievements, single: OpenSingle): TemplateResult {
    const plate: Plate = {
        condition: conditionOf(achievements, single.id),
        isNew: single.isNew,
        name: catalogueText("name", single.id),
        progress: progressTemplate(single.value, single),
        tier: single.unlocked ? single.tier : null,
        trailing: tierLabel(single),
    };
    const parts = conditionNamesParts(single.id) ? [] : partsOf(achievements, single.id);
    return parts.length === 0 ? flatPlate(plate) : openablePlate(plate, parts.map(partRow));
}

export function singlePlate(achievements: Achievements, single: Single): TemplateResult {
    return single === "locked_secret"
        ? flatPlate({
              condition: null,
              isNew: false,
              name: t("achievements.secret"),
              progress: nothing,
              tier: null,
              trailing: nothing,
          })
        : openSinglePlate(achievements, single);
}

export function seriesPlate(series: Series): TemplateResult {
    const next = nextOrLastGrade(series);
    return openablePlate(
        {
            condition: catalogueText("condition", next.id),
            isNew: hasNewGrade(series),
            name: catalogueText("series", series.id),
            progress: progressTemplate(series.value, next),
            tier: latestUnlockedGrade(series)?.tier ?? null,
            trailing: html`<span class="achievement-pips">${series.grades.map(pip)}</span>`,
        },
        series.grades.map((grade) => listRow(grade, formatNumber(grade.target))),
    );
}

export function entryPlate(achievements: Achievements, entry: Series | OpenSingle): TemplateResult {
    return isSeries(entry) ? seriesPlate(entry) : openSinglePlate(achievements, entry);
}

export function platesTemplate(plates: readonly TemplateResult[]): TemplateResult {
    return html`<ul class="achievement-plates">
        ${plates}
    </ul>`;
}
