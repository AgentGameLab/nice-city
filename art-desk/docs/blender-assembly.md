# 从 Blender 交付可编辑组合件

`blender-assembly.py` 从当前视图层读取求值后的几何、世界变换与常量材质，生成 [nc-assembly/1](pack-guide.md) 参数。接收者可以直接改截面、管线、实例和材质。`.blend`、对象名、纹理路径和 Python 代码留在本地。

公开服务从站点根路径提供 [导出器](/blender-assembly.py)、[示例工程生成器](/blender-assembly-example.py)、[校验契约](/wishdesk-contract.mjs) 和 [打包工具](/wishdesk-pack.mjs)。

## 用一座风铃验证整条路径

需要 Blender 5.1 和 Node.js。确保 `blender` 与 `node` 可从命令行运行。在仓库的 `art-desk` 目录执行，或把 `tools` 中的 `blender-assembly.py`、`blender-assembly-example.py`、`wishdesk-contract.mjs`、`wishdesk-pack.mjs` 放在同一个可信的 `tools` 子目录。运行前先检查脚本。所有目标文件名均需未被占用。

```sh
blender --background --factory-startup --disable-autoexec --python-exit-code 1 --python tools/blender-assembly-example.py -- bells.blend
blender --background --factory-startup --disable-autoexec bells.blend --python-exit-code 1 --python tools/blender-assembly.py -- --out params.json
node tools/wishdesk-pack.mjs params.json ops.json bells 8 0 8
```

第一条在空场景创建双柱、拱管、五枚球坠与底座。可以在 Blender 中打开文件，编辑拱管的贝塞尔手柄或球坠的共享材质，再保存并执行后两条。替换成自己的场景时，直接从第二条开始。只导出已选对象时，在 `--out params.json` 后加 `--selected`，并在保存文件前选中需要的对象或集合实例。

未修改的示例应得到 15 个实例、3 次绘制及三档 3200、1612、1092 个三角形。五枚球坠共享一份 `lathe` 截面，两个立柱共用一份 `block` 尺寸。编辑 `params.json` 时，修改这一份截面就能改变所有球坠。每次用新的输出文件名重新封装。

`wishdesk-pack.mjs` 最后四个参数依次为作品 ID 和底面中心世界坐标 `x y z`。示例适用于地面高度为零的空世界。进入其他世界前先确认实际地面和地块归属，按[公开创作指南](creator-guide.md)进行在线预检、提交和回读。导出与封装不登录、不上传。

## 可表达的形体

| Blender 数据 | 输出和约束 |
| --- | --- |
| 直立矩形实体 | 求值后的八个角点和六个完整矩形面，可使用三角剖分。允许绕世界 Z 轴旋转，非等比尺寸烘入 `size`。 |
| 竖轴旋转体 | 从对齐、等角的水平圆环恢复有序截面。支持圆柱、多边形端盖、圆锥、UV 球和单条连续车削截面。保持各圆环的分段数一致、法线向外。斜轴、椭圆和分支轮廓需先重构。 |
| 三维曲线 | POLY 按控制点交付，BEZIER 按样条分辨率采样为折线。使用 Round Bevel、固定半径、等比物体缩放、完整范围、无端盖。禁止路径修改器、挤出、偏移和渐缩。圆管截面按接收端细节级别重建，曲线手柄和法线不会逐点复现。 |
| 链接副本、集合实例 | 展开可见实例并应用父级与世界变换。相同参数和材质的部件合并到 `copies`。不同尺寸会生成独立部件。 |
| 表面 | 每个网格一种材质，曲线可按样条指定。支持直连 Material Output 的常量 Principled BSDF。线性基色转六位 sRGB，读取金属度、粗糙度、清漆权重及与基色相同的发光强度。无材质时使用中性灰。 |

坐标从 Blender `(X,Y,Z)` 变成 `(X,Z,-Y)`，按场景单位换算为米，无单位时每单位取一米。导出器把整个组合件重定位到包围代理底面中心。管线端部按半径保留空间，旋转部件按八角包围盒计算。`yaw` 使用角度。整个组合件共享一个碰撞代理。需要独立玩法的部件应分开导出和放置。

## 排查拒绝

导出器使用同目录公开契约的 `inspectAssembly` 检查结果。出现 `PACK_` 错误，按返回路径调整节点数、尺寸、分段或材质。具体上限见 `wishdesk-contract.mjs`。不支持的可见几何、纹理或连接着输入的着色器会列出对象名并停止，不会用包围盒替代。可把复杂网格拆成直立方料和连续车削件，或将 NURBS 转成 POLY，给各对象指定可交付的常量材质。

导出使用当前帧。相机、灯光、骨骼、音频与空物体本身不产生几何。动画、绑定、法线贴图、透明、任意着色器、色彩管理、IOR 和高光微调不属于本协议的可编辑表面。请在接收端核对外观。仅使用有权发布的原创或授权内容，格式校验不会核实作者权利。

仓库内可运行 `node --test tools/blender-assembly.test.mjs` 重建示例并验证成功、拒绝与无覆盖路径。若 Blender 未加入 PATH，将环境变量 `BLENDER_BIN` 指向本机可执行文件。
