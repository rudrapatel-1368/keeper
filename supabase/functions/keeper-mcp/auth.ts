// Checks who is calling. Only a token made for this server, for an app the person allowed, gets through.
import { createRemoteJWKSet, type JWTPayload, jwtVerify } from 'jose';
import { config } from './config.ts';
import { AuthError } from './errors.ts';

const keys = createRemoteJWKSet(new URL(`${config.api}/auth/v1/.well-known/jwks.json`));

export type Caller = { token: string; userId: string; clientId: string; expiresAt: number };

export async function checkCaller(req: Request): Promise<Caller> {
  const token = req.headers.get('authorization')?.match(/^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i)?.[1];
  if (!token) throw new AuthError('No token.');
  let claims: JWTPayload;
  try {
    ({ payload: claims } = await jwtVerify(token, keys, {
      algorithms: ['ES256', 'RS256'], issuer: config.issuer, audience: config.server, requiredClaims: ['exp', 'sub', 'client_id'],
    }));
  } catch (e) {
    const code = (e as { code?: string }).code || '';
    // Anything but a bad token (say, the keys can't be fetched) is our problem, not a reason to sign in again.
    if (!/^ERR_(JWT|JWS|JWKS_NO_MATCHING_KEY|JOSE_ALG|JOSE_NOT)/.test(code)) throw e;
    throw new AuthError('Bad token.');
  }
  if (claims.role !== 'authenticated') throw new AuthError('Bad token.');
  // Tokens last an hour. Asking Supabase each time makes "Disconnect" work at once.
  const res = await fetch(`${config.api}/auth/v1/oauth/userinfo`, { headers: { apikey: config.key, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
  await res.body?.cancel();
  if ([401, 403, 404].includes(res.status)) throw new AuthError('This connection was ended.');
  if (!res.ok) throw new Error(`userinfo ${res.status}`);
  return { token, userId: claims.sub!, clientId: String(claims.client_id), expiresAt: claims.exp! };
}
