import { type TemplateResult } from "lit-html";

import { formatNumber } from "./format";
import { DEFAULT_LOCALE, type Locale, pageLocale } from "./locale";

const PLURAL_PARAM = "count";
const PLACEHOLDER = /\{(?<name>[a-z][a-z0-9_]*)\}/g;

type PluralForms = Readonly<Partial<Record<Intl.LDMLPluralRule, string>>>;
type Message = string | PluralForms;
type Catalog = Readonly<Record<string, Message>>;
type LoadedCatalogs = Partial<Record<Locale, Catalog>>;
type Params = Readonly<Record<string, string | number>>;
type PartParams = Readonly<Record<string, string | number | TemplateResult>>;
type Part = string | TemplateResult;

interface Translator<Key extends string> {
    readonly isMessageKey: (key: string) => key is Key;
    readonly t: (key: Key, params?: Params) => string;
    readonly tParts: (key: Key, params: PartParams) => Part[];
}

const reportedKeys = new Set<string>();

class I18nError extends Error {
    override readonly name = "I18nError";
    readonly key: string;
    readonly reason: string;

    constructor(key: string, reason: string) {
        super(`${key}: ${reason}`);
        this.key = key;
        this.reason = reason;
    }
}

function hasKey(record: object, key: string): boolean {
    return Object.getOwnPropertyDescriptor(record, key) !== undefined;
}

function ownValue<Value>(record: Readonly<Record<string, Value>>, key: string): Value | undefined {
    return hasKey(record, key) ? record[key] : undefined;
}

function reportI18nError(key: string, reason: string): void {
    if (reportedKeys.has(key)) {
        return;
    }
    reportedKeys.add(key);
    console.error("i18n error", { key, locale: pageLocale(), reason });
}

function placeholders(message: Message): Set<string> {
    const texts = typeof message === "string" ? [message] : Object.values(message);
    return new Set(
        texts.flatMap((text) =>
            (text ?? "").split(PLACEHOLDER).filter((_piece, index) => index % 2 === 1),
        ),
    );
}

function checkParams(key: string, source: Message, params: PartParams): void {
    const expected = placeholders(source);
    const given = Object.keys(params);
    if (typeof source === "string" && PLURAL_PARAM in params) {
        throw new I18nError(key, "not a plural key");
    }
    const missing = [...expected].filter((name) => !hasKey(params, name));
    if (missing.length > 0) {
        throw new I18nError(key, `missing params ${missing.join(", ")}`);
    }
    const extra = given.filter((name) => !expected.has(name));
    if (extra.length > 0) {
        throw new I18nError(key, `unexpected params ${extra.join(", ")}`);
    }
}

function pluralText(forms: PluralForms, locale: Locale, count: number): string {
    return forms[new Intl.PluralRules(locale).select(count)] ?? forms.other ?? "";
}

function pickText(key: string, message: Message, params: PartParams): string {
    if (typeof message === "string") {
        return message;
    }
    const count = params[PLURAL_PARAM];
    if (typeof count !== "number") {
        throw new I18nError(key, "plural count is not a number");
    }
    return pluralText(message, pageLocale(), count);
}

function splitMessage(text: string, params: PartParams): Part[] {
    return text.split(PLACEHOLDER).map((piece, index) => {
        if (index % 2 === 0) {
            return piece;
        }
        const value = ownValue(params, piece);
        if (value === undefined) {
            return `{${piece}}`;
        }
        return typeof value === "number" ? formatNumber(value) : value;
    });
}

function renderFallback(source: Message | undefined, key: string, params: PartParams): Part[] {
    if (source === undefined) {
        return [key];
    }
    if (typeof source === "string") {
        return splitMessage(source, params);
    }
    const count = params[PLURAL_PARAM];
    const text =
        typeof count === "number"
            ? pluralText(source, DEFAULT_LOCALE, count)
            : (source.other ?? "");
    return splitMessage(text, params);
}

/** The English texts, or the page's own while English is not loaded: `check-i18n` holds every language to the same keys. */
function sourceCatalog(catalogs: Readonly<LoadedCatalogs>): Catalog {
    return catalogs[DEFAULT_LOCALE] ?? catalogs[pageLocale()] ?? {};
}

function renderMessage(
    catalogs: Readonly<LoadedCatalogs>,
    key: string,
    params: PartParams,
): Part[] {
    const source = ownValue(sourceCatalog(catalogs), key);
    if (source === undefined) {
        throw new I18nError(key, "missing key");
    }
    checkParams(key, source, params);
    const locale = pageLocale();
    const message = ownValue(catalogs[locale] ?? {}, key);
    if (message === undefined) {
        throw new I18nError(key, `missing ${locale} translation`);
    }
    return splitMessage(pickText(key, message, params), params);
}

/** A translator over catalogs that arrive while the app runs; `Key` names the keys they will hold. */
function createLateTranslator<Key extends string>(
    catalogs: Readonly<LoadedCatalogs>,
): Translator<Key> {
    function isMessageKey(key: string): key is Key {
        return hasKey(sourceCatalog(catalogs), key);
    }

    function lookupParts(key: string, params: PartParams): Part[] {
        try {
            return renderMessage(catalogs, key, params);
        } catch (error) {
            if (!(error instanceof I18nError) || import.meta.env.DEV) {
                throw error;
            }
            reportI18nError(key, error.reason);
            return renderFallback(ownValue(sourceCatalog(catalogs), key), key, params);
        }
    }

    return {
        isMessageKey,
        t: (key, params = {}) => lookupParts(key, params).join(""),
        tParts: (key, params) => lookupParts(key, params),
    };
}

function createTranslator<Source extends Catalog>(
    catalogs: Readonly<Record<Locale, Catalog>> & { readonly en: Source },
): Translator<Extract<keyof Source, string>> {
    return createLateTranslator(catalogs);
}

export { I18nError, createLateTranslator, createTranslator, reportI18nError };
export type { LoadedCatalogs, Params, Part, PartParams, Translator };
