// AI SDK 栈（orchestration/loop-interop）：业务编排沿用页面根 `scenario.ts`
// （同一份工艺卡信封、同一条宽容复原规则、同一条回边上限），差别只在**模型调用路径** ——
// 每次 `ctx.llm` 都换成 AI SDK 的 `generateText`，模型对象由注入的 `ctx.llm` 现场包出来。
//
// `maxRetries: 0` 是硬要求：AI SDK 默认重试 2 次，静默重试会破坏「一次失败就停」的确定性口径
// —— 本页 fail 档靠步数预算收尾，多出来的重试会让「撞预算」不可判读。
import { generateText } from 'ai'
import runCore from '../../scenario'
// handoff 目标与工具声明必须从**入口**转出（门 1 的 handoff-target-exists / tool-name-declared 读它）
export { agents, tools } from '../../scenario'

interface Ctx {
  llm: (prompt: string) => Promise<string>
  [k: string]: unknown
}

type PromptMessage = { role: string; content: Array<{ type: string; text?: string }> }

interface GenerateOptions {
  prompt: PromptMessage[]
}

/** 把注入的 `ctx.llm` 包成 AI SDK 的 LanguageModel（v4 规范）：不建 provider、不读 key。 */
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