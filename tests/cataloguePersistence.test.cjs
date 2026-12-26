const test = require('node:test');
const assert = require('node:assert/strict');
const { QueryClient } = require('@tanstack/react-query');
const { persistCatalogue } = require('../.test-build/lib/cataloguePersistence');

const KEY = 'catalogue-cache-v1';
const memory = () => {
    const map = new Map();
    return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: (k) => map.delete(k) };
};
const client = () => new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
const later = (ms) => new Promise((r) => setTimeout(r, ms));

test('le catalogue survit à un redémarrage, avec son âge, et jamais les commandes', async () => {
    const storage = memory();
    const first = client();
    const stop = persistCatalogue(first, storage);
    await first.fetchQuery({ queryKey: ['restaurants'], queryFn: async () => [{ id: 'r1' }] });
    await first.fetchQuery({ queryKey: ['orders', 'client'], queryFn: async () => [{ id: 'privée', customer_phone: '+23566000000' }] });
    await later(1100);
    stop();
    assert.ok(!storage.map.get(KEY).includes('+23566000000'), 'aucune donnée personnelle sur le disque');

    const second = client();
    persistCatalogue(second, storage)();
    assert.deepEqual(second.getQueryData(['restaurants']), [{ id: 'r1' }]);
    assert.equal(second.getQueryData(['orders', 'client']), undefined);
    assert.equal(second.getQueryState(['restaurants']).dataUpdatedAt, first.getQueryState(['restaurants']).dataUpdatedAt, 'une donnée restaurée ne doit pas paraître fraîche');
    first.clear(); second.clear();
});

test('un cache trop vieux ou illisible est jeté sans bloquer le démarrage', () => {
    for (const raw of ['{pas du json', JSON.stringify({ savedAt: Date.now() - 25 * 3600e3, state: { queries: [], mutations: [] } }), 'null']) {
        const storage = memory();
        storage.setItem(KEY, raw);
        const c = client();
        assert.doesNotThrow(() => persistCatalogue(c, storage)());
        assert.equal(storage.getItem(KEY), null);
    }
});
