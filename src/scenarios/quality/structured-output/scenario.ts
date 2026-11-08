// 结构化输出：调一次模型 → JSON.parse → 字段校验 → 使用。
// 本页故意**没有**校验/重试（标签 no_schema_retry 说的就是这个），所以「格式漂移」会落在两层：
// 语法层直接崩（没人接得住），语义层被字段校验拦下（键名漂移）。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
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
    throw new Error('json-parse-failed: ' + (e as Error).message)
  }
  const obj = parsed as Record<string, unknown> | null
  if (typeof obj?.title !== 'string' || !Array.isArray(obj?.steps)) {
    ctx.emit({ type: 'guard.block', rule: 'schema-mismatch' })
    throw new Error('schema-mismatch: 键名或类型漂移')
  }
  ctx.emit({ type: 'note', text: 'marker:structured 一轮通过' })
}