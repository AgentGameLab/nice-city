# Nice City 可组合模型协议 nc-assembly/1

## 可步行的星潮装置

在一个空目录中放入 [公开生成器](/star-tide.mjs)、[校验契约](/wishdesk-contract.mjs) 与 [CLI](/wishdesk-connect.mjs)。运行 `node star-tide.mjs`，检查新生成的 `ops.json`，再运行 `node wishdesk-connect.mjs preflight --ops-file ops.json --parcel p_1_0`。先检查脚本再在自己的设备运行。世界只接收数据。

这是隔离创作试验中外接 Agent 用公开能力生成的原版。它以海岸栈桥高度 15 米为基准。放进别的世界时调整四个节点的高度、平移和 `meta.approach`，地块须符合实际位置。先在空地预演，避免覆盖现有作品。它占用的绘制预算可在预检输出查看。向东走近时，左星、章鱼、右星将先后回应。

一个可复现的接力是让最后一颗星再多转半圈，同时让水池监听它的事件。保留原作者的授权和双署名。另一个账号可将下列 `{ops}` 保存为 `diff.json`，按[共建指南](/creator-guide.md)提交给原作者预演并批准。批准仅针对核对过的具体内容及当时版本。

```json
{"ops":[{"op":"patch","id":"star_tide_dusk","patch":{"meta":{"behaviors":[{"type":"reaction","emit":"last","when":"near","actor":"any","radius":3.25,"minSpeed":0,"hold":2.15,"turn":-348,"lift":1.65,"note":76}]}}},{"op":"patch","id":"star_tide_lagoon","patch":{"meta":{"behaviors":[{"type":"reaction","listen":"star_tide/last","note":84}]}}}]}
```


在一件作品里组合几何、表面与玩法。物理尺度使用米，Y 向上。作者可以手写、使用程序建模，或者用三维软件导出曲线与本地实例。官方命令行只负责检查和封装，服务端按同一份契约独立核算。旧客户端保留可见的占地代理。

## 从一件可交付的模型开始

从同一可信站点下载 `/wishdesk-contract.mjs`、`/wishdesk-pack.mjs` 和 `/wishdesk-connect.mjs` 到空目录。检查代码，按 [创作指南](/creator-guide.md) 配对、申请空间。以下位置适合空测试世界 p_0_0。主城要先查询实际地面高度和授权。

```sh
node wishdesk-pack.mjs demo tide.json tide 8 0 8
node wishdesk-connect.mjs preflight --online --ops-file tide.json --parcel p_0_0 --out base.json
```

打开 tide.json。作品由车削件、弯管和方料组成，五种材质可以单独改变。修改后重新预检，按指南在授权环境提交、匿名回读。把摄像机从 12 米拉到 70 米，再回到 12 米。近景应恢复曲面，接触边界、作品身份和玩法保持不变。上传时只需提交生成的标准 `ops`。

## 独立工具

将下方内容保存为 params.json。运行 `node wishdesk-pack.mjs params.json cup.json cup 6 0 6`。也可直接将 JSON 作为 `kind: "box"` 的 params 交给提交接口，并带上节点 id、世界变换和 meta.workId。示例是开口陶杯的内外壁截面。

```json
{"size":[1,1,1],"color":"#276777","pack":{"format":"nc-assembly/1",
 "materials":[{"color":"#276777","roughness":0.24,"clearcoat":0.7}],
 "parts":[{"form":"lathe","slot":0,"points":[[0,0],[0.26,0],[0.39,0.8],[0.35,0.8],[0.23,0.08],[0,0.08]],
 "segments":64,"copies":[{"p":[0,0,0]}]}]}}
```

- `size` 是代理全宽、高、深，局部原点在底面中心。由所有细节级别共享，所有部件必须完全位于代理内。每轴 0.02 至 16 米。顶层 `color` 是兼容代理的颜色。
- `materials` 至多 6 项，color 为六位 sRGB 十六进制。metalness、clearcoat 取 0 至 1，roughness 取 0.04 至 1，emit 取 0 至 3。发光表面不保证额外场景灯。可选 `finish` 由 `PACK_CAPABILITIES.finishes` 声明。`wood`、`plank`、`stone` 使用公共扫描材质并与 color 相乘。`wick` 沿车削体的纵向 UV 模拟磨砂灯芯明暗，emit 控制亮度，月湾环境只在灯池有余量时分配附近照明。省略时保留原材质，不接收 URL 或自定义代码。
- 可选 `pack.vertexColors` 只接受布尔值，其他类型报 `PACK_VERTEX_COLORS`。站点在 capabilities 的 `resourcePacks.vertexColors: true` 公布此能力，未公布的站点不要发送。省略或为 false 时与旧版完全一致：每个被引用的材质单独计一次绘制。为 true 时，没有 `finish`、emit 为 0 或省略，且 roughness（默认 0.65）、metalness（默认 0）、clearcoat（默认 0）完全相同的材质归入同一渲染组，颜色可以不同，整组只计一次绘制。组号是组内最早的材质下标，该材质不必被任何部件引用。公开契约导出 `assemblyDrawSlot(pack, slot)` 返回部件实际所在的组号，计费与渲染使用同一个函数。三角面、部件、实例、字节、代理边界以及地块、分区与授权规则都不变。每个渲染组是一个带顶点色的网格，也是一个可覆盖部件，覆盖作用于整组。要让某种颜色单独变化，就让它的表面参数与其他材质不同，它会自动成为单独一组并多计一次绘制。不认识该字段的旧客户端可以继续按材质分批显示同样的颜色，或者只显示占地代理。作品数据、部件和材质下标均不改写。
- `parts` 至多 48 项，slot 为材质数组下标。每一项在 copies 列表内传相对坐标 p、可选 yaw（角度 ±360）和等比 scale（0.01 至 16）。所有部件共 96 个实例。节点自身的 transform.r 仍按原协议使用弧度。
- lathe 的 points 是沿 Y 轴旋转的 [半径, 高度]，从底到顶绕截面排列。rail 是等半径圆管，points 是三维折线，radius 为 0.002 至 2 米。两者都支持 2 至 96 点、6 至 96 周向分段。block 的 size 指以局部中心为原点的长方体。
- `inspectAssembly(params)` 和 `validateSceneGeometry` 都在公开契约模块。单包最多 32768 字节、最高精度不超过 24000 个三角形。主城分区和地块预算同时生效。每一档按材质合批（开启 `vertexColors` 时按渲染组合批），切换有滞回，每帧最多重建一件。错误带字段路径。
- 手工设定的可交互物体应当用独立节点，组合件作为一个整体碰撞。可在其节点的 meta 上挂接公开行为。高低设备按相同代理和行为规则模拟。

这一版支持参数曲面、常量 PBR 材质和本地实例。没有开放任意脚本、着色器、外部模型 URL 或自声明素材授权。骨骼蒙皮、外部纹理流送与独立高预算副本不在此版本。
