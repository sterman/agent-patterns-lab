// AI SDK 栈（advanced/self-consistency）：业务编排沿用页面根 `scenario.ts`
// （同一份采样 prompt、同一条早停判据、同一套裁决），差别只在**模型调用路径** ——
// 每次 `ctx.llm` 都换成 AI SDK 的 `generateText`，模型对象由注入的 `ctx.llm` 现场包出来。
//
// `maxRetries: 0` 是硬要求：AI SDK 默认重试 2 次，静默重试会破坏「一次失败就停」的确定性口径
// —— 对本页尤其致命：重试会凭空多出几票，投票结果就不是「采样几次」了。
import { generateText } from 'ai'
import runCore from '../../scenario'
export { SAMPLES } from '../../scenario'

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
  const llm = async (prompt: string) => (await generateText({ model, prompt, maxRetries: 0 })).text
  return (runCore as unknown as (c: Ctx) => Promise<void>)({ ...ctx, llm })
}