import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from '../vendor/three/build/three.webgpu.js';
import { buildBotany } from '../src/haven/botany.js';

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
