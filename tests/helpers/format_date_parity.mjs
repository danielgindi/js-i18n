// Parity matrix for date formatting: the compiled formatter (`formatDate` and `createDateFormatter`)
// must produce exactly what the regex-replace implementation of js-i18n 1.3.3 produced.
// Imported by tests/date_formatter.js, and also run as a script (with TZ set) to cover several timezones.

import { fileURLToPath } from 'node:url';
import i18n from '../../src/i18n.ts';
import {
    DATE_FORMAT_REGEX,
    DATE_FLAG_MAP,
    DATE_FLAG_SUBMAP_LOCAL,
    DATE_FLAG_SUBMAP_UTC,
} from '../../src/date_formats.ts';

export const calendar = {
    months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
    months_short: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
    weekdays: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    weekdays_short: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    am_short_lower: 'a',
    pm_short_lower: 'p',
    am_short_upper: 'A',
    pm_short_upper: 'P',
    am_upper: 'AM',
    pm_upper: 'PM',
};

/**
 * The body of `formatDate` from js-i18n 1.3.3, kept as the reference implementation.
 * Only the culture-code branch is left out: the matrix always passes a calendar object.
 */
export function legacyFormatDate(date, format, culture) {
    culture = culture || i18n.t('calendar') || {};

    if (date == null) {
        date = new Date();
    } else if (typeof date === 'string') {
        date = i18n.parseDate(date, null, culture);
    } else if (date instanceof Date) {
        // as is
    } else if (typeof date === 'number') {
        date = new Date(date);
    } else {
        date = NaN;
    }

    if (isNaN(date)) throw new SyntaxError("invalid date");

    let utc = false;

    if (!format) {
        format = 'yyyy-MM-dd';
    }

    if (format.substr(0, 4) === 'UTC:') {
        utc = true;
        format = format.slice(4);
    }

    if (format.charAt(format.length - 1) === 'Z') {
        utc = true;
    }

    const f = utc ? DATE_FLAG_SUBMAP_UTC : DATE_FLAG_SUBMAP_LOCAL;

    return format.replace(
        DATE_FORMAT_REGEX,
        token => ((token in DATE_FLAG_MAP)
            ? (DATE_FLAG_MAP[token])(date, f, culture)
            : token.slice(1, token.length - 1)),
    );
}

// Every token alone, except `tt`, whose PM output was fixed on purpose
const SINGLE_TOKENS = Object.keys(DATE_FLAG_MAP).filter(token => token !== 'tt');

export const PARITY_FORMATS = [
    ...SINGLE_TOKENS,

    // Combined tokens
    'yyyy-MM-dd',
    'dd/MM/yyyy HH:mm',
    'dddd, MMMM dS yyyy h:mm:ss TT',
    'ddd MMM d yy, hh:mm t T',
    'H:m:s.l L',
    'f ff fff ffff fffff ffffff fffffff',
    'F FF FFF FFFF FFFFF FFFFFF FFFFFFF',
    'ss.FFF',
    'o UTC Z',
    'q yyyy',
    'yyyyMMddHHmmssfff',
    'hhh ddddd MMMMM yyy fffffffff FFFFFFFFF',
    'yyyy年MM月dd日',

    // Literals
    '\'quoted\'',
    '"double"',
    '[bracketed]',
    '[ ]',
    '[]',
    '\'\' yyyy',
    '\'it\\\'s\' yyyy',
    '"say \\"hi\\"" HH',
    '[a \\] b] HH',
    '\'only a literal\'',
    '---/// ,,,',
    'yyyy \'end\'',
    'HH:mm \'h\'',
    'yyyy-MM-dd[ ]HH:mm',
    'yyyy-MM-dd\'T\'HH:mm:ss',
    '\'unterminated yyyy',

    // UTC prefix, trailing Z, both
    'UTC:yyyy-MM-dd HH:mm:ss',
    'UTC:dddd h TT o UTC Z',
    'UTC:HH:mm Z',
    'UTC:',
    'Z',
    'yyyy-MM-dd\'T\'HH:mm:ssZ',
    'yyyy-MM-dd\'T\'HH:mm:ss.fffZ',
    'HH:mm \'Z\'',

    // Empty formats default to ISO
    '',
    null,
    undefined,
];

/** Dates built in local time, so the same list exercises each timezone's DST changes. */
export function buildParityDates() {
    const early = (year) => {
        const d = new Date(2000, 5, 15, 13, 4, 5, 6);
        d.setFullYear(year);
        return d;
    };

    return [
        new Date(2024, 0, 1, 0, 0, 0, 0),           // start of year, midnight
        new Date(2024, 11, 31, 23, 59, 59, 999),    // end of year, 23:59:59.999
        new Date(2024, 1, 29, 12, 0, 0, 0),         // leap day, noon
        new Date(2023, 5, 15, 9, 5, 7, 45),         // morning, 2-digit ms
        new Date(2023, 5, 15, 21, 30, 0, 120),      // evening, 3-digit ms
        new Date(2023, 5, 2, 12, 0, 0, 5),
        new Date(2023, 5, 3, 0, 30, 0, 0),
        new Date(2023, 5, 11, 11, 59, 59, 990),
        new Date(2023, 5, 12, 12, 0, 0, 1),
        new Date(2023, 5, 13, 23, 0, 0, 0),
        new Date(2023, 5, 21, 1, 0, 0, 0),
        new Date(2023, 5, 22, 2, 0, 0, 0),
        new Date(2023, 6, 23, 3, 0, 0, 0),
        new Date(2023, 6, 31, 4, 0, 0, 0),
        new Date(2023, 9, 1, 5, 0, 0, 0),
        early(202),                                 // year < 1000: 4-digit padding
        early(5),
        early(1000),
        // DST changes (US, EU, Israel, Australia, Lord Howe); each is ordinary in the other zones
        new Date(2024, 2, 10, 1, 30), new Date(2024, 2, 10, 3, 30),
        new Date(2024, 10, 3, 1, 30), new Date(2024, 10, 3, 2, 30),
        new Date(2024, 2, 31, 2, 30), new Date(2024, 9, 27, 2, 30),
        new Date(2024, 2, 29, 2, 30), new Date(2024, 9, 27, 1, 30),
        new Date(2024, 9, 6, 2, 30), new Date(2024, 3, 7, 2, 30),
        new Date(2024, 3, 7, 1, 45),
        // Absolute instants
        new Date(0),
        new Date(Date.UTC(1969, 6, 20, 20, 17, 40, 0)),
    ];
}

/** The same instant as a Date, a timestamp and an ISO string. */
function inputsFor(date) {
    return [
        ['Date', date],
        ['number', date.getTime()],
        ['ISO string', date.toISOString()],
    ];
}

const capture = fn => {
    try {
        return fn();
    } catch (err) {
        return `throws ${err.name}: ${err.message}`;
    }
};

/** Returns every (input, format) pair where the three implementations disagree, and how many were checked. */
export function checkFormat(format, dates = buildParityDates()) {
    const mismatches = [];
    const formatter = i18n.createDateFormatter(format, calendar);
    let checked = 0;

    for (const date of dates) {
        for (const [kind, input] of inputsFor(date)) {
            const legacy = capture(() => legacyFormatDate(input, format, calendar));
            const viaFormatDate = capture(() => i18n.formatDate(input, format, calendar));
            const viaFormatter = capture(() => formatter(input));
            checked++;

            if (viaFormatDate !== legacy || viaFormatter !== legacy)
                mismatches.push({ format, kind, input: String(input), legacy, viaFormatDate, viaFormatter });
        }
    }

    return { mismatches, checked };
}

export function checkAllFormats() {
    const dates = buildParityDates();
    const mismatches = [];
    let checked = 0;

    for (const format of PARITY_FORMATS) {
        const result = checkFormat(format, dates);
        mismatches.push(...result.mismatches);
        checked += result.checked;
    }

    return { mismatches, checked };
}

// Script mode: print the parity result for the TZ this process runs in
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    process.stdout.write(JSON.stringify(checkAllFormats()));
}
