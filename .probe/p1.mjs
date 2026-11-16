import { generateText } from 'ai'
const mk = (spec) => ({
  specificationVersion: spec,
  provider: 'ap-lab',
  modelId: 'ctx-model',
  supportedUrls: {},
  async doGenerate(options) {
    const text = 'echo:' + JSON.stringify(options.prompt).slice(0, 60)
    return {
      content: [{ type: 'text', text }],
      finishReason: { unified: 'stop', raw: 'stop' },
      usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } },
      warnings: [],
    }
  },
})
for (const spec of ['v4', 'v3', 'v2']) {
  try {
    const r = await generateText({ model: mk(spec), prompt: 'hello world', maxRetries: 0 })
    console.log(spec, 'OK', JSON.stringify(r.text))
  } catch (e) {
    console.log(spec, 'ERR', String(e.message).slice(0, 300))
  }
}
