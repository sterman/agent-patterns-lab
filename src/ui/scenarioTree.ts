// 左侧场景树的纯数据层：把 registry 的扁平数组折成「按 section 分组 + 页号」的两级结构。
//
// 为什么单独一个模块而不是写在 ScenarioTree.vue 的 setup 里：
//   分组与页号是**判据**（组数 = section 种数、组内页号严格升序、页号 = 数组下标 + 1），
//   Node 侧单测可以直接喂合成数据验，不必挂载组件（本仓没有 jsdom / @vue/test-utils）。
//
// 页号口径（唯一真源在 src/registry.ts 顶部注释）：registry 的数组顺序 == docs/pattern-catalog.md
// 的页号，所以 pageNo 只能是**下标 + 1**；任何「按标题排序」「按 id 排序」都会让页号与 catalog 脱钩。
import type { Scenario } from '../registry'

export interface TreeEntry {
  /** registry 里的下标（切页用：emit('select', index)） */
  index: number
  id: string
  title: string
  /** 页号 = 下标 + 1（= docs/pattern-catalog.md 的页号） */
  pageNo: number
}

export interface TreeGroup {
  section: string
  entries: TreeEntry[]
}

type TreeItem = Pick<Scenario, 'id' | 'title' | 'section'>

/**
 * 分组 + 编号。
 *
 * - **组顺序** = section 在数组里**首次出现**的顺序（不按字典序，也不硬编码分组名：
 *   分组名来自 registry，catalog 改了分组这里自动跟上）；
 * - **组内顺序** = pageNo 严格升序（显式 sort 一次，而不是「相信输入本来就有序」：
 *   输入顺序由别人维护，升序是这一层的输出契约）；
 * - 排序是稳定的（ES2019 起 Array#sort 保证稳定），且 pageNo 取自唯一下标、天然不重复，
 *   所以同组内不存在并列名次的歧义。
 */
export function buildTree(items: TreeItem[]): TreeGroup[] {
  const groups: TreeGroup[] = []
  items.forEach((item, index) => {
    let group = groups.find((g) => g.section === item.section)
    if (!group) {
      group = { section: item.section, entries: [] }
      groups.push(group)
    }
    group.entries.push({ index, id: item.id, title: item.title, pageNo: index + 1 })
  })
  for (const group of groups) {
    group.entries.sort((a, b) => a.pageNo - b.pageNo)
  }
  return groups
}