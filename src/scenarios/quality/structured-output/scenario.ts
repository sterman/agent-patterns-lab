// 结构化输出：调一次模型 → JSON.parse → 字段校验 → 使用。
// 本页故意**没有**校验/重试（标签 no_schema_retry 说的就是这个），所以「格式漂移」会落在两层：
// 语法层直接崩（没人接得住），语义层被字段校验拦下（键名漂移）。
//
// 业务形态：招聘系统把一份简历正文抽成固定 schema 的候选人档案，直接写进 ATS 的候选人表。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  // 教学断言：mock 档失败即致命错误；live 档降级成 note{live-drift}（见 src/runtime/mock.ts）
  expect: (cond: boolean, code: string, detail?: string) => boolean
}

// 简历正文（真实字段形态：一行一条经历，末尾技能清单）。
const RESUME = [
  '陈立｜男｜1991.04｜现居杭州｜138****6621｜chenli@example.com',
  '2018.03–至今  某跨境电商  数据平台工程师  负责订单实时链路（Kafka + Flink），日均 4 亿条',
  '2015.07–2018.02  某物流 SaaS  后端开发  负责运单中心与对账批处理',
  '技能：Kafka、Flink、数仓建模、SQL、Python',
].join('\n')

export const PROMPT = [
  '你是招聘系统的简历解析器。把下面的简历正文抽成候选人档案，只输出一个 JSON 对象，不要解释、不要加代码围栏。',
  'schema（键名必须全小写、不许改名、不许增删键）：{"name": string, "years": number, "skills": string[]}',
  '取值规则：years = 从第一段工作经历到今天的整年数；skills 只收「技能：」后面列出的词，按原文顺序。',
  `简历正文：\n${RESUME}`,
].join('\n')

export default async function run(ctx: Ctx) {
  const raw = await ctx.llm(PROMPT)
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (e) {
    // 具名包装：运行时只把 `error: ` + 原 message 收成 note（src/runtime/core.ts:96-98），
    // JSON.parse 的 SyntaxError 原文（Unexpected token …）不含 json-parse-failed ——
    // 不包装就取不到本页的定位证据（fixture.no-evidence）。
    // **这不是教学断言而是真异常**（语法层崩溃，没人接得住）：live 档也照样 error，不走 ctx.expect。
    throw new Error('json-parse-failed: ' + (e as Error).message)
  }
  const obj = parsed as Record<string, unknown> | null
  // 语义层：键名/类型漂移。字段校验比对的是模型的输出形状，live 档漂移属输出差异
  // → 记 guard.block 后降级成 live-drift（且不谎称「一轮通过」）；mock 档仍是致命错误（本页教学点）。
  const shapeOk = typeof obj?.name === 'string' && Array.isArray(obj?.skills)
  if (!shapeOk) ctx.emit({ type: 'guard.block', rule: 'schema-mismatch' })
  if (!ctx.expect(shapeOk, 'schema-mismatch', '键名或类型漂移')) return
  ctx.emit({ type: 'note', text: 'marker:structured 一轮通过' })
}