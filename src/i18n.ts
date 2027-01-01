'use strict';

import { extendDotted, regexEscape, supportsRegexLookbehind } from './utils.ts';
import {
    DATE_FORMAT_REGEX,
    DATE_FLAG_SUBMAP_LOCAL,
    DATE_FLAG_SUBMAP_UTC,
    DATE_FLAG_MAP,
    DATE_PARSER_FORMAT_REGEX,
    DATE_PARSER_MAP,
} from './date_formats.ts';
import type { DateFlagFormatter, FlagMap } from './date_formats.ts';
import { applySpecifiers } from './printf_specs.ts';
import { createBoundedCache, getCached } from './bounded_cache.ts';
import type { BoundedCache } from './bounded_cache.ts';

const hasOwnProperty = Object.prototype.hasOwnProperty;

/**
 *
 * To add a language, call i18n.add('language-code', {translation}, {options})
 * Where options takes the following keys:
 * "plural": function that takes a number, and returns a key suffix for plural form of that count.
 * "decimal": decimal separator character. The default is auto-detected from the browser locale
 * "thousands": thousands separator character. The default is auto-detected from the browser locale
 *
 */

const DEFAULT_DECIMAL_SEPARATOR = (1.1).toLocaleString().substr(1, 1);
const EMPTY_ARRAY: string[] = [];

let activeLanguage: string = '';
let fallbackLanguage: string = '';
let active: Loc | null = null;

let locs: Record<string, Loc> = {}; // Here we will keep i18n objects, each key is a language code
let originalLocs: Record<string, Loc> = {}; // Here we will keep original localizations before using extendLanguage

let defaultGender: string = '';

/**
 * The default plural form specifier.
 * This function returns a specifier for plural form, for the specified count.
 * @param count the number that we need to inspect
 * @returns plural form key suffix
 */
const defaultPlural = function (count: number): string {
    if (count === 0) return 'zero';
    if (count === 1) return 'one';
    return 'plural';
};

/**
 * Escapes HTML special characters in one pass. Text without any is returned as is.
 * @param breaks also convert line feeds to `<br />`
 */
const escapeHtml = (value: any, breaks: boolean): string => {
    const text: string = value == null ? '' : (value + '');
    const first = text.search(breaks ? /[&<>'"\n]/ : /[&<>'"]/);
    if (first === -1)
        return text;

    let out = '';
    let copied = 0;

    for (let i = first, len = text.length; i < len; i++) {
        let escaped: string;

        switch (text.charCodeAt(i)) {
            case 38: escaped = '&amp;'; break;
            case 60: escaped = '&lt;'; break;
            case 62: escaped = '&gt;'; break;
            case 39: escaped = '&#39;'; break;
            case 34: escaped = '&quot;'; break;
            case 10:
                if (!breaks) continue;
                escaped = '<br />';
                break;
            default: continue;
        }

        out += text.slice(copied, i) + escaped;
        copied = i + 1;
    }

    return out + text.slice(copied);
};

/**
 * Encodes the value {value} using the specified {encoding}
 * @param value the value to encode
 * @param encoding filter name
 * @returns encoded value
 */
const filterValue = function (value: any, encoding: string): any {
    if (encoding === 'html') {
        value = escapeHtml(value, false);
    }
    else if (encoding === 'htmll') {
        value = escapeHtml(value, true);
    }
    else if (encoding === 'json') {
        value = JSON.stringify(value);
    }
    else if (encoding === 'url') {
        value = encodeURIComponent(value);
    }
    else if (encoding === 'lower') {
        value = (value + '').toLowerCase();
    }
    else if (encoding === 'upper') {
        value = (value + '').toUpperCase();
    }
    else if (encoding === 'upperfirst') {
        value = value + '';
        value = value[0].toUpperCase() + value.substr(1).toLowerCase();
    }
    else if (encoding.substr(0, 7) === 'printf ') {
        const localeOptions = active!.options;
        value = applySpecifiers(value, encoding.substr(7), localeOptions.decimal, localeOptions.thousands);
    }

    return value;
};

// Groups: preceding backslashes, opening brackets, key, filters (`|a|b`), closing brackets.
// The key must stay a plain `[^|{}]+`: it used to have a second alternative matching the same characters,
// so an unclosed `{` took exponential time (over half a second for 26 characters of text, doubling with each one).
const BASE_REGEX = (() => {
    if (supportsRegexLookbehind()) {
        return new RegExp('(\\\\*)({{1,2})([^|{}]+)((?:\\|[^|{}]+)*?)((?<!\\\\)(?:\\\\\\\\)*}{1,2})', 'g');
    } else {
        return /(\\*)({{1,2})([^|{}]+)((?:\|[^|{}]+)*?)(}{1,2})/g;
    }
})();

type TranslationData = Record<string, any> & {
    count?: number;
    gender?: string;
    useOriginal?: true;
};

export type TranslateFunction = {
    <T = any>(keypath: string, options?: TranslationData): T;
    <T = any>(keypath: readonly string[], options?: TranslationData): T;
    <T = any>(key1: string, key2: string, ...rest: Array<string | boolean | TranslationData | undefined>): T;
};

export type I18nApi = {
    t: TranslateFunction;
    add(langCode: string, data: Record<string, any>, options?: AddLanguageOptions): I18nApi;
    reset(): void;
    getLanguage(lang: string, tryFallbacks?: boolean): Loc | undefined;
    getDecimalSeparator(): string;
    getThousandsSeparator(): string;
    setActiveLanguage(lang: string): I18nApi;
    setFallbackLanguage(lang: string): I18nApi;
    setActiveLanguageFromMetaTag(): I18nApi;
    getActiveLanguage(): string;
    getAvailableLanguages(): string[];
    extendLanguage(lang: string, data: Record<string, any>): I18nApi;
    extendLanguages(data: Record<string, Record<string, any>>): I18nApi;
    physicalSize(bytes: number): LocalizedPhysicalFileSize;
    formatDate(date: any, format: string, culture?: any): string;
    createDateFormatter(format: string, culture?: any): DateFormatter;
    parseDate(date: string, format?: string, culture?: any, strict?: boolean): Date;
    createDateParser(format: string, culture?: any, strict?: boolean): DateParser;
    detectShortDateFormat(fallback: string): string;
    displayNumber(value: number | null | undefined, thousands?: boolean): string;
    formatRawNumberStringForDisplay(value: string, thousands?: boolean): string;
    parseNumber(value: number | string | null, thousands?: boolean): number | null;
    processLocalizedString(value: any, data?: any): string;
    setDefaultGender(gender: string): void;
    getDefaultOptions(): string;
};

/**
 * A compiled date formatter, as returned by `i18n.createDateFormatter(...)`.
 * Accepts a `Date`, a timestamp or a date string, like `i18n.formatDate(...)`.
 */
export type DateFormatter = (date: Date | number | string | null | undefined) => string;

/**
 * A compiled date parser, as returned by `i18n.createDateParser(...)`.
 * `culture` defaults to the calendar the parser was created with.
 */
export type DateParser = (date: string, culture?: any) => Date;

// Pre-split key path: `t('calendar')` would split the key string on every call
const CALENDAR_KEY: readonly string[] = ['calendar'];

// Used when no calendar is available at all. Frozen: caches are kept outside calendars, never written into them.
const EMPTY_CALENDAR: Record<string, any> = Object.freeze({});

// Large apps have thousands of keys, and a split key is small
const MAX_CACHED_KEYS = 5000;

// Split key paths, by their dotted string. The arrays are shared: never modify them or hand them out.
const keyPaths = createBoundedCache<readonly string[]>(MAX_CACHED_KEYS);

const splitKeyPath = (key: string): readonly string[] => key.split('.');

/**
 * Gets the cache that belongs to `owner` (a calendar) in `caches`, creating it if needed.
 * Returns null when `owner` is a primitive, which cannot be a WeakMap key: callers then skip caching.
 */
const getCacheFor = <V>(caches: WeakMap<object, BoundedCache<V>>, owner: any): BoundedCache<V> | null => {
    if (owner === null || (typeof owner !== 'object' && typeof owner !== 'function'))
        return null;

    let cache = caches.get(owner);
    if (!cache) {
        cache = createBoundedCache<V>();
        caches.set(owner, cache);
    }

    return cache;
};

/**
 * Finds a language by code, falling back from full to shorter codes (`en-US` or `en_US` to `en`),
 * and from Google's old `iw` to `he`.
 * Unlike `getLanguage(code, true)`, never falls back to an unrelated language.
 */
const findLanguage = (lang: string): Loc | undefined => {
    if (lang === 'iw')
        lang = 'he'; // Google's old spec, if the setting came from an old Android device

    while (typeof lang === 'string') {
        const found = locs[lang];
        if (found)
            return found;

        let idx = lang.lastIndexOf('-');
        if (idx < 0)
            idx = lang.lastIndexOf('_');

        if (idx <= 0)
            break;

        lang = lang.slice(0, idx);
    }

    return undefined;
};

/**
 * Resolves a culture argument to a calendar:
 * - a language code gives that language's `calendar`, or the active language's when the code is unknown or has none;
 * - nothing gives the active language's `calendar`;
 * - anything else is used as the calendar itself.
 */
const resolveCalendar = (culture: any): any => {
    if (culture && typeof culture === 'string') {
        const loc = findLanguage(culture);
        culture = loc ? loc.data['calendar'] : null;
    }

    return culture || i18n.t(CALENDAR_KEY) || EMPTY_CALENDAR;
};

/**
 * Coerces a `formatDate` input to a valid `Date`.
 * `null`/`undefined` mean "now", strings go through `parseDate`, numbers are timestamps.
 * @throws SyntaxError when the result is not a valid date
 */
const toFormattableDate = (date: any, calendar: any): Date => {
    if (!(date instanceof Date)) {
        if (date == null)
            return new Date();

        if (typeof date === 'string')
            date = i18n.parseDate(date, null, calendar);
        else if (typeof date === 'number')
            date = new Date(date);

        if (!(date instanceof Date))
            throw new SyntaxError('invalid date');
    }

    // `getTime()` reads the value the token writers format. `isNaN(date)` would convert the Date
    // through Symbol.toPrimitive/valueOf, which cost about a quarter of a typical format call.
    if (isNaN(date.getTime()))
        throw new SyntaxError('invalid date');

    return date;
};

/** A compiled date format: literals and token writers, and the getters (local or UTC) they use. */
type DateProgram = {
    segments: Array<string | DateFlagFormatter>;
    fmap: FlagMap;
};

// The compiler's own copy of DATE_FORMAT_REGEX, so `lastIndex` is never shared with other users of that regex.
// Reused across compilations: compiling runs no user code, so it never re-enters.
const COMPILE_FORMAT_REGEX = new RegExp(DATE_FORMAT_REGEX.source, 'g');

/** Appends literal text to compiled segments, merging it into a preceding literal. */
const pushLiteral = <T>(segments: Array<string | T>, text: string) => {
    if (!text)
        return;

    const last = segments.length - 1;
    if (last >= 0 && typeof segments[last] === 'string')
        segments[last] = (segments[last] as string) + text;
    else
        segments.push(text);
};

/**
 * Compiles a date format: the pattern is scanned once, adjacent literals are merged.
 * The result depends only on the format (the calendar is read when formatting), so it serves every calendar.
 */
const compileDateProgram = (format: string): DateProgram => {
    if (!format)
        format = 'yyyy-MM-dd'; // ISO

    let utc = false;

    // Allow setting UTC mode via the special `UTC:` prefix
    if (format.slice(0, 4) === 'UTC:') {
        utc = true;
        format = format.slice(4);
    }

    // Allow setting UTC mode via a trailing `Z` specifier
    if (format.charAt(format.length - 1) === 'Z')
        utc = true;

    // Segments: a string is a literal, a function is a token writer
    const segments: Array<string | DateFlagFormatter> = [];

    // The regex never matches an empty string, so the loop always advances
    const regex = COMPILE_FORMAT_REGEX;
    regex.lastIndex = 0;

    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = regex.exec(format)) !== null) {
        pushLiteral(segments, format.slice(lastIndex, match.index));

        const token = match[0];

        // A known token is formatted; anything else is quoted or bracketed text, emitted without its delimiters
        if (hasOwnProperty.call(DATE_FLAG_MAP, token))
            segments.push(DATE_FLAG_MAP[token]);
        else
            pushLiteral(segments, token.slice(1, token.length - 1));

        lastIndex = regex.lastIndex;
    }

    pushLiteral(segments, format.slice(lastIndex));

    return {
        segments: segments,
        fmap: utc ? DATE_FLAG_SUBMAP_UTC : DATE_FLAG_SUBMAP_LOCAL,
    };
};

/** Runs a compiled format. Output is identical to the former regex-replace `formatDate`. */
const runDateProgram = (program: DateProgram, date: Date, calendar: any): string => {
    const segments = program.segments;
    const fmap = program.fmap;

    let out = '';
    for (let i = 0, count = segments.length; i < count; i++) {
        const segment = segments[i];
        out += typeof segment === 'string' ? segment : segment(date, fmap, calendar);
    }

    return out;
};

// Compiled formats, shared by all calendars
const datePrograms = createBoundedCache<DateProgram>();

const getDateProgram = (format: string): DateProgram =>
    getCached(datePrograms, format || '', compileDateProgram, undefined);

const buildDateFormatter = (format: string, calendar: any): DateFormatter => {
    const program = getDateProgram(format);
    return date => runDateProgram(program, toFormattableDate(date, calendar), calendar);
};

// `createDateFormatter` results per calendar, so the same format and calendar give the same function
const dateFormatters = new WeakMap<object, BoundedCache<DateFormatter>>();

// `parseDate` parsers per calendar, kept outside the calendar objects (one map per strictness)
const looseDateParsers = new WeakMap<object, BoundedCache<DateParser>>();
const strictDateParsers = new WeakMap<object, BoundedCache<DateParser>>();

const buildLooseDateParser = (format: string, calendar: any): DateParser => i18n.createDateParser(format, calendar, false);
const buildStrictDateParser = (format: string, calendar: any): DateParser => i18n.createDateParser(format, calendar, true);

/** A `{key}` reference or a `{{data.path}}` placeholder, parsed from a localized string. */
type Placeholder = {
    key: string;
    dataPath: readonly string[] | null; // Set for `{{...}}`: where to find the value in the passed data
    genderKey: string | null; // Set for `{key|g:genderKey}`
    filters: readonly string[];
    prefix: string;
    suffix: string;
};

type Template = Array<string | Placeholder>;

/**
 * Compiles the placeholders of a localized string (pass 1 of `processLocalizedString`).
 * The result depends only on the text: languages, data and filters are looked up when the template runs.
 */
const compileTemplate = (text: string): Template => {
    const segments: Template = [];

    // Compiling runs no user code, so sharing the regex is safe. It never matches an empty string.
    const regex = BASE_REGEX;
    regex.lastIndex = 0;

    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = regex.exec(text)) !== null) {
        pushLiteral(segments, text.slice(lastIndex, match.index));
        lastIndex = regex.lastIndex;

        const backslashes = match[1];
        const openingBrackets = match[2];
        let key = match[3];
        let closingBrackets = match[5];

        // An odd number of backslashes escapes the placeholder
        if ((backslashes.length & 1) === 1) {
            pushLiteral(segments, match[0].slice((backslashes.length + 1) / 2));
            continue;
        }

        // Backslashes before the closing brackets belong to the key, unescaped
        const escPos = closingBrackets.lastIndexOf('\\');
        if (escPos !== -1) {
            key += closingBrackets.slice(0, (escPos + 1) / 2);
            closingBrackets = closingBrackets.slice(escPos + 1);
        }

        if (openingBrackets.length > closingBrackets.length) {
            pushLiteral(segments, match[0]);
            continue;
        }

        const isReference = openingBrackets.length === 1;

        // The text starts with a `|`, so the first part is always empty
        const filters = match[4] ? match[4].split('|').slice(1) : EMPTY_ARRAY;
        const hasGender = isReference && filters.length > 0 && filters[0].slice(0, 2) === 'g:';

        segments.push({
            key: key,
            dataPath: isReference ? null : key.split('.'),
            genderKey: hasGender ? filters[0].slice(2) : null,
            filters: filters,
            prefix: backslashes.slice(backslashes.length / 2),
            suffix: closingBrackets.slice(openingBrackets.length),
        });
    }

    pushLiteral(segments, text.slice(lastIndex));

    return segments;
};

/** Resolves a `{key}` reference, by gender when it has a `g:` filter. */
const resolveReference = (placeholder: Placeholder, data: any): any => {
    const key = placeholder.key;
    const genderKey = placeholder.genderKey;

    if (genderKey === null)
        return i18n.t(key, data);

    let gender: any = data && (genderKey in data) ? data[genderKey] : i18n.t(genderKey);

    if (gender === null)
        return i18n.t(key, data);

    if (gender === 'male')
        gender = 'm';
    else if (gender === 'female')
        gender = 'f';

    let value: any = i18n.t(key + '.' + gender, data);
    if (value === undefined) value = i18n.t(key + '.neutral', data);
    if (value === undefined) value = i18n.t(key + '.', data);
    if (value === undefined) value = i18n.t(key + '.m', data);
    if (value === undefined) value = i18n.t(key + '.f', data);
    return value;
};

/** Resolves a `{{data.path}}` placeholder. Missing values give an empty string. */
const resolveData = (path: readonly string[], data: any): any => {
    let value = data;
    for (let i = 0, len = path.length; i < len && value; i++)
        value = value[path[i]];

    return value == null ? '' : value;
};

/** Runs a compiled template. */
const runTemplate = (template: Template, data: any): string => {
    let out = '';

    for (let i = 0, count = template.length; i < count; i++) {
        const segment = template[i];
        if (typeof segment === 'string') {
            out += segment;
            continue;
        }

        let value = segment.dataPath ?
            resolveData(segment.dataPath, data) :
            resolveReference(segment, data);

        const filters = segment.filters;
        for (let f = 0, len = filters.length; f < len; f++) {
            // Read on each iteration: a custom filter may switch the active language
            const localeOptions = active!.options;
            value = typeof localeOptions.filter === 'function' ?
                localeOptions.filter(value, filters[f], filterValue) :
                filterValue(value, filters[f]);
        }

        if (segment.suffix)
            value = value + segment.suffix;

        out += segment.prefix + value;
    }

    return out;
};

// Compiled templates, by their text. Shared by all languages.
const templates = createBoundedCache<Template>();

/** The key of a `t(...)` call inside a text. `valid` is false when it is not JSON, so not really a call. */
type CallKey = { valid: boolean; key: any };

const parseCallKey = (text: string): CallKey => {
    try {
        return { valid: true, key: JSON.parse(text) };
    } catch (ignored: unknown) {
        return { valid: false, key: null };
    }
};

// Also remembers the failures: plain text such as "5 result(s)" looks like a call, and a caught exception is slow
const callKeys = createBoundedCache<CallKey>();

const i18n: I18nApi = {

    /**
     * Add a language to the localization object
     * @public
     * @param langCode language code
     * @param data localization object
     * @param options options for this language
     */
    add(langCode: string, data: Record<string, any>, options?: AddLanguageOptions): I18nApi {
        options = options || {};

        const locOptions = {} as LocOptions;
        locOptions.plural = options.plural || defaultPlural;
        locOptions.decimal = options.decimal || DEFAULT_DECIMAL_SEPARATOR;
        locOptions.thousands = options.thousands || (locOptions.decimal === ',' ? '.' : ',');
        locOptions.decimalOrThousandsRegex = new RegExp(
            '(' + regexEscape(locOptions.decimal) +
            ')|(' + regexEscape(locOptions.thousands) + ')', 'g');
        locOptions.filter = options.filter;

        locs[langCode] = {
            code: langCode,
            data: data,
            options: locOptions,
        };

        delete originalLocs[langCode];

        if (!activeLanguage) {
            activeLanguage = langCode;
            active = locs[langCode];
        }

        return this;
    },

    /**
     * Remove all languages
     */
    reset() {
        locs = {};
        originalLocs = {};
        activeLanguage = '';
        active = null;
    },

    /**
     * Get a language object from the localization
     * @public
     * @param lang language code
     * @param tryFallbacks should we try to search in fallback scenarios i.e. 'en' for 'en-US'
     * @returns language object
     */
    getLanguage(lang: string, tryFallbacks?: boolean): Loc | undefined {
        if (!tryFallbacks)
            return locs[lang];

        // Last resort: the first available language
        return findLanguage(lang) || locs[this.getAvailableLanguages()[0]];
    },

    /**
     * Retrieve a i18n value/object
     * Accepted arguments are in the following formats:
     *  (String keypath, [Boolean original], [Object options])
     *  (String key, String key, String key, [Boolean original], [Object options])
     *  (Array keypath, [Boolean original], [Object options])
     *
     * "keypath" is the path to the localized value.
     * When the keypath is a String, each part is separated by a period.
     * When the keypath is an Array, each part is a single part in the path.
     *
     * "original" specifies whether to access the original language, if the current language was extended. Default is false.
     * "options" contains values that can be used in the localization,
     *   and possibly the "count" property which is used for plural values,
     *   or the "gender" property for selecting a gender from the target value.
     *
     * @public
     * @returns localized value or object
     */
    t: (function (): any {
        // `arguments` rather than rest parameters: measured ~10% faster for plain lookups, the hottest path
        // eslint-disable-next-line prefer-rest-params
        const args = arguments;
        let argIndex = 0,
            keys: readonly string[],
            locale: Loc,
            tryFallback = true,
            i: number,
            len: number;

        // Normalize key(s)
        if (typeof args[0] === 'string' && typeof args[1] !== 'string') {
            const key = args[argIndex++];
            if (key.length === 0) {
                keys = EMPTY_ARRAY;
            } else {
                keys = getCached(keyPaths, key, splitKeyPath, undefined);
            }
        } else if (typeof args[0] === 'object' && 'length' in args[0]) {
            keys = args[argIndex++];
        } else if (typeof args[0] === 'string' && typeof args[1] === 'string') {
            let arg: any;
            const parts: string[] = [];
            for (len = args.length; argIndex < len; argIndex++) {
                arg = args[argIndex];
                if (typeof arg === 'string') {
                    parts.push(arg);
                } else {
                    break;
                }
            }
            keys = parts;
        }

        const options = args[argIndex];

        const useOriginal = options?.useOriginal ?? false;

        // Choose locale
        if (useOriginal) {
            locale = originalLocs[activeLanguage] || active;
        } else {
            locale = active;
        }

        let loc: Record<string, any>|string = locale.data;

        // If no key is specified, return the root namespace
        if (!keys.length) {
            return loc;
        }

        // `while` because we might try multiple times,
        // like first try with active locale, second time with fallback locale.
        while (true) {

            if (options && typeof options['count'] === 'number') { // Try for plural form

                // Loop on all of them except the last. We are going to test the last key combined with plural specifiers
                for (i = 0, len = keys.length - 1; i < len; i++) {
                    loc = (loc as Record<string, any>)[keys[i]];

                    // Avoid stepping into a null/undefined. Make systems more stable.
                    // Anyone who queries for an invalid `t(...)` should handle the `undefined` himself.
                    if (loc == null) {
                        break;
                    }
                }

                if (loc != null) {
                    const pluralSpecFn = locale.options.plural;
                    const pluralSpec = pluralSpecFn(options['count']);

                    const key = keys[keys.length - 1]; // This is the last key in the keys array

                    if (pluralSpec && (loc as Record<string, any>)[key + '_' + pluralSpec]) {
                        // We have a match for the plural form
                        loc = (loc as Record<string, any>)[key + '_' + pluralSpec];
                    } else {
                        // Take the bare one
                        loc = (loc as Record<string, any>)[key];
                    }
                }
            } else {
                // No need for the plural form, as no 'count' was specified

                for (i = 0, len = keys.length; i < len; i++) {
                    loc = (loc as Record<string, any>)[keys[i]];

                    // Avoid stepping into a null/undefined. Make systems more stable.
                    // Anyone who queries for an invalid `t(...)` should handle the `undefined` himself.
                    if (loc == null) {
                        break;
                    }
                }
            }

            if (loc === undefined &&
                tryFallback &&
                fallbackLanguage &&
                fallbackLanguage !== activeLanguage) {

                tryFallback = false;

                if (hasOwnProperty.call(locs, fallbackLanguage)) {
                    locale = locs[fallbackLanguage];
                    loc = locale.data;
                    continue;
                }
            }

            break;
        }

        if (options) {

            if (typeof options['gender'] === 'string' || defaultGender) { // Try for gender form

                if (loc !== null &&
                    typeof loc === 'object' &&
                    !(loc instanceof Array)) {

                    const gender = options['gender'] || defaultGender;
                    let genderized: any;

                    // Allow any gender, you can invent new ones...
                    genderized = loc[gender];

                    if (genderized === undefined) {

                        // Fallback for male/female to m/f
                        if (gender === 'male') {
                            genderized = loc['m'];
                        } else if (gender === 'female') {
                            genderized = loc['f'];
                        }

                        // Fallbacks for neutral gender
                        if (genderized === undefined) genderized = loc['neutral'];
                        if (genderized === undefined) genderized = loc['n'];
                        if (genderized === undefined) genderized = loc[''];

                        // Default fallback
                        if (genderized === undefined) genderized = loc;
                    }

                    loc = genderized;
                }

            }
        }

        // Process special value contents based on whether there are `options` provided,
        // or the value contains a special character
        if (options ||
            (typeof loc === 'string' && (loc.indexOf('{') > -1 || loc.indexOf('t(') > -1))) {
            loc = i18n.processLocalizedString(loc, options);
        }

        return loc;
    }) as TranslateFunction,

    /**
     * Get the decimal seperator for the active locale
     * @public
     * @returns decimal separator
     */
    getDecimalSeparator(): string {
        return active!.options.decimal;
    },

    /**
     * Get the thousands seperator for the active locale
     * @public
     * @returns thousands separator
     */
    getThousandsSeparator(): string {
        return active!.options.thousands;
    },

    /**
     * Set current active language using a language code.
     * The function will fall back from full to two-letter ISO codes (en-US to en) and from bad Android like codes (en_US to en).
     * @public
     * @param lang the language code to use
     * @returns self
     */
    setActiveLanguage(lang: string) {
        const found = this.getLanguage(lang, true);
        active = found;
        activeLanguage = found.code;
        return this;
    },

    /**
     * Set the language code of the fallback language.
     * By default there's no fallback language, so <code>undefined</code> could be returned when a key is not localized.
     * The function will fall back from full to two-letter ISO codes (en-US to en) and from bad Android like codes (en_US to en).
     * Note: For performance reasons, the fallback happens only if <code>setFallbackLanguage(...)</code> is called when all languages are already added. Otherwise, the specified language code is used as it is.
     * @public
     * @param lang the language code to use
     * @returns self
     */
    setFallbackLanguage(lang: string) {
        const found = this.getLanguage(lang, true);
        fallbackLanguage = found ? found.code : lang;
        return this;
    },

    /**
     * Set current active language using a language code found in the document's lang attribute or a relevant meta tag.
     * Calls setActiveLanguage to do the dirty work after detecting language code.
     * @public
     * @returns self
     */
    setActiveLanguageFromMetaTag() {
        let lang = document.documentElement.getAttribute('lang') || document.documentElement.getAttribute('xml:lang');
        if (!lang) {
            const metas = document.getElementsByTagName('meta');
            let i = 0, meta: HTMLMetaElement;
            for (; i < metas.length; i++) {
                meta = metas[i];
                if ((meta.getAttribute('http-equiv') || '').toLowerCase() === 'content-language') {
                    lang = meta.getAttribute('content');
                    break;
                }
            }
        }
        return this.setActiveLanguage(lang);
    },

    /**
     * Get the current active language code.
     * @public
     * @returns current active language code
     */
    getActiveLanguage(): string {
        return activeLanguage;
    },

    /**
     * Get an array of the available language codes
     * @public
     * @returns array of the available language codes
     */
    getAvailableLanguages(): string[] {
        const langs: string[] = [];
        for (const key in locs) {
            if (!hasOwnProperty.call(locs, key)) continue;
            langs.push(key);
        }
        return langs;
    },

    /**
     * Extend a specific language with data from a localized object.
     * In order to allow easy storage and retrieval of extensions from DBs, the extension data is built with
     *   dotted syntax instead of a hieararchy of objects. i.e {"parent.child": "value"}
     * @public
     * @param lang language code
     * @param data localization object
     * @returns self
     */
    extendLanguage(lang: string, data: Record<string, any>) {
        if (locs[lang]) {
            if (!originalLocs[lang]) { // Back it up first
                originalLocs[lang] = JSON.parse(JSON.stringify(locs[lang]));
            }
            extendDotted(locs[lang].data, data);
        }
        return this;
    },

    /**
     * Extend the entire languages array, with the help of the extendLanguage function.
     * @public
     * @param data the localization extension object. each language as the key and extension object as the value.
     * @returns self
     */
    extendLanguages(data: Record<string, Record<string, any>>) {
        for (const lang in data) {
            if (!hasOwnProperty.call(data, lang)) continue;
            if (locs[lang]) {
                if (!originalLocs[lang]) { // Back it up first
                    originalLocs[lang] = JSON.parse(JSON.stringify(locs[lang]));
                }
                extendDotted(locs[lang].data, data[lang]);
            }
        }
        return this;
    },

    /**
     * Retrieve a localized string of a physical file size, assuming that the "size_abbrs" key is available.
     * @public
     * @param bytes the number of bytes
     * @returns localized size
     */
    physicalSize(bytes: number): LocalizedPhysicalFileSize {
        let ret: LocalizedPhysicalFileSize;
        const loc = i18n.t('size_abbrs');
        if (bytes < 100) ret = { size: bytes, name: loc['b'] };
        else if (bytes < 101376) ret = { size: bytes / 1024.0, name: loc['kb'] };
        else if (bytes < 103809024) ret = { size: bytes / 1024.0 / 1024.0, name: loc['mb'] };
        else if (bytes < 106300440576) ret = { size: bytes / 1024.0 / 1024.0 / 1024.0, name: loc['gb'] };
        else ret = { size: bytes / 1024.0 / 1024.0 / 1024.0 / 1024.0, name: loc['tb'] };
        ret.size = (Math.ceil(ret.size * 100) / 100); // Max two decimal points
        return ret;
    },

    /**
     * Format a date to a localized string, assuming that the "calendar" key is available.
     * Supports all formatting codes known to humanity.
     * Each format is compiled once and cached (shared by all calendars).
     * @public
     * @param date The date to format: a `Date`, a timestamp, a date string, or nothing for now
     * @param format The format. Defaults to ISO (`yyyy-MM-dd`) when empty.
     * @param culture Can accept a language code,
     *                or a "calendar" object which contains the keys "months", "months_short", "weekdays" and "weekdays_short".
     *                Defaults to the active language's calendar.
     * @returns A localized date
     */
    formatDate(date: any, format: string, culture?: any): string {
        const calendar = resolveCalendar(culture);
        return runDateProgram(getDateProgram(format), toFormattableDate(date, calendar), calendar);
    },

    /**
     * Compiles a date format into a reusable formatter function.
     * Same tokens, literals, `UTC:` prefix and trailing-`Z` rules as `formatDate`, and the same output.
     * The calendar is resolved now (at creation), not at each call:
     * after switching the active language, create a new formatter.
     * Compiling the same format for the same calendar object returns the same function.
     * @public
     * @param format The format. Defaults to ISO (`yyyy-MM-dd`) when empty.
     * @param culture Can accept a language code,
     *                or a "calendar" object which contains the keys "months", "months_short", "weekdays" and "weekdays_short".
     *                Defaults to the active language's calendar.
     * @returns A function formatting a `Date`, a timestamp (number) or a date string
     */
    createDateFormatter(format: string, culture?: any): DateFormatter {
        const calendar = resolveCalendar(culture);
        const cache = getCacheFor(dateFormatters, calendar);

        if (!cache)
            return buildDateFormatter(format, calendar);

        return getCached(cache, format || '', buildDateFormatter, calendar);
    },

    /**
     * Parses a date from user input, based on a supplied format. This is the counterpart of the formatDate function.
     * Supports all formatting codes known to humanity.
     * Will automatically fall back if missing a digit i.e 1/2/34 for dd/MM/yyyy, unless `strict` is specified.
     * Forgiving behavior with "incorrect" separators, i.e 01.05 instead of 01/05, unless `strict` is specified.
     * If year is missing, it will default to current year. Anything else will default to zero.
     *
     * This function actually uses the `createDateParser(...)` function, and caches the result.
     * @public
     * @expose
     * @param date The date to parse
     * @param format The format. Defaults to UTC ISO. (yyyy-MM-DD'T'HH:mm:ssZ)
     * @param culture Can accept a language code,
     *                or a "calendar" object which contains the keys "months", "months_short", "days" and "days_short"
     *                ("weekdays" and "weekdays_short" are accepted too).
     *                Defaults to the active language's calendar.
     * @param strict Should the parser be strict? false by default, forgiving missing digits etc.
     * @returns The parsed date
     */
    parseDate(date: string, format?: string, culture?: any, strict?: boolean): Date {

        culture = resolveCalendar(culture);

        if (!format) {
            if ('parse' in Date) {
                return new Date(date);
            } else {
                let parsed = this.parseDate(date, 'yyyy-MM-dd\'T\'HH:mm:ss.FFFFFFFZ', culture, true);
                if (isNaN(+parsed)) parsed = this.parseDate(date, 'yyyy-MM-dd', culture, true);
                if (isNaN(+parsed)) parsed = this.parseDate(date, 'ddd, dd, MMM yyyy HH:mm:ss Z', culture, true);
                if (isNaN(+parsed)) parsed = this.parseDate(date, 'dddd, dd-MMM-yy HH:mm:ss Z', culture, true);
                if (isNaN(+parsed)) parsed = this.parseDate(date, 'ddd MMM d HH:mm:ss yyyy', culture, true);
                return parsed;
            }
        }

        // Parsers are cached per calendar, outside the calendar object itself
        const cache = getCacheFor(strict ? strictDateParsers : looseDateParsers, culture);
        const build = strict ? buildStrictDateParser : buildLooseDateParser;
        const parser = cache ? getCached(cache, format, build, culture) : build(format, culture);

        return parser(date, culture);
    },

    /**
     * Creates a date parser. This is generally used (and cached) by `parseDate(...)`.
     * Supports all formatting codes known to humanity.
     * Will automatically fall back if missing a digit i.e 1/2/34 for dd/MM/yyyy, unless `strict` is specified.
     * Forgiving behavior with "incorrect" separators, i.e 01.05 instead of 01/05, unless `strict` is specified.
     * If year is missing, it will default to current year. Anything else will default to zero.
     * @public
     * @expose
     * @param format The format
     * @param culture Can accept a language code,
     *                or a "calendar" object which contains the keys "months", "months_short", "days" and "days_short"
     *                ("weekdays" and "weekdays_short" are accepted too).
     *                Defaults to the active language's calendar, resolved now (at creation).
     * @param strict Should the parser be strict? false by default, forgiving missing digits etc.
     * @returns The parser function. Its `culture` argument defaults to the calendar it was created with.
     */
    createDateParser(format: string, culture?: any, strict?: boolean): DateParser {

        culture = resolveCalendar(culture);
        const creationCulture = culture;

        let regex: string | RegExp = '';
        const regexParts: string[] = [];

        const processFormat = (format: string) => {
            const formatParts = format.match(DATE_PARSER_FORMAT_REGEX);

            let i: number, count: number, part: string, shouldStrict: boolean;

            // Remove all empty groups
            for (i = 0, count = formatParts.length; i < count; i++) {
                if (formatParts[i].length === 0 || formatParts[i] === '[]') {
                    formatParts.splice(i, 1);
                    i--;
                    count--;
                }
            }

            // Go over all parts in the format, and create the parser regex part by part
            for (i = 0, count = formatParts.length; i < count; i++) {
                part = formatParts[i];

                if (part[0] === '[' && part[part.length - 1] === ']') {
                    // optional part
                    regex += '(?:';
                    processFormat(part.substr(1, part.length - 2));
                    regex += ')?';
                }
                else if (hasOwnProperty.call(DATE_PARSER_MAP, part)) {
                    // An actually recognized part
                    shouldStrict = strict || // We are specifically instructed to use strict mode
                        (i > 0 && hasOwnProperty.call(DATE_PARSER_MAP, formatParts[i - 1])) || // Previous part is not some kind of a boundary
                        (i < count - 1 && hasOwnProperty.call(DATE_PARSER_MAP, formatParts[i + 1])); // Next part is not some kind of a boundary

                    let parserOption: any = DATE_PARSER_MAP[part](culture, shouldStrict);
                    let isRaw = false;
                    if (Array.isArray(parserOption)) {
                        isRaw = !!parserOption[1]; // Read the flag before replacing the array with its pattern
                        parserOption = parserOption[0];
                    }

                    regex += isRaw ? parserOption : ('(' + parserOption + ')');
                    regexParts.push(part);
                }
                else {
                    // A free text node

                    // Remove enclosing quotes if there are...
                    if (part[0] === "'") {
                        part = part.replace(/'([^'\\]*(?:\\.[^'\\]*)*)'/, '$1');
                    } else if (part[0] === '"') {
                        part = part.replace(/"([^"\\]*(?:\\.[^"\\]*)*)"/, '$1');
                    }

                    part = part.replace(/\\\\/g, '\\'); // Unescape
                    if (!strict && (part === '/' || part === '.' || part === '-')) {
                        regex += '[/\\.-]';
                    } else {
                        regex += regexEscape(part);
                    }
                }
            }
        };

        processFormat(format);

        regex = new RegExp('^' + regex + '$');

        // This is for calculating which side to go for 2 digit years
        const baseYear = Math.floor((new Date()).getFullYear() / 100) * 100;

        // Return a parser function
        return (date: string, culture?: any): Date => {
            culture = culture == null ? creationCulture : resolveCalendar(culture);
            date = date + '';
            const parts = date.match(regex as RegExp);
            if (!parts) return null;

            const now = new Date();
            let year: number | null = null, month: number | null = null, day: number | null = null,
                hours: number | null = null, hours12 = false, hoursTT: string, minutes: number | null = null,
                seconds: number | null = null, milliseconds: number | null = null,
                timezone: number | null = null;

            let part: string, tmp: number;

            // Group 0 is the whole match, so group `i` belongs to part `i - 1`
            for (let i = 1, len = parts.length; i < len; i++) {
                part = parts[i];
                if (part === undefined) continue;

                switch (regexParts[i - 1]) {
                    case 'yyyy':
                    case 'yy':
                        year = parseInt(part, 10);
                        if (year < 100) {
                            const nowYear = now.getFullYear();
                            year += baseYear;
                            if (year - nowYear > 50) {
                                year -= 100;
                            } else if (nowYear - year > 50) {
                                year += 100;
                            }
                        }
                        break;

                    case 'MMMM':
                        tmp = culture['months'].indexOf(part);
                        if (tmp > -1) month = tmp;
                        break;

                    case 'MMM':
                        tmp = culture['months_short'].indexOf(part);
                        if (tmp > -1) month = tmp;
                        break;

                    case 'MM':
                    case 'M':
                        month = parseInt(part, 10) - 1;
                        break;

                    case 'dddd':
                    case 'ddd':
                        // The weekday name only has to match (the regex checks it): it is not the day of the month,
                        // and it adds nothing the date does not already determine
                        break;

                    case 'dd':
                    case 'd':
                        day = parseInt(part, 10);
                        break;

                    case 'HH':
                    case 'H':
                        hours = parseInt(part, 10);
                        hours12 = false;
                        break;

                    case 'hh':
                    case 'h':
                        hours = parseInt(part, 10);
                        hours12 = true;
                        break;

                    case 'mm':
                    case 'm':
                        minutes = parseInt(part, 10);
                        break;

                    case 'ss':
                    case 's':
                        seconds = parseInt(part, 10);
                        break;

                    case 'l':
                        milliseconds = parseInt(part, 10);
                        break;

                    case 'L':
                        milliseconds = parseInt(part, 10);
                        if (milliseconds < 10) {
                            milliseconds *= 100;
                        } else {
                            milliseconds *= 10;
                        }
                        break;

                    case 'f':
                    case 'ff':
                    case 'fff':
                    case 'ffff':
                    case 'fffff':
                    case 'ffffff':
                    case 'fffffff':
                    case 'F':
                    case 'FF':
                    case 'FFF':
                    case 'FFFF':
                    case 'FFFFF':
                    case 'FFFFFF':
                    case 'FFFFFFF':
                    case '.F':
                    case '.FF':
                    case '.FFF':
                    case '.FFFF':
                    case '.FFFFF':
                    case '.FFFFFF':
                    case '.FFFFFFF':
                        if (part.length > 3) {
                            part = part.substr(0, 3) + '.' + part.substr(3);
                        } else if (part.length < 3) {
                            while (part.length < 3) {
                                part += '0';
                            }
                        }
                        milliseconds = parseFloat(part);
                        break;

                    case 'tt':
                    case 't':
                    case 'TT':
                    case 'T':
                        if (hours12) {
                            hoursTT = part.toLowerCase();
                        }
                        break;

                    case 'Z':
                    case 'UTC':
                    case 'o': {
                        if (part === 'Z') {
                            timezone = 0;
                            break;
                        }

                        const tz = part.match(/(Z)|(?:GMT|UTC)?([+-][0-9]{2}(?::?[0-9]{2}))(?:\([a-zA-Z ]+ (?:Standard|Daylight|Prevailing) Time\))?/);
                        if (tz[1] === 'Z') {
                            timezone = 0;
                        } else if (tz[2]) {
                            const z1 = tz[2].substr(1, 2);
                            let z2 = tz[2].substr(3);
                            if (z2[0] === ':')
                                z2 = z2.substr(1);

                            timezone = (parseInt(z1, 10) || 0) * 60 + (parseInt(z2, 10) || 0);
                            if (tz[2].charAt(0) === '-') {
                                timezone = -timezone;
                            }
                        }
                        break;
                    }

                    case 'K': {
                        const tz = part.match(/(Z)|([+-][0-9]{2}(?::[0-9]{2}))|/);
                        if (tz[1] === 'Z') {
                            timezone = 0;
                        } else if (tz[2]) {
                            const z1 = tz[2].substr(1, 2);
                            let z2 = tz[2].substr(3);
                            if (z2[0] === ':')
                                z2 = z2.substr(1);

                            timezone = (parseInt(z1, 10) || 0) * 60 + (parseInt(z2, 10) || 0);
                            if (tz[2].charAt(0) === '-') {
                                timezone = -timezone;
                            }
                        }
                        break;
                    }

                    case 'q':
                        // Nothing to do with a parse quarter
                        break;
                }
            }

            if (year === null) year = now.getFullYear();
            if (month === null) month = now.getMonth();
            if (day === null) day = 1;
            if (hours12) {
                if (hoursTT === (culture['am_lower'] || 'am').toLowerCase() ||
                    hoursTT === (culture['am_short_lower'] || 'a').toLowerCase()) {
                    if (hours === 12) hours = 0;
                } else if (hoursTT === (culture['pm_lower'] || 'pm').toLowerCase() ||
                    hoursTT === (culture['pm_short_lower'] || 'p').toLowerCase()) {
                    if (hours < 12) hours += 12;
                }
            }

            if (timezone !== null) {
                const parsedDate = new Date(0);
                parsedDate.setUTCFullYear(year, month, day);
                parsedDate.setUTCHours(hours || 0, minutes || 0, seconds || 0, milliseconds || 0);
                parsedDate.setUTCMinutes(parsedDate.getUTCMinutes() - timezone);
                return parsedDate;
            }

            return new Date(year, month, day, hours || 0, minutes || 0, seconds || 0, milliseconds || 0);
        };
    },

    /**
     * Try to detect, based on the browser's localization, which is the short date format appropriate.
     * So allegedly, a US user will have MM/dd/yyyy and GB will have d/MM/yyyy.
     * Currently browsers do not seem to behave and use the correct formats of the OS!
     * @public
     * @expose
     * @param fallback a fallback date for a case where the browser does not support this functionality.
     * @returns the detected format, the fallback, or dd/MM/yyyy as default.
     */
    detectShortDateFormat(fallback: string): string {
        if (!Date.prototype.toLocaleDateString) return fallback || 'dd/MM/yyyy';

        return new Date(2013, 1, 1).toLocaleDateString()
            .replace(/\b2013\b/, 'yyyy').replace(/\b13\b/, 'yy')
            .replace(/\b02\b/, 'MM').replace(/\b2\b/, 'M')
            .replace(/\b01\b/, 'dd').replace(/\b1\b/, 'd');
    },

    /**
     * Format a number for display using the correct decimal separator detected from the browser.
     * @public
     * @expose
     * @param value the value to format.
     * @param thousands should we add a thousands separator
     * @returns The formatted number as string.
     *                   If null or empty string is supplied, then an empty string is returned.
     *                   If anything other than a `Number` was supplied, it is only processed by calling `.toLocaleString()`.
     */
    displayNumber(value: number | null | undefined, thousands?: boolean): string {
        if (value === null || value === undefined) return '';

        if (typeof value === 'number') {
            value = value.toString() as any;
            return i18n.formatRawNumberStringForDisplay(value as any, thousands);
        }

        return (value as any).toLocaleString();
    },

    /**
     * Format a stringified number for display using the correct decimal separator detected from the browser.
     * @public
     * @expose
     * @param value the value to format.
     * @param thousands should we add a thousands separator
     * @returns The formatted number as string.
     */
    formatRawNumberStringForDisplay(value: string, thousands?: boolean): string {
        if (value === '') return '';

        const decimalSep = active!.options.decimal,
            thousandsSep = active!.options.thousands;

        if (decimalSep !== '.') {
            value = value.replace(/\./g, decimalSep);
        }
        if (thousands) {
            let decIndex = value.indexOf(decimalSep);
            if (decIndex === -1) {
                decIndex = value.length;
            }
            const sign = value.charAt(0) === '-' ? 1 : 0;
            if (decIndex - sign > 3) {
                let sepValue = '';
                const major = value.substr(sign, decIndex - sign);
                let fromIndex = 0, toIndex = major.length % 3;
                while (fromIndex < major.length) {
                    if (fromIndex > 0) {
                        sepValue += thousandsSep;
                    }
                    sepValue += major.substring(fromIndex, toIndex);
                    fromIndex = toIndex;
                    toIndex = fromIndex + 3;
                }
                value = (sign ? '-' : '') + sepValue + value.substr(decIndex);
            }
        }

        return value;
    },

    /**
     * Parses a number from user input using the correct decimal separator detected from the browser.
     *
     * By default it will behave like `parseFloat`, where thousands separators are not supported.
     * If `thousands` is `true`, then it will allow parsing with the separator.
     * @public
     * @expose
     * @param value the value to parse.
     * @param thousands Don't break when there are thousands separators in the value
     * @returns The parsed number.
     *                   If null or empty string is supplied, then null is returned.
     *                   If a number was supplied, it is returned as-is.
     */
    parseNumber(value: number | string | null, thousands?: boolean): number | null {
        if (value === '' || value == null) return null;

        if (typeof value !== 'number') {
            const decimalSep = active!.options.decimal,
                thousandsSep = active!.options.thousands;

            // The usual case: two different single-character separators
            if (typeof value === 'string' &&
                decimalSep.length === 1 && thousandsSep.length === 1 && decimalSep !== thousandsSep) {

                const thousandsIndex = value.indexOf(thousandsSep);
                if (thousandsIndex !== -1) {
                    // When not allowed, the number ends at the first thousands separator
                    value = thousands ?
                        value.split(thousandsSep).join('') :
                        value.slice(0, thousandsIndex);
                }

                return parseFloat(decimalSep === '.' ? value : value.split(decimalSep).join('.'));
            }

            return parseFloat(
                value.replace(active!.options.decimalOrThousandsRegex, function (g0: string, dec: string, tho: string) {
                    if (dec) return '.';
                    if (tho) return thousands ? '' : ',';
                    return g0;
                }),
            );
        }

        return value;
    },

    /**
     * Process a localized string.
     *
     * Pass 1:
     *      Look for localization value specified in the form of:
     *          {key.subkey}
     *          {key.subkey|filter|filter...}
     *
     *      Possible filters are:
     *          html
     *          htmll - multiline HTML. replaces \n with <br />
     *          json
     *          url
     *          lower
     *          upper
     *          upperfirst
     *          printf [print-specifier]
     *
     *      * `printf-specifier`s are C-style format specifiers. i.e. 2.5f
     *      * The i18n keys will receive the `data` passed to `processLocalizedString`
     *
     *      And for placeholders from the passed options, in the form of:
     *          {{count}}
     *          {{data.value|filter|filter...}}
     *
     *          etc.
     *
     * Pass 2:
     *      Look for i18n calls in the form of:
     *          t("key.path") t('key.path') t(key.path) or t("key.path", {"count": 5})
     *      Where the options part must be a valid JSON
     *      This stage is affected by previous stages (i.e placeholders can be JSON encoded for t(...) calls
     *
     * localization format is {key.path[|filter][|filter]}
     * Placeholder format is {{key.path[|filter][|filter]}}
     *
     * Printf specifiers are in this order:
     *
     *  "[+][ ][#][0][width][,][.precision]" and then one of [bcdieEfgouxXs]
     *
     * +            : Forces to precede the result with a plus or minus sign (+ or -) even for positive numbers.
     * (space)      : If no sign is going to be written, a blank space is inserted before the value.
     * #            : For o, x or X specifiers the value is prefixed with 0, 0x or 0X respectively for values different than zero.
     *                For e, E, f, g it forces the written output to contain a decimal point even if no more digits follow
     * 0            : Left-pads the number with zeroes (0) instead of spaces when padding is specified
     * (width)      : Minimum number of characters to be printed, left-padded with spaces or zeroes.
     *                If shorter than the number, then the number is not truncated.
     * ,            : For d, i, u, f, g specifiers, adds thousand grouping characters
     * (precision)  : For integer specifiers (d, i, u, o, x, X) - specifies the minimum number of digits to be written. Does not truncate, except for 0.
     *                For e, E, f specifiers: this is the number of digits to be printed after the decimal point
     *                For g specifier: This is the maximum number of significant digits to be printed.
     *                For s: this is the maximum number of characters to be printed
     *
     * @param value the value to process
     * @param data the data for post processing. Passed to {...} specifiers too.
     * @returns the processed value
     */
    processLocalizedString(value: any, data?: any): string {

        if (typeof value !== 'string') return value;

        // Pass 1: placeholders
        if (value.indexOf('{') !== -1)
            value = runTemplate(getCached(templates, value, compileTemplate, undefined), data);

        // Pass 2: `t(...)` calls, including those created by pass 1
        if (value.indexOf('t(') === -1)
            return value;

        // Groups: the key (JSON string or bare), and optional JSON options
        value = value.replace(/t\(("[^"]+?"|'[^']+?'|[^,)]+?)(?:,\s*({.*?}))?\)/g, function (match: string, keyText: string, options: any) {
            const callKey = getCached(callKeys, keyText, parseCallKey, undefined);
            if (!callKey.valid)
                return match;

            if (options) {
                try {
                    options = JSON.parse(options);
                } catch (ignored: unknown) {
                    options = null;
                }
            }

            return i18n.t(callKey.key, options);

        });

        return value;

    },

    /**
     * Set the default gender.
     * @param gender
     */
    setDefaultGender(gender: string) {
        defaultGender = gender || '';
    },

    /**
     * Retrieves the default gender.
     * @returns current default gender
     */
    getDefaultOptions(): string {
        return defaultGender;
    },
};

/** Localized physical file size payload. */
type LocalizedPhysicalFileSize = {
    size: number;
    name: string;
};

/**
 * This function returns a key suffix for plural form, for the specified count.
 */
type PluralFormFunction = (count: number) => string;

/**
 * Options for adding a language.
 * `plural` maps a numeric count to a plural key suffix.
 * `decimal` and `thousands` override numeric separators.
 * `filter` overrides value encoding/filter behavior.
 */
type AddLanguageOptions = {
    plural?: PluralFormFunction;
    decimal?: string;
    thousands?: string;
    filter?: (value: any, encoding: string, defaultEncoder: (value: any, encoding: string) => any) => any;
};

type LocOptions = {
    plural: PluralFormFunction;
    decimal: string;
    thousands: string;
    decimalOrThousandsRegex: RegExp;
    filter?: AddLanguageOptions['filter'];
};

type Loc = {
    code: string;
    data: Record<string, any>;
    options: LocOptions;
};

export default i18n;
export const t = i18n.t;

