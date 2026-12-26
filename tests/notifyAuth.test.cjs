// notify-order : qui peut déclencher une notification. Aucune clé réelle ici.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const ts = require(path.join(root, 'node_modules/typescript'));
const source = fs.readFileSync(path.join(root, 'supabase/functions/notify-order/auth.ts'), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const sandbox = { exports: {}, atob };
vm.runInNewContext(js, sandbox);
const { isServiceRoleCaller } = sandbox.exports;

const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = (claims) => `${part({ alg: 'HS256', typ: 'JWT' })}.${part(claims)}.signature-fictive`;
const env = { serviceKey: 'sb_secret_fictive', supabaseUrl: 'https://projetfictif.supabase.co' };
const now = 1_800_000_000;
const bearer = (token) => `Bearer ${token}`;

test('la base est acceptée avec son JWT service_role, même s’il diffère de la clé de la fonction', () => {
    const fromDatabase = jwt({ iss: 'supabase', ref: 'projetfictif', role: 'service_role', iat: now - 1000, exp: now + 1000 });
    assert.equal(isServiceRoleCaller(bearer(fromDatabase), env, now), true);
    // Sans exp ni ref : accepté, la passerelle a déjà vérifié la signature.
    assert.equal(isServiceRoleCaller(bearer(jwt({ role: 'service_role' })), env, now), true);
});

test('la clé exacte de la fonction reste acceptée', () => {
    assert.equal(isServiceRoleCaller(bearer('sb_secret_fictive'), env, now), true);
});

test('un client, un visiteur ou un autre projet ne déclenchent rien', () => {
    assert.equal(isServiceRoleCaller(bearer(jwt({ ref: 'projetfictif', role: 'anon' })), env, now), false);
    assert.equal(isServiceRoleCaller(bearer(jwt({ ref: 'projetfictif', role: 'authenticated', sub: 'client' })), env, now), false);
    assert.equal(isServiceRoleCaller(bearer(jwt({ ref: 'autreprojet', role: 'service_role' })), env, now), false);
    assert.equal(isServiceRoleCaller(bearer(jwt({ ref: 'projetfictif', role: 'service_role', exp: now - 1 })), env, now), false);
});

test('un en-tête absent ou mal formé est refusé', () => {
    for (const header of [null, '', 'sb_secret_fictive', 'Bearer ', 'Basic abc', 'Bearer a.b', 'Bearer a.%%%.c', `Bearer ${part('texte')}.${part('texte')}.x`]) {
        assert.equal(isServiceRoleCaller(header, env, now), false, String(header));
    }
    assert.equal(isServiceRoleCaller(bearer('autre-cle'), { supabaseUrl: env.supabaseUrl }, now), false);
});
