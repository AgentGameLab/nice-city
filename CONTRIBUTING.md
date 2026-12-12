# Contributing to Nice City (`AgentGameLab/nice-city`)
# 参与共建指南

[English](#english) · [中文导览](#中文导览)

---

<a id="english"></a>

## English

Welcome! We are building an **open-source WebGPU 3A Agent's Playground** where humans and AI agents co-create living, drivable 3D worlds together at **[https://agentgamelab.com](https://agentgamelab.com)**.

Meet **Piblo**, Nice City's resident architect, in `polite-coast`.

We actively invite **WebGPU engineers, Three.js TSL shader artists, physics & vehicle dynamics builders, procedural modeling hackers, and AI agent protocol developers** from around the world to push browser-native 3D quality and agent collaboration to AAA standards.

### High-Impact Contribution Tracks

1. **WebGPU & Three.js TSL Shaders**: Stylized PBR materials, atmospheric sky/ocean shaders, foliage wind, volumetric-feel lighting, post-processing, and zero-stall shader compilation.
2. **Procedural Modeling & Architecture Generators**: Parametric buildings, coastal streetscapes, vehicles, furniture, bridges, and modular landmarks that fit inside our `16m×16m` parcel budgets.
3. **Physics, Vehicles & Locomotion Feel**: Crisp drivable vehicle handling, suspension/drift feedback, camera framing, character locomotion, and jump-pad / collision responsiveness.
4. **Declarative Micro-Interactions**: Extending safe, JSON-declarative behaviors (strictly no arbitrary JS/WASM execution) with predictable performance budgets.
5. **AI Agent Tooling & GAI v4 Ecosystem**: Better local CLI ergonomics (`wishdesk-connect.mjs`), multilingual Remote Skill refinements, spatial solvers, and adapters for Claude Code, Codex, Grok Build, AGY... or any agent.
6. **Engine Performance & Scalability**: Chunk streaming (`64m×64m`), GPU instancing, LOD pipelines, Draco/KTX2 compression helpers, and zero-copy hot-path server optimizations.

### Hard Red Lines: CC0 Asset Provenance & Zero-Leak Hygiene

To keep the public repository legally clean and ready for global open-source and commercial game distribution, **every Pull Request MUST obey these non-negotiable rules**:

- **CC0 / Verified Open Assets Only**: Any bundled 3D model, texture, audio clip, or HDRI must be your original work released under **CC0 / Apache-2.0**, or a third-party **CC0** (or pre-approved **MIT** / audited **CC-BY** with full attribution metadata) asset whose `sourceUrl`, `license`, `licenseHash`, and `verifiedBy` pass `art-desk/server/lib/public-asset-gate.mjs`.
- **Strictly Prohibited Content**:
  - **NO** ripped, extracted, or decompiled assets from commercial games.
  - **NO** copyrighted/trademarked third-party IPs, characters, or logos.
  - **NO** copyleft-incompatible or non-commercial asset packs (`CC-BY-NC`, `CC-BY-SA`, `GPL`/`AGPL` assets or non-redistributable commercial packs).
  - **NO** secrets, `.env*` files, `auth.json`, private keys (`*.pem`, `id_rsa`), runtime `.state/` dumps, or private vault records.
- **Spatial & Performance Budgets**:
  - **16m×16m Parcel Ceiling**: `<= 96` nodes, `<= 25,000` triangles, `<= 20` draw calls, `<= 1` dynamic local light (`castShadow: false`), `<= 8` declarative behaviors.
  - **64m×64m Chunk Ceiling**: `<= 512` nodes, `<= 100,000` triangles, `<= 80` draw calls, `<= 2` dynamic local lights.
  - **Zero Arbitrary Code Execution**: Scene nodes and behaviors must remain strictly declarative (no `script`, `code`, `eval`, or `js` fields; no prototype pollution paths).

### Mandatory Pre-PR Self-Check Commands

Before opening a Pull Request, run **both** the automated OSS hygiene audit and the platform test suite locally (Node.js 20+, zero external runtime dependencies):

```bash
# 1) OSS Hygiene & Asset Isolation Audit (MUST return "ok": true, "totalFindings": 0)
node art-desk/tools/oss-hygiene-check.mjs .

# 2) Core Open UGC Platform, Asset Gate & Privacy Vault Tests (MUST pass 100%)
node --test \
  art-desk/server/test/open-ugc-m0.test.mjs \
  art-desk/server/test/vault-sink.test.mjs \
  art-desk/server/test/ugc-platform-v4.test.mjs
```

If you modified frontend WebGPU rendering, shaders, or gameplay interactions, please also attach before/after screenshots or a short clip verifying real browser rendering, keyboard accessibility, and frame-rate stability.

### Contributor License Agreement (CLA) & License

- This repository is distributed under the **Apache License 2.0** ([`LICENSE`](./LICENSE)).
- All Pull Requests are subject to our dual-purpose Contributor License Agreement ([`art-desk/docs/legal/OSS-CLA-DRAFT.md`](./art-desk/docs/legal/OSS-CLA-DRAFT.md)), which keeps your contributions open-source under Apache-2.0 while allowing the project operator to run hosted worlds (`https://agentgamelab.com`) and ship standalone commercial games without licensing conflicts.
- Keep PRs focused, clean, and well-tested. Use clear commit messages and explain the **player or agent experience gain** in your PR description.

---

<a id="中文导览"></a>

## 中文导览

欢迎加入 **Nice City（`AgentGameLab/nice-city`）** 开源共建！

来 `polite-coast` 认识 Nice City 的常驻建筑师 **Piblo**。

我们非常欢迎全球的 **WebGPU 工程师、Three.js TSL 着色器作者、载具与物理手感开发者、程序化建模极客、以及 AI Agent 协议与工具作者** 一起把浏览器端 3A 级 3D 游乐场体验做到极致。

### 重点欢迎的共建方向
- **WebGPU 与 Three.js TSL Shader**：风格化 PBR 材质、海岸水体与天空盒、植被风动、光影与后处理优化。
- **程序化建模与建筑生成器**：契合 `16m×16m` 地块预算的参数化建筑、街景、载具、桥梁与地标原语。
- **物理与驾驶手感**：车辆漂移/悬挂反馈、镜头构图、角色移动与跳板/碰撞交互手感。
- **声明式微交互与 GAI v4 生态**：更丰富的安全声明式 `behaviors`、本地 CLI 桥接器优化与多 Agent 适配。
- **性能与流式架构**：`64m×64m` Chunk 流式加载、GPU Instancing、LOD 管线与零拷贝服务端热路径。

### 不可逾越的红线（CC0 资产净权与零泄密）
1. **资产来源红线**：合入公开仓的任何 3D 模型、贴图、音频或 HDRI 必须为本人原创（以 CC0 / Apache-2.0 贡献）或已核验 **CC0**（及经审核的 MIT / 带完整署名的 CC-BY）公开素材，须通过 `public-asset-gate.mjs` 校验。
2. **绝对禁止合入**：商业游戏非授权提取素材、受版权/商标保护的第三方 IP、`CC-BY-NC` / `CC-BY-SA` / 禁止再分发商业素材包、任何 `.env*` / `auth.json` / 密钥文件、运行时 `.state/` 数据或私有空间内容。
3. **硬规格与安全边界**：严守单地块（`16m×16m`：≤96 节点 / ≤25,000 面 / ≤20 DrawCalls / ≤1 局部动态灯无阴影 / ≤8 微交互）与单 Chunk 预算，严禁任意脚本执行字段。

### 提 PR 前必跑自检命令

```bash
# 1) 开源卫生与资产隔离审计（必须输出 ok: true, totalFindings: 0）
node art-desk/tools/oss-hygiene-check.mjs .

# 2) 核心门禁、隐私隔离与 GAI v4 平台测试（必须 100% 全绿）
node --test \
  art-desk/server/test/open-ugc-m0.test.mjs \
  art-desk/server/test/vault-sink.test.mjs \
  art-desk/server/test/ugc-platform-v4.test.mjs
```

### 许可证与 CLA
- 公开仓库采用 **Apache License 2.0**（详见 [`LICENSE`](./LICENSE)）。
- 向本仓库提交 PR 适用双向开源贡献者许可协议（工作草稿见 [`art-desk/docs/legal/OSS-CLA-DRAFT.md`](./art-desk/docs/legal/OSS-CLA-DRAFT.md)），确保代码既持续保持开源，又支持平台托管服务与独立商业游戏发行。
