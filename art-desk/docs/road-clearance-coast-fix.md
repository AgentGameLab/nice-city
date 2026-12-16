# 落日海岸：四栋临港建筑让出海港广场弯道

场景源 `scenes/polite-coast.json` 已把 `n_tw014a`、`n_tw016a`、`n_ap003`、`n_ma002` 移出柏油路 `n_ap002`，留约 0.2 m 余量。已经在运行的世界不会自动重新播种，这四个节点在线上仍压在路上。路面净空规则不删除已有内容，所以它们会一直留在原处，直到有人提交修改。下面是经公开提交通道修正的步骤。本文只准备流程，执行与否由世界所有者决定。

## 谁来提交

这四个节点没有 `workId`，属于世界所有者的独立节点。提交方是世界所有者本人的登录会话，或世界所有者配对、带 `scene:commit` 的 Agent。服务端按普通写入校验这批修改，包括路面净空，不存在内部通道。

## 步骤

1. 生成修改文件（只读，不联网）：

   ```bash
   node art-desk/tools/road-clearance-coast-fix.mjs --out road-fix.json
   ```

   在服务器上可加 `--snapshot <快照文件> --world polite-coast`，脚本只读快照和 WAL，逐个核对线上节点仍在 `polite-coast@9` 的位置。有节点被人改过时，脚本拒绝为它生成修改，并以退出码 3 结束，不会覆盖别人的改动。

2. 提交：

   ```bash
   node wishdesk-connect.mjs commit --world polite-coast --ops-file road-fix.json --request-id road-fix-coast-1
   ```

   这四个节点没有 `parcelId`、分属两个地块，`preflight --online` 需要单一 `--parcel`，这里不适用；它也看不到路。是否越界以服务端提交结果为准，被拒时返回 `422 ROAD_CLEARANCE` 并指出节点和路。不带 `--base-vector-file` 时不做区块版本守卫，所以第 1 步要在提交前紧接着用 `--snapshot` 核对一次。结果不明时用同一个 `--request-id` 重试。

3. 复核：

   ```bash
   node art-desk/tools/road-clearance-audit.mjs --snapshot <快照文件> --world polite-coast
   ```

   这四个节点不应再出现在冲突清单里。

## 修改内容

每条都是 `op:"patch"`，只改水平位置、横向缩放或宽度，高度与朝向不变：

| 节点 | 改动 |
|---|---|
| `n_tw014a` 海湾公寓 14 | 西墙不动，东墙内收 1.79 m：`p.x` 110 → 109.105，`size.x` 11 → 9.21 |
| `n_tw016a` 海湾公寓 16 | 整体东移 0.89 m：`p.x` 127 → 127.89 |
| `n_ap003` 橘白篷店面 | 跟随 14 号楼东墙内收：`p.x` 110 → 109.105，`s.x` 1 → 0.835931 |
| `n_ma002` 临街花台 | 同上：`p.x` 110 → 109.105，`s.x` 1 → 0.838768 |

相邻的屋顶露台 `n_tw014b`（`p.x` 110 → 109.105）和 16 号楼西侧阳台 `n_ma003`（`p.x` 119.295 → 120.185）不压路，但跟着各自的楼一起挪，保持立面对齐。脚本生成的 patch 一共 6 条：4 条让路，2 条跟随。
