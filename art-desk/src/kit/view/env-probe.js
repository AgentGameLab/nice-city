export function createEnvProbe(THREE) {
  const materials = new Set();
  let renderer, environment, target, timer;
  function generate() {
    if (!renderer || !materials.size) return;
    const { hemi, sun, sunDir } = environment;
    const stage = new THREE.Scene();
    const geometry = new THREE.SphereGeometry(10, 32, 16);
    const positions = geometry.attributes.position, colors = [];
    const horizon = hemi.color.clone().lerp(sun.color, .22).multiplyScalar(.92);
    const top = hemi.color.clone().multiplyScalar(1.35), ground = hemi.groundColor.clone().multiplyScalar(.6);
    for (let index = 0; index < positions.count; index++) {
      const y = positions.getY(index) / 10;
      colors.push(...horizon.clone().lerp(y < 0 ? ground : top, Math.abs(y)));
    }
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    const dome = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide }));
    const disk = new THREE.Mesh(new THREE.CircleGeometry(.65, 24), new THREE.MeshBasicMaterial({ color: sun.color.clone().multiplyScalar(Math.max(2, sun.intensity * 2.4)) }));
    disk.position.copy(sunDir || new THREE.Vector3(.4, 1, .3)).multiplyScalar(8); disk.lookAt(0, 0, 0);
    stage.add(dome, disk);
    const generator = new THREE.PMREMGenerator(renderer);
    let baked;
    try { baked = generator.fromScene(stage, 0, .05, 20); }
    finally { generator.dispose(); dome.geometry.dispose(); dome.material.dispose(); disk.geometry.dispose(); disk.material.dispose(); }
    const old = target; target = baked;
    for (const material of materials) { material.envMap = target.texture; material.needsUpdate = true; }
    old?.dispose();
  }
  return {
    configure(render, env) { renderer = render; environment = env; },
    schedule() { clearTimeout(timer); if (materials.size) timer = setTimeout(generate, 300); },
    attach(material) {
      if (!renderer || materials.has(material)) return;
      materials.add(material);
      if (target) material.envMap = target.texture;
      else if (materials.size === 1) this.schedule();
    },
    detach(material) { materials.delete(material); },
    dispose() { clearTimeout(timer); materials.clear(); target?.dispose(); target = null; },
  };
}
