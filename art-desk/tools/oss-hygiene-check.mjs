#!/usr/bin/env node
// 开源仓发布前自动化卫生与隔离审计脚本（零外部依赖 Node 20+）
// 用途：防止第三方禁止再分发素材（polyfork/teardown-vault）、内部未上线游戏 IP（mama-*）或私有金矿/凭据误入公开开源仓。
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const INTERNAL_PATH = /^art-desk\/(?:deploy|dist|pipelines|skills)(?:\/|$)|^art-desk\/scenes\/(?:mama[-]house|tokyo|open-world(?:-2)?)\.json$|^art-desk\/docs\/(?:nano3-art-desk-pipeline\.md|legal\/CREATOR-DEVELOPER-AGREEMENT-DRAFT\.md)$/i;
const INTERNAL_KEYWORD = /ai-model-data-demand[-]research|open-ugc-platform[-]plan|LAUNCH[-]RUNBOOK|nginx[-]agentgamelab|\u6bdb\u797a\u665f|mama[-]house|character[-]blueprint|wish[-]ledger|GOAL[.]md/i;

export function isInternalOssPath(relative) {
  return INTERNAL_PATH.test(relative) || INTERNAL_KEYWORD.test(relative);
}

// UGC_STATE_DIR may be outside .state. The snapshot, its WAL, backups and
// atomicWrite's PID.timestamp.nonce.tmp siblings all carry private records.
export const PRIVATE_RUNTIME_PATH = /(?:^|\/)(?:private-vault|\.state|ugc-v4-store\.json(?:\.[^/]*)?)(?:\/|$)/i;

const FORBIDDEN_PATH_PATTERNS = [
  { name: 'polyfork-asset', re: /(?:^|\/)polyfork(?:\/|$)/i },
  { name: 'teardown-vault', re: /teardown-vault/i },
  { name: 'internal-mama-ip', re: /(?:^|\/)(?:mama-[^/]+|sdf-char\.js)(?:\/|$)/i },
  { name: 'private-vault-data', re: PRIVATE_RUNTIME_PATH },
  { name: 'secret-config', re: /(?:^|\/)(?:\.env(?:\.[^/]+)?|auth\.json|id_rsa|.*\.pem)$/i },
];

const IGNORE_DIRS = new Set(['.git', 'node_modules', '.tmp']);

async function walk(dir, rootDir, hits) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(rootDir, full).replaceAll('\\', '/');
    if (isInternalOssPath(rel)) {
      hits.push({ rule: 'internal-open-core-path', path: rel });
      continue;
    }
    for (const rule of FORBIDDEN_PATH_PATTERNS) {
      if (rule.re.test(rel)) {
        hits.push({ rule: rule.name, path: rel });
      }
    }
    if (entry.isDirectory()) {
      await walk(full, rootDir, hits);
    } else if (entry.isFile()) {
      const data = await fs.readFile(full);
      if (!data.includes(0) && INTERNAL_KEYWORD.test(data.toString('utf8'))) {
        hits.push({ rule: 'internal-open-core-content', path: rel });
      }
    }
  }
}

export async function auditOssHygiene(rootDir) {
  const hits = [];
  await walk(rootDir, rootDir, hits);
  return { ok: hits.length === 0, rootDir, totalFindings: hits.length, findings: hits };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const target = path.resolve(process.argv[2] || process.cwd());
  const report = await auditOssHygiene(target);
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.ok ? 0 : 1;
}
