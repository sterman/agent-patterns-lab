// worker 侧要按 key 取 fixture：函数不能跨 postMessage 传，所以只传字符串 key。
import { fail as chainingFail, ok as chainingOk } from './scenarios/base/prompt-chaining/fixtures'
import { fail as supFail, ok as supOk } from './scenarios/orchestration/supervisor/fixtures'
import type { Fixture } from './runtime/mock'

export const fixtureSets: Record<string, { ok: Fixture; fail: Fixture }> = {
  'prompt-chaining': { ok: chainingOk, fail: chainingFail },
  supervisor: { ok: supOk, fail: supFail },
}
