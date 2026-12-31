// Addresses. In production all of them follow from SUPABASE_URL, which Supabase sets by itself.
// The KEEPER_ values are only for local testing, where the public address differs from the internal one.
const env = (name: string) => Deno.env.get(name) || '';
const trim = (url: string) => url.replace(/\/+$/, '');

function publicKey() {
  try {
    const key = JSON.parse(env('SUPABASE_PUBLISHABLE_KEYS')).default;
    if (typeof key === 'string' && key) return key;
  } catch { /* an older project: use the anon key, which is just as public */ }
  return env('SUPABASE_ANON_KEY');
}

const api = trim(env('SUPABASE_URL')), site = trim(env('KEEPER_PUBLIC_URL')) || api;
export const config = {
  api, // where this function reaches Supabase
  key: publicKey(), // a public key. Never a secret or service_role key
  issuer: `${site}/auth/v1`,
  server: `${site}/functions/v1/keeper-mcp`, // must match what people type, with no slash at the end
};
export const METADATA = '/.well-known/oauth-protected-resource';
