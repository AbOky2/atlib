/**
 * Qui peut appeler notify-order : la base (déclencheur et job planifié), avec le
 * rôle service_role.
 *
 * La passerelle Supabase vérifie la signature du jeton avant d'appeler la
 * fonction (déployée SANS --no-verify-jwt) : il ne reste ici qu'à lire son rôle.
 * Comparer la clé brute ne suffit plus. Depuis le passage du projet aux
 * nouvelles clés d'API, SUPABASE_SERVICE_ROLE_KEY ne vaut plus le JWT historique
 * que la base envoie : chaque notification était refusée (401), puis renvoyée
 * chaque minute par le job de reprise.
 *
 * Sans Deno ni réseau, pour être testée sous Node (tests/notifyAuth.test.cjs).
 */
export function isServiceRoleCaller(
    authorization: string | null,
    env: { serviceKey?: string; supabaseUrl?: string },
    nowSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
    const token = /^Bearer (\S+)$/.exec(authorization ?? '')?.[1];
    if (!token) return false;
    if (env.serviceKey && token === env.serviceKey) return true;

    const parts = token.split('.');
    if (parts.length !== 3) return false;
    let claims: { role?: unknown; ref?: unknown; exp?: unknown };
    try {
        const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        claims = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')));
    } catch {
        return false;
    }
    if (!claims || claims.role !== 'service_role') return false;
    // Défense en profondeur : la passerelle refuse déjà un jeton signé ailleurs.
    const ref = /^https:\/\/([a-z0-9]+)\.supabase\.co/.exec(env.supabaseUrl ?? '')?.[1];
    if (ref && claims.ref !== undefined && claims.ref !== ref) return false;
    if (typeof claims.exp === 'number' && claims.exp <= nowSeconds) return false;
    return true;
}
