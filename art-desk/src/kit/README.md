# Three.js 美术台套件

把 `kit/` 目录一起复制，使用项目已有的 Three.js 与同版本 `mergeGeometries`：

```js
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createKit } from './kit/index.js';

const kit = createKit({ THREE, mergeGeometries });
const mesh = kit.heroes.obelisk({ height: 10.2 });
const entry = kit.pbr.acquire('obsidianGold');
const maps = entry?.maps(.5);
if (maps) Object.assign(mesh.children[0].material, {
  color: new THREE.Color(0xffffff), map: maps.map, normalMap: maps.normalMap,
  aoMap: maps.orm, roughnessMap: maps.orm, metalnessMap: maps.orm,
  metalness: 1, roughness: 1, needsUpdate: true,
});
// Release after detaching the textures from the material.
// maps?.release(); entry?.release();
```

材质纹理由库拥有：同尺寸、配方与倍率的使用者共享纹理。解绑材质时先释放 `maps`，再释放 `entry`；不要直接销毁库贴图。已引用的槽位不会被 LRU 驱逐。无浮点扩展时 `entry.data` 为 `null`，使用 `entry.recipe` 的平色参数。`kit.selfTest()` 逐个烤 256² 样本，不占主场景渲染器的上下文。`envProbe.configure(renderer, environment)` 使用已初始化的支持 `PMREMGenerator.fromScene` 的渲染器；由集成方 `attach`、`detach` 和 `schedule`，不设置 `scene.environment`。

来源：`athenaion-fast@ffa53ea`（Leon Lin，MIT，见 `LICENSE`）：希腊配方、周期噪声、方尖碑、浑天仪与圆神庙几何；`mama@b14f63a`：住宅配方与碎石核；`prince@f78ecc9`：舞会配方、第二版 cells 与透射香水瓶。渲染适配不包含源项目的世界混合、材质片元注入或外部资产。
