// A throwaway Supabase and a copy of the site, for testing the plugin. Never touches the live project.
//   node tests/plugin/stack.mjs up      start everything and leave it running (Ctrl+C stops the site and the function)
//   node tests/plugin/stack.mjs down    stop and delete it
// Needs Docker, and the Supabase CLI as `supabase` (or set SUPABASE_BIN).
// Behind a proxy that Docker can't use, set KEEPER_NPM_REGISTRY to an npm mirror the containers can reach.
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DIR = process.env.KEEPER_STACK || join(tmpdir(), 'keeper-stack');
export const API = 'http://127.0.0.1:54321', SITE = 'http://127.0.0.1:5173', DB = 'supabase_db_keeper-test';
const repo = fileURLToPath(new URL('../../', import.meta.url));
const [bin, ...pre] = (process.env.SUPABASE_BIN || 'supabase').split(' ');
const cli = (...args) => execFileSync(bin, [...pre, ...args, '--workdir', DIR], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
export const sql = text => execFileSync('docker', ['exec', '-i', DB, 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-qtA'], { input: text, encoding: 'utf8' });

const CONFIG = `project_id = "keeper-test"
[api]
port = 54321
max_rows = 1000
[db]
port = 54322
major_version = 17
[db.seed]
enabled = false
[studio]
enabled = false
[auth]
site_url = "${SITE}"
additional_redirect_urls = ["http://localhost:5173"]
jwt_expiry = 3600
signing_keys_path = "./signing_keys.json"
[auth.email]
enable_confirmations = false
[auth.rate_limit]
sign_in_sign_ups = 10000
token_refresh = 10000
[auth.oauth_server]
enabled = true
allow_dynamic_registration = true
authorization_url_path = "/connect.html"
[auth.hook.custom_access_token]
enabled = true
uri = "pg-functions://postgres/public/keeper_token_hook"
[functions.keeper-mcp]
verify_jwt = false
`;

function copyFunction() {
  const to = join(DIR, 'supabase/functions/keeper-mcp');
  rmSync(to, { recursive: true, force: true });
  cpSync(join(repo, 'supabase/functions/keeper-mcp'), to, { recursive: true });
  if (process.env.KEEPER_NPM_REGISTRY) writeFileSync(join(to, '.npmrc'), `registry=${process.env.KEEPER_NPM_REGISTRY}\n`);
}

async function up() {
  mkdirSync(join(DIR, 'supabase'), { recursive: true });
  if (!existsSync(join(DIR, 'supabase/signing_keys.json'))) {
    const { privateKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const { kty, crv, x, y, d } = await crypto.subtle.exportKey('jwk', privateKey);
    writeFileSync(join(DIR, 'supabase/signing_keys.json'), JSON.stringify([{ kty, kid: crypto.randomUUID(), use: 'sig', key_ops: ['sign', 'verify'], alg: 'ES256', ext: true, crv, x, y, d }]));
  }
  writeFileSync(join(DIR, 'supabase/config.toml'), CONFIG);
  writeFileSync(join(DIR, 'function.env'), `KEEPER_PUBLIC_URL=${API}\n`);
  copyFunction();
  cli('start', '-x', 'studio,imgproxy,logflare,vector,realtime,storage-api,supavisor');
  for (const f of ['schema', 'friends', 'plugin']) sql(readFileSync(join(repo, `supabase/${f}.sql`), 'utf8'));
  const { PUBLISHABLE_KEY } = JSON.parse(cli('status', '-o', 'json'));
  if (!PUBLISHABLE_KEY) throw new Error('The Supabase CLI gave no publishable key.');
  writeFileSync(join(DIR, 'stack.json'), JSON.stringify({ API, SITE, KEY: PUBLISHABLE_KEY }));
  serveSite(PUBLISHABLE_KEY);
  const fn = spawn(bin, [...pre, 'functions', 'serve', '--env-file', join(DIR, 'function.env'), '--workdir', DIR], { stdio: 'inherit' });
  process.on('SIGINT', () => { fn.kill('SIGINT'); process.exit(); });
  process.on('SIGTERM', () => { fn.kill('SIGINT'); process.exit(); });
  console.log(`Site ${SITE}, tools ${API}/functions/v1/keeper-mcp`);
}

// Serves public/ straight from the repo, but with a local config.js, so the live address is never used.
function serveSite(key) {
  const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
  createServer((req, res) => {
    let path = decodeURIComponent(new URL(req.url, SITE).pathname);
    if (path.endsWith('/')) path += 'index.html';
    if (path === '/config.js') return res.writeHead(200, { 'Content-Type': TYPES['.js'], 'Cache-Control': 'no-store' }).end(`export const SUPABASE_URL = '${API}';\nexport const SUPABASE_KEY = '${key}';\n`);
    const file = normalize(join(repo, 'public', path));
    try {
      if (!file.startsWith(join(repo, 'public'))) throw new Error('outside');
      const body = readFileSync(file);
      res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' }).end(body);
    } catch { res.writeHead(404).end('Not found'); }
  }).listen(5173, '127.0.0.1');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === 'up') await up();
  else if (process.argv[2] === 'copy') copyFunction(); // after editing the function while the stack runs
  else if (process.argv[2] === 'down') { cli('stop', '--no-backup'); rmSync(DIR, { recursive: true, force: true }); }
  else console.log('Use: node tests/plugin/stack.mjs up | copy | down');
}
