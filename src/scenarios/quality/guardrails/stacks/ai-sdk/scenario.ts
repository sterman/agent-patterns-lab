// 扩展点预留（只声明、不实现）：安全守卫三类插入点（输入侧 / 输出侧 / 动作授权）见同目录 `extension-points.ts`
// —— EP-guardrails-ai-sdk-1 · -2 · -3（三块同属「③ 安全守卫」）。
// 注意：本栈不持有 state（业务编排在页面根），三块的锚点是适配层出入口与页面根闸门之间的缝。
// 矩阵与落地口径：docs/extension-points.md
// AI SDK 栈（quality/guardrails）：业务编排沿用页面根 `scenario.ts`（同一份文案、同一串 emit），
// 差别只在**模型调用路径** —— 每次 `ctx.llm` 都换成 AI SDK 的 `generateText`，
// 模型对象由注入的 `ctx.llm` 现场包出来，页面里不出现任何 provider / 自建 client。
//
// `maxRetries: 0` 是硬要求：AI SDK 默认重试 2 次，静默重试会破坏「一次失败就停」的确定性口径
// （门 6 `framework:no_retry_no_jitter`）。
import { generateText } from 'ai'
import runCore from '../../scenario'

interface Ctx {
  llm: (prompt: string) => Promise<string>
  [k: string]: unknown
}

type PromptMessage = { role: string; content: Array<{ type: string; text?: string }> }

interface GenerateOptions {
  prompt: PromptMessage[]
}

/**
 * 把注入的 `ctx.llm` 包成 AI SDK 的 LanguageModel（v4 规范）：
 *   · `doGenerate` 把收到的 prompt 原样取出文本 → 交给 `ctx.llm`（真正的模型调用与成本口径都来自它）
 *   · 返回形状按 v4 规范补全 usage / finishReason，页面侧只读 `.text`
 * 不建 provider、不读 key：模型通道永远是宿主注入的那一条。
 */
const ctxModel = (ctx: Ctx) => ({
  specificationVersion: 'v4',
  provider: 'ap-lab',
  modelId: 'ctx-llm',
  supportedUrls: {},
  async doGenerate(options: GenerateOptions) {
    const prompt = options.prompt
      .map((m) => m.content.map((c) => (c.type === 'text' ? (c.text ?? '') : '')).join(''))
      .join('\n')
    const text = await ctx.llm(prompt)
    return {
      content: [{ type: 'text' as const, text }],
      finishReason: { unified: 'stop' as const, raw: 'stop' },
      usage: {
        inputTokens: { total: prompt.length, noCache: prompt.length, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: text.length, text: text.length, reasoning: 0 },
      },
      warnings: [],
    }
  },
})

export default async function run(ctx: Ctx) {
  const model = ctxModel(ctx) as unknown as Parameters<typeof generateText>[0]['model']
  // 本页每一次模型调用都走同一条 generateText 通道（重试显式关掉）
  const llm = async (prompt: string) => (await generateText({ model, prompt, maxRetries: 0 })).text
  return (runCore as unknown as (c: Ctx) => Promise<void>)({ ...ctx, llm })
}
