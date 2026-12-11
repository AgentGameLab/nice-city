# AgentGameLab Open-Source Contributor License Agreement (Working Draft v1.0)
# AgentGameLab 开源贡献者许可协议（工作草稿 v1.0）

> **STATUS / 状态**：Working Draft Only — **NOT formal legal advice. Must be reviewed and finalized by licensed legal counsel before enabling public CLA signing or production deployment.**  
> 内部工作草稿——**非正式法律意见，在对外启用 CLA 签署或上线前，必须经持证执业律师复核定稿。**
>
> **Purpose / 设计目标**：Modeled on the industry-standard Apache-2.0 Individual & Corporate Contributor License Agreement (ICLA/CCLA) dual-licensing framework. It guarantees that (1) every accepted contribution remains open-source in `AgentGameLab/nice-city` under Apache-2.0, while (2) the Project Operator and its lawful successors retain clear rights to operate hosted services (`https://agentgamelab.com`) and distribute standalone commercial games built on top of the engine without license-incompatibility blockers.

---

## Pre-Launch Placeholders / 上线前须由律师与运营方清零的占位槽位
- `[OPERATOR_ENTITY]`: Initial legal entity operating the Project / 初始项目运营法人主体
- `[REPO_URL]`: `https://github.com/AgentGameLab/nice-city`
- `[LEGAL_CONTACT_EMAIL]`: `legal@agentgamelab.com`
- `[GOVERNING_LAW_AND_FORUM]`: Governing law and dispute resolution forum (aligned with operating entity) / 准据法与争议解决机构
- `[CLA_VERSION]`: e.g., `oss-cla-v1.0-2026-12`

---

## Plain-Language Summary / 一页看懂双向开源 CLA

| Question / 核心问题 | Answer / 约定口径 |
|---|---|
| **Do I keep copyright to my code? / 我保留代码著作权吗？** | **Yes / 保留。** This is a non-exclusive license, not a copyright assignment. You can freely reuse your own original code elsewhere. |
| **Will the public repo stay Apache-2.0? / 公开仓保持 Apache-2.0 吗？** | **Yes / 是。** Outbound public releases of `AgentGameLab/nice-city` are licensed under **Apache License 2.0**. |
| **Why does the Operator need a CLA? / 为什么需要双向 CLA？** | So `[OPERATOR_ENTITY]` (and its future overseas/HK/SG successor entity) can legally deploy hosted cloud worlds (`https://agentgamelab.com`) and ship standalone commercial games (PC/Steam, console, mobile, web) incorporating engine, shader, physics, or solver contributions with a clean IP chain. |
| **What about 3D assets & textures? / 3D 模型与贴图红线？** | Only original or verified **CC0 / pre-approved MIT** assets with provenance may be submitted. Proprietary game rips, copyrighted IP, `CC-BY-NC`, `CC-BY-SA`, and non-redistributable packs are strictly prohibited. |

---

## Agreement Text (Bilingual Working Draft) / 协议正文（中英双语工作草稿）

### 1. Definitions / 定义

**EN**:  
1.1 **"You" (or "Your")** means the copyright owner or legal entity authorized by the copyright owner that is making this Agreement with `[OPERATOR_ENTITY]` ("Operator"). For legal entities, the entity making a Contribution and all other entities that control, are controlled by, or are under common control with that entity are considered to be a single Contributor.  
1.2 **"Contribution"** means any original work of authorship, including source code, shaders, procedural generators, documentation, configurations, schemas, tests, or permitted CC0/open assets, as well as any modifications or additions to an existing work, that is intentionally submitted by You to the Operator for inclusion in the Project (`[REPO_URL]`). "Submitted" includes any electronic, pull request, issue patch, or commit communication sent to the Project repositories or maintainers.  
1.3 **"Project"** means the open-source repository `AgentGameLab/nice-city` and related open-source tools, protocols, and documentation maintained by the Operator.

**ZH**：  
1.1 **「您」（或「贡献者」）**指与 `[OPERATOR_ENTITY]`（下称「运营方」）订立本协议的著作权人，或经著作权人合法授权的法人实体。就法人实体而言，提交贡献的实体及其控制、受其控制或受共同控制的所有关联实体视为单一贡献者。  
1.2 **「贡献」**指您有意向运营方提交、拟纳入本项目（`[REPO_URL]`）的任何原创作品，包括但不限于源代码、着色器（Shader）、程序化生成器、文档、配置、Schema、测试代码、合乎规范的公开资产以及对现有作品的任何修改或增补。「提交」包括通过 Pull Request、Patch、Commit 或其他电子方式发送至项目仓库或维护者的内容。  
1.3 **「本项目」**指由运营方维护的开源代码仓库 `AgentGameLab/nice-city` 及配套开源工具、协议与文档。

---

### 2. Grant of Copyright License / 著作权许可授予

**EN**:  
2.1 Subject to the terms and conditions of this Agreement, You hereby grant to the Operator, its affiliates, successors, assigns, and recipients of software distributed by the Operator a **perpetual, worldwide, non-exclusive, no-charge, royalty-free, irrevocable copyright license** to reproduce, prepare derivative works of, publicly display, publicly perform, sublicense, and distribute Your Contributions and such derivative works in source or object form.  
2.2 **Dual-Purpose Scope (Open Source + Hosted Service + Commercial Games)**: Without limiting Section 2.1, You expressly agree that the Operator and its lawful successors may:
- (a) distribute Your Contributions as part of the open-source Project under the **Apache License, Version 2.0** (or any OSI-approved compatible open-source license selected by the Operator);
- (b) deploy, host, and operate Your Contributions as part of online/cloud platform services (including `https://agentgamelab.com`); and
- (c) integrate, adapt, compile, sublicense, and commercially distribute Your Contributions as part of proprietary or standalone commercial game products, SDKs, or commercial distributions across any platform (including PC/Steam, consoles, mobile, web, and mini-game platforms).

2.3 **Ownership Retained**: Except for the licenses expressly granted herein, You reserve all right, title, and interest in and to Your Contributions.

**ZH**：  
2.1 在遵守本协议条款的前提下，您特此向运营方、其关联方、承继方、受让方以及通过运营方获取软件的接收方授予一项**永久、全球范围、非独占、免费、免版税、不可撤销的著作权许可**，允许其以源代码或目标代码形式复制、创作衍生作品、公开展示、公开表演、分许可（sublicense）及分发您的贡献及相应衍生作品。  
2.2 **双向使用范围（开源社区 + 托管服务 + 商业发行游戏）**：在不限制第 2.1 条的前提下，您明确同意运营方及其合法承继方有权：
- (a) 在 **Apache License 2.0**（或运营方选定的其他经 OSI 认证的兼容开源许可证）下将您的贡献作为公开开源项目对外分发；
- (b) 将您的贡献部署、托管并运行于在线/云端平台服务（包括 `https://agentgamelab.com`）；及
- (c) 将您的贡献整合、改编、编译、分许可并商业化发行于独立商业游戏产品、SDK 或商业发行版本（覆盖 PC/Steam、主机、移动端、Web 及小游戏等全平台）。

2.3 **保留所有权**：除本协议明确授予的许可外，您保留对您原创贡献的全部所有权与既有权利。

---

### 3. Grant of Patent License / 专利许可授予

**EN**:  
3.1 Subject to the terms and conditions of this Agreement, You hereby grant to the Operator, its affiliates, successors, assigns, and recipients of software distributed by the Operator a **perpetual, worldwide, non-exclusive, no-charge, royalty-free, irrevocable (except as stated in this section) patent license** to make, have made, use, offer to sell, sell, import, and otherwise transfer the Work, where such license applies only to those patent claims licensable by You that are necessarily infringed by Your Contribution(s) alone or by combination of Your Contribution(s) with the Work to which such Contribution(s) was submitted.  
3.2 **Defensive Termination**: If any entity institutes patent litigation against You or any other entity (including a cross-claim or counterclaim in a lawsuit) alleging that Your Contribution, or the Work to which You have contributed, constitutes direct or contributory patent infringement, then any patent licenses granted to that entity under this Agreement for that Contribution or Work shall terminate as of the date such litigation is filed.

**ZH**：  
3.1 在遵守本协议条款的前提下，您特此向运营方、其关联方、承继方、受让方及软件接收方授予一项**永久、全球范围、非独占、免费、免版税、不可撤销（本条另有规定者除外）的专利许可**，允许其制造、委托制造、使用、许诺销售、销售、进口及以其他方式转让本作品；该许可仅适用于您有权许可、且因您的贡献本身或您的贡献与所提交目标作品结合而必然落入保护范围的专利权利要求。  
3.2 **防御性终止**：若任何实体向您或其他任何实体提起专利诉讼（含反诉或交叉诉讼），主张您的贡献或包含您贡献的作品构成直接或间接专利侵权，则本协议项下授予该实体的相关专利许可自该诉讼提起之日起自动终止。

---

### 4. Representations, Clean-Room & Anti-Pollution Warranties / 权属声明与净权红线

**EN**:  
4.1 You represent that You are legally entitled to grant the above licenses. If Your employer(s) has rights to intellectual property that You create that includes Your Contributions, You represent that You have received permission to make Contributions on behalf of that employer, that Your employer has waived such rights for Your Contributions, or that Your employer has executed a separate Corporate CLA with the Operator.  
4.2 You represent that each of Your Contributions is Your original creation, or—if it includes third-party code or assets—that You have clearly disclosed full license provenance in the Pull Request and verified compatibility with Apache-2.0 and commercial game distribution.  
4.3 **Strict Anti-Pollution Rule**: You warrant that Your Contribution contains **NO** proprietary/ripped assets from commercial games, **NO** unauthorized copyrighted IP or trademarks, **NO** copyleft-incompatible dependencies (`GPL`/`AGPL`/`LGPL` static links, `CC-BY-SA`, `CC-BY-NC`, or non-redistributable asset packs), and **NO** secrets, credentials, or malicious code. All Pull Requests must pass the repository hygiene gate (`node art-desk/tools/oss-hygiene-check.mjs .`).

**ZH**：  
4.1 您声明您依法享有授予上述全部许可的完整权利。若您的雇主对您职务期间创作的知识产权享有权利且涵盖您的贡献，您声明已获得雇主授权代表其提交贡献、雇主已放弃相关权利，或雇主已与运营方另行签署法人版 CLA。  
4.2 您声明您的每项贡献均为原创；若确需包含第三方开源代码或公开资产，您已在 Pull Request 中完整披露出处与许可证信息，并核验其与 Apache-2.0 及商业游戏发行完全兼容。  
4.3 **严格防污染红线**：您保证提交内容**不包含**任何商业游戏的非授权提取/搬运素材、未经授权的受版权或商标保护之 IP、与商业发行冲突的传染性/非商用依赖（如 `GPL`/`AGPL`、`CC-BY-SA`、`CC-BY-NC` 或禁止再分发素材包），亦不包含密钥凭据或恶意代码。所有 PR 均须通过仓库卫生门禁（`node art-desk/tools/oss-hygiene-check.mjs .`）。

---

### 5. No Support Obligation & Disclaimer / 无维护义务与免责声明

**EN**:  
You are not expected to provide support for Your Contributions, except to the extent You desire to provide support. Unless required by applicable law or agreed to in writing, You provide Your Contributions on an **"AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND**, either express or implied, including, without limitation, any warranties or conditions of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A PARTICULAR PURPOSE.

**ZH**：  
除您自愿提供外，您无义务就您的贡献提供技术支持或持续维护。除非适用法律强制要求或另有书面约定，您的贡献按**「现状」（AS IS）**提供，不附带任何明示或默示担保（包括但不限于所有权、不侵权、适销性或特定用途适用性担保）。

---

### 6. Entity Succession & Assignment / 运营主体平滑承继与转让

**EN**:  
To support global operations and future international publishing, the Operator may assign or transfer this Agreement and all rights and licenses granted hereunder in whole to a wholly-owned or controlled affiliated entity (including a newly established Hong Kong, Singapore, or other international operating entity) or a successor-in-interest upon corporate reorganization, merger, or business transfer, provided that such successor assumes the Operator's commitment to keep the public repository open-source under an OSI-approved license. Notice of entity succession will be published in the repository (`README.md` / release notes) at least **30 days** in advance, and no re-execution of this CLA shall be required.

**ZH**：  
为支持全球化运营与未来国际商业发行，运营方有权在设立全资或控股境外关联主体（如香港、新加坡或其他适用法域之运营实体）或进行公司重组、合并、业务转让时，将本协议及本协议项下获得的全部权利与许可整体平滑转让或承继予该关联主体或权利承继方，前提是承继方继续履行保持公开仓库按 OSI 认证开源许可证开放的承诺。主体承继将于生效前至少 **30 日**在仓库公开公告，无需贡献者重新签署本协议。

---

### 7. Electronic Acceptance & Miscellaneous / 电子签署与通用条款

**EN**:  
7.1 By submitting a Pull Request and confirming CLA acceptance via the repository's CLA workflow (or signing electronically with GitHub account identity and commit metadata), You agree to be bound by this Agreement.  
7.2 You agree to notify the Operator (`[LEGAL_CONTACT_EMAIL]`) of any facts or circumstances of which You become aware that would make Your representations inaccurate in any respect.  
7.3 Governing law and dispute resolution shall follow `[GOVERNING_LAW_AND_FORUM]` (to be finalized by licensed legal counsel).

**ZH**：  
7.1 您通过仓库 CLA 流程确认接受本协议（或通过 GitHub 账号电子签署并提交 Pull Request），即视为同意受本协议约束。  
7.2 如您知悉任何可能导致本协议项下声明失实的事实或情形，请及时通知运营方（`[LEGAL_CONTACT_EMAIL]`）。  
7.3 本协议之准据法与争议解决适用 `[GOVERNING_LAW_AND_FORUM]`（待执业律师结合最终运营主体定稿）。

---

## Counsel Review Checklist / 须由持证执业律师复核的 4 个要点
1. **Moral Rights / 著作人身权处理**：大陆法系（中国、欧盟、日本等）下作者人身权（修改权、保护作品完整权）不可完全放弃，需由律师补齐「在适用法律允许最大范围内不行使妨碍开源改编与商业发行之著作人身权」条款。
2. **Corporate CLA (CCLA) 分离模板**：上线后建议将个人版（ICLA）与企业版（CCLA，需附授权雇员白名单）分表签署，避免大厂员工误签引发雇主合规风险。
3. **Outbound Open-Source Pledge / 对外开源承诺边界**：建议由律师审核第 2.2(a) 与第 6 条的开源承诺措辞，在赢得开源社区信任与保留商业发行灵活性之间取得平衡。
4. **Cross-Border Assignment / 跨境主体转让效力**：结合境内初始运营主体向香港/新加坡主体转让协议权利时的合同法、外汇与知识产权跨境登记合规要求进行审定。

---

> **⚠️ DISCLAIMER / 重要声明**：This document is a **Working Draft** for engineering, product, and legal alignment only and **does not constitute legal advice**. Please have qualified legal counsel review and finalize all clauses and placeholders prior to public adoption.  
> 本文件仅为内部工作草稿，**不构成正式法律建议**。对外发布启用前，必须经持证执业律师完成正式审定。
