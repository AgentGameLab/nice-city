#!/usr/bin/env node
// Node only. The browser imports the generated resource strings and the small Fluent runtime.
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { atomicWrite } from '../server/lib/common.mjs';
import { FluentParser } from '../vendor/fluent/syntax/parser.js';
import { FluentBundle, FluentResource } from '../vendor/fluent/bundle/index.js';

const folder = fileURLToPath(new URL('../src/ugc/locales/', import.meta.url));
const output = path.join(folder, 'resources.generated.js');

function inspect(node, vars, refs) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'VariableReference') vars.add('$' + node.id.name);
  if (node.type === 'MessageReference' || node.type === 'TermReference') {
    const key = (node.type === 'TermReference' ? '-' : '') + node.id.name;
    refs.add(key + (node.attribute ? '.' + node.attribute.name : ''));
  }
  if (node.type === 'FunctionReference' && !['NUMBER', 'DATETIME'].includes(node.id.name)) {
    throw new Error('Unsupported Fluent function: ' + node.id.name);
  }
  for (const child of Object.values(node)) inspect(child, vars, refs);
}

function schema(locale, source) {
  // FluentResource intentionally recovers from broken entries. The full parser records Junk.
  const ast = new FluentParser().parse(source);
  const runtime = new FluentResource(source);
  const entries = new Map();
  for (const entry of runtime.body) {
    if (entries.has(entry.id)) throw new SyntaxError(locale + '.ftl: Duplicate entry ' + entry.id);
    entries.set(entry.id, entry);
  }
  const patterns = new Map();
  const fail = (node, reason) => {
    const line = source.slice(0, node.span.start).split('\n').length;
    throw new SyntaxError(locale + '.ftl:' + line + ' ' + reason);
  };

  function register(key, pattern) {
    if (patterns.has(key)) fail(pattern, 'Duplicate pattern ' + key);
    const vars = new Set();
    const refs = new Set();
    inspect(pattern, vars, refs);
    patterns.set(key, { pattern, vars, refs });
  }

  for (const node of ast.body) {
    if (node.type === 'Junk') {
      const issue = node.annotations[0];
      fail(issue, issue.code + ' ' + issue.message);
    }
    if (node.type !== 'Message' && node.type !== 'Term') continue;
    const key = (node.type === 'Term' ? '-' : '') + node.id.name;
    const entry = entries.get(key);
    if (!entry || (entry.value == null) !== (node.value == null)) fail(node, 'Runtime skipped ' + key);
    if (node.value) register(key, node.value);
    for (const attr of node.attributes) {
      const id = key + '.' + attr.id.name;
      if (!Object.hasOwn(entry.attributes, attr.id.name)) fail(attr, 'Runtime skipped ' + id);
      register(id, attr.value);
    }
  }
  if (!patterns.size) throw new Error('Empty Fluent resource: ' + locale);
  const errors = new FluentBundle(locale).addResource(runtime);
  if (errors.length) throw new Error(locale + '.ftl: ' + errors[0].message);

  // Message references share the caller's variables. Term parameters stay local to the term.
  const resolved = new Map();
  const active = new Set();
  function resolve(key) {
    if (resolved.has(key)) return resolved.get(key);
    const { pattern, vars, refs } = patterns.get(key);
    if (active.has(key)) fail(pattern, 'Cyclic reference ' + key);
    active.add(key);
    for (const ref of refs) {
      if (!patterns.has(ref)) fail(pattern, 'Missing reference ' + ref + ' from ' + key);
      const inherited = resolve(ref);
      if (!ref.startsWith('-')) for (const v of inherited) vars.add(v);
    }
    active.delete(key);
    resolved.set(key, vars);
    return vars;
  }
  return new Map([...patterns.keys()].map(key => [key, [...resolve(key)].sort().join(',')]));
}

export function validateCatalogs(sources) {
  const canonical = schema('en', sources.en);
  for (const [locale, source] of Object.entries(sources)) {
    if (locale === 'en') continue;
    const actual = schema(locale, source);
    for (const key of new Set([...canonical.keys(), ...actual.keys()])) {
      if (!actual.has(key)) throw new Error(locale + '.ftl: missing ' + key);
      if (!canonical.has(key)) throw new Error(locale + '.ftl: unexpected ' + key);
      if (canonical.get(key) !== actual.get(key)) {
        throw new Error(locale + '.ftl: variables for ' + key + ' differ from en: ' +
          actual.get(key) + ' vs ' + canonical.get(key));
      }
    }
  }
}

async function generate() {
  const sources = Object.create(null);
  for (const file of (await readdir(folder)).filter(name => name.endsWith('.ftl')).sort()) {
    const lang = path.basename(file, '.ftl');
    if (new Intl.Locale(lang).baseName !== lang) throw new Error('Invalid locale filename ' + file);
    sources[lang] = (await readFile(path.join(folder, file), 'utf8')).replaceAll('\r\n', '\n');
  }
  for (const lang of ['en', 'ja', 'zh-CN']) {
    if (!sources[lang]) throw new Error('Missing ' + lang + '.ftl');
  }
  validateCatalogs(sources);
  return '// Generated by node art-desk/tools/build-fluent.mjs. Edit the .ftl files beside this file.\n' +
    'export const resources = Object.freeze(' + JSON.stringify(sources, null, 2) + ');\n';
}

export async function checkFluent() {
  const generated = await generate();
  const current = await readFile(output, 'utf8');
  if (current.replaceAll('\r\n', '\n') !== generated) {
    throw new Error('Stale Fluent resources. Run node art-desk/tools/build-fluent.mjs');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length === 0) await atomicWrite(output, await generate());
  else if (args.length !== 1 || args[0] !== '--check') throw new Error('Usage: node build-fluent.mjs [--check]');
  await checkFluent();
  console.log('Fluent syntax, references, locale parity and generated resources verified.');
}
