// Explicit integration test. Run with Node and Blender 5.1 available.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { inspectAssembly } from './wishdesk-contract.mjs';

const tools = fileURLToPath(new URL('.', import.meta.url));
const blender = process.env.BLENDER_BIN || 'blender';
const temp = resolve(tools, '../../.tmp');
mkdirSync(temp, { recursive: true });
const dir = mkdtempSync(join(temp, 'assembly-'));
const cli = ['--background', '--factory-startup', '--disable-autoexec', '--python-exit-code', '1'];
const exporter = join(tools, 'blender-assembly.py');

function run(file, args, expected = 0) {
  const proc = spawnSync(file, args, { encoding: 'utf8', timeout: 60_000, windowsHide: true, cwd: dir,
    env: { ...process.env, TEMP: dir, TMP: dir, TMPDIR: dir } });
  if (proc.error) throw proc.error;
  const output = proc.stdout + proc.stderr;
  assert.equal(proc.status, expected, output);
  return output;
}

test('Blender scene to editable public assembly via standard pack CLI', () => {
  run(blender, [...cli, '--python', join(tools, 'blender-assembly-example.py'), '--', 'bells.blend']);
  const args = [...cli, 'bells.blend', '--python', exporter, '--', '--out', 'params.json'];
  run(blender, args);
  const raw = readFileSync(join(dir, 'params.json'), 'utf8');
  assert.doesNotMatch(raw, /Bell |Jade ceramic|\.blend|\.py|\.mjs/);
  const params = JSON.parse(raw);
  const { parts, materials } = params.pack;
  const posts = parts.find(p => p.form === 'block');
  assert.deepEqual(posts.size, [.11, 1.48, .16]);
  assert.deepEqual(posts.copies.map(c => c.yaw).sort((a, b) => a - b), [-12, 12]);
  assert.equal(parts.find(p => p.form === 'lathe' && p.segments === 20).copies.length, 5);
  assert.equal(parts.find(p => p.form === 'rail' && p.points.length > 2).points.length, 25);
  assert.ok(materials.some(m => m.emit === 1.4));
  assert.ok(materials.some(m => m.clearcoat === .65 && m.color === '#1b8b86'));
  assert.deepEqual(inspectAssembly(params).trianglesByLevel, [3200, 1612, 1092]);
  const summary = JSON.parse(run(process.execPath, [
    join(tools, 'wishdesk-pack.mjs'), 'params.json', 'ops.json', 'bells', '8', '0', '8',
  ]));
  assert.equal(summary.instances, 15);
  assert.equal(summary.cost.drawCalls, 3);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'ops.json'))).ops[0].node.params, params);
  assert.match(run(blender, args, 1), /FileExistsError/);
  assert.equal(readFileSync(join(dir, 'params.json'), 'utf8'), raw);
});

test('Blender unit conversion, collection selection and Z-up axis mapping', () => {
  const setup = [
    'import bpy',
    'bpy.context.scene.unit_settings.system = "METRIC"',
    'bpy.context.scene.unit_settings.scale_length = 0.01',
    'bpy.context.object.scale = (25, 50, 75)',
    'bpy.context.view_layer.update()',
  ].join('\n');
  run(blender, [...cli, '--python-expr', setup, '--python', exporter, '--', '--selected', '--out', 'centimeters.json']);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'centimeters.json'))).size, [.5, 1.5, 1]);
});

test('Blender rejects unsupported geometry and linked materials with no partial output', () => {
  const setup = [
    'import bpy',
    'tree = bpy.context.object.active_material.node_tree',
    'image = tree.nodes.new("ShaderNodeTexImage")',
    'tree.links.new(image.outputs["Color"], tree.nodes.get("Principled BSDF").inputs["Base Color"])',
    'bpy.ops.mesh.primitive_monkey_add()',
    'bpy.context.object.name = "Sculpted mesh"',
  ].join('\n');
  const error = run(blender, [...cli, '--python-expr', setup, '--python', exporter, '--', '--out', 'invalid.json'], 1);
  assert.match(error, /Sculpted mesh:/);
  assert.match(error, /Cube: linked shader inputs/);
  assert.equal(existsSync(join(dir, 'invalid.json')), false);
});
