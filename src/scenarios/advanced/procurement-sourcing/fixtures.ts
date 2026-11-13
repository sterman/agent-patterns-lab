// 本页三档，差异只在三份报价信封的内容（scenario.ts 一字不改）：
//   ok         → 三家各自报出可复算的阶梯价与交期；到厂成本 S-B 14720 < S-C 14800 < S-A 17120 → 选 S-B
//   failSilent → 阶梯档写成自由文本（复算不出来）→ 回退用各家的自评分排序 → 选中自评分最高、
//                却「更贵又更慢」的 S-A；流程 completed，只有收尾质量门看得见
//   fail       → 三个并行分支都回填同一个供应商编号（共享上下文互相覆盖）→ 汇并只剩 1 家
// 期望值不在这里写（U10 死规格源）：金值在 tests/scenario-gates.test.ts 的 EXPECTED 表里。
import type { Fixture } from '../../../runtime/mock'

// 到厂成本复算（数量 800 / 逾期费率 0.25 元每件每天 → 每迟一天 200 元 / 目标交期 14 天）：
//   S-A 18.9×800 + 10×200 = 17120（单价与交期都被 B/C 支配）
//   S-B 18.4×800 + 0      = 14720 ← 到厂成本最低
//   S-C 18.0×800 + 2×200  = 14800（单价最低但迟 2 天，反被 B 超过）
const QUOTES_OK: Record<string, string> = {
  'S-A':
    '{"supplier":"S-A","unit_price":18.9,"lead_time_days":24,"tiers":[{"min_qty":300,"unit_price":19.5},{"min_qty":600,"unit_price":18.9},{"min_qty":1000,"unit_price":18.4}],"score":0.95,"recommend":true}',
  'S-B':
    '{"supplier":"S-B","unit_price":18.4,"lead_time_days":13,"tiers":[{"min_qty":600,"unit_price":18.4},{"min_qty":1000,"unit_price":17.9}],"score":0.86,"recommend":false}',
  'S-C':
    '{"supplier":"S-C","unit_price":18.0,"lead_time_days":16,"tiers":[{"min_qty":300,"unit_price":18.6},{"min_qty":600,"unit_price":18.0}],"score":0.9,"recommend":false}',
}

// 阶梯档被写成自由文本：页面复算不出来，只好拿各家的自评分当排序键（S-A 自评 0.95 最高）。
const QUOTES_SELF_SCORED: Record<string, string> = {
  'S-A':
    '{"supplier":"S-A","unit_price":18.9,"lead_time_days":24,"tiers":"600 件起 18.9，1000 件起 18.4","score":0.95,"recommend":true}',
  'S-B':
    '{"supplier":"S-B","unit_price":18.4,"lead_time_days":13,"tiers":"600 件起 18.4，1000 件起 17.9","score":0.86,"recommend":false}',
  'S-C':
    '{"supplier":"S-C","unit_price":18.0,"lead_time_days":16,"tiers":"300 件起 18.6，600 件起 18.0","score":0.9,"recommend":false}',
}

// 三个并行分支共用了一份「当前供应商」上下文，最后一个把前两个覆盖了：三家都自称 S-B。
const QUOTES_CLOBBERED: Record<string, string> = {
  'S-A': QUOTES_OK['S-B'],
  'S-B': QUOTES_OK['S-B'],
  'S-C': QUOTES_OK['S-B'],
}

const dispatch = (quotes: Record<string, string>) => (prompt: string): string => {
  const m = prompt.match(/^询价：(S-[ABC])｜/)
  if (m) return quotes[m[1]]
  return '（本页 fixture 没有这一档调用）'
}

export const ok: Fixture = {
  llm: dispatch(QUOTES_OK),
  human: () => true, // 采购审批：同意下单
}

export const failSilent: Fixture = {
  llm: dispatch(QUOTES_SELF_SCORED),
  human: () => true,
}

export const fail: Fixture = {
  llm: dispatch(QUOTES_CLOBBERED),
  // 汇并处就抛错了，人审不会发生；false 是为了出事时不会被当成「默认批准」。
  human: () => false,
}