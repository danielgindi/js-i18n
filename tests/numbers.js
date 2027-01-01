import { expect } from 'chai';
import i18n, { t } from '../src/i18n.ts';

describe('numbers', () => {

    beforeEach(() => {
        i18n.reset();
    });

    const separators = (decimal, thousands) => i18n.add('en', {}, { decimal: decimal, thousands: thousands });

    it('parses numbers with the usual separators', () => {
        separators('.', ',');
        expect(i18n.parseNumber('1234.5')).to.equal(1234.5);
        expect(i18n.parseNumber('-1,234,567.89', true)).to.equal(-1234567.89);
        expect(i18n.parseNumber('1,234.5')).to.equal(1);
        expect(i18n.parseNumber('1.2.3')).to.equal(1.2);
        expect(i18n.parseNumber(',5')).to.be.NaN;
        expect(i18n.parseNumber('')).to.equal(null);
        expect(i18n.parseNumber(7)).to.equal(7);
    });

    it('parses numbers with a decimal comma', () => {
        separators(',', '.');
        expect(i18n.parseNumber('1234,5')).to.equal(1234.5);
        expect(i18n.parseNumber('1.234.567,89', true)).to.equal(1234567.89);
        expect(i18n.parseNumber('1.234,5')).to.equal(1);
    });

    it('parses numbers with unusual separators', () => {
        separators('::', ',,');
        expect(i18n.parseNumber('1,,234::5', true)).to.equal(1234.5);
        expect(i18n.parseNumber('1,,234::5')).to.equal(1);

        separators('.', '.');
        expect(i18n.parseNumber('1.5', true)).to.equal(1.5);
    });

    it('applies the same printf specifier to different values and locales', () => {
        i18n.add('en', { n: '{{n|printf ,.2f}}' }, { decimal: '.', thousands: ',' });
        i18n.add('de', { n: '{{n|printf ,.2f}}' }, { decimal: ',', thousands: '.' });

        expect(t('n', { n: 1234.5 })).to.equal('1,234.50');
        expect(t('n', { n: -0.126 })).to.equal('-0.13');

        i18n.setActiveLanguage('de');
        expect(t('n', { n: 1234.5 })).to.equal('1.234,50');
    });
});
