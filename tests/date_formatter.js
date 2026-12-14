import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect } from 'chai';
import i18n from '../src/i18n.ts';
import { DATE_FORMAT_REGEX } from '../src/date_formats.ts';
import {
    calendar,
    legacyFormatDate,
    PARITY_FORMATS,
    checkFormat,
} from './helpers/format_date_parity.mjs';

const parityRunner = fileURLToPath(new URL('./helpers/format_date_parity.mjs', import.meta.url));

const PARITY_ZONES = [
    'UTC',
    'America/New_York',
    'Europe/Berlin',
    'Asia/Jerusalem',
    'Asia/Kathmandu',
    'Australia/Lord_Howe',
];

const enCalendar = { ...calendar };

const heCalendar = {
    months: ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'],
    months_short: ['ינו׳', 'פבר׳', 'מרץ', 'אפר׳', 'מאי', 'יוני', 'יולי', 'אוג׳', 'ספט׳', 'אוק׳', 'נוב׳', 'דצמ׳'],
    weekdays: ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'],
    weekdays_short: ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'],
};

const SAMPLE = new Date(2024, 2, 5, 21, 7, 9, 45);

describe('date formatter', () => {

    beforeEach(() => {
        i18n.reset();
        i18n.add('en', { calendar: enCalendar });
        i18n.add('he', { calendar: heCalendar });
        i18n.setActiveLanguage('en');
    });

    describe('parity with the 1.3.3 formatDate', () => {
        for (const format of PARITY_FORMATS) {
            it(`format ${JSON.stringify(format)}`, () => {
                const { mismatches, checked } = checkFormat(format);
                expect(checked).to.be.greaterThan(0);
                expect(mismatches).to.deep.equal([]);
            });
        }

        it('formats a null date as the current date', () => {
            const format = 'yyyy-MM-dd HH:mm';
            const formatter = i18n.createDateFormatter(format, calendar);

            // Bracket the calls with the clock, so a minute rollover in between cannot fail the test
            const before = legacyFormatDate(new Date(), format, calendar);
            const results = [
                legacyFormatDate(null, format, calendar),
                legacyFormatDate(undefined, format, calendar),
                i18n.formatDate(null, format, calendar),
                i18n.formatDate(undefined, format, calendar),
                formatter(null),
                formatter(undefined),
            ];
            const after = legacyFormatDate(new Date(), format, calendar);

            for (const result of results)
                expect([before, after]).to.include(result);
        });

        for (const zone of PARITY_ZONES) {
            it(`matches in timezone ${zone}`, function () {
                this.timeout(20000);

                const child = spawnSync(process.execPath, [parityRunner], {
                    cwd: fileURLToPath(new URL('..', import.meta.url)),
                    env: { ...process.env, TZ: zone },
                    encoding: 'utf8',
                });

                expect(child.error, child.stderr).to.equal(undefined);
                expect(child.status, child.stderr).to.equal(0);

                const { mismatches, checked } = JSON.parse(child.stdout);
                expect(checked).to.be.greaterThan(1000);
                expect(mismatches).to.deep.equal([]);
            });
        }
    });

    describe('invalid input', () => {
        const invalid = ['not a date', {}, NaN, new Date('nope'), true, []];

        for (const input of invalid) {
            it(`throws SyntaxError for ${Object.prototype.toString.call(input)} ${String(input)}`, () => {
                expect(() => i18n.formatDate(input, 'yyyy')).to.throw(SyntaxError, 'invalid date');
                expect(() => i18n.createDateFormatter('yyyy')(input)).to.throw(SyntaxError, 'invalid date');
            });
        }
    });

    describe('empty format', () => {
        it('defaults to yyyy-MM-dd', () => {
            const d = new Date(2024, 6, 4, 15, 0);

            for (const format of ['', null, undefined]) {
                expect(i18n.formatDate(d, format)).to.equal('2024-07-04');
                expect(i18n.createDateFormatter(format)(d)).to.equal('2024-07-04');
            }
        });
    });

    describe('culture argument', () => {
        it('uses the active language calendar by default', () => {
            expect(i18n.formatDate(SAMPLE, 'MMMM')).to.equal('March');
            expect(i18n.createDateFormatter('dddd')(SAMPLE)).to.equal('Tuesday');
        });

        it('accepts a language code', () => {
            expect(i18n.formatDate(SAMPLE, 'MMMM', 'he')).to.equal('מרץ');
            expect(i18n.formatDate(SAMPLE, 'dddd', 'he-IL')).to.equal('שלישי');
            expect(i18n.createDateFormatter('MMM', 'he')(SAMPLE)).to.equal('מרץ');
        });

        it('accepts a calendar object', () => {
            expect(i18n.formatDate(SAMPLE, 'MMMM', heCalendar)).to.equal('מרץ');
            expect(i18n.createDateFormatter('ddd', heCalendar)(SAMPLE)).to.equal('ג׳');
        });

        it('follows the active language in formatDate, while a created formatter keeps its calendar', () => {
            const english = i18n.createDateFormatter('MMMM');
            expect(i18n.formatDate(SAMPLE, 'MMMM')).to.equal('March');

            i18n.setActiveLanguage('he');

            expect(i18n.formatDate(SAMPLE, 'MMMM')).to.equal('מרץ');
            expect(i18n.createDateFormatter('MMMM')(SAMPLE)).to.equal('מרץ');
            expect(english(SAMPLE)).to.equal('March');
        });

        it('reads calendar names at call time', () => {
            const custom = { ...calendar, months: calendar.months.slice() };
            const formatter = i18n.createDateFormatter('MMMM', custom);
            expect(formatter(SAMPLE)).to.equal('March');

            custom.months[2] = 'Mars';
            expect(formatter(SAMPLE)).to.equal('Mars');
            expect(i18n.formatDate(SAMPLE, 'MMMM', custom)).to.equal('Mars');
        });
    });

    describe('cache', () => {
        it('returns the same formatter for the same format and calendar', () => {
            expect(i18n.createDateFormatter('dd/MM/yyyy')).to.equal(i18n.createDateFormatter('dd/MM/yyyy'));
            expect(i18n.createDateFormatter('dd/MM/yyyy', 'en')).to.equal(i18n.createDateFormatter('dd/MM/yyyy'));
            expect(i18n.createDateFormatter('', heCalendar)).to.equal(i18n.createDateFormatter(null, heCalendar));
        });

        it('returns different formatters for different calendars', () => {
            const en = i18n.createDateFormatter('dd/MM/yyyy', enCalendar);
            const he = i18n.createDateFormatter('dd/MM/yyyy', heCalendar);
            const copy = i18n.createDateFormatter('dd/MM/yyyy', { ...enCalendar });

            expect(en).to.not.equal(he);
            expect(en).to.not.equal(copy);
        });

        it('keeps recently used formatters and drops unused ones', () => {
            const own = { ...calendar };
            const used = i18n.createDateFormatter('yyyy \'used\'', own);
            const unused = i18n.createDateFormatter('yyyy \'unused\'', own);

            // A rotation of 1,500 formats, with `used` requested regularly
            for (let i = 0; i < 1500; i++) {
                i18n.createDateFormatter(`yyyy '#${i}'`, own);
                if (i % 100 === 0)
                    expect(i18n.createDateFormatter('yyyy \'used\'', own)).to.equal(used);
            }

            // Enough new formats to drop everything not requested since
            for (let i = 1500; i < 3500; i++)
                i18n.createDateFormatter(`yyyy '#${i}'`, own);

            expect(i18n.createDateFormatter('yyyy \'unused\'', own)).to.not.equal(unused);

            // A dropped formatter keeps working
            expect(unused(SAMPLE)).to.equal('2024 unused');
            expect(used(SAMPLE)).to.equal('2024 used');
        });

        // Counts the cache hits of one pass over a rotation of `size` formats, after a few warm-up passes
        const rotationHits = size => {
            const own = { ...calendar };
            const seen = new Map();
            let hits = 0;

            for (let pass = 0; pass < 4; pass++) {
                for (let i = 0; i < size; i++) {
                    const formatter = i18n.createDateFormatter(`HH '#${i}'`, own);
                    if (pass === 3 && seen.get(i) === formatter)
                        hits++;
                    seen.set(i, formatter);
                }
            }

            return hits;
        };

        it('keeps hitting the cache for a rotation of 1,001 formats', () => {
            expect(rotationHits(1001)).to.equal(1001);
        });

        it('degrades gradually for larger rotations', () => {
            // A plain bounded cache would get no hits at all here
            expect(rotationHits(1200)).to.be.at.least(900);
        });

        it('stays correct past the cache limits', () => {
            const own = { ...calendar };
            const formatters = [];

            for (let i = 0; i < 2500; i++) {
                const format = `yyyy-MM-dd '#${i}'`;
                expect(i18n.formatDate(SAMPLE, format, own)).to.equal(`2024-03-05 #${i}`);
                formatters.push(i18n.createDateFormatter(format, own));
            }

            formatters.forEach((formatter, i) => expect(formatter(SAMPLE)).to.equal(`2024-03-05 #${i}`));
            expect(i18n.formatDate(SAMPLE, 'MMMM d', own)).to.equal('March 5');
        });

        it('formats with a new calendar object on every call', () => {
            for (let i = 0; i < 50; i++)
                expect(i18n.formatDate(SAMPLE, 'dddd MMMM', { ...calendar })).to.equal('Tuesday March');
        });

        it('keeps calendar objects free of cache data', () => {
            const own = { ...calendar, days: calendar.weekdays };
            const keys = Object.keys(own);

            i18n.formatDate(SAMPLE, 'dd/MM/yyyy', own);
            i18n.createDateFormatter('dd/MM/yyyy', own);
            i18n.parseDate('05/03/2024', 'dd/MM/yyyy', own);
            i18n.parseDate('05/03/2024', 'dd/MM/yyyy', own, true);

            expect(Object.keys(own)).to.deep.equal(keys);
        });

        it('caches parsers without a calendar at all', () => {
            i18n.reset();
            i18n.add('xx', {});

            expect(i18n.parseDate('05/03/2024', 'dd/MM/yyyy').getMonth()).to.equal(2);
            expect(i18n.parseDate('06/04/2024', 'dd/MM/yyyy').getMonth()).to.equal(3);
            expect(i18n.formatDate(SAMPLE, 'dd/MM/yyyy')).to.equal('05/03/2024');
        });
    });

    describe('non-object cultures and calendars (as in 1.3.3)', () => {
        for (const culture of [true, 5]) {
            it(`formats with culture ${culture}`, () => {
                expect(i18n.formatDate(SAMPLE, 'yyyy-MM-dd', culture)).to.equal('2024-03-05');
                expect(i18n.createDateFormatter('HH:mm', culture)(SAMPLE)).to.equal('21:07');
            });
        }

        it('formats when the language calendar is a string', () => {
            i18n.reset();
            i18n.add('en', { calendar: 'gregorian' });

            expect(i18n.formatDate(SAMPLE, 'yyyy-MM-dd')).to.equal('2024-03-05');
            expect(i18n.createDateFormatter('yyyy')(SAMPLE)).to.equal('2024');
            expect(i18n.createDateFormatter('yyyy')).to.not.equal(undefined);
        });
    });

    describe('language codes', () => {
        it('matches the 1.3.3 output for that language calendar', () => {
            const dates = [SAMPLE, new Date(2024, 0, 1, 9, 0), new Date(2023, 11, 31, 23, 59, 59, 999)];

            for (const format of PARITY_FORMATS) {
                for (const date of dates)
                    expect(i18n.formatDate(date, format, 'he'), String(format)).to.equal(legacyFormatDate(date, format, heCalendar));
            }
        });

        it('falls back from a full code and from iw', () => {
            expect(i18n.formatDate(SAMPLE, 'MMMM', 'he_IL')).to.equal('מרץ');
            expect(i18n.formatDate(SAMPLE, 'MMMM', 'iw')).to.equal('מרץ');
        });

        it('uses the active language for an unknown code', () => {
            i18n.setActiveLanguage('he');

            // 'en' was added first: the unknown code must not pick it
            expect(i18n.formatDate(SAMPLE, 'MMMM', 'xx')).to.equal('מרץ');
            expect(i18n.createDateFormatter('MMMM', 'xx-YY')(SAMPLE)).to.equal('מרץ');
            expect(i18n.parseDate('5 מרץ 2024', 'd MMMM yyyy', 'xx').getMonth()).to.equal(2);
        });

        it('uses the active language for a language without a calendar', () => {
            i18n.add('fr', {});
            expect(i18n.formatDate(SAMPLE, 'MMMM', 'fr')).to.equal('March');
        });

        it('keeps getLanguage falling back to the first language', () => {
            i18n.setActiveLanguage('he');
            expect(i18n.getLanguage('xx', true).code).to.equal('en');
            expect(i18n.getLanguage('he-IL', true).code).to.equal('he');
            expect(i18n.getLanguage('iw', true).code).to.equal('he');
            expect(i18n.getLanguage('', true).code).to.equal('en');
            expect(i18n.getLanguage('he-IL')).to.equal(undefined);
        });
    });

    describe('parsing', () => {
        it('parseDate accepts a language code', () => {
            const parsed = i18n.parseDate('5 מרץ 2024', 'd MMMM yyyy', 'he');
            expect([parsed.getFullYear(), parsed.getMonth(), parsed.getDate()]).to.deep.equal([2024, 2, 5]);
        });

        it('createDateParser accepts a language code, or nothing for the active language', () => {
            const hebrew = i18n.createDateParser('d MMMM yyyy', 'he');
            expect(hebrew('5 מרץ 2024').getMonth()).to.equal(2);

            const active = i18n.createDateParser('d MMMM yyyy');
            expect(active('5 March 2024').getMonth()).to.equal(2);
        });

        it('a created parser uses its creation calendar unless one is passed', () => {
            const parser = i18n.createDateParser('MMMM', enCalendar);
            // Same names (the regex is built at creation), different order: the lookup uses the passed calendar
            const reversed = { ...enCalendar, months: enCalendar.months.slice().reverse() };

            expect(parser('April').getMonth()).to.equal(3);
            expect(parser('April', enCalendar).getMonth()).to.equal(3);
            expect(parser('April', reversed).getMonth()).to.equal(8);
        });
    });

    describe('parser regex escaping', () => {
        const ymd = date => date && [date.getFullYear(), date.getMonth(), date.getDate()];

        it('parses names that start with regex escape letters (Wednesday, Saturday, December)', () => {
            const wide = { ...calendar, months: calendar.months.map((m, i) => i === 2 ? 'December' : m) };

            expect(ymd(i18n.parseDate('Wednesday 06/03/2024', 'dddd dd/MM/yyyy', calendar))).to.deep.equal([2024, 2, 6]);
            expect(ymd(i18n.parseDate('Wed 06/03/2024', 'ddd dd/MM/yyyy', calendar))).to.deep.equal([2024, 2, 6]);
            expect(ymd(i18n.parseDate('Saturday 09/03/2024', 'dddd dd/MM/yyyy', calendar))).to.deep.equal([2024, 2, 9]);
            expect(ymd(i18n.parseDate('5 December 2024', 'd MMMM yyyy', wide))).to.deep.equal([2024, 2, 5]);
            expect(i18n.parseDate('5 Xecember 2024', 'd MMMM yyyy', wide)).to.equal(null);
        });

        it('parses literals with digits and regex characters', () => {
            expect(ymd(i18n.parseDate('Q1 05/03/2024', '\'Q1\' dd/MM/yyyy', calendar))).to.deep.equal([2024, 2, 5]);
            expect(ymd(i18n.parseDate('2024 W10 05/03', 'yyyy \'W10\' dd/MM', calendar))).to.deep.equal([2024, 2, 5]);
            expect(ymd(i18n.parseDate('05^03$2024', 'dd\'^\'MM\'$\'yyyy', calendar, true))).to.deep.equal([2024, 2, 5]);
            expect(ymd(i18n.parseDate('05.03.2024', 'dd\'.\'MM\'.\'yyyy', calendar, true))).to.deep.equal([2024, 2, 5]);
            expect(i18n.parseDate('05x03x2024', 'dd\'.\'MM\'.\'yyyy', calendar, true)).to.equal(null);
        });

        it('keeps number separators working', () => {
            i18n.add('de', {}, { decimal: ',', thousands: '.' });
            i18n.setActiveLanguage('de');
            expect(i18n.parseNumber('1.234,5', true)).to.equal(1234.5);

            i18n.setActiveLanguage('en');
            i18n.add('en', { calendar: enCalendar }, { decimal: '.', thousands: ',' });
            expect(i18n.parseNumber('1,234.5', true)).to.equal(1234.5);
        });
    });

    describe('weekday keys', () => {
        it('formats with a calendar that only has days / days_short', () => {
            const legacyKeys = { ...calendar, days: calendar.weekdays, days_short: calendar.weekdays_short };
            delete legacyKeys.weekdays;
            delete legacyKeys.weekdays_short;

            expect(i18n.formatDate(SAMPLE, 'dddd ddd', legacyKeys)).to.equal('Tuesday Tue');
        });

        it('parses with a calendar that only has weekdays / weekdays_short', () => {
            expect(i18n.parseDate('Tuesday 05/03/2024', 'dddd dd/MM/yyyy', calendar).getMonth()).to.equal(2);
            expect(i18n.parseDate('Tue 05/03/2024', 'ddd dd/MM/yyyy', calendar).getMonth()).to.equal(2);
        });

        for (const [text, format] of [
            ['05/03/2024 Tuesday', 'dd/MM/yyyy dddd'],
            ['05/03/2024 Tue', 'dd/MM/yyyy ddd'],
            ['Tuesday 05/03/2024', 'dddd dd/MM/yyyy'],
            ['Tue, 05 March 2024', 'ddd, dd MMMM yyyy'],
        ]) {
            it(`does not take the weekday as the day of the month: ${format}`, () => {
                const parsed = i18n.parseDate(text, format, calendar);
                expect([parsed.getFullYear(), parsed.getMonth(), parsed.getDate()]).to.deep.equal([2024, 2, 5]);
            });
        }

        it('defaults to the 1st when only a weekday is given', () => {
            expect(i18n.parseDate('Tuesday 03/2024', 'dddd MM/yyyy', calendar).getDate()).to.equal(1);
        });

        it('still requires a known weekday name', () => {
            expect(i18n.parseDate('Funday 05/03/2024', 'dddd dd/MM/yyyy', calendar)).to.equal(null);
            expect(i18n.parseDate('Funday 05/03/2024', 'dddd dd/MM/yyyy', calendar, true)).to.equal(null);
        });

        it('prefers weekdays for formatting and days for parsing when both exist', () => {
            const both = { ...calendar, days: calendar.weekdays.map(d => d.toUpperCase()) };

            expect(i18n.formatDate(SAMPLE, 'dddd', both)).to.equal('Tuesday');
            expect(i18n.parseDate('TUESDAY 05/03/2024', 'dddd dd/MM/yyyy', both).getMonth()).to.equal(2);
        });
    });

    describe('am/pm', () => {
        const morning = new Date(2024, 0, 1, 9, 0);
        const evening = new Date(2024, 0, 1, 21, 0);

        it('prints am_lower / pm_lower for tt', () => {
            const custom = { ...calendar, am_lower: 'a.m.', pm_lower: 'p.m.' };
            expect(i18n.formatDate(morning, 'h tt', custom)).to.equal('9 a.m.');
            expect(i18n.formatDate(evening, 'h tt', custom)).to.equal('9 p.m.');
            expect(i18n.createDateFormatter('tt', custom)(evening)).to.equal('p.m.');
        });

        it('defaults tt to am / pm', () => {
            expect(i18n.formatDate(morning, 'tt', {})).to.equal('am');
            expect(i18n.formatDate(evening, 'tt', {})).to.equal('pm');
        });

        it('keeps t, T and TT unchanged', () => {
            expect(i18n.formatDate(evening, 't T TT', {})).to.equal('p P PM');
            expect(i18n.formatDate(morning, 't T TT', {})).to.equal('a A AM');
        });
    });

    describe('regex state', () => {
        afterEach(() => {
            DATE_FORMAT_REGEX.lastIndex = 0;
        });

        it('formats correctly when formatters are interleaved', () => {
            const a = i18n.createDateFormatter('yyyy-MM-dd \'at\' HH:mm');
            const b = i18n.createDateFormatter('[day] d [of] MMMM');

            for (let i = 0; i < 5; i++) {
                expect(a(SAMPLE)).to.equal('2024-03-05 at 21:07');
                expect(b(SAMPLE)).to.equal('day 5 of March');
            }
        });

        it('does not disturb an exec loop running on DATE_FORMAT_REGEX', () => {
            const tokens = [];
            let match;
            let i = 0;

            DATE_FORMAT_REGEX.lastIndex = 0;

            while ((match = DATE_FORMAT_REGEX.exec('yyyy-MM-dd HH')) !== null) {
                tokens.push(match[0]);

                // Compile new formats (a fresh one each time) and format inside the loop
                expect(i18n.formatDate(SAMPLE, `dd/MM '${i}'`)).to.equal(`05/03 ${i}`);
                expect(i18n.createDateFormatter(`HH:mm '${i}'`)(SAMPLE)).to.equal(`21:07 ${i}`);
                i++;
            }

            expect(tokens).to.deep.equal(['yyyy', 'MM', 'dd', 'HH']);
        });
    });
});
