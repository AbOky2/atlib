const test = require('node:test');
const assert = require('node:assert/strict');

const { reconcileOrderRow } = require('../.test-build/lib/reconcile');

const T0 = '2026-07-08T12:00:00Z';
const T1 = '2026-07-08T12:05:00Z';

test('une mise à jour plus récente est appliquée', () => {
    const cached = [{ id: 'o1', status: 'PENDING', updated_at: T0 }];
    const result = reconcileOrderRow(cached, { id: 'o1', status: 'ACCEPTED', updated_at: T1 });
    assert.equal(result[0].status, 'ACCEPTED');
});

test("un poll périmé ne peut PAS écraser un statut plus récent (la course de l'audit)", () => {
    // Le realtime a déjà poussé ACCEPTED@T1 ; un poll parti avant revient avec PENDING@T0.
    const cached = [{ id: 'o1', status: 'ACCEPTED', updated_at: T1 }];
    const result = reconcileOrderRow(cached, { id: 'o1', status: 'PENDING', updated_at: T0 });
    assert.equal(result[0].status, 'ACCEPTED', 'le statut ne revient jamais en arrière');
});

test('une ligne sans updated_at (payload minimal) est traitée comme fraîche', () => {
    const cached = [{ id: 'o1', status: 'PENDING', updated_at: T0 }];
    const result = reconcileOrderRow(cached, { id: 'o1', status: 'PREPARING' });
    assert.equal(result[0].status, 'PREPARING');
});

test('les autres commandes de la liste ne sont pas touchées', () => {
    const cached = [
        { id: 'o1', status: 'PENDING', updated_at: T0 },
        { id: 'o2', status: 'DELIVERED', updated_at: T0 },
    ];
    const result = reconcileOrderRow(cached, { id: 'o1', status: 'ACCEPTED', updated_at: T1 });
    assert.equal(result[1].status, 'DELIVERED');
    assert.equal(result[1], cached[1], 'référence inchangée pour les lignes non concernées');
});

test('un cache non initialisé est renvoyé tel quel', () => {
    assert.equal(reconcileOrderRow(undefined, { id: 'o1', updated_at: T1 }), undefined);
});

const { QueryClient } = require('@tanstack/react-query');
const { reconcileOrderList } = require('../.test-build/lib/reconcile');
test('React Query protège un statut Realtime pendant une réponse réseau en vol', async () => {
    const client = new QueryClient();
    const queryKey = ['orders', 'customer'];
    client.setQueryData(queryKey, [{ id: 'o1', status: 'PENDING', updated_at: T0 }]);
    let resolve;
    const pending = client.fetchQuery({ queryKey, queryFn: () => new Promise(r => { resolve = r; }), structuralSharing: reconcileOrderList });
    client.setQueryData(queryKey, [{ id: 'o1', status: 'ACCEPTED', updated_at: T1 }]);
    resolve([{ id: 'o1', status: 'PENDING', updated_at: T0 }]);
    await pending;
    assert.equal(client.getQueryData(queryKey)[0].status, 'ACCEPTED');
    client.clear();
});
test('une liste retardée conserve les insertions reçues entretemps', () => {
    const newOrder = { id: 'new', status: 'PENDING', updated_at: T1 };
    assert.deepEqual(reconcileOrderList([newOrder], []), [newOrder]);
});

const { insertOrderRow } = require('../.test-build/lib/reconcile');
test('une commande confirmée est visible aussitôt, même si la relecture échoue ou arrive en retard', () => {
    const placed = { id: 'new', status: 'PENDING', updated_at: T0 };
    assert.deepEqual(insertOrderRow(undefined, placed), [placed], 'cache jamais chargé');
    const older = { id: 'old', status: 'DELIVERED', updated_at: T0 };
    const list = insertOrderRow([older], placed);
    assert.deepEqual(list.map(o => o.id), ['new', 'old']);
    assert.deepEqual(reconcileOrderList(list, [older]).map(o => o.id).sort(), ['new', 'old'], 'une lecture partie avant ne la retire pas');
    const accepted = { id: 'new', status: 'ACCEPTED', updated_at: T1 };
    assert.deepEqual(insertOrderRow([accepted], placed), [accepted], 'jamais de doublon ni de retour en arrière');
});
