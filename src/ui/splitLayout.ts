// 四条分割线的尺寸口径：常量、钳位与「拖拽位移 → 新尺寸」的换算。
//
// 全部是纯函数：不读 DOM、不碰 localStorage。组件只负责把像素位移喂进来、
// 把自己量到的容器尺寸喂进来，判据（范围、退化）都在这里定死，Node 侧单测可直接验。
//
// 尺寸语义：
//   A 线 = 左侧场景树与主区之间 → 树宽（px）
//   B 线 = 说明区与下方三栏之间 → 说明区占主区高度的百分比
//   C 线 = 代码栏与 chat 栏之间、D 线 = chat 栏与 message 栏之间 → 三栏的 px 比例权重
// 为什么右下三栏用「权重」而不是 px：窗口变化时三栏要按同一比例伸缩；
// 权重取 px 数值，则 flex-grow 的比例恰好等于拖拽后看到的 px 比例（等分 = [1,1,1]）。

export const SPLIT_A = { def: 260, min: 200, max: 420 }
export const SPLIT_B = { def: 34, min: 20, max: 60 }
/** 右下三栏每栏最小宽度（px）。低于这个宽度代码/事件流就不可读了。 */
export const COL_MIN = 220

/**
 * localStorage 键名（写死成字面量，不许拼接）：
 * 键名是**跨版本契约** —— 改了等于把用户已调的布局静默丢掉，所以集中在这一处，
 * 测试逐个钉住字符串。
 */
export const STORAGE_KEYS = {
  treeCollapsed: 'ap-lab:tree:collapsed',
  treeCurrent: 'ap-lab:tree:current',
  splitA: 'ap-lab:split:a',
  splitB: 'ap-lab:split:b',
  splitC: 'ap-lab:split:c',
  splitD: 'ap-lab:split:d',
} as const

/** 有限数才算数：NaN / Infinity（旧数据、手改、除以 0）一律落到下界，绝不把布局拖成 NaN。 */
function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

/** 树宽电 clamp（px）：200–420。 */
export function clampA(px: number): number {
  return clamp(px, SPLIT_A.min, SPLIT_A.max)
}

/** 说明区高度 clamp（占主区百分比）：20–60。 */
export function clampB(pct: number): number {
  return clamp(pct, SPLIT_B.min, SPLIT_B.max)
}

/** A 线：起始树宽 + 指针横向位移。 */
export function treeWidthFromDrag(startPx: number, deltaX: number): number {
  return clampA(startPx + deltaX)
}

/**
 * B 线：起始百分比 + 指针纵向位移。
 *
 * mainHeightPx <= 0（首帧还没量到主区高度、或元素被隐藏）时不能做百分比换算（会除以 0 得 Infinity/NaN），
 * 退回一个与 800px 主区等效的固定比例：**16px 位移 = 2 个百分点**（112px = 14 个点，与 800px 主区一致），
 * 这样退化路径的手感与正常路径同量级，而不是「拖了没反应」或者「一拖就到底」。
 */
export function docHeightFromDrag(startPct: number, deltaY: number, mainHeightPx: number): number {
  if (!(mainHeightPx > 0)) {
    return clampB(startPct + (deltaY / 16) * 2)
  }
  return clampB(startPct + (deltaY / mainHeightPx) * 100)
}

export type ColumnWeights = [number, number, number]

const equalColumns = (): ColumnWeights => [1, 1, 1]

/**
 * C / D 线：把「三栏 px 权重」按拖拽位移重算，返回**新的**权重数组（不改入参）。
 *
 * 口径：权重先换算成 px（px_i = w_i / Σw * rowWidth），在 px 上做钳位与重分配，再把 px 直接当权重返回
 * （于是 flex-grow 的比例 == px 比例，下次窗口变宽时三栏按同一比例涨）。
 *   · which='c'：动第 1 栏（代码），第 3 栏（message）吃掉剩余宽度 —— chat 栏宽度不动；
 *   · which='d'：动第 2 栏（chat），第 3 栏（message）吃掉剩余宽度 —— 代码栏宽度不动。
 * 第 3 栏永远是「剩余宽度」，这正是两条竖线各自只影响相邻两栏的实现方式。
 *
 * 两处安全钳位（比「只钳到 COL_MIN」更紧，但只改极限情况）：
 *   ① 上界取 rowWidth - max(px2, COL_MIN) - COL_MIN（而不是 rowWidth - 2*COL_MIN）：
 *      否则 chat 栏本来就比 COL_MIN 宽时，把代码栏拖到底会把 message 栏压成负数；
 *   ② 退化：rowWidth < 3*COL_MIN（三栏最小宽度都放不下，例如窄屏或隐藏容器量到 0）时
 *      不假装能拖，直接按比例等分（[1,1,1]）—— 这一档保证结果里不出现负数/NaN。
 */
export function resizeColumns(
  weights: ColumnWeights,
  which: 'c' | 'd',
  deltaX: number,
  rowWidthPx: number,
): ColumnWeights {
  const fallbackPx = rowWidthPx < COL_MIN * 3 || !Number.isFinite(rowWidthPx)
  if (fallbackPx) return equalColumns()

  const sum = weights.reduce((acc, w) => acc + (Number.isFinite(w) && w > 0 ? w : 0), 0)
  if (!(sum > 0)) return equalColumns()

  const px = weights.map((w) => ((Number.isFinite(w) && w > 0 ? w : 0) / sum) * rowWidthPx)
  const [px1, px2] = px

  if (which === 'c') {
    // 代码栏：左边界固定，右边界跟指针。上界 = 给 chat + message 各留 COL_MIN。
    const upper = Math.max(COL_MIN, rowWidthPx - Math.max(px2, COL_MIN) - COL_MIN)
    const next1 = clamp(px1 + deltaX, COL_MIN, upper)
    const next3 = rowWidthPx - next1 - px2
    return [next1, px2, Math.max(COL_MIN, next3)]
  }

  // chat 栏：左边界（代码栏右边界）固定，右边界跟指针；message 吃掉剩余宽度。
  const upper = Math.max(COL_MIN, rowWidthPx - px1 - COL_MIN)
  const next2 = clamp(px2 + deltaX, COL_MIN, upper)
  const next3 = rowWidthPx - px1 - next2
  return [px1, next2, Math.max(COL_MIN, next3)]
}

/** 默认三栏权重（等分）：Home / 双击 / 首次进入都回这一个值。 */
export function defaultColumns(): ColumnWeights {
  return [1, 1, 1]
}

/**
 * 窄屏判定（单一断点，只有这一处）：< 1280px 时主体纵向、树变抽屉、分割线隐藏。
 * 与 CSS 里的 `@media (min-width: 1280px)` 必须成对出现 —— 一处改了两处都要改。
 */
export function isNarrow(width: number): boolean {
  return width < 1280
}

/** 复位口径（Home / 双击）：A=260px、B=34%、三栏等分。 */
export const DEFAULTS = {
  a: SPLIT_A.def,
  b: SPLIT_B.def,
  cols: equalColumns(),
} as const