# Three.js Vendored Addons Attribution (`three@0.186.1`)

All files added under `art-desk/vendor/three/addons/` in this directory are unmodified copies of official **Three.js `0.186.1`** (`examples/jsm/`) modules, released under the **MIT License** (see [`../LICENSE`](./LICENSE)).

## Provenance & Exact Version Match

- **Package**: `three@0.186.1` (`MIT`)
- **Verified against vendored runtime builds**:
  - `build/three.webgpu.js` — SHA-256 `15cfce5c6535...` (byte-identical match)
  - `build/three.tsl.js` — SHA-256 `6e6b92d8ce46...` (byte-identical match)
- **Importmap compatibility**: All bare specifiers (`three`, `three/webgpu`, `three/tsl`) resolve directly through `art-desk/index.html`'s `<script type="importmap">`. All relative imports resolve within `art-desk/vendor/three/addons/`.

## Added Modules (Slice `K0`)

| File | Size | SHA-256 (prefix) | Purpose |
|---|---:|---|---|
| `addons/csm/CSMFrustum.js` | 5,281 B | `3a86e523921a6915` | Cascaded shadow map frustum splits (transitive dep of `CSMShadowNode.js`) |
| `addons/csm/CSMShadowNode.js` | 14,168 B | `fe57b5b938b218a0` | WebGPU/TSL cascaded directional shadows (Medium 2-cascade / High 3-cascade) |
| `addons/environments/RoomEnvironment.js` | 4,960 B | `55f466192cc84298` | Procedural indoor PMREM IBL studio environment |
| `addons/tsl/display/BloomNode.js` | 17,242 B | `f28a279656a37cf4` | TSL bloom post-processing pass (Medium / High tiers) |
| `addons/tsl/display/FXAANode.js` | 9,450 B | `775f4e5b3c942773` | TSL fast approximate anti-aliasing pass (Medium / High tiers) |
| `addons/tsl/display/GTAONode.js` | 21,152 B | `0b9caf7f92cc8ad3` | TSL ground-truth ambient occlusion pass (High tier) |
| `addons/tsl/display/OutlineNode.js` | 22,221 B | `1b751d659c39f5ce` | TSL stylized outline pass (optional `env.look.outline`, High tier) |
