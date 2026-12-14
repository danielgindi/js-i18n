/* eslint-disable no-console */

// Micro-benchmark for date formatting. Not part of the build or the test suite.
// Usage: node scripts/bench_format_date.js

import i18n from '../src/i18n.ts';

const calendar = {
    months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
    months_short: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
    weekdays: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    weekdays_short: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
};

i18n.add('en', { calendar });

const COUNT = 100000;
const ROUNDS = 5;

const dates = Array.from({ length: COUNT }, (_, i) => new Date(2026, 0, 1 + (i % 365), i % 24, i % 60));

const patterns = [
    'dd/MM/yyyy HH:mm',
    'dddd, MMMM d yyyy \'at\' h:mm TT',
    'UTC:yyyy-MM-dd\'T\'HH:mm:ss.fffZ',
];

// Runs `fn` over all dates ROUNDS times and returns the best time in ms
const measure = fn => {
    let best = Infinity;
    let sink = 0;

    for (let round = 0; round < ROUNDS; round++) {
        const start = process.hrtime.bigint();
        for (const d of dates)
            sink += fn(d).length;
        const ms = Number(process.hrtime.bigint() - start) / 1e6;
        if (ms < best)
            best = ms;
    }

    if (sink === 0)
        console.log('unexpected empty output');

    return best;
};

const row = (label, ms) => console.log(`  ${label.padEnd(38)} ${ms.toFixed(1).padStart(8)} ms`);

console.log(`node ${process.version}, ${COUNT.toLocaleString('en')} dates, best of ${ROUNDS} rounds`);

for (const pattern of patterns) {
    console.log(`\n${pattern}`);

    row('formatDate (active language)', measure(d => i18n.formatDate(d, pattern)));
    row('formatDate (language code)', measure(d => i18n.formatDate(d, pattern, 'en-US')));
    row('formatDate (calendar object)', measure(d => i18n.formatDate(d, pattern, calendar)));
    row('formatDate (new calendar per call)', measure(d => i18n.formatDate(d, pattern, { ...calendar })));

    if (typeof i18n.createDateFormatter === 'function') {
        const format = i18n.createDateFormatter(pattern);
        row('createDateFormatter', measure(d => format(d)));
    }
}

// Formats that miss the cache: unique per call, and a rotation larger than one cache generation
let unique = 0;
console.log('\nCache misses');
row('formatDate (unique format per call)', measure(d => i18n.formatDate(d, `dd/MM/yyyy '${unique++}'`, calendar)));

let rotation = 0;
row('formatDate (1,500 formats rotating)', measure(d => i18n.formatDate(d, `HH:mm '${rotation++ % 1500}'`, calendar)));
