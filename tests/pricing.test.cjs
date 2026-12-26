const test = require('node:test');
const assert = require('node:assert/strict');

const {
    SERVICE_FEE_XAF,
    computeOrderTotal,
    formatXaf,
} = require('../.test-build/lib/pricing');

// Intl 'fr-FR' sépare les milliers par des espaces insécables (U+202F/U+00A0)
// selon la version ICU — on normalise pour des assertions stables.
const normalize = (s) => s.replace(/[\u202F\u00A0]/g, ' ');

test('un panier vide ne paie AUCUN frais', () => {
    assert.equal(computeOrderTotal(0, 1500), 0);
    assert.equal(computeOrderTotal(-100, 1500), 0);
});

test('le total = sous-total + livraison + service', () => {
    assert.equal(computeOrderTotal(10_000, 1000), 11_000 + SERVICE_FEE_XAF);
    assert.equal(computeOrderTotal(1, 0), 1 + SERVICE_FEE_XAF);
});

test('formatXaf groupe les milliers et suffixe F', () => {
    assert.equal(normalize(formatXaf(12500)), '12 500 F');
    assert.equal(normalize(formatXaf(0)), '0 F');
    assert.equal(normalize(formatXaf(1_000_000)), '1 000 000 F');
});

test('formatXaf tolère null/undefined sans planter', () => {
    assert.equal(normalize(formatXaf(undefined)), '0 F');
    assert.equal(normalize(formatXaf(null)), '0 F');
});

test('l’app et le serveur appliquent les mêmes frais de service', () => {
    const sql = require('node:fs').readFileSync(require('node:path').join(__dirname, '../supabase/migrations/202612260003_delivery_by_distance.sql'), 'utf8');
    assert.equal(Number(/v_service_fee\s+int := (\d+)/.exec(sql)[1]), SERVICE_FEE_XAF);
});

test('chaque quartier proposé par l’app a une position et un prix côté serveur', () => {
    const { NDJAMENA_LOCALITIES } = require('../.test-build/lib/localities');
    const sql = require('node:fs').readFileSync(require('node:path').join(__dirname, '../supabase/migrations/202612260003_delivery_by_distance.sql'), 'utf8');
    for (const { name } of NDJAMENA_LOCALITIES) assert.ok(sql.includes(`('${name.replace("'", "''")}', `), name);
});
