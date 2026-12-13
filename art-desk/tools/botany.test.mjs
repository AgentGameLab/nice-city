import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from '../vendor/three/build/three.webgpu.js';
import { buildBotany } from '../src/haven/botany.js';
import { buildQuay } from '../src/haven/harbor.js';

function build(kind, seed) {
  return buildBotany(T, { kind, seed, tint: '#ffccee' }, (name, options) => {
    assert.ok(name === 'wood' || name === 'rock');
    assert.equal(options.vertexColors, true);
    return new T.MeshStandardMaterial(options);
  });
}

for (const [kind, x, y, z, triangles] of [
  ['grove', 5, 13, 5, 22000],
  ['crag', 7, 12, 7, 22000],
  ['garden', 2.5, 2.5, 1.5, 10000],
]) {
  test(kind + ' has bounded geometry, valid attributes and stable wind anchors', () => {
    const lot = new T.Box3(new T.Vector3(-x, 0, -z), new T.Vector3(x, y, z));
    for (const seed of [0, 1, 18, 97, 987654321, 0xffffffff]) {
      const group = build(kind, seed);
      const box = new T.Box3().setFromObject(group);
      assert.ok(lot.containsBox(box));
      assert.equal(box.min.y, 0);
      assert.ok(group.children.length < 8);
      if (kind === 'garden') assert.deepEqual(group.userData.colliders, []);
      if (kind === 'grove') {
        const trunks = group.userData.colliders;
        assert.equal(trunks.length, seed & 1 ? 1 : 3);
        const wood = group.getObjectByName('bark').geometry.attributes.position;
        for (const { minX, minZ, maxX, maxZ } of trunks) {
          let rooted = false;
          for (let i = 0; i < wood.count; i++) {
            if (wood.getY(i) > .12) continue;
            const px = wood.getX(i), pz = wood.getZ(i);
            if (px >= minX && px <= maxX && pz >= minZ && pz <= maxZ) {
              rooted = true;
              break;
            }
          }
          assert.ok(rooted, 'trunk collision has to coincide with a root');
        }
      }
      let faces = 0;
      const foliage = group.getObjectByName('foliage');
      assert.ok(foliage.material.alphaTest > 0);
      assert.ok(foliage.material.positionNode);
      const pos = foliage.geometry.attributes.position;
      const version = pos.version;
      group.userData.havenTick(4);
      assert.equal(pos.version, version);
      for (const { geometry: g } of group.children) {
        faces += g.index.count / 3;
        const count = g.attributes.position.count;
        for (const key of ['position', 'color', 'uv', 'normal']) {
          assert.equal(g.attributes[key].count, count);
          assert.ok(g.attributes[key].array.every(Number.isFinite));
        }
        if (g.attributes.flex) {
          const flex = g.attributes.flex;
          assert.equal(flex.count, count);
          assert.ok(flex.array.some(v => v > 0));
          assert.ok(flex.array.some(v => v === 0));
        }
        assert.ok(g.index.array.every(i => i < count));
      }
      assert.ok(faces <= triangles, kind + ' exceeded its triangle budget at seed ' + seed);
    }
  });

  test(kind + ' repeats by seed, sharing the atlas but not geometry', () => {
    const first = build(kind, 42).getObjectByName('foliage');
    const next = build(kind, 42).getObjectByName('foliage');
    assert.notEqual(first.geometry, next.geometry);
    assert.equal(first.material.map, next.material.map);
    for (const [name, attr] of Object.entries(first.geometry.attributes)) {
      assert.deepEqual(attr.array, next.geometry.attributes[name].array);
    }
    const other = build(kind, 43).getObjectByName('foliage');
    assert.notDeepEqual(first.geometry.attributes.position.array, other.geometry.attributes.position.array);
  });
}

test('the same wind moves folded blades and reeds without detaching the roots', () => {
  const garden = build('garden', 13);
  const blades = garden.getObjectByName('blades');
  const foliage = garden.getObjectByName('foliage');
  assert.equal(blades.material.positionNode, foliage.material.positionNode);
  const data = foliage.material.map.image.data;
  assert.equal(data[3], 0);
  assert.ok(data[1] > 100, 'mip filtering needs non-black RGB outside the cutout');
  const ray = new T.Raycaster(new T.Vector3(), new T.Vector3(0, 1, 0), 0, .05);
  for (const seed of [4, 5, 6, 7, 8, 9]) {
    const quay = buildQuay(T, { seed, kind: 'quay' }, (name, opts) =>
      new T.MeshStandardMaterial({ ...opts, side: T.DoubleSide }));
    quay.updateMatrixWorld(true);
    const rock = quay.getObjectByName('quay-rock');
    const shore = quay.getObjectByName('foreshore');
    const rushes = shore.getObjectByName('rushes');
    const reeds = shore.getObjectByName('reeds');
    assert.equal(reeds.material, foliage.material);
    assert.equal(rushes.material, blades.material);
    assert.equal(new T.Box3().setFromObject(shore.getObjectByName('tidemark')).min.y, 0);
    for (const mesh of [reeds, rushes]) {
      const { position, flex } = mesh.geometry.attributes;
      assert.equal(flex.count, position.count);
      for (let i = 0; i < position.count; i++) {
        const x = Math.abs(position.getX(i)), z = position.getZ(i), gust = flex.getX(i);
        assert.ok(x + gust <= 8 && x - gust >= 3.4 && z + gust <= 8 && z - gust >= 5.6);
      }
    }
    // Every pair of anchored sprig vertices straddles its point of
    // attachment. Hanging herbs root exactly on a seam, the rest just below.
    const sprigs = reeds.geometry.attributes;
    for (let i = 0; i < sprigs.position.count; i += 2) {
      if (sprigs.flex.getX(i)) continue;
      ray.ray.origin.fromBufferAttribute(sprigs.position, i)
        .lerp(new T.Vector3().fromBufferAttribute(sprigs.position, i + 1), .5)
        .applyMatrix4(reeds.matrixWorld);
      ray.ray.origin.y -= .005;
      assert.ok(ray.intersectObject(rock).length, 'detached sprig at seed ' + seed);
    }
    const { position, flex } = rushes.geometry.attributes;
    // Each spike has five rings of four vertices. Its first ring must be
    // embedded just below the actual cap, even on the rotated bank.
    for (let i = 0; i < position.count; i += 20) {
      assert.equal(flex.getX(i), 0);
      assert.ok(flex.getX(i + 16) > 0);
      ray.ray.origin.fromBufferAttribute(position, i)
        .lerp(new T.Vector3().fromBufferAttribute(position, i + 2), .5)
        .applyMatrix4(rushes.matrixWorld);
      assert.ok(ray.intersectObject(rock).length, 'floating rush at seed ' + seed);
    }
  }
});
