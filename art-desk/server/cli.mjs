import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicWrite, scenesDir, stateDir, scenePath, isSceneId } from './lib/common.mjs';
import { claimNext, finishTicket, heartbeat, getTicket } from './lib/tickets.mjs';
import { getScene, recentHistory, rollback, submitOps } from './lib/store.mjs';
import { withLock } from './lib/lock.mjs';
import { readScene } from './lib/scene.mjs';
import { describeScene, readCatalog, readSceneModels, searchCatalog, solvePlan } from './lib/solver.mjs';
import { findFlat, findPeak, groundInfo, prepareTerrainPlan } from './lib/terrain.mjs';

const [command, ...args] = process.argv.slice(2);
const option = (name) => { const index = args.indexOf(name); return index < 0 ? undefined : args[index + 1]; };
function cliOptions(start, values, switches = []) {
  const parsed = new Map();
  for (let i = start; i < args.length; i++) {
    const flag = args[i];
    if (parsed.has(flag)) throw new Error(`参数重复: ${flag}`);
    if (switches.includes(flag)) parsed.set(flag, true);
    else if (values.includes(flag) && args[i + 1] !== undefined && !args[i + 1].startsWith('--')) parsed.set(flag, args[++i]);
    else throw new Error(`参数无效: ${flag}`);
  }
  return parsed;
}

function post(endpoint, data, timeout) {
  return fetch(new URL(endpoint, process.env.ART_DESK_URL || 'http://127.0.0.1:8790'), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data),
    signal: AbortSignal.timeout(timeout),
  });
}

async function notifyServer() {
  try {
    const response = await post('/api/notify', {}, 250);
    await response.body?.cancel();
  } catch { /* 服务不可用时由后续 stat 扫描补推 */ }
}

async function wait() {
  const until = Date.now() + Number(option('--timeout') || 1800) * 1000;
  let lastBeat = 0;
  while (Date.now() < until) {
    const beat = Date.now() - lastBeat >= 5000;
    if (beat) { await heartbeat(); lastBeat = Date.now(); }
    const ticket = await claimNext();
    if (beat || ticket) await notifyServer();
    if (ticket) return output({ id: ticket.id, ticketPath: path.join(stateDir, 'tickets', `${ticket.id}.json`), shotPath: path.join(stateDir, 'tickets', `${ticket.id}.png`), scenePath: scenePath(ticket.sceneId) });
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return 3;
}
async function done(id) { const file = option('--ops'); const reply = option('--reply'); if (!id || !file || reply === undefined) throw new Error('done 需要 id、--ops 与 --reply'); const ticket = await getTicket(id); const ops = JSON.parse(await fs.readFile(file, 'utf8')); await submitOps({ sceneId: ticket.sceneId, ops, source: 'session', ticket: id }, { finish: { reply } }); await notifyServer(); return 0; }
async function fail(id) { if (!id || option('--reason') === undefined) throw new Error('fail 需要 id 与 --reason'); await finishTicket(id, 'failed', { reason: option('--reason') }); await notifyServer(); return 0; }

function output(value) { process.stdout.write(`${JSON.stringify(value)}\n`); return 0; }
async function brief(id) {
  if (args.length !== 1) throw new Error('用法: brief <ticketId>');
  return output(await withLock(async () => {
    const ticket = await getTicket(id);
    const { scene, rev } = await getScene(ticket.sceneId);
    const { items } = await readCatalog();
    const catalogFacets = Object.create(null);
    for (const { cat } of items) if (cat) catalogFacets[cat] = (catalogFacets[cat] ?? 0) + 1;
    const nodeSummary = (node) => ({ id: node.id, kind: node.kind, name: node.name, parent: node.parent, position: node.transform?.p, asset: node.params?.asset });
    const sceneDigest = {
      nodeCount: scene.nodes.length,
      groups: scene.nodes.filter((node) => node.kind === 'group').map(nodeSummary),
      env: scene.env,
      camera: scene.camera,
      terrain: scene.nodes.filter((node) => node.kind === 'terrain').map((node) => ({
        ...nodeSummary(node), size: node.params.size, seed: node.params.seed, seaY: node.params.seaY,
        stamps: node.params.stamps?.length ?? 0, pads: node.params.pads?.length ?? 0, rivers: node.params.rivers?.length ?? 0,
      })),
      heroNodes: scene.nodes.filter((node) => node.role === 'hero' || node.params.role === 'hero').slice(0, 12).map(nodeSummary),
    };
    return { ticket, recentHistory: await recentHistory(scene.id, scene, rev), sceneDigest, catalogFacets };
  }));
}

async function runRollback(id) {
  const options = cliOptions(1, ['--to-rev', '--ticket']);
  const rawRev = options.get('--to-rev');
  const ticket = options.get('--ticket');
  if (!id || options.size !== 1 || (rawRev !== undefined && !/^\d+$/.test(rawRev))) {
    throw new Error('用法: rollback <sceneId> --to-rev <rev> | --ticket <id>');
  }
  const result = await rollback(id, { rev: Number(rawRev), ticket });
  await notifyServer();
  return output(result);
}

async function requestShot(sceneId, options = {}) {
  const timeout = options.timeout ?? 2500;
  try {
    const response = await post('/api/shot-request', { sceneId, ...options, timeout }, timeout);
    const result = await response.json();
    return response.ok ? result : { ok: false, reason: 'shot_request_failed', error: result.error };
  } catch {
    return { ok: false, reason: 'no_client_timeout' };
  }
}

async function shot(id) {
  const options = cliOptions(1, ['--name', '--timeout'], ['--contact-sheet']);
  const timeout = Number(options.get('--timeout') ?? 2500);
  const name = options.get('--name');
  if (!isSceneId(id) || (name !== undefined && !/^[a-z0-9][a-z0-9-]{0,40}$/.test(name)) ||
      !Number.isInteger(timeout) || timeout < 1 || timeout > 2_147_483_647) throw new Error('截图请求参数无效');
  return output(await requestShot(id, { name, timeout, contactSheet: options.has('--contact-sheet') }));
}

async function catalogSearch() {
  if (args[0] !== 'search' || args[1] === undefined) throw new Error('用法: catalog search "<词>" [--cat x] [--tag y] [--limit 20]');
  const tags = [];
  let cat;
  let limit = 20;
  for (let i = 2; i < args.length; i += 2) {
    const [flag, value] = args.slice(i, i + 2);
    if (!value || value.startsWith('--')) throw new Error(`缺少参数: ${flag}`);
    if (flag === '--cat') cat = value;
    else if (flag === '--tag') tags.push(value);
    else if (flag === '--limit') limit = Number(value);
    else throw new Error(`未知参数: ${flag}`);
  }
  if (!Number.isSafeInteger(limit) || limit < 0) throw new Error('--limit 需要非负整数');
  return output(searchCatalog(await readCatalog(), args[1], { cat, tags, limit }));
}

async function describe(id) {
  if (args.length !== 1) throw new Error('用法: describe <sceneId>');
  const description = await withLock(async () => {
    const { scene } = await readScene(id);
    const d = describeScene(scene, await readCatalog(), await readSceneModels(scene));
    if (scene.nodes.some((n) => n.kind === 'terrain' && !n.parent)) {
      // 开放世界：region 是地形上任选的一块；给几块现成的平地当起点
      d.terrain = {
        hint: "plan.region 落在地形上即可：默认 terrain:'pad' 压平地基再摆；野外零散物件用 terrain:'drape' 逐件贴地。查点 ground <scene> <x> <z>；找平地 ground <scene> --flat <半径> [--near x z]；找山头 ground <scene> --peak <x> <z> [半径]。改地形写地形节点 params.stamps（[模式,x,z,半径,量]，raise/lower/flat）或 params.rivers（{w,d,pts}），坐标是地形本地米",
        flat12: await findFlat(scene, 12, { limit: 5 }),
      };
    }
    return d;
  });
  return output(description);
}

async function solve(id, planFile) {
  const options = cliOptions(2, ['--out', '--ticket', '--reply'], ['--commit', '--shot']);
  const commit = options.has('--commit');
  const ticket = options.get('--ticket');
  const reply = options.get('--reply');
  const capture = options.has('--shot');
  const outFile = options.get('--out');
  if (!id || !planFile || (!outFile && !commit) || (!commit && (ticket || capture)) || (reply !== undefined && (!commit || !ticket))) {
    throw new Error('用法: solve <sceneId> <plan.json> [--out <ops.json>] [--commit [--ticket id] [--reply msg] [--shot]]');
  }
  const planPath = path.resolve(planFile);
  const out = outFile && path.resolve(outFile);
  const isWithin = (dir) => {
    const relative = path.relative(dir, out);
    return !relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
  };
  if (out && (!path.relative(planPath, out) || isWithin(scenesDir) || isWithin(stateDir))) throw new Error('--out 必须是独立的 ops 文件');
  const plan = JSON.parse(await fs.readFile(planPath, 'utf8'));
  const solved = await withLock(async () => {
    const { scene, rev } = await getScene(id);
    // 区域落在地形上：先压地基或改成贴地（见 lib/terrain.mjs），求解器本身不变
    const prep = await prepareTerrainPlan(scene, plan);
    const { ops, report } = solvePlan(scene, prep.plan, await readCatalog(), await readSceneModels(scene));
    const heroes = new Set(plan.items.filter((item) => item.role === 'hero').map((item) => item.ref));
    for (const op of ops) if (op.node?.kind === 'asset' && heroes.has(op.node.name)) op.node.role = 'hero';
    const batch = [...prep.preOps, ...prep.finish(ops), ...settingsOps(plan.env), ...settingsOps(plan.camera, 'camera')];
    if (out) await atomicWrite(out, `${JSON.stringify(batch, null, 2)}\n`);
    return { ops: batch, rev, report: prep.info ? { ...report, terrain: prep.info } : report };
  });
  if (!commit) return output(solved.report);
  const result = await submitOps({ sceneId: id, ops: solved.ops, baseRev: solved.rev, source: 'session', ticket,
    label: ticket ? undefined : plan.group?.name }, { finish: ticket ? { reply: reply ?? '', allowQueued: true } : undefined });
  if (result.conflict) throw new Error(`场景 revision 已变更: ${result.rev}`);
  if (capture) result.shot = await requestShot(id);
  else await notifyServer();
  return output({ ...solved.report, ...result });
}

function settingsOps(settings, prefix = '') {
  if (settings === undefined) return [];
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('plan.env / plan.camera 必须是对象');
  return Object.entries(settings).flatMap(([key, value]) => {
    if (!key || key.includes('.') || ['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error(`设置键无效: ${key}`);
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length && path !== 'camera') {
      return settingsOps(value, path);
    }
    return [{ op: 'env', path, value }];
  });
}

async function ground(id) {
  const { scene } = await readScene(id);
  if (args[1] === '--flat') {
    const radius = Number(args[2]);
    if (!(radius > 0)) throw new Error('用法: ground <sceneId> --flat <半径> [--near <x> <z>]');
    const ni = args.indexOf('--near');
    const near = ni > 0 ? [Number(args[ni + 1]), 0, Number(args[ni + 2])] : null;
    return output(await findFlat(scene, radius, { near, limit: 8 }));
  }
  if (args[1] === '--peak') {
    const [x, z, r] = [Number(args[2]), Number(args[3]), Number(args[4] ?? 60)];
    if (![x, z, r].every(Number.isFinite)) throw new Error('用法: ground <sceneId> --peak <x> <z> [半径]');
    return output(await findPeak(scene, x, z, r));
  }
  const [x, z] = [Number(args[1]), Number(args[2])];
  if (!Number.isFinite(x) || !Number.isFinite(z)) throw new Error('用法: ground <sceneId> <x> <z> | ground <sceneId> --flat <半径>');
  return output(await groundInfo(scene, x, z));
}

try {
  switch (command) {
    case 'wait': process.exitCode = await wait(); break;
    case 'done': process.exitCode = await done(args[0]); break;
    case 'fail': process.exitCode = await fail(args[0]); break;
    case 'catalog': process.exitCode = await catalogSearch(); break;
    case 'describe': process.exitCode = await describe(args[0]); break;
    case 'brief': process.exitCode = await brief(args[0]); break;
    case 'rollback': process.exitCode = await runRollback(args[0]); break;
    case 'shot': process.exitCode = await shot(args[0]); break;
    case 'solve': process.exitCode = await solve(args[0], args[1]); break;
    case 'ground': process.exitCode = await ground(args[0]); break;
    default: throw new Error('用法: wait | done | fail | catalog search | describe | brief | rollback | shot | solve | ground');
  }
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 2;
}
