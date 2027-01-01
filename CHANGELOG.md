# Changelog

## 1.4.1 - 2027-01-01

### Changed
- Localized strings with placeholders or references are compiled once and cached by their text, instead of being scanned with a regex on every call. Repeated strings are about 5x to 6x faster, or about 2.5x when a `printf` filter or HTML escaping does real work. Output is unchanged.
- `t('dotted.key')` caches the split key. Repeated lookups are about 1.2x to 5x faster. Looking up a key for the first time costs about 0.3 microseconds more.
- The `html` and `htmll` filters escape in a single pass.
- Texts that contain something like `result(s)`, which looks like a `t(...)` call, are about 16x faster.
- `parseNumber` is about 3x to 7x faster with single-character separators, `printf` filters with a repeated specifier about 1.6x, and `parseDate` with a repeated format about 1.3x.

### Fixed
- A string with an unclosed `{` froze the page, in engines with regex lookbehind (all current ones): the time doubled with every character after it (over half a second for 26 characters, hours for 40). It now takes microseconds, and the output is the same.
- Creating a date parser with `tt`/`TT` took time and memory that doubled with every letter of the calendar's AM/PM names (0.4 ms for `vormittags`, over 3 seconds for 18 letters). It is now linear.
- Date parsers skipped the letter after one whose uppercase is two letters (such as `ß`) in AM/PM names.

## 1.4.0 - 2026-12-14

### Added
- `i18n.createDateFormatter(format, culture?)`: compiles a date format once into a reusable `DateFormatter` function.
  Same tokens, literals, `UTC:` prefix and trailing-`Z` rules as `formatDate`, and the same output.
  The calendar is resolved when the formatter is created. The same format and calendar object return the same function.
- `DateFormatter` and `DateParser` types exported from the package.

### Changed
- `i18n.formatDate(...)` compiles each format once and caches it, shared by all calendars, instead of scanning the format with a regex on every call. For repeated formats it is about 7x to 11x faster with `Date` input, 5x to 6x with timestamps, and 3x to 4.5x with date strings (which still go through date parsing). Output is unchanged, apart from the fixes below.
- Format caches keep recently used formats (about 1,000 to 2,000 per cache), so formats built from user input cannot grow them without bound.
- `parseDate` keeps its compiled parsers outside the calendar objects (no more `_compiledParsers` / `_compiledParsersE` properties on calendars), in the same bounded caches.
- `createDateParser(format, culture?, strict?)` accepts a language code, or nothing for the active language, like `formatDate`. The returned parser's `culture` argument now defaults to the calendar it was created with. With no `culture`, it needs a language to be added first, like `formatDate` and `parseDate` (before, a parser for a numeric-only format could be created without any language).

### Development
- The TypeScript sources are now linted (`typescript-eslint`, recommended rules, with the project's existing style rules). Before, ESLint skipped `.ts` files entirely.
- Development dependencies updated to their latest versions, except Babel (held at 7.x: `@rollup/plugin-babel` supports only Babel 7) and TypeScript (held at 6.0.x: `typescript-eslint` supports only TypeScript below 6.1). The built files are unchanged.
- Removed unused or deprecated development dependencies: `@babel/polyfill` (deprecated, pulled in `core-js@2`), `@babel/plugin-transform-runtime` and `@babel/runtime` (the build bundles Babel's helpers), `pinst`, and `esm` (with the `.mocharc.yml` that loaded it: Node 22.18+ runs the tests, including their TypeScript imports, natively).
- The published package no longer includes `eslint.config.mjs` and `tsconfig.json`, and `.npmignore` no longer lists files that do not exist. It still includes `src/`, which the published source maps point to.
- `overrides` gives mocha `glob@15`: mocha 12 still depends on the deprecated `glob@13`, and only uses APIs that glob 15 keeps. Remove the override once mocha updates its dependency.

### Fixed
- The `tt` token printed the AM text for PM hours whenever the calendar defined `am_lower`; it now prints `pm_lower`.
- `formatDate` and `parseDate` ignored a language code passed as `culture` (for example `'he'`) and always used the active language's calendar. The code's calendar is now used (with fallback from `he-IL` to `he`, and from `iw` to `he`); an unknown code, or a language without a calendar, still uses the active language's calendar. The same applies to `createDateFormatter` and `createDateParser`. One exception: a code that matches a built-in object property, such as `constructor` or `toString` (also after the fallback, as in `valueOf-XX`), now throws a `TypeError`, where 1.3.3 used the active language's calendar.
- Formatting read weekday names from `weekdays`/`weekdays_short` while parsing read `days`/`days_short`, so one calendar could not serve both. Each side now falls back to the other pair.
- Parsing a weekday name (`dddd`/`ddd`) after the day of the month overwrote the day with the weekday's index (`'05/03/2024 Tuesday'` with `'dd/MM/yyyy dddd'` gave 2 March). The weekday name is now only matched, never used as the day. A format with a weekday but no day of the month now gives the 1st. It used to give the weekday's index as the day: the 2nd for a Tuesday, and the last day of the previous month for a Sunday (`'Sunday 03/2024'` with `'dddd MM/yyyy'` gave 29 February).
- The regex escaping used by the date parser escaped digits and capital letters (a character range typo), so `Wednesday`/`Wed` never parsed, unknown names such as `Funday` matched `\Sunday`, and format literals with digits (`'Q1'`) never matched. `^` and `$` in literals were not escaped.
- `package.json` had a misspelled `"broswer"` field. It is replaced by `"unpkg"` and `"jsdelivr"`, which point CDNs at the UMD build without changing what bundlers resolve.
- `require('js-i18n')` failed in Node, because the package is `"type": "module"` and the CommonJS bundles had a `.js` extension. They are now `dist/i18n.cjs` and `dist/i18n.min.cjs` (`main` and `exports` point to them). Deep imports of the old `dist/i18n.cjs.js` / `dist/i18n.cjs.min.js` paths need updating.
