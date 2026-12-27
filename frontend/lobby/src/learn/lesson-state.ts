import { type TileFace } from "@ronin/shared/tile-faces";

import { type MessageKey } from "@/learn/i18n";

interface StepTexts {
    readonly text: MessageKey;
    readonly title: MessageKey;
}

export interface ExploreRow {
    readonly faces: readonly TileFace[];
    readonly label: MessageKey;
    readonly named: MessageKey;
}

export interface ExploreStep extends StepTexts {
    readonly kind: "explore";
    readonly rows: readonly ExploreRow[];
}

export interface PickPart {
    readonly reason: MessageKey;
    readonly tiles: readonly number[];
}

export interface PickStep extends StepTexts {
    readonly answers: readonly number[];
    readonly done: MessageKey;
    readonly faces: readonly TileFace[];
    readonly kind: "pick";
    readonly parts: readonly PickPart[];
}

export type LessonStep = ExploreStep | PickStep;

export interface StepVisit {
    readonly picked: readonly number[];
    readonly step: LessonStep;
    readonly tapped: number | null;
}

export interface LessonState {
    step: number;
    visits: readonly StepVisit[];
}

function inRange(step: number, { length }: readonly unknown[]): boolean {
    return Number.isInteger(step) && step >= 1 && step <= length;
}

export function createLessonState(steps: readonly LessonStep[], search: string): LessonState {
    const asked = Number(new URLSearchParams(search).get("step"));
    return {
        step: inRange(asked, steps) ? asked : 1,
        visits: steps.map((step) => ({ picked: [], step, tapped: null })),
    };
}

export function goToStep(state: LessonState, step: number): boolean {
    if (!inRange(step, state.visits)) {
        return false;
    }
    state.step = step;
    return true;
}

export function isAnswered({ picked, step }: StepVisit): boolean {
    return step.kind === "pick" && step.answers.every((tile) => picked.includes(tile));
}

export function awaitsAnswer(visit: StepVisit): boolean {
    return visit.step.kind === "pick" && !isAnswered(visit);
}

export function tappedPart(step: PickStep, tapped: number | null): PickPart | null {
    return step.parts.find(({ tiles }) => tapped !== null && tiles.includes(tapped)) ?? null;
}

function afterTap(visit: StepVisit, tile: number): StepVisit {
    const { picked, step } = visit;
    const isNewAnswer =
        step.kind === "pick" && step.answers.includes(tile) && !picked.includes(tile);
    return { picked: isNewAnswer ? [...picked, tile] : picked, step, tapped: tile };
}

export function tapTile(state: LessonState, tile: number): void {
    state.visits = state.visits.map((visit, index) =>
        index === state.step - 1 && !isAnswered(visit) ? afterTap(visit, tile) : visit,
    );
}
