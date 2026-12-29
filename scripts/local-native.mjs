#!/usr/bin/env node
// Runs a complete TwinID test copy on this computer WITHOUT Docker.
//
//   node scripts/local-native.mjs          start (first run installs and builds)
//   node scripts/local-native.mjs prepare  install, create the database and build, then exit
//   node scripts/local-native.mjs stop     stop a copy started earlier
//
// A second, API-only copy can run beside the first for an automated check:
//   TWINID_STATE_DIR=.local-check TWINID_PG_PORT=5435 TWINID_API_PORT=4010 \
//   TWINID_NO_WEB=1 TWINID_RUN_SECONDS=300 node scripts/local-native.mjs
//
// It keeps everything inside this folder: a self-contained Postgres (downloaded
// through npm into tools/local-native), its data in .local/, and the app itself.
// Real searches use keyless services (DuckDuckGo, LeakCheck, the Have I Been Pwned
// breach catalogue, EmailRep). No email is sent: your address is marked verified at
// sign-up. This is a hands-on TEST mode, not a production deployment.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, openSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const local = join(root, process.env.TWINID_STATE_DIR ?? '.local');
const tools = join(root, 'tools', 'local-native');
const pidFile = join(local, 'pids.json');
const PG_PORT = Number(process.env.TWINID_PG_PORT ?? 5434);
const API_PORT = Number(process.env.TWINID_API_PORT ?? 4000);
const NO_WEB = process.env.TWINID_NO_WEB === '1';
const RUN_SECONDS = Number(process.env.TWINID_RUN_SECONDS ?? 0);
const DATABASE_URL = `postgresql://twinid:twinid@localhost:${PG_PORT}/twinid`;
const win = process.platform === 'win32';

const log = (m) => console.log(`[twinid] ${m}`);
function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit', shell: win, ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (exit ${r.status})`);
}
function works(cmd, args) {
  return spawnSync(cmd, args, { cwd: root, stdio: 'ignore', shell: win }).status === 0;
}

function portInUse(port) {
  return new Promise((resolve) => {
    const socket = connect({ port, host: '127.0.0.1' });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}

if (process.argv[2] === 'stop') {
  if (!existsSync(pidFile)) {
    log('nothing to stop');
    process.exit(0);
  }
  for (const pid of Object.values(JSON.parse(readFileSync(pidFile, 'utf8')))) {
    try {
      if (win) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
      else process.kill(-pid, 'SIGTERM');
    } catch {
      /* already gone */
    }
  }
  rmSync(pidFile, { force: true });
  log('stopped');
  process.exit(0);
}

mkdirSync(local, { recursive: true });

// pnpm: use the installed one, else fetch the pinned version through npx.
const pnpm = works('pnpm', ['--version']) ? ['pnpm'] : ['npx', '--yes', 'pnpm@9.0.0'];
const pnpmRun = (args, opts) => run(pnpm[0], [...pnpm.slice(1), ...args], opts);

if (!existsSync(join(root, 'node_modules'))) {
  log('installing dependencies (first run only)…');
  pnpmRun(['install', '--frozen-lockfile']);
}
if (!existsSync(join(tools, 'node_modules', 'embedded-postgres'))) {
  log('fetching a self-contained Postgres (first run only)…');
  mkdirSync(tools, { recursive: true });
  if (!existsSync(join(tools, 'package.json'))) {
    writeFileSync(join(tools, 'package.json'), JSON.stringify({ name: 'twinid-local-native', private: true }, null, 2));
  }
  run('npm', ['install', '--no-audit', '--no-fund', 'embedded-postgres@17.9.0-beta.16'], { cwd: tools });
}

// Settings for the API (it reads apps/api/.env). Created once, never overwritten.
const envFile = join(root, 'apps', 'api', '.env');
if (!existsSync(envFile)) {
  const hex = () => randomBytes(32).toString('hex');
  writeFileSync(
    envFile,
    [
      'NODE_ENV=development',
      `SESSION_SECRET=${hex()}`,
      `AUDIT_HMAC_KEY=${hex()}`,
      `INBOUND_WEBHOOK_SECRET=${hex()}`,
      `FIELD_ENCRYPTION_KEY=${randomBytes(32).toString('base64')}`,
      `DATABASE_URL=${DATABASE_URL}`,
      'SEARCH_PROVIDER=duckduckgo',
      '# Paste a Brave Search API key after the = to use Brave instead of the free search',
      '# (https://brave.com/search/api). Then stop and start this script.',
      'BRAVE_API_KEY=',
      'BREACH_PROVIDER=leakcheck',
      'ACCOUNT_PROVIDER=emailrep',
      'SCREENSHOT_PROVIDER=none',
      'EMAIL_PROVIDER=mock',
      'EMAIL_FROM=alerts@twinid.example',
      'WEBAUTHN_RP_ID=localhost',
      'WEBAUTHN_RP_NAME=TwinID',
      'WEBAUTHN_ORIGIN=http://localhost:3000',
      'ALLOWED_SIGNUP_COUNTRIES=US',
      'REMOVAL_AGENT_SUBMISSION_ENABLED=false',
      'LOCAL_AUTO_VERIFY_EMAIL=true',
      '',
    ].join('\n'),
  );
  log('created apps/api/.env with fresh local secrets');
}

// Database.
const { default: EmbeddedPostgres } = await import(
  pathToFileURL(join(tools, 'node_modules', 'embedded-postgres', 'dist', 'index.js')).href
);
const dataDir = join(local, 'pgdata');
if (existsSync(join(dataDir, 'postmaster.pid')) && (await portInUse(PG_PORT))) {
  log(`A copy is already running (its database is on port ${PG_PORT}).`);
  log('Open http://localhost:3000, or stop it first with:  node scripts/local-native.mjs stop');
  process.exit(process.argv[2] === 'prepare' ? 0 : 1);
}
// A database created by an earlier version of this script on Windows is not UTF-8 and
// breaks scans. It only ever held test data, so start it over.
const marker = join(local, 'pg-utf8');
if (existsSync(join(dataDir, 'PG_VERSION')) && !existsSync(marker)) {
  log('the local test database was created without UTF-8 support; recreating it (test data is reset)…');
  rmSync(dataDir, { recursive: true, force: true });
}
const fresh = !existsSync(join(dataDir, 'PG_VERSION'));
const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'twinid',
  password: 'twinid',
  port: PG_PORT,
  persistent: true,
  // Windows would otherwise create the cluster in the system code page (WIN1252),
  // which cannot store emoji or most non-Latin text found on the web.
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
  onLog: () => {},
  onError: (e) => console.error(`[postgres] ${e}`),
});
if (fresh) {
  log('creating the local database…');
  await pg.initialise();
}
await pg.start();
if (fresh) {
  await pg.createDatabase('twinid');
  writeFileSync(marker, 'ok');
}
log(`database running on port ${PG_PORT}`);

const env = { ...process.env, DATABASE_URL, PORT: String(API_PORT) };
// A Brave key in apps/api/.env (or the environment) switches web search to Brave.
const braveKey =
  process.env.BRAVE_API_KEY ??
  process.env.BRAVE_SEARCH_API_KEY ??
  readFileSync(envFile, 'utf8').match(/^BRAVE(?:_SEARCH)?_API_KEY=[ \t]*(\S+)/m)?.[1] ??
  '';
if (braveKey && braveKey !== 'CHANGE_ME' && !process.env.SEARCH_PROVIDER) {
  env.SEARCH_PROVIDER = 'brave';
  log('web search: Brave (key found)');
} else {
  log('web search: free DuckDuckGo search, paced (add BRAVE_API_KEY to apps/api/.env for Brave)');
}
log('applying migrations and loading the broker directory…');
pnpmRun(['db:migrate'], { env });
pnpmRun(['--filter', '@twinid/db', 'exec', 'tsx', 'src/seed/brokers.ts'], { env });

if (!NO_WEB && !existsSync(join(root, 'apps', 'web', '.next', 'BUILD_ID'))) {
  log('building the web app (first run only, a few minutes)…');
  pnpmRun(['--filter', '@twinid/web', 'build'], { env: { ...env, NEXT_PUBLIC_API_URL: 'http://localhost:4000' } });
}

if (process.argv[2] === 'prepare') {
  await pg.stop();
  log('prepared. Start it with:  node scripts/local-native.mjs');
  process.exit(0);
}

function start(name, args, cwd) {
  const out = openSync(join(local, `${name}.log`), 'a');
  const child = spawn(pnpm[0], [...pnpm.slice(1), ...args], { cwd, env, shell: win, stdio: ['ignore', out, out], detached: !win });
  child.on('exit', (code) => log(`${name} exited (${code})`));
  return child;
}
const api = start('api', ['exec', 'tsx', 'src/main.ts'], join(root, 'apps', 'api'));
const web = NO_WEB ? null : start('web', ['exec', 'next', 'start', '-p', '3000'], join(root, 'apps', 'web'));
writeFileSync(pidFile, JSON.stringify({ runner: process.pid, api: api.pid, ...(web ? { web: web.pid } : {}) }));

log('');
log(NO_WEB ? `TwinID API is starting on http://localhost:${API_PORT}.` : 'TwinID is starting. Open http://localhost:3000 in about half a minute.');
log(`Logs: ${join(local, 'api.log')} and web.log`);
log('Stop: press Ctrl+C here, or run  node scripts/local-native.mjs stop');

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  for (const c of [api, web].filter(Boolean)) {
    try {
      if (win) spawnSync('taskkill', ['/PID', String(c.pid), '/T', '/F'], { stdio: 'ignore' });
      else process.kill(-c.pid, 'SIGTERM');
    } catch {
      /* already gone */
    }
  }
  await pg.stop().catch(() => {});
  rmSync(pidFile, { force: true });
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
if (RUN_SECONDS > 0) setTimeout(shutdown, RUN_SECONDS * 1000);
setInterval(() => {}, 1 << 30);
