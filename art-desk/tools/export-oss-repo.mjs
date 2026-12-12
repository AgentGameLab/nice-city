#!/usr/bin/env node
/**
 * 一键纯净开源仓导出脚本（零外部依赖 Node 20+ ESM）
 *
 * 将当前开发仓库导出为 100% 干净、可直接发布至公开 GitHub（AgentGameLab/nice-city）的目录：
 * - 自动排除所有私有 IP（mama-*）、禁止再分发素材（polyfork / teardown-vault）、运行态与秘密文件；
 * - 将 art-desk/README.oss.md -> README.md、art-desk/CONTRIBUTING.oss.md -> CONTRIBUTING.md、
 *   art-desk/LICENSE.oss -> LICENSE 提升写入导出根目录；
 * - 导出完成后自动运行 oss-hygiene-check.mjs 对目标目录审计，若 findings > 0 则以退出码 1 响亮失败！
 *
 * 用法：
 *   node art-desk/tools/export-oss-repo.mjs [--out E:/project/nice-city-oss] [--source <repoRoot>]
 */

import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditOssHygiene, isInternalOssPath, PRIVATE_RUNTIME_PATH } from './oss-hygiene-check.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_SOURCE_DIR = path.resolve(__dirname, '../..');
const DEFAULT_OUT_DIR = path.resolve('E:/project/nice-city-oss');

const EXCLUDED_SEGMENT_NAMES = new Set([
  '.git',
  '.tmp',
  '.claude',
  '.visual-comparison.json',
  'node_modules',
  'teardown-vault',
  'polyfork',
]);

const EXCLUDED_REL_PATTERNS = [
  /(?:^|\/)mama-[^/]+(?:\/|$)/i,
  /^art-desk\/src\/objects\/sdf-char\.js$/i,
  // 此测试依赖内部愿望语料。
  /^art-desk\/server\/test\/wish\.test\.mjs$/i,
  // 私有运行时数据、环境密钥与凭据
  /(?:^|\/)\.env(?:\.[^/]+)?$/i,
  /(?:^|\/)[^/]*\.env(?:\.[^/]+)?$/i,
  /(?:^|\/)auth\.json$/i,
  PRIVATE_RUNTIME_PATH,
  /(?:^|\/)(?:id_rsa|.*\.pem)$/i,
  // 内部仓根 README / CLAUDE / AGENTS 等改由 OSS 门面取代或剥离
  /^(?:README|CLAUDE|AGENTS)\.md$/i,
  /^art-desk\/(?:README\.oss\.md|CONTRIBUTING\.oss\.md|LICENSE\.oss)$/,
];

// 保留公开规则，去掉两处指向内部文档的引用。其余文本仍须通过独立审计。
const OSS_TEXT_TRANSFORMS = new Map([
  ['.gitignore', (text) => text.replace(/^# [^\r\n]*art-desk\/docs\/GOAL[.]md\r?\n/m, '')],
  ['art-desk/CONTRACT.md', (text) => text.replace('完成态见 `docs/GOAL' + '.md`。', '')],
]);

const OSS_PROMOTIONS = [
  { src: 'art-desk/README.oss.md', dest: 'README.md' },
  { src: 'art-desk/CONTRIBUTING.oss.md', dest: 'CONTRIBUTING.md' },
  { src: 'art-desk/LICENSE.oss', dest: 'LICENSE' },
];

export function parseCliArgs(argv) {
  let outDir = DEFAULT_OUT_DIR;
  let sourceDir = DEFAULT_SOURCE_DIR;
  let quiet = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--out' && argv[i + 1]) {
      outDir = path.resolve(argv[++i]);
    } else if (arg.startsWith('--out=')) {
      outDir = path.resolve(arg.slice('--out='.length));
    } else if (arg === '--source' && argv[i + 1]) {
      sourceDir = path.resolve(argv[++i]);
    } else if (arg.startsWith('--source=')) {
      sourceDir = path.resolve(arg.slice('--source='.length));
    } else if (arg === '--quiet') {
      quiet = true;
    } else if (arg === '--help' || arg === '-h') {
      return { help: true, outDir, sourceDir, quiet };
    }
  }
  return { help: false, outDir, sourceDir, quiet };
}

export function shouldExcludeRelPath(relPath) {
  const normalized = String(relPath || '').replaceAll('\\', '/').replace(/^\/+/, '');
  if (!normalized) return false;
  if (isInternalOssPath(normalized)) return true;
  const segments = normalized.split('/');
  for (const seg of segments) {
    if (EXCLUDED_SEGMENT_NAMES.has(seg)) return true;
    if (/^\.tmp-/i.test(seg)) return true;
  }
  for (const re of EXCLUDED_REL_PATTERNS) {
    if (re.test(normalized)) return true;
  }
  return false;
}

function assertSafeTargetDir(sourceDir, outDir) {
  const srcResolved = path.resolve(sourceDir);
  const outResolved = path.resolve(outDir);
  const parsed = path.parse(outResolved);
  if (outResolved === parsed.root) {
    throw new Error(`Refusing to export into filesystem root: ${outResolved}`);
  }
  const relFromOutToSrc = path.relative(outResolved, srcResolved);
  if (relFromOutToSrc === '' || (!relFromOutToSrc.startsWith('..') && !path.isAbsolute(relFromOutToSrc))) {
    throw new Error(`Refusing to export into source directory or its parent: out=${outResolved}, source=${srcResolved}`);
  }
  const relFromSrcToOut = path.relative(srcResolved, outResolved);
  if (!relFromSrcToOut.startsWith('..') && !path.isAbsolute(relFromSrcToOut)) {
    throw new Error(`Refusing to export inside source repository tree: out=${outResolved}, source=${srcResolved}`);
  }
}

async function copyTreeFiltered(currentSrcDir, rootSrcDir, outDir, stats, fileQueue) {
  const entries = await fs.readdir(currentSrcDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(currentSrcDir, entry.name);
    const rel = path.relative(rootSrcDir, srcPath).replaceAll('\\', '/');
    if (shouldExcludeRelPath(rel)) {
      stats.excluded.push(rel);
      continue;
    }
    const destPath = path.join(outDir, rel);
    if (entry.isDirectory()) {
      await fs.mkdir(destPath, { recursive: true });
      stats.dirsCopied += 1;
      await copyTreeFiltered(srcPath, rootSrcDir, outDir, stats, fileQueue);
    } else if (entry.isFile()) {
      fileQueue.push({ srcPath, destPath, transform: OSS_TEXT_TRANSFORMS.get(rel) });
    }
  }
}

async function copyFilesConcurrent(fileQueue, concurrency = 16) {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, fileQueue.length) }, async () => {
    while (cursor < fileQueue.length) {
      const idx = cursor++;
      const { srcPath, destPath, transform } = fileQueue[idx];
      if (transform) await fs.writeFile(destPath, transform(await fs.readFile(srcPath, 'utf8')), 'utf8');
      else await fs.copyFile(srcPath, destPath);
    }
  });
  await Promise.all(workers);
}

export async function exportOssRepo({ sourceDir = DEFAULT_SOURCE_DIR, outDir = DEFAULT_OUT_DIR } = {}) {
  const resolvedSource = path.resolve(sourceDir);
  const resolvedOut = path.resolve(outDir);
  assertSafeTargetDir(resolvedSource, resolvedOut);

  // 验证三份 OSS 门面模板文件存在
  for (const item of OSS_PROMOTIONS) {
    const absSrc = path.join(resolvedSource, item.src);
    if (!fsSync.existsSync(absSrc)) {
      throw new Error(`Missing required OSS template file: ${absSrc}`);
    }
  }

  // 重置目标导出目录，避免历史残留污染
  await fs.rm(resolvedOut, { recursive: true, force: true });
  await fs.mkdir(resolvedOut, { recursive: true });

  const stats = {
    sourceDir: resolvedSource,
    outDir: resolvedOut,
    dirsCopied: 0,
    filesCopied: 0,
    excluded: [],
    promoted: [],
  };

  const fileQueue = [];
  await copyTreeFiltered(resolvedSource, resolvedSource, resolvedOut, stats, fileQueue);
  await copyFilesConcurrent(fileQueue, 16);
  stats.filesCopied = fileQueue.length;

  // 将 README.oss.md / CONTRIBUTING.oss.md / LICENSE.oss 提升写入导出根目录
  for (const item of OSS_PROMOTIONS) {
    const absSrc = path.join(resolvedSource, item.src);
    const absDest = path.join(resolvedOut, item.dest);
    await fs.copyFile(absSrc, absDest);
    stats.promoted.push({ from: item.src, to: item.dest });
  }

  // 强制执行开源卫生与隔离审计
  const audit = await auditOssHygiene(resolvedOut);
  const result = {
    ok: Boolean(audit.ok && audit.totalFindings === 0),
    sourceDir: stats.sourceDir,
    outDir: stats.outDir,
    filesCopied: stats.filesCopied,
    dirsCopied: stats.dirsCopied,
    excludedCount: stats.excluded.length,
    excludedSamples: stats.excluded,
    promoted: stats.promoted,
    audit,
  };

  return result;
}

const isMain = import.meta.main ?? (
  process.argv[1]
  && fsSync.existsSync(process.argv[1])
  && fsSync.realpathSync(process.argv[1]) === fsSync.realpathSync(__filename)
);

if (isMain) {
  const cli = parseCliArgs(process.argv.slice(2));
  if (cli.help) {
    process.stdout.write(`Usage: node art-desk/tools/export-oss-repo.mjs [--out <dir>] [--source <dir>] [--quiet]\n`);
    process.exitCode = 0;
  } else {
    try {
      const report = await exportOssRepo({ sourceDir: cli.sourceDir, outDir: cli.outDir });
      if (!cli.quiet) {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      }
      if (!report.ok) {
        process.stderr.write(
          `[FAIL-LOUD] OSS hygiene audit failed with ${report.audit.totalFindings} finding(s) in ${report.outDir}!\n`,
        );
        process.exitCode = 1;
      } else {
        process.exitCode = 0;
      }
    } catch (err) {
      process.stderr.write(`[ERROR] export-oss-repo failed: ${err.message}\n`);
      process.exitCode = 1;
    }
  }
}
