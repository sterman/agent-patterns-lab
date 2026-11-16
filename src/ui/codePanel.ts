// 代码面板的纯模型（K3 双栈改造 3/9）：页签顺序、文件角色、编辑写回。
//
// 为什么单独一个模块、而不是塞进 CodePane.vue 的 <script setup>：
//   本仓没有 jsdom / @vue/test-utils（也不许为「页签」新增 UI 依赖），DOM 判据走 SSR，
//   而 <script setup> 不导出绑定 —— 测试够不到「顺序 / 角色 / 写回」这三条判据。
//   抽成纯函数后它们可以逐条验红；组件里只剩「当前页签是谁、点了谁」这种视图状态。
//
// 契约：files 是「相对页目录的路径 → 源码原文」，entry 必须是 files 的键（registry 保证）。

/** 页签顺序：入口永远第一，其余按字典序。与对象的插入顺序无关（顺序稳定 = 不随加载/编辑抖动）。 */
export function orderedTabs(files: Record<string, string>, entry: string): string[] {
  const rest = Object.keys(files)
    .filter((path) => path !== entry)
    .sort()
  // entry 不在 files 里（坏数据）时不做「凭空插一个空页签」：只返回真实存在的键，UI 有回落。
  return entry in files ? [entry, ...rest] : rest
}

/**
 * 运行态隔离（K3）：把响应式代理摊平成**纯对象**再交给 runner。
 *
 * 为什么必须摊平（浏览器实测踩过）：`files` 是 `ref({...})`，`.value` 是 Vue 的响应式 Proxy，
 * 而 `structuredClone(proxy)` 在浏览器和 Node 里都抛 `DataCloneError: could not be cloned`。
 * runner 在 postMessage 之前会克隆一次，于是整次运行在克隆处炸掉 —— 页面上的现象是
 * 「点运行后永远停在 running，没有事件、也没有超时」（异常发生在计时器注册之前）。
 *
 * 只摊一层：值是字符串，没有嵌套对象需要处理。投递前的快照由 runner 再做一次 structuredClone。
 */
export function toPlainFiles(files: Record<string, string>): Record<string, string> {
  return { ...files }
}

/** 页签旁的角色标注：入口 / 依赖。 */
export function fileRole(path: string, entry: string): '入口' | '依赖' {
  return path === entry ? '入口' : '依赖'
}

/**
 * 编辑写回：返回**新对象**（原对象不动）。
 *
 * 为什么不就地改：App.vue 的 `files` 是唯一真源，但它本身是 registry 里 `stacks[cur].files` 的
 * 一份副本（`structuredClone`）；就地改会让「谁改了真源」变得无法追溯，且 registry 的对象若被
 * 顺手改到，切页/重置就再也拿不回原文。这里只做「新版本」，回写责任留给 App。
 *
 * 两个捷径（都有测试钉着）：
 *   · 路径不存在 → 原样返回：页签集合不许被一个幽灵事件撑出来；
 *   · 内容没变 → 原样返回：避免每次按键都造新对象，把下游的 computed 全部抖一遍。
 */
export function applyFileEdit(files: Record<string, string>, path: string, value: string): Record<string, string> {
  if (!(path in files)) return files
  if (files[path] === value) return files
  return { ...files, [path]: value }
}