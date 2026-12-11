// 纯 JS 高性能按材质合批工具（零外部依赖，兼容浏览器 WebGPU 与 Node 测试）
// 把一个 Group 内共享相同 Material 的静态子 Mesh 合并为 1 个 BufferGeometry，
// 将 50~200 个碎片 Draw Call 压缩到 2~8 个，同时 100% 保持原世界/局部变换与法线/UV/顶点色。

export function mergeStaticGroupByMaterial(THREE, group, { keepName = true, recursive = false } = {}) {
  if (!group || !group.children || group.children.length === 0) return group;
  group.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(group.matrixWorld).invert();

  const buckets = new Map();
  const toRemove = [];

  const collect = (node) => {
    for (const child of [...node.children]) {
      if (child.isGroup && recursive && !/^slot_|^pivot_/.test(child.name || '')) {
        collect(child);
        continue;
      }
      if (!child.isMesh || child.isInstancedMesh || !child.geometry) continue;
      const mat = child.material;
      if (!mat || Array.isArray(mat)) continue;
      const geo = child.geometry;
      if (!geo.attributes?.position) continue;

      const hasUv = !!geo.attributes.uv;
      const hasColor = !!geo.attributes.color;
      const key = `${mat.uuid}|${child.castShadow ? 1 : 0}|${child.receiveShadow ? 1 : 0}|${hasUv ? 1 : 0}|${hasColor ? 1 : 0}`;
      let b = buckets.get(key);
      if (!b) {
        b = { mat, castShadow: child.castShadow, receiveShadow: child.receiveShadow, hasUv, hasColor, items: [] };
        buckets.set(key, b);
      }
      const localMat = new THREE.Matrix4().multiplyMatrices(invRoot, child.matrixWorld);
      b.items.push({ mesh: child, parent: node, localMat });
    }
  };
  collect(group);

  let mergedCount = 0;
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const normalMat = new THREE.Matrix3();

  for (const b of buckets.values()) {
    if (b.items.length <= 1) continue; // 单个 Mesh 无需合并

    let totalVerts = 0;
    let totalIndices = 0;
    for (const { mesh } of b.items) {
      const g = mesh.geometry;
      const vc = g.attributes.position.count;
      totalVerts += vc;
      totalIndices += g.index ? g.index.count : vc;
    }

    const posArr = new Float32Array(totalVerts * 3);
    const normArr = new Float32Array(totalVerts * 3);
    const uvArr = b.hasUv ? new Float32Array(totalVerts * 2) : null;
    const colArr = b.hasColor ? new Float32Array(totalVerts * 3) : null;
    const idxArr = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);

    let vOff = 0;
    let iOff = 0;

    for (const { mesh, parent: itemParent, localMat } of b.items) {
      const g = mesh.geometry;
      const pos = g.attributes.position;
      if (!g.attributes.normal) g.computeVertexNormals();
      const norm = g.attributes.normal;
      const uv = b.hasUv ? g.attributes.uv : null;
      const col = b.hasColor ? g.attributes.color : null;
      const vc = pos.count;

      normalMat.getNormalMatrix(localMat);
      // 检查是否含负缩放（镜像翻转），若是则翻转三角绕序保证外法向一致
      const det = localMat.determinant();
      const flipWinding = det < 0;

      for (let i = 0; i < vc; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(localMat);
        posArr[(vOff + i) * 3] = v.x;
        posArr[(vOff + i) * 3 + 1] = v.y;
        posArr[(vOff + i) * 3 + 2] = v.z;

        n.fromBufferAttribute(norm, i).applyMatrix3(normalMat).normalize();
        normArr[(vOff + i) * 3] = n.x;
        normArr[(vOff + i) * 3 + 1] = n.y;
        normArr[(vOff + i) * 3 + 2] = n.z;

        if (uvArr && uv) {
          uvArr[(vOff + i) * 2] = uv.getX(i);
          uvArr[(vOff + i) * 2 + 1] = uv.getY(i);
        }
        if (colArr && col) {
          colArr[(vOff + i) * 3] = col.getX(i);
          colArr[(vOff + i) * 3 + 1] = col.getY(i);
          colArr[(vOff + i) * 3 + 2] = col.getZ(i);
        }
      }

      if (g.index) {
        const src = g.index.array;
        const ic = src.length;
        for (let i = 0; i < ic; i += 3) {
          idxArr[iOff + i] = src[i] + vOff;
          idxArr[iOff + i + 1] = src[flipWinding ? i + 2 : i + 1] + vOff;
          idxArr[iOff + i + 2] = src[flipWinding ? i + 1 : i + 2] + vOff;
        }
        iOff += ic;
      } else {
        for (let i = 0; i < vc; i += 3) {
          idxArr[iOff + i] = vOff + i;
          idxArr[iOff + i + 1] = vOff + (flipWinding ? i + 2 : i + 1);
          idxArr[iOff + i + 2] = vOff + (flipWinding ? i + 1 : i + 2);
        }
        iOff += vc;
      }

      vOff += vc;
      toRemove.push({ mesh, parent: itemParent });
    }

    const mergedGeo = new THREE.BufferGeometry();
    mergedGeo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
    mergedGeo.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
    if (uvArr) mergedGeo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
    if (colArr) mergedGeo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
    mergedGeo.setIndex(new THREE.BufferAttribute(idxArr, 1));
    mergedGeo.computeBoundingSphere();

    const mergedMesh = new THREE.Mesh(mergedGeo, b.mat);
    mergedMesh.name = keepName ? `${group.name || 'batch'}_merged_${mergedCount++}` : `merged_${mergedCount++}`;
    mergedMesh.castShadow = b.castShadow;
    mergedMesh.receiveShadow = b.receiveShadow;
    group.add(mergedMesh);
  }

  for (const { mesh, parent } of toRemove) {
    (parent || group).remove(mesh);
    try { mesh.geometry.dispose(); } catch { /* ignore */ }
  }
  return group;
}

/** 递归对每个子槽位组内部做按材质合批（合并嵌套装饰子组，绝不跨 slot_* / pivot_* 枢轴合并！） */
export function mergeSlotsInPlace(THREE, root) {
  mergeStaticGroupByMaterial(THREE, root, { recursive: true });
  for (const child of root.children) {
    if (child.isGroup && /^slot_|^pivot_/.test(child.name || '')) {
      mergeSlotsInPlace(THREE, child);
    }
  }
  return root;
}
