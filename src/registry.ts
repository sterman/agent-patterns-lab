// 加一个目录 = 多一个场景。构建时静态收集，不做运行时请求。
import chainingCode from './scenarios/base/prompt-chaining/scenario.ts?raw'
import chainingDoc from './scenarios/base/prompt-chaining/doc.md?raw'
import { expectOk, fail as chainingFail, ok as chainingOk } from './scenarios/base/prompt-chaining/fixtures'
import supCode from './scenarios/orchestration/supervisor/scenario.ts?raw'
import supDoc from './scenarios/orchestration/supervisor/doc.md?raw'
import { expectOk as supExpectOk, fail as supFail, ok as supOk } from './scenarios/orchestration/supervisor/fixtures'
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
]
