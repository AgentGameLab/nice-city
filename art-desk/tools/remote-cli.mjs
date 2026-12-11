#!/usr/bin/env node
// 远程接单：在本机运行，经 SSH 调用线上服务器的 art-desk/server/cli.mjs，用法与 cli.mjs 完全一致。
//   node art-desk/tools/remote-cli.mjs wait --timeout 1800
//   node art-desk/tools/remote-cli.mjs done <id> --ops .tmp/art-desk/<id>.ops.json --reply "……"
// 本机存在的文件参数（--ops、计划 JSON）先上传；--out 的结果和输出里出现的线上文件（工单、截图、场景）
// 拉回 .tmp/art-desk-remote/ 并把路径改写成本机路径，接单流程（SESSION.md）不用改。
// 环境变量：ART_DESK_SSH（默认 cg-ecs）、ART_DESK_REMOTE_ROOT（默认 /opt/art-desk）。
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const host = process.env.ART_DESK_SSH || 'cg-ecs';
const remoteRoot = (process.env.ART_DESK_REMOTE_ROOT || '/opt/art-desk').replace(/\/+$/, '');
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const mirror = path.join(repoRoot, '.tmp', 'art-desk-remote');
const uploadDir = `/tmp/art-desk-remote/${randomUUID()}`;
const sshOpts = ['-o', 'BatchMode=yes', '-o', 'ServerAliveInterval=30', '-o', 'ServerAliveCountMax=3'];

function run(cmd, argv, options = {}) {
  const result = spawnSync(cmd, argv, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options });
  if (result.error) throw result.error;
  return result;
}
const ssh = (script, options) => run('ssh', [...sshOpts, host, script], options);
function scp(from, to) {
  const result = run('scp', ['-q', ...sshOpts, from, to]);
  if (result.status !== 0) throw new Error(`scp 失败 ${from} -> ${to}: ${result.stderr.trim()}`);
}

const args = process.argv.slice(2);
if (!args.length) { process.stderr.write('用法: remote-cli.mjs <cli.mjs 的子命令与参数>\n'); process.exit(2); }

// 本机文件参数上传，--out 映射到远端临时文件，结束后拉回。
const uploads = [];
const pullBack = [];
const remoteArgs = args.map((arg, index) => {
  if (args[index - 1] === '--out') {
    const remote = `${uploadDir}/out-${path.basename(arg)}`;
    pullBack.push([remote, path.resolve(arg)]);
    return remote;
  }
  if (arg.startsWith('--') || !/\.(json|png)$/i.test(arg)) return arg;
  const local = path.resolve(arg);
  if (!fs.existsSync(local) || !fs.statSync(local).isFile()) return arg;
  const remote = `${uploadDir}/${uploads.length}-${path.basename(local)}`;
  uploads.push([local, remote]);
  return remote;
});

let code = 1;
try {
  if (uploads.length || pullBack.length) {
    const made = ssh(`mkdir -p '${uploadDir}'`);
    if (made.status !== 0) throw new Error(`远端建目录失败: ${made.stderr.trim()}`);
    for (const [local, remote] of uploads) scp(local, `${host}:${remote}`);
  }

  // 参数整体 base64 传过去，避免中文和引号在 Windows → SSH → sh 之间被转坏。
  const payload = Buffer.from(JSON.stringify(remoteArgs), 'utf8').toString('base64');
  const node = `node -e "process.argv=[process.argv[0],'cli.mjs',...JSON.parse(Buffer.from('${payload}','base64').toString('utf8'))];import('./art-desk/server/cli.mjs')"`;
  // 无 pty 的 SSH 断线时远端收不到 SIGHUP，wait 会变孤儿、照样领走工单。
  // $PPID 是本连接的 sshd 会话进程：它一退出就杀掉 node。
  const script = `cd '${remoteRoot}' && sp=$PPID && { ${node} & p=$!; (while kill -0 $sp 2>/dev/null; do sleep 2; done; kill $p 2>/dev/null) & w=$!; wait $p; c=$?; kill $w 2>/dev/null; exit $c; }`;
  const result = ssh(script, { stdio: ['ignore', 'pipe', 'inherit'] });
  code = result.status ?? 1;

  // 输出里出现的线上文件拉回本机镜像目录，路径改写成本机路径。
  const escaped = remoteRoot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`${escaped}/[^"\\s,\\]}]+\\.(?:png|json)`, 'g');
  const stdout = result.stdout.replace(pattern, (remote) => {
    const local = path.join(mirror, ...remote.slice(remoteRoot.length + 1).split('/'));
    fs.mkdirSync(path.dirname(local), { recursive: true });
    try { scp(`${host}:${remote}`, local); return local.replaceAll('\\', '/'); } catch { return remote; }
  });
  process.stdout.write(stdout);

  for (const [remote, local] of pullBack) {
    try { fs.mkdirSync(path.dirname(local), { recursive: true }); scp(`${host}:${remote}`, local); } catch (error) { if (code === 0) throw error; }
  }
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  code = code || 1;
} finally {
  if (uploads.length || pullBack.length) ssh(`rm -rf '${uploadDir}'`);
}
process.exit(code);
