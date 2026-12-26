const test = require('node:test');
const assert = require('node:assert/strict');
const { orderReference, countArticles, articlesLabel } = require('../.test-build/lib/orderDisplay');

test('le client et la cuisine lisent le même numéro et comptent des articles, pas des lignes', () => {
    assert.equal(orderReference('9a0bc123-0000-4000-8000-000000000001'), '#9A0BC');
    assert.equal(countArticles([{ qty: 2 }, { qty: 1 }]), 3);
    assert.equal(countArticles(null), 0);
    assert.equal(articlesLabel(1), '1 article');
    assert.equal(articlesLabel(3), '3 articles');
    for (const file of ['app/(client)/orders.tsx', 'app/(restaurant)/dashboard.tsx']) {
        assert.match(require('node:fs').readFileSync(file, 'utf8'), /orderReference\(order\.id\)/, file);
    }
});
