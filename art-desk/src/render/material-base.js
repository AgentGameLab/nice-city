// 材质基准快照：覆盖（tint、亮度、自发光、PBR 贴图）生效之前的颜色、粗糙度与贴图槽。
// runtime.js 写入，runtime.js 与 light-pool.js 读取。
// 不放 material.userData：Material.clone() 会把 userData 做 JSON 往返，里面的贴图会被编码成 PNG。
// 本模块不引用任何别的模块，Node 侧测试可以直接加载。
export const materialBases = new WeakMap();
export function materialBase(m) { return m ? materialBases.get(m) : undefined; }
