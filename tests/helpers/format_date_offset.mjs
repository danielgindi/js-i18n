import { readFileSync } from 'node:fs';
import i18n from '../../src/i18n.ts';

const dates = JSON.parse(readFileSync(0, 'utf8')).map(input => new Date(input));
const formatAll = format => dates.map(date => i18n.formatDate(date, format, {}));
const roundTrip = format => formatAll(format).map(text => i18n.parseDate(text, format, {})?.toISOString() ?? null);

// The formats with `Z` end with a literal, because a trailing `Z` switches to UTC
process.stdout.write(JSON.stringify({
    local: formatAll("HH:mm o Z'.'"),
    utc: formatAll("UTC:HH:mm o Z'.'"),
    parsedO: roundTrip("yyyy-MM-dd'T'HH:mm:sso"),
    parsedZ: roundTrip("yyyy-MM-dd'T'HH:mm:ssZ'.'"),
}));
