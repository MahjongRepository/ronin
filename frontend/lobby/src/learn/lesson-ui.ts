import { formatNumber } from "@ronin/shared/format";
import { spokenTileName } from "@ronin/shared/tile-faces";
import { type TemplateResult, html, nothing } from "lit-html";
import { styleMap } from "lit-html/directives/style-map.js";

import { t } from "@/learn/i18n";
import { checkIcon, crossIcon } from "@/learn/icons-ui";
import {
    type ExploreStep,
    type LessonState,
    type PickStep,
    type StepVisit,
    awaitsAnswer,
    isAnswered,
    tappedPart,
} from "@/learn/lesson-state";
import { barTemplate } from "@/progress-bar";
import { type TileButtonState, tileButton } from "@/tiles";

export interface LessonActions {
    readonly goTo: (step: number) => void;
    readonly tap: (tile: number) => void;
}

export interface LessonPlace {
    readonly coursePath: string;
    readonly courseTitle: string;
    readonly lessonTitle: string;
}

interface Feedback {
    readonly text: string;
    readonly tone: "named" | "right" | "wrong";
}

function namesFeedback({ rows }: ExploreStep): readonly Feedback[] {
    return rows.flatMap(({ faces, named }) =>
        faces.map((face) => ({
            text: t(named, { tile: spokenTileName(face) }),
            tone: "named" as const,
        })),
    );
}

function pickFeedback(step: PickStep, visit: StepVisit): Feedback | null {
    if (isAnswered(visit)) {
        return { text: t(step.done), tone: "right" };
    }
    const part = tappedPart(step, visit.tapped);
    if (part !== null) {
        return { text: t(part.reason), tone: "wrong" };
    }
    return visit.tapped === null ? null : { text: t("learn.pick_the_rest"), tone: "right" };
}

function shownFeedback(visit: StepVisit): Feedback | null {
    const { step, tapped } = visit;
    return step.kind === "explore"
        ? (namesFeedback(step).find((_name, tile) => tile === tapped) ?? null)
        : pickFeedback(step, visit);
}

function possibleFeedback({ step }: StepVisit): readonly Feedback[] {
    if (step.kind === "explore") {
        return namesFeedback(step);
    }
    return [
        { text: t("learn.pick_the_rest"), tone: "right" },
        { text: t(step.done), tone: "right" },
        ...step.parts.map(({ reason }) => ({ text: t(reason), tone: "wrong" }) as const),
    ];
}

function feedbackBody({ text, tone }: Feedback): TemplateResult {
    const icon = tone === "right" ? checkIcon() : crossIcon();
    return html`${tone === "named" ? nothing : icon}<span>${text}</span>`;
}

function feedbackTemplate(visit: StepVisit): TemplateResult {
    const shown = shownFeedback(visit);
    return html`<div class="lesson-feedback">
        ${possibleFeedback(visit).map(
            (feedback) =>
                html`<p class="lesson-feedback-room" aria-hidden="true">
                    ${feedbackBody(feedback)}
                </p>`,
        )}
        <p role="status" data-tone=${shown?.tone ?? nothing}>
            ${shown === null ? nothing : feedbackBody(shown)}
        </p>
    </div>`;
}

function rowTemplate(columns: number, tiles: readonly TemplateResult[]): TemplateResult {
    return html`<div
        class="lesson-row${columns > 10 ? " lesson-row--long" : ""}"
        style=${styleMap({ "--lesson-row-tiles": String(columns) })}
    >
        ${tiles}
    </div>`;
}

function exploreTemplate(
    { rows }: ExploreStep,
    tapped: number | null,
    { tap }: LessonActions,
): TemplateResult {
    const columns = Math.max(...rows.map(({ faces }) => faces.length));
    const tiles = rows.flatMap((row) => row.faces.map((face) => ({ face, row })));
    function rowTiles(shown: ExploreStep["rows"][number]): readonly TemplateResult[] {
        return tiles.flatMap(({ face, row }, tile) =>
            row === shown
                ? [
                      tileButton(
                          face,
                          () => {
                              tap(tile);
                          },
                          { pressed: tile === tapped },
                      ),
                  ]
                : [],
        );
    }
    return html`${rows.map(
        (row) =>
            html`<div class="lesson-suit">
                <span class="lesson-suit-label">${t(row.label)}</span>
                ${rowTemplate(columns, rowTiles(row))}
            </div>`,
    )}`;
}

function pickTemplate(step: PickStep, visit: StepVisit, { tap }: LessonActions): TemplateResult {
    const answered = isAnswered(visit);
    const lit = answered ? [] : (tappedPart(step, visit.tapped)?.tiles ?? []);
    function tileState(tile: number): TileButtonState {
        const isPicked = visit.picked.includes(tile);
        const wrong = lit.includes(tile) ? "wrong" : null;
        return { answered, mark: isPicked ? "right" : wrong, pressed: isPicked };
    }
    return rowTemplate(
        step.faces.length,
        step.faces.map((face, tile) =>
            tileButton(
                face,
                () => {
                    tap(tile);
                },
                tileState(tile),
            ),
        ),
    );
}

function moveButton(label: string, className: string, move: (() => void) | null): TemplateResult {
    return html`<button
        type="button"
        class=${className}
        aria-disabled=${move === null ? "true" : nothing}
        @click=${move ?? nothing}
    >
        ${label}
    </button>`;
}

export function lessonTemplate(
    { coursePath, courseTitle, lessonTitle }: LessonPlace,
    { step: current, visits }: LessonState,
    actions: LessonActions,
): TemplateResult | typeof nothing {
    const visit = visits[current - 1];
    if (visit === undefined) {
        return nothing;
    }
    const { step, tapped } = visit;
    const total = visits.length;
    function moveTo(target: number): (() => void) | null {
        return target < 1 || target > total
            ? null
            : () => {
                  actions.goTo(target);
              };
    }
    return html`<section class="lobby-section learn-page lesson" aria-label=${lessonTitle}>
        <div class="lesson-place">
            <a class="learn-back" href=${coursePath}>${courseTitle}</a>
            <span class="lesson-count">${formatNumber(current)} / ${formatNumber(total)}</span>
        </div>
        ${barTemplate(current, total)}
        <h1 aria-live="polite">${t(step.title)}</h1>
        <p class="lesson-text">${t(step.text)}</p>
        <div class="lesson-tiles">
            ${
                step.kind === "explore"
                    ? exploreTemplate(step, tapped, actions)
                    : pickTemplate(step, visit, actions)
            }
        </div>
        ${feedbackTemplate(visit)}
        <div class="lesson-moves">
            ${moveButton(t("learn.previous_step"), "secondary", moveTo(current - 1))}
            ${moveButton(
                t("learn.next_step"),
                awaitsAnswer(visit) ? "secondary" : "",
                moveTo(current + 1),
            )}
        </div>
    </section>`;
}
