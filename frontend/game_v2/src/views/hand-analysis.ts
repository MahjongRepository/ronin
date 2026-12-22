import "@/styles/hand-analysis-page.scss";
import { type TemplateResult, html, nothing, render } from "lit-html";
import { live } from "lit-html/directives/live.js";

import {
    type AnalysisError,
    AnalysisErrorMessage,
    type AnalysisOption,
    type AnalysisOptions,
    AnalysisResult,
    type RandomSource,
    analysisErrorOf,
    cleanNotation,
    discardNotation,
    marksWorseRow,
    randomHandNotation,
} from "@/entities/analysis";
import {
    type AnalysisFace,
    type HandAnalysis,
    type HandAnalysisFetch,
    type HandToAnalyse,
    type LoadHandAnalysis,
    isAbortError,
} from "@/shared/api";
import { handAnalysisPath } from "@/shared/config";
import { type GameMode, gameModeOfQuery } from "@/shared/game-mode";
import {
    LANGUAGE_NAMES,
    LOCALES,
    type Locale,
    applyPageLocale,
    pageLocale,
    t,
} from "@/shared/i18n";

export interface HandAnalysisDeps {
    readonly loadAnalysis: LoadHandAnalysis;
    readonly pushUrl: (path: string) => void;
    readonly replaceUrl: (path: string) => void;
    readonly random: RandomSource;
}

const DEFAULT_OPTIONS: AnalysisOptions = {
    alignment: true,
    onlyRegular: false,
    sorted: false,
};

type Outcome =
    | { readonly kind: "none" }
    | { readonly kind: "shown"; readonly analysis: HandAnalysis }
    | { readonly kind: "failed"; readonly error: AnalysisError };

interface PageState {
    readonly mode: GameMode;
    readonly notation: string;
    readonly urlNotation: string;
    readonly yourDiscard: string | null;
    readonly outcome: Outcome;
    readonly options: AnalysisOptions;
    readonly worseShown: boolean;
}

interface PageHandlers {
    readonly onLanguage: (locale: Locale) => void;
    readonly onDiscard: (hand: readonly AnalysisFace[], face: AnalysisFace) => void;
    readonly onInput: (notation: string) => void;
    readonly onSubmit: () => void;
    readonly onRandom: () => void;
    readonly onWorseShown: (shown: boolean) => void;
    readonly onOption: (option: AnalysisOption, on: boolean) => void;
    readonly onNavigate: (notation: string) => void;
}

type UrlChange = "push" | "replace" | "keep";

interface Calculation {
    readonly notation: string;
    readonly urlChange: UrlChange;
}

function outcomeOf(fetched: HandAnalysisFetch): Outcome {
    return fetched.ok
        ? { analysis: fetched.analysis, kind: "shown" }
        : { error: analysisErrorOf(fetched.status, fetched.error), kind: "failed" };
}

async function loadOutcome(
    load: LoadHandAnalysis,
    hand: HandToAnalyse,
    signal: AbortSignal,
): Promise<Outcome> {
    try {
        return outcomeOf(await load(hand, signal));
    } catch (error: unknown) {
        if (!isAbortError(error)) {
            console.warn("The hand analysis failed to load:", error);
        }
        return { error: "unavailable", kind: "failed" };
    }
}

function outcomeChanges(
    state: PageState,
    { notation, urlChange }: Calculation,
    outcome: Outcome,
): Partial<PageState> {
    if (outcome.kind !== "shown") {
        return { notation, outcome };
    }
    if (urlChange === "keep") {
        const mode = state.options.onlyRegular ? outcome.analysis.regular : outcome.analysis.all;
        return { notation, outcome, worseShown: marksWorseRow(mode, state.yourDiscard) };
    }
    return { notation, outcome, urlNotation: notation, yourDiscard: null };
}

function optionChanges(state: PageState, option: AnalysisOption, on: boolean): Partial<PageState> {
    const options = { ...state.options, [option]: on };
    if (state.outcome.kind !== "shown") {
        return { options };
    }
    const { all, regular } = state.outcome.analysis;
    const mode = options.onlyRegular ? regular : all;
    return { options, worseShown: state.worseShown || marksWorseRow(mode, state.yourDiscard) };
}

function OutcomeView(
    { options, outcome, worseShown, yourDiscard }: PageState,
    handlers: PageHandlers,
): TemplateResult | typeof nothing {
    switch (outcome.kind) {
        case "none": {
            return nothing;
        }
        case "failed": {
            return AnalysisErrorMessage(outcome.error);
        }
        case "shown": {
            return AnalysisResult({
                analysis: outcome.analysis,
                onDiscard: handlers.onDiscard,
                onNavigate: handlers.onNavigate,
                onOption: handlers.onOption,
                onWorseShown: handlers.onWorseShown,
                options,
                worseShown,
                yourDiscard,
            });
        }
    }
}

function LanguageLinks(onLanguage: (locale: Locale) => void): TemplateResult {
    const current = pageLocale();
    return html`<nav class="analysis-page__languages" aria-label=${t("analysis.language")}>
        ${LOCALES.map(
            (locale) =>
                html`<button
                    type="button"
                    lang=${locale}
                    aria-current=${locale === current ? "true" : nothing}
                    @click=${() => onLanguage(locale)}
                >
                    ${LANGUAGE_NAMES[locale]}
                </button>`,
        )}
    </nav>`;
}

function pageTitle({ nameKey }: GameMode): string {
    return nameKey === null ? t("analysis.title") : `${t("analysis.title")} (${t(nameKey)})`;
}

function pagePath({ mode, urlNotation, yourDiscard }: PageState): string {
    return handAnalysisPath({ discard: yourDiscard, mode, notation: urlNotation });
}

function HandAnalysisPage(state: PageState, handlers: PageHandlers): TemplateResult {
    function submit(event: SubmitEvent): void {
        event.preventDefault();
        handlers.onSubmit();
    }
    function input(event: Event): void {
        if (event.currentTarget instanceof HTMLInputElement) {
            handlers.onInput(event.currentTarget.value);
        }
    }
    return html`<main class="analysis-page">
        <header class="analysis-page__header">
            <h1 class="analysis-page__title">${pageTitle(state.mode)}</h1>
            ${LanguageLinks(handlers.onLanguage)}
        </header>
        <form class="analysis-form" @submit=${submit}>
            <label class="analysis-form__field">
                <span class="analysis-form__label">${t("analysis.input.label")}</span>
                <input
                    class="analysis-form__input"
                    name="q"
                    autocomplete="off"
                    autocapitalize="off"
                    spellcheck="false"
                    placeholder="19m19p19s1234567z5p"
                    .value=${live(state.notation)}
                    @input=${input}
                />
            </label>
            <button class="analysis-form__submit" type="submit">${t("analysis.calculate")}</button>
            <button class="secondary analysis-form__random" type="button" @click=${handlers.onRandom}>
                ${t("analysis.random")}
            </button>
            <p class="analysis-form__hint">${t("analysis.input.hint")}</p>
        </form>
        ${OutcomeView(state, handlers)}
    </main>`;
}

function initialState(url: URL): PageState {
    const urlNotation = cleanNotation(url.searchParams.get("q") ?? "");
    return {
        mode: gameModeOfQuery(url.searchParams),
        notation: urlNotation,
        options: DEFAULT_OPTIONS,
        outcome: { kind: "none" },
        urlNotation,
        worseShown: false,
        yourDiscard: url.searchParams.get("d"),
    };
}

export function mountHandAnalysis(host: HTMLElement, url: URL, deps: HandAnalysisDeps): () => void {
    let state = initialState(url);
    let request: AbortController | null = null;
    const wall = { mode: state.mode, random: deps.random };

    function update(next: Partial<PageState>): void {
        state = { ...state, ...next };
        render(HandAnalysisPage(state, handlers), host);
    }

    function commit(next: PageState, urlChange: UrlChange): void {
        const path = pagePath(next);
        if (path !== pagePath(state)) {
            changeUrl(path, urlChange);
        }
        update(next);
    }

    function changeUrl(path: string, urlChange: UrlChange): void {
        if (urlChange === "push") {
            deps.pushUrl(path);
        } else if (urlChange === "replace") {
            deps.replaceUrl(path);
        }
    }

    async function calculate(calculation: Calculation): Promise<void> {
        request?.abort();
        const current = new AbortController();
        request = current;
        const outcome = await loadOutcome(
            deps.loadAnalysis,
            { mode: state.mode, notation: calculation.notation },
            current.signal,
        );
        if (request !== current) {
            return;
        }
        commit({ ...state, ...outcomeChanges(state, calculation, outcome) }, calculation.urlChange);
    }

    const handlers: PageHandlers = {
        onDiscard: (hand, face) => {
            void calculate({
                notation: discardNotation(hand, face, wall),
                urlChange: "push",
            });
        },
        onInput: (notation) => {
            state = { ...state, notation };
        },
        onLanguage: (locale) => {
            applyPageLocale(locale);
            update({});
        },
        onNavigate: (notation) => {
            void calculate({ notation, urlChange: "push" });
        },
        onOption: (option, on) => update(optionChanges(state, option, on)),
        onRandom: () => {
            void calculate({ notation: randomHandNotation(wall), urlChange: "push" });
        },
        onSubmit: () => {
            void calculate({ notation: cleanNotation(state.notation), urlChange: "push" });
        },
        onWorseShown: (worseShown) => update({ worseShown }),
    };

    update({});
    void calculate(
        state.urlNotation === ""
            ? { notation: randomHandNotation(wall), urlChange: "replace" }
            : { notation: state.urlNotation, urlChange: "keep" },
    );
    return () => {
        request?.abort();
        request = null;
    };
}
