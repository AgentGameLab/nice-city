#!/usr/bin/env node
// Seed invite admin CLI for a running UGC server. Talks to the loopback-only admin API, so the
// live process stays the single writer of its snapshot (editing the snapshot on disk would be overwritten).
//
//   node art-desk/tools/seed-invites.mjs create [--count 1] [--max-uses 1] [--label "..."] [--expires-hours 168] [--code CUSTOM] [--url URL]
//   node art-desk/tools/seed-invites.mjs list [--url URL]
//   node art-desk/tools/seed-invites.mjs revoke <inviteId> [--url URL]
//
// Secret: UGC_ADMIN_SECRET, else UGC_TOKEN_SIGNING_SECRET, from the environment or --env-file <path>.
// The secret is sent only as a Bearer header to the loopback URL and is never printed.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const DEFAULT_URL = 'http://127.0.0.1:8796';
const USAGE = `Usage:
  seed-invites.mjs create [--count 1] [--max-uses 1] [--label TEXT] [--expires-hours H] [--code CUSTOM] [--url URL] [--env-file PATH] [--json]
  seed-invites.mjs list [--url URL] [--env-file PATH] [--json]
  seed-invites.mjs revoke <inviteId> [--url URL] [--env-file PATH] [--json]
  seed-invites.mjs apps|report [--url URL] [--env-file PATH] [--json]
  seed-invites.mjs assign --batch ID [--limit N] [--dry-run] [--send-mail] [--expires-hours H] [--reissue-expired] [--url URL] [--env-file PATH] [--json]
Default URL ${DEFAULT_URL}. Secret from UGC_ADMIN_SECRET or UGC_TOKEN_SIGNING_SECRET (env or --env-file).`;

export function parseArgs(argv) {
  const out = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) { out._.push(arg); continue; }
    const eq = arg.indexOf('=');
    const key = arg.slice(2, eq < 0 ? undefined : eq);
    if (['json', 'help', 'dry-run', 'send-mail', 'reissue-expired'].includes(key)) {
      if (eq >= 0) throw new Error(`--${key} takes no value`);
      out.flags[key] = true;
      continue;
    }
    const value = eq < 0 ? argv[++i] : arg.slice(eq + 1);
    if (value === undefined || value.startsWith('--')) throw new Error(`Missing value for --${key}`);
    out.flags[key] = value;
  }
  return out;
}

// Minimal KEY=VALUE reader (comments, blank lines, optional `export` and quotes). No interpolation.
export function readEnvFile(file) {
  const env = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trimStart().startsWith('#')) continue;
    let value = m[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    env[m[1]] = value;
  }
  return env;
}

function resolveSecret(flags, env = process.env) {
  const fileEnv = flags['env-file'] ? readEnvFile(flags['env-file']) : {};
  return env.UGC_ADMIN_SECRET || fileEnv.UGC_ADMIN_SECRET || env.UGC_TOKEN_SIGNING_SECRET || fileEnv.UGC_TOKEN_SIGNING_SECRET || '';
}

function positiveInt(value, name) {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) throw new Error(`--${name} must be a positive integer`);
  return n;
}

export function buildRequest(argv) {
  const { _: [command, inviteId], flags } = parseArgs(argv);
  if (flags.help || !command) return { help: true };
  const base = new URL(flags.url || process.env.UGC_ADMIN_URL || DEFAULT_URL);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)) {
    throw new Error('The admin API only answers on loopback. Run this on the server host with a 127.0.0.1 URL.');
  }
  const root = new URL('/api/v4/admin/seed-invites', base).href;
  const apps = new URL('/api/v4/admin/seed-applications', base).href;
  if (command === 'apps' || command === 'report') {
    return { method: 'GET', url: command === 'apps' ? apps : apps + '/report', flags };
  }
  if (command === 'assign') {
    const allowed = ['url','env-file','json','batch','limit','dry-run','send-mail','expires-hours','reissue-expired'];
    if (inviteId || Object.keys(flags).some(key => !allowed.includes(key))) throw new Error(USAGE);
    if (!flags.batch) throw new Error('assign needs --batch ID');
    const body = { batchId: flags.batch, dryRun: !!flags['dry-run'], sendMail: !!flags['send-mail'],
      reissueExpired: !!flags['reissue-expired'] };
    if (flags.limit !== undefined) body.limit = positiveInt(flags.limit, 'limit');
    if (flags['expires-hours'] !== undefined) {
      body.expiresInHours = Number(flags['expires-hours']);
      if (!Number.isFinite(body.expiresInHours) || body.expiresInHours <= 0) throw new Error('Invalid --expires-hours');
    }
    return { method: 'POST', url: apps + '/assign', body, flags };
  }
  if (command === 'list') return { method: 'GET', url: root, flags };
  if (command === 'create') {
    const hours = flags['expires-hours'] === undefined ? null : Number(flags['expires-hours']);
    if (hours !== null && !(hours > 0)) throw new Error('--expires-hours must be a positive number');
    const body = {
      count: positiveInt(flags.count, 'count') ?? 1,
      maxUses: positiveInt(flags['max-uses'], 'max-uses') ?? 1,
      label: flags.label ?? '',
      expiresInHours: hours,
      customCode: flags.code ?? null,
    };
    return { method: 'POST', url: root, body, flags };
  }
  if (command === 'revoke') {
    if (!inviteId || !/^[A-Za-z0-9_-]{1,64}$/.test(inviteId)) throw new Error('revoke needs an invite id such as sinv_xxxxxxxx');
    return { method: 'POST', url: `${root}/${inviteId}/revoke`, body: {}, flags };
  }
  throw new Error(`Unknown command: ${command}`);
}

function printInvites(invites, withCode) {
  for (const inv of invites) {
    const parts = [inv.id, withCode ? inv.code : inv.codeHint, `${inv.uses}/${inv.maxUses}`,
      inv.status || 'active', inv.expiresAt ? `expires ${inv.expiresAt}` : 'no expiry', inv.label ? `"${inv.label}"` : ''];
    console.log(parts.filter(Boolean).join('  '));
  }
}

export async function main(argv = process.argv.slice(2), { fetchImpl = globalThis.fetch, env = process.env } = {}) {
  const request = buildRequest(argv);
  if (request.help) { console.log(USAGE); return 0; }
  const secret = resolveSecret(request.flags, env);
  if (!secret) throw new Error('No admin secret. Set UGC_ADMIN_SECRET or UGC_TOKEN_SIGNING_SECRET, or pass --env-file.');
  const res = await fetchImpl(request.url, {
    redirect: 'error',
    method: request.method,
    headers: { authorization: `Bearer ${secret}`, ...(request.body ? { 'content-type': 'application/json' } : {}) },
    ...(request.body ? { body: JSON.stringify(request.body) } : {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    const hint = res.status === 404 ? ' (admin API only answers direct loopback requests without proxy headers)' : '';
    throw new Error(`HTTP ${res.status} ${data.error?.code || ''} ${data.error?.message || ''}${hint}`.trim());
  }
  if (request.flags.json) { console.log(JSON.stringify(data, null, 2)); return 0; }
  if (data.applications) {
    console.table(data.applications.map(({ id, email, cohort, playDevice, status, attribution, assignment }) =>
      ({ id, email, cohort, playDevice, status, attribution, delivery: assignment?.deliveryStatus })));
    console.log(data.summary);
  } else if (data.assignments) {
    console.log(data.dryRun ? 'Preview only' : 'Issued. Plaintext codes are shown only once.');
    console.table(data.assignments.map(({ emailHash, ...row }) => row));
  } else if (data.groups) {
    for (const group of data.groups) console.log(group);
    if (!data.groups.length) console.log('No assignments.');
  } else if (data.invites && request.method === 'POST') {
    console.log(`Created ${data.invites.length} invite(s). Plaintext codes are shown once and are not stored:`);
    printInvites(data.invites, true);
  } else if (data.invites) {
    printInvites(data.invites, false);
    console.log(`${data.invites.length} invite(s).`);
  } else if (data.invite) {
    printInvites([data.invite], false);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().then((code) => { process.exitCode = code; }, (error) => {
    console.error(`seed-invites: ${error.message}`);
    process.exitCode = 1;
  });
}
