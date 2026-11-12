// 结构化输出：调一次模型 → JSON.parse → 字段校验 → 使用。
// 本页故意**没有**校验/重试（标签 no_schema_retry 说的就是这个），所以「格式漂移」会落在两层：
// 语法层直接崩（没人接得住），语义层被字段校验拦下（键名漂移）。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  // 教学断言：mock 档失败即致命错误；live 档降级成 note{live-drift}（见 src/runtime/mock.ts）
  expect: (cond: boolean, code: string, detail?: string) => boolean
}

const PROMPT = '把要点整理成 JSON，键名全小写：{"title": string, "steps": string[]}'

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
  const shapeOk = typeof obj?.title === 'string' && Array.isArray(obj?.steps)
  if (!shapeOk) ctx.emit({ type: 'guard.block', rule: 'schema-mismatch' })
  if (!ctx.expect(shapeOk, 'schema-mismatch', '键名或类型漂移')) return
  ctx.emit({ type: 'note', text: 'marker:structured 一轮通过' })
}