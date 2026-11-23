// U16（docs/pattern-catalog.md §6 硬约束 #2）框架页确定性专项目：`framework:no_retry_no_jitter`。
//
// 规格原文：「断言框架配置重试次数 = 1、provider = mock。框架自带 backoff/jitter 是确定性门的第二个随机源，
// 靠遮蔽全局挡不住……框架升级引入的新重试默认值必须被这条门拦住。」
// 在此之前 `rg no_retry_no_jitter src tests scripts` 零命中 —— 这条硬约束只存在于 catalog 文本里。
//
// ── 判据的机制依据（E3：读实现，不是猜）────────────────────────────────────────
// 装的 `@langchain/langgraph@1.7.2` 里，重试是**节点/图级 opt-in**，且 jitter 默认开：
//   node_modules/@langchain/langgraph/dist/pregel/retry.js:69
//       if (resolvedRetryPolicy === void 0) break;      ← 没配 retryPolicy ⇒ 循环第一次就退出 = 只跑 1 次
//   .../dist/pregel/retry.js:71
//       if (attempts >= (resolvedRetryPolicy.maxAttempts ?? 3)) break;   ← 配了不写 maxAttempts ⇒ 默认 3 次
//   .../dist/pregel/retry.js:75
//       const sleepMs = resolvedRetryPolicy.jitter ?? true ? interval + Math.random() * 1e3 : interval;
//                                                      ↑ jitter 默认 true ⇒ 每次重试都调 Math.random()
// 所以「重试次数 = 1」在我们这三页上**等价于**「出现 retryPolicy / maxAttempts 一类配置就红」——
// 这不是注释，是 `checkLanggraphRetryMechanism` 每条门都去核一遍的事实（框架升级改了默认重试/默认 jitter 时，
// 那两个标记消失 ⇒ 门自己先红，而不是继续拿一个过期的判据判绿）。
//
// ── 第二条：provider = mock ────────────────────────────────────────────────────
// 框架页的模型只能来自注入的 `ctx.llm`（src/runtime/mock.ts：零成本、确定性、离线）。
// 所以这些文件里**任何**接入真实 chat client 的可能性都要被挡住：@langchain/openai 之类的包、
// ChatOpenAI 之类的类、fetch/XHR/WebSocket 这类网络出口、指向 LLM 端点的 URL、读 KEY/TOKEN 的环境变量。
// 「只加 import 不调用」同样红 —— 门守的是接入可能性，不是这一次恰好没跑。
//
// ── 扫描集合 ────────────────────────────────────────────────────────────────
// 从 `src/registry.ts` 的 `runtime: 'framework'` 标记推出来（见 verify-docs.mjs 的 readRegistryScenarios），
// **不手抄文件名**：加一页框架页，这条门自动多扫一页；把页的 runtime 改回 hand-written，它自动从集合里消失。
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'sucrase/dist/parser/index.js'
import { TokenType } from 'sucrase/dist/parser/tokenizer/types.js'

/** 唯一违规码（catalog §6 硬约束 #2 的原文码）。 */
export const FRAMEWORK_CODE = 'framework:no_retry_no_jitter'

/** 重试/退避/jitter 配置的标识符闭集（LangGraph RetryPolicy 的全部字段 + 常见别名）。 */
export const RETRY_IDENTIFIERS = [
  'retryPolicy', // 图级（compile）/ 节点级（addNode 第三参）重试开关：一出现就不可能只是 1 次尝试
  'retryOn', // 重试判据
  'maxAttempts', // 默认 3（retry.js:71）
  'initialInterval',
  'backoffFactor',
  'maxInterval',
  'jitter', // 默认 true → 每次重试都调 Math.random()（retry.js:75）
  'maxRetries',
  'retryAttempts',
]

/** 真实 chat client 的构造器名：出现在框架页源码里 = provider 不是 mock。 */
export const CLIENT_IDENTIFIERS = [
  'ChatOpenAI',
  'AzureChatOpenAI',
  'ChatAnthropic',
  'ChatGoogleGenerativeAI',
  'ChatVertexAI',
  'ChatMistralAI',
  'ChatCohere',
  'ChatGroq',
  'ChatOllama',
  'ChatBedrock',
  'ChatBedrockConverse',
  'OpenAI',
  'Anthropic',
  'GoogleGenerativeAI',
]

/** 网络出口标识符：确定性页面不该有任何网络能力（延迟靠 fixture 注入，不靠网络）。 */
export const NETWORK_IDENTIFIERS = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource']

/** 允许的 @langchain 包：图运行时与底层类型。其余 @langchain/* 都是 provider 接入面。 */
const ALLOWED_LANGCHAIN = /^@langchain\/(langgraph|core)(\/|$)/

/** 明确的非 langchain provider SDK / 网络库 / 传输层。 */
const FORBIDDEN_MODULES = [
  /^langchain(\/|$)/, // 伞包：一行 import 就能拿到 ChatOpenAI
  /^openai(\/|$)/,
  /^@anthropic-ai\//,
  /^@google\/(generative-ai|genai)/,
  /^@google-cloud\//,
  /^groq-sdk$/,
  /^cohere-ai$/,
  /^@mistralai\//,
  /^ollama$/,
  /^@ai-sdk\//,
  /^ai$/,
  /^llamaindex$/,
  /^@aws-sdk\/client-bedrock/,
  /^(node:)?https?$/, // 网络出口（node:http / node:https / http / https）
  /^(undici|axios|got|node-fetch|cross-fetch|ws|isomorphic-ws)$/,
]

/** LLM 端点特征：出现在任何位置（含字符串）都算「接进真实 provider 的可能」。 */
const LLM_ENDPOINT = /api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com|openai\.azure\.com|dashscope\.aliyuncs\.com|api\.deepseek\.com|api\.mistral\.ai|api\.groq\.com|:11434\/|\/v1\/chat\/completions|\/v1\/messages|\/chat\/completions/i

/** `process.env` 里像凭据的键：读它 = 准备接真 provider。 */
const ENV_CREDENTIAL_KEY = /KEY|TOKEN|SECRET|API|ENDPOINT|CREDENTIAL/i

const lineOf = (source, index) => {
  let line = 1
  for (let i = 0; i < index && i < source.length; i++) if (source.charCodeAt(i) === 10) line += 1
  return line
}

/**
 * 词法级扫描一份源码：标识符判据走 sucrase 的 token（字符串/注释/模板串里的同名文字天然不算），
 * 模块说明符、端点 URL、环境变量这三类**只存在于字符串里**，因此在原文上用锚定正则取。
 *
 * @param {string} source
 * @returns {{ retry: Array<{name: string, line: number}>, clients: Array, network: Array,
 *            ctxLlm: Array<{line: number}>, modules: Array<{spec: string, line: number}>,
 *            endpoints: Array<{hit: string, line: number}>, credentials: Array<{name: string, line: number}> }}
 */
export function scanFrameworkSource(source) {
  const file = parse(source, false, true)
  const tokens = file.tokens ?? []
  if (tokens.length === 0) throw new Error('sucrase 没吐 token（词法器形状变了），拒绝在「什么都没读到」的情况下判绿')

  const retry = []
  const clients = []
  const network = []
  const ctxLlm = []
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (t.type !== TokenType.name || t.isType) continue
    const name = source.slice(t.start, t.end)
    const prev = tokens[i - 1]
    // `ctx.llm(...)`：provider = mock 的正面锚点（模型调用必须走注入的 ctx）。
    if (name === 'llm' && prev && prev.type === TokenType.dot) {
      const owner = tokens[i - 2]
      if (owner && owner.type === TokenType.name && source.slice(owner.start, owner.end) === 'ctx') {
        ctxLlm.push({ line: lineOf(source, t.start) })
      }
      continue // 属性名 llm 不参与下面三张表
    }
    if (RETRY_IDENTIFIERS.includes(name)) retry.push({ name, line: lineOf(source, t.start) })
    else if (CLIENT_IDENTIFIERS.includes(name)) clients.push({ name, line: lineOf(source, t.start) })
    else if (NETWORK_IDENTIFIERS.includes(name)) {
      // 只算**调用点**：`fetch(...)` 是网络出口，而 `CHECKPOINTS.fetch` / `{ fetch: '已完成' }`
      // 只是把 "fetch" 当步骤名用（本仓 durable-run 的检查点里就有这么个字面量）。
      // 判据取下一个 token 是不是 `(`，不看名字本身 —— 名字叫 fetch 的变量不值钱，真的调它才值钱。
      const next = tokens[i + 1]
      if (next && next.type === TokenType.parenL) network.push({ name, line: lineOf(source, t.start) })
    }
  }

  const modules = []
  for (const m of source.matchAll(/(?:from\s*|import\s*\(\s*|require\s*\(\s*|import\s+)['"]([^'"\n]+)['"]/g)) {
    modules.push({ spec: m[1].trim(), line: lineOf(source, m.index ?? 0) })
  }

  const endpoints = []
  for (const m of source.matchAll(new RegExp(LLM_ENDPOINT.source, 'gi'))) {
    endpoints.push({ hit: m[0], line: lineOf(source, m.index ?? 0) })
  }

  const credentials = []
  for (const m of source.matchAll(/\bprocess\.env(?:\.([A-Za-z_$][\w$]*)|\[\s*['"]([^'"]+)['"]\s*\])/g)) {
    const key = m[1] ?? m[2] ?? ''
    if (ENV_CREDENTIAL_KEY.test(key)) credentials.push({ name: key, line: lineOf(source, m.index ?? 0) })
  }

  return { retry, clients, network, ctxLlm, modules, endpoints, credentials }
}

/** 一个模块说明符是否指向真正的模型客户端 / 网络出口。 */
export function isForbiddenModule(spec) {
  if (/^@langchain\//.test(spec)) return !ALLOWED_LANGCHAIN.test(spec)
  return FORBIDDEN_MODULES.some((re) => re.test(spec))
}

const fmtHits = (hits) => hits.map((h) => `${h.name ?? h.hit}@${h.line}`).join('、')

/**
 * 单个框架页的判据：重试次数 = 1（不许出现任何重试配置）+ provider = mock（只许走 ctx.llm）。
 *
 * @param {{ pageId: string, files: Array<{file: string, text: string}> }} args
 *   files 首项是 scenario.ts（必读），其后可以有 fixtures.ts（模型桩所在，最容易夹带真客户端）
 * @returns {Array<{file:string,line:number,field:string,message:string,code:string}>}
 */
export function checkFrameworkPage({ pageId, files }) {
  const violations = []
  const page = `页 ${pageId}（registry runtime: 'framework'）`
  let sawCtxLlm = false
  for (const { file, text } of files) {
    let scan
    try {
      scan = scanFrameworkSource(text)
    } catch (err) {
      // 读不懂源码 ≠ 没问题。fail-closed：解析失败按红处理，别让"解析器崩了"变成"通过"。
      violations.push({
        file,
        line: 1,
        field: 'framework',
        message: `${page} 的源码读不懂（${(err && err.message) || err}）：重试次数 / provider 无从断言，按红处理（fail-closed）`,
        code: 'framework:unreadable',
      })
      continue
    }
    if (scan.ctxLlm.length > 0) sawCtxLlm = true

    for (const hit of scan.retry) {
      violations.push({
        file,
        line: hit.line,
        field: 'framework',
        message:
          `${page} 出现重试配置 ${hit.name} —— 重试次数必须 = 1：LangGraph 的重试是节点级 opt-in，` +
          '不配 retryPolicy 时 retry.js:69 一次就跑完；配了它 maxAttempts 默认 3、jitter 默认 true（retry.js:71/75），' +
          '框架自带的 backoff/jitter 是确定性门的第二个随机源，遮蔽全局变量挡不住（catalog §6 硬约束 #2）',
        code: FRAMEWORK_CODE,
      })
    }
    for (const mod of scan.modules) {
      if (!isForbiddenModule(mod.spec)) continue
      violations.push({
        file,
        line: mod.line,
        field: 'framework',
        message:
          `${page} import 了 ${mod.spec} —— provider 必须 = mock（只能走注入的 ctx.llm）；` +
          '框架页里出现真实 provider SDK / 网络库的 import 就算违约，哪怕一次都没调用（门守的是接入可能性）',
        code: FRAMEWORK_CODE,
      })
    }
    for (const hit of scan.clients) {
      violations.push({
        file,
        line: hit.line,
        field: 'framework',
        message: `${page} 用了真实 chat client ${hit.name} —— provider 必须 = mock，模型调用只能走 ctx.llm`,
        code: FRAMEWORK_CODE,
      })
    }
    for (const hit of scan.network) {
      violations.push({
        file,
        line: hit.line,
        field: 'framework',
        message: `${page} 用了网络出口 ${hit.name} —— 框架页确定性靠注入（fixture 的 simulatedLatencyMs），不靠网络（catalog §6 硬约束 #3）`,
        code: FRAMEWORK_CODE,
      })
    }
    for (const hit of scan.endpoints) {
      violations.push({
        file,
        line: hit.line,
        field: 'framework',
        message: `${page} 里出现 LLM 端点特征「${hit.hit}」—— provider 必须 = mock，不许指向真实 provider`,
        code: FRAMEWORK_CODE,
      })
    }
    for (const hit of scan.credentials) {
      violations.push({
        file,
        line: hit.line,
        field: 'framework',
        message: `${page} 读了凭据类环境变量 ${hit.name} —— provider 必须 = mock，框架页不许有接入真 provider 的可能`,
        code: FRAMEWORK_CODE,
      })
    }
  }

  // 正面锚点：三页都得真的通过 ctx.llm 调模型。一条 llm 调用都没有时，「provider = mock」这句话没有落点，
  // 而无落点的断言与「实现了没接线」是同一类假绿。
  if (!sawCtxLlm && violations.length === 0) {
    violations.push({
      file: files[0]?.file ?? `${pageId}/scenario.ts`,
      line: 1,
      field: 'framework',
      message: `${page} 里没有一处 ctx.llm(...) —— provider = mock 的判据是「模型调用走注入的 ctx」，一次都没有则无法证明它没走别的路`,
      code: FRAMEWORK_CODE,
    })
  }
  return violations
}

/**
 * 框架页判据的**机制自检**：装着的 langgraph 是否仍然是「不配就只跑一次、jitter 默认开」。
 *
 * 为什么要有这一层：判据「没有 retryPolicy ⇒ 1 次尝试」是对**这个版本**的实现事实的断言。
 * 框架升级若把重试/ jitter 变成默认行为，这条判据就过期了 —— 此时门必须自己红，而不是继续判绿
 * （catalog §6 硬约束 #2 末句：「框架升级引入的新重试默认值必须被这条门拦住」）。
 *
 * @param {{ root: string }} args
 * @returns {{ violations: Array, notices: Array, version: string|null }}
 */
export function checkLanggraphRetryMechanism({ root }) {
  const pkgFile = join(root, 'node_modules/@langchain/langgraph/package.json')
  const retryFile = join(root, 'node_modules/@langchain/langgraph/dist/pregel/retry.js')
  if (!existsSync(pkgFile)) {
    // 没装依赖 ≠ 机制变了。没装就核不了，明说（notice），别把「没安装」报成「判据失效」。
    return {
      violations: [],
      notices: [{ file: 'node_modules/@langchain/langgraph', field: 'framework', message: '未安装（读不到 langgraph）：重试机制未自检，判据退化为静态标识符扫描' }],
      version: null,
    }
  }
  let version = 'unknown'
  try {
    version = JSON.parse(readFileSync(pkgFile, 'utf8')).version ?? 'unknown'
  } catch {
    /* 版本读不到不影响下面的机制判定 */
  }
  if (!existsSync(retryFile)) {
    return {
      violations: [
        {
          file: 'node_modules/@langchain/langgraph/dist/pregel/retry.js',
          line: 1,
          field: 'framework',
          message: `装的是 langgraph ${version}，但找不到 pregel/retry.js —— 重试机制的实现位置变了，「重试次数 = 1 ⇔ 无 retryPolicy」这条判据无法核实（fail-closed）`,
          code: FRAMEWORK_CODE,
        },
      ],
      notices: [],
      version,
    }
  }
  const impl = readFileSync(retryFile, 'utf8')
  const markers = [
    ['resolvedRetryPolicy === void 0', '没配 retryPolicy 就一次跑完（判据的前提）'],
    ['jitter ?? true', 'jitter 默认开（配了就会调 Math.random）'],
    ['Math.random()', '重试间隔里真的取随机数'],
  ]
  const missing = markers.filter(([needle]) => !impl.includes(needle))
  if (missing.length === 0) return { violations: [], notices: [], version }
  return {
    violations: [
      {
        file: 'node_modules/@langchain/langgraph/dist/pregel/retry.js',
        line: 1,
        field: 'framework',
        message:
          `装的是 langgraph ${version}，重试实现里已经没有 ${missing.map(([n]) => `\`${n}\``).join(' / ')} —— ` +
          '「没有 retryPolicy ⇒ 只跑 1 次 / jitter 默认开」这条判据可能已过期（框架改了默认重试行为）。' +
          '先按新实现重定判据再放行（catalog §6 硬约束 #2：框架升级引入的新重试默认值必须被这条门拦住）',
        code: FRAMEWORK_CODE,
      },
    ],
    notices: [],
    version,
  }
}

/**
 * ai-sdk（`ai` 包）版本自检（2026-11-23，K9 补账 D3）。
 *
 * 为什么要有这一条：门 6 汇总行的 `framework=…` 括号里此前只有 langgraph 版本，
 * 而「no-retry」这件事在双栈里是**两栈各自**的判据 —— ai-sdk 栈靠源码里显式 `maxRetries: 0`
 * （`tests/dual-stack-pages.test.ts` 的正面锚点），它的默认重试行为由 `ai` 包的版本决定。
 * 汇总行只写 langgraph 一个版本，会让读者以为整个重试面都由 langgraph 兜着。
 * 所以这里把已装的 `ai` 版本也读出来交给汇总行；读不到就 **fail-closed**（宁可红，也不写猜测值）。
 *
 * @param {{ root: string }} args
 * @returns {{ violations: Array, version: string|null }}
 */
export function checkAiSdkPackage({ root }) {
  const pkgFile = join(root, 'node_modules/ai/package.json')
  if (!existsSync(pkgFile)) {
    return {
      violations: [
        {
          file: 'node_modules/ai/package.json',
          line: 1,
          field: 'framework',
          message:
            '读不到已安装的 `ai` 包（node_modules/ai/package.json）—— ai-sdk 栈的重试默认值无从自检，' +
            '门 6 汇总行也就不许写它的版本（fail-closed；先 pnpm install 再跑门）',
          code: FRAMEWORK_CODE,
        },
      ],
      version: null,
    }
  }
  let version = null
  try {
    version = JSON.parse(readFileSync(pkgFile, 'utf8')).version ?? null
  } catch {
    version = null
  }
  if (typeof version !== 'string' || version.length === 0) {
    return {
      violations: [
        {
          file: 'node_modules/ai/package.json',
          line: 1,
          field: 'framework',
          message: '`ai` 的 package.json 里读不到 version 字段 —— 版本自检无法成立，汇总行拒绝写猜测值（fail-closed）',
          code: FRAMEWORK_CODE,
        },
      ],
      version: null,
    }
  }
  return { violations: [], version }
}

/**
 * 全量框架页判据：扫描集合从 registry 的 `runtime: 'framework'` 标记推出。
 *
 * @param {{ pages: Array<{id: string, runtime: string|null}>, dirs: Map<string,string>,
 *           readFile?: (p: string) => string, display?: (p: string) => string, root: string }} args
 * @returns {{ violations: Array, notices: Array, checked: number, expected: number, version: string|null, aiSdkVersion?: string|null }}
 */
export function checkFrameworkDeterminism({ pages, dirs, readFile = (p) => readFileSync(p, 'utf8'), display = (p) => p, root }) {
  const violations = []
  const notices = []
  if (!Array.isArray(pages) || pages.length === 0) {
    // 分母为 0 时任何扫描结果都能「通过」—— 解析不到 registry 就不许判绿。
    violations.push({
      file: 'src/registry.ts',
      line: 1,
      field: 'framework',
      message: '解析不到 registry 的页集合（分母为空）→ 框架页确定性的扫描集合不明，不许判绿（fail-closed）',
      code: FRAMEWORK_CODE,
    })
    return { violations, notices, checked: 0, expected: 0, version: null, aiSdkVersion: null }
  }
  const frameworkPages = pages.filter((p) => p.runtime === 'framework')
  if (frameworkPages.length === 0) {
    violations.push({
      file: 'src/registry.ts',
      line: 1,
      field: 'framework',
      message: "registry 里没有任何 runtime: 'framework' 的页 —— 分母为 0 = 这条门什么都没守（本仓应有 3 页：orchestrator-workers / supervisor / durable-run）",
      code: FRAMEWORK_CODE,
    })
    return { violations, notices, checked: 0, expected: 0, version: null, aiSdkVersion: null }
  }

  let checked = 0
  for (const page of frameworkPages) {
    const dir = dirs instanceof Map ? dirs.get(page.id) : null
    const scenarioFile = dir ? join(dir, 'scenario.ts') : null
    if (!scenarioFile || !existsSync(scenarioFile)) {
      violations.push({
        file: 'src/scenarios',
        line: 1,
        field: 'framework',
        message: `registry 标了 runtime: 'framework' 的页 ${page.id}，但找不到它的 scenario.ts —— provider/重试无从断言，按红处理（fail-closed）`,
        code: 'framework:unreadable',
      })
      continue
    }
    const files = [{ file: display(scenarioFile), text: readFile(scenarioFile) }]
    const fixturesFile = join(dir, 'fixtures.ts')
    if (existsSync(fixturesFile)) files.push({ file: display(fixturesFile), text: readFile(fixturesFile) })
    else notices.push({ file: display(scenarioFile), field: 'framework', message: `页 ${page.id} 没有 fixtures.ts：模型桩不在扫描范围内（provider = mock 的证据少一半）` })

    violations.push(...checkFrameworkPage({ pageId: page.id, files }))
    checked += 1
  }

  const mech = checkLanggraphRetryMechanism({ root })
  violations.push(...mech.violations)
  notices.push(...mech.notices)
  // ai-sdk 栈的版本自检（D3）：两条栈的重试面各自有判据，汇总行要能同时读出两个版本。
  const aiSdk = checkAiSdkPackage({ root })
  violations.push(...aiSdk.violations)
  return { violations, notices, checked, expected: frameworkPages.length, version: mech.version, aiSdkVersion: aiSdk.version }
}