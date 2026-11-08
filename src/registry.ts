// 加一个目录 = 多一个场景。构建时静态收集，不做运行时请求。
import chainingCode from './scenarios/base/prompt-chaining/scenario.ts?raw'
import chainingDoc from './scenarios/base/prompt-chaining/doc.md?raw'
import { expectOk, fail as chainingFail, ok as chainingOk } from './scenarios/base/prompt-chaining/fixtures'
import supCode from './scenarios/orchestration/supervisor/scenario.ts?raw'
import supDoc from './scenarios/orchestration/supervisor/doc.md?raw'
import { expectOk as supExpectOk, fail as supFail, ok as supOk } from './scenarios/orchestration/supervisor/fixtures'
import reactCode from './scenarios/base/react/scenario.ts?raw'
import reactDoc from './scenarios/base/react/doc.md?raw'
import { expectOk as reactExpectOk, fail as reactFail, ok as reactOk } from './scenarios/base/react/fixtures'
import soCode from './scenarios/quality/structured-output/scenario.ts?raw'
import soDoc from './scenarios/quality/structured-output/doc.md?raw'
import { expectOk as soExpectOk, fail as soFail, ok as soOk } from './scenarios/quality/structured-output/fixtures'
import scCode from './scenarios/advanced/self-consistency/scenario.ts?raw'
import scDoc from './scenarios/advanced/self-consistency/doc.md?raw'
import { expectOk as scExpectOk, fail as scFail, ok as scOk } from './scenarios/advanced/self-consistency/fixtures'
import type { Fixture } from './runtime/mock'
import type { TerminatedBy } from './runtime/schema'

export interface Expect {
  terminatedBy: TerminatedBy
  marker: string
}

export interface Scenario {
  id: string
  title: string
  section: string
  code: string
  doc: string
  // 手写页 / 框架页：框架页要注入 @langchain/langgraph（浏览器里是懒加载 chunk）
  runtime: 'hand-written' | 'framework'
  // 每页自带 fixture 表：ok 证明这一页会跑通，fail 证明它知道怎么坏。
  fixtures: { ok: Fixture; fail: Fixture }
  expect: { ok: Expect; fail: Expect }
}

export const scenarios: Scenario[] = [
  {
    id: 'prompt-chaining',
    title: '提示链',
    section: '基础构建块',
    code: chainingCode,
    doc: chainingDoc,
    runtime: 'hand-written',
    fixtures: { ok: chainingOk, fail: chainingFail },
    expect: { ok: expectOk, fail: chainingFail.expect },
  },
  {
    id: 'supervisor',
    title: '监督者（框架栏）',
    section: '编排与协作',
    code: supCode,
    doc: supDoc,
    runtime: 'framework',
    fixtures: { ok: supOk, fail: supFail },
    expect: { ok: supExpectOk, fail: supFail.expect },
  },
  {
    id: 'react',
    title: 'ReAct（工具循环）',
    section: '基础构建块',
    code: reactCode,
    doc: reactDoc,
    runtime: 'hand-written',
    fixtures: { ok: reactOk, fail: reactFail },
    expect: { ok: reactExpectOk, fail: reactFail.expect },
  },
  {
    id: 'structured-output',
    title: '结构化输出',
    section: '基础构建块',
    code: soCode,
    doc: soDoc,
    runtime: 'hand-written',
    fixtures: { ok: soOk, fail: soFail },
    expect: { ok: soExpectOk, fail: soFail.expect },
  },
  {
    id: 'self-consistency',
    title: '自一致性',
    section: '组合与进阶',
    code: scCode,
    doc: scDoc,
    runtime: 'hand-written',
    fixtures: { ok: scOk, fail: scFail },
    expect: { ok: scExpectOk, fail: scFail.expect },
  },
]
