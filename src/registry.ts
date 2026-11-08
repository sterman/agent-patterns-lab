// 加一个目录 = 多一个场景。构建时静态收集，不做运行时请求。
import chainingCode from './scenarios/base/prompt-chaining/scenario.ts?raw'
import chainingDoc from './scenarios/base/prompt-chaining/doc.md?raw'
import { fail as chainingFail, ok as chainingOk } from './scenarios/base/prompt-chaining/fixtures'
import supCode from './scenarios/orchestration/supervisor/scenario.ts?raw'
import supDoc from './scenarios/orchestration/supervisor/doc.md?raw'
import { fail as supFail, ok as supOk } from './scenarios/orchestration/supervisor/fixtures'
import type { Fixture } from './runtime/mock'

export interface Scenario {
  id: string
  title: string
  section: string
  code: string
  doc: string
  // 手写页 / 框架页：框架页要注入 @langchain/langgraph（浏览器里是懒加载 chunk）
  runtime: 'hand-written' | 'framework'
  // 每页自带 fixture 表：ok 证明这一页会跑通，fail 证明它知道怎么坏。
  // 期望值不在这里声明：fixtures 只是模型桩，声明自己该产出什么无人执行（U10），
  // 期望值跟着断言走，放在 tests/scenario-gates.test.ts。
  fixtures: { ok: Fixture; fail: Fixture }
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
  },
  {
    id: 'supervisor',
    title: '监督者（框架栏）',
    section: '编排与协作',
    code: supCode,
    doc: supDoc,
    runtime: 'framework',
    fixtures: { ok: supOk, fail: supFail },
  },
]