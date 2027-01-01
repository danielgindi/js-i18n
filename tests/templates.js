import { expect } from 'chai';
import i18n, { t } from '../src/i18n.ts';

describe('templates', () => {

    beforeEach(() => {
        i18n.reset();
        i18n.setDefaultGender('');
    });

    it('handles an unclosed bracket in linear time', () => {
        i18n.add('en', {});

        const text = 'Press { to open a block' + ' and keep typing'.repeat(1000);
        const start = Date.now();

        expect(i18n.processLocalizedString(text, {})).to.equal(text);
        expect(i18n.processLocalizedString('{key|' + text, {})).to.equal('{key|' + text);
        expect(Date.now() - start).to.be.below(1000);
    });

    it('uses the data of each call, not of the first one', () => {
        i18n.add('en', { hi: 'Hi {{user.name}}!' });

        expect(t('hi', { user: { name: 'Dana' } })).to.equal('Hi Dana!');
        expect(t('hi', { user: { name: 'Noam' } })).to.equal('Hi Noam!');
        expect(t('hi', {})).to.equal('Hi !');
    });

    it('follows language changes and extensions', () => {
        i18n.add('en', { name: 'English', text: 'In {name}' });
        i18n.add('he', { name: 'Hebrew', text: 'In {name}' });

        expect(t('text')).to.equal('In English');

        i18n.setActiveLanguage('he');
        expect(t('text')).to.equal('In Hebrew');

        i18n.extendLanguage('he', { name: 'Ivrit' });
        expect(t('text')).to.equal('In Ivrit');
    });

    it('applies the active language\'s custom filter', () => {
        i18n.add('en', { text: '{{v|upper}}' }, { filter: (value, name, encode) => '<' + encode(value, name) + '>' });
        i18n.add('fr', { text: '{{v|upper}}' });

        expect(t('text', { v: 'a' })).to.equal('<A>');

        i18n.setActiveLanguage('fr');
        expect(t('text', { v: 'a' })).to.equal('A');
    });

    it('keeps escaping and unbalanced brackets as they were', () => {
        i18n.add('en', { a: 'A' });

        const cases = {
            '\\{a}': '{a}',
            '\\\\{a}': '\\A',
            '{a\\}': '{a\\}',
            '{{a}': '{{a}',
            '{a}}': 'A}',
            '{{a}}': 'data',
            '{}': '{}',
        };

        for (const [text, expected] of Object.entries(cases))
            expect(i18n.processLocalizedString(text, { a: 'data' }), text).to.equal(expected);
    });

    it('processes `t(...)` calls that come from placeholders', () => {
        i18n.add('en', { a: 'A', text: 'x {{call}}' });
        expect(t('text', { call: 't("a")' })).to.equal('x A');
    });

    it('leaves text that only looks like a `t(...)` call', () => {
        i18n.add('en', { s: 'S', found: '{{n}} result(s) found, t(s) t("s")' });

        // Twice: the second time comes from the cache
        expect(t('found', { n: 5 })).to.equal('5 result(s) found, t(s) S');
        expect(t('found', { n: 6 })).to.equal('6 result(s) found, t(s) S');
    });

    it('escapes every special character in the html filters', () => {
        i18n.add('en', { text: '{{v|html}}', multiline: '{{v|htmll}}' });

        const v = '<a b="c">\'&amp;\'</a>\n\n';
        const escaped = '&lt;a b=&quot;c&quot;&gt;&#39;&amp;amp;&#39;&lt;/a&gt;';

        expect(t('text', { v: v })).to.equal(escaped + '\n\n');
        expect(t('multiline', { v: v })).to.equal(escaped + '<br /><br />');
        expect(t('text', { v: null })).to.equal('');
    });

    it('stays correct when more keys and templates are used than the caches hold', () => {
        const data = {};
        for (let i = 0; i < 12000; i++)
            data['k' + i] = 'v' + i + ' {{x}}';
        i18n.add('en', { group: data });

        for (let round = 0; round < 2; round++) {
            for (let i = 0; i < 12000; i++) {
                if (t('group.k' + i, { x: round }) !== 'v' + i + ' ' + round)
                    expect.fail('wrong value for key ' + i);
            }
        }
    });
});
