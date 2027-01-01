import { regexEscape } from './utils.ts';

/**
 * Generate a regex pattern that matches a text in any combination of lowercase and uppercase letters.
 * Its length is linear in the text: listing the combinations would double it with every letter.
 * @param text Source text
 * @returns Regex pattern, without capturing groups
 */
function anyCaseRegex(text: string): string {
    let regex = '';

    for (const ch of text.split('')) {
        const lower = ch.toLowerCase();
        const upper = lower.toUpperCase();

        if (lower === upper)
            regex += regexEscape(lower);
        else
            regex += '(?:' + lower + '|' + upper + ')'; // Not a [class]: one letter can become two (ss for \u00df)
    }

    return regex;
}

export { anyCaseRegex };
