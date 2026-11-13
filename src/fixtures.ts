// worker 侧要按 key 取 fixture：函数不能跨 postMessage 传，所以只传字符串 key。
// 表里的每一页都必须在这里有一条：缺一条 = worker 取不到档、退到关键词兜底桩，页面「跑失效态」就不再是
// 本页自己的失效（FALLBACK_MARKER 会出现在事件流里）。键 = registry 的 id，档与 registry 逐页对齐。
import { fail as chainingFail, ok as chainingOk } from './scenarios/base/prompt-chaining/fixtures'
import { failSilent as routingFailSilent, ok as routingOk } from './scenarios/base/routing/fixtures'
import { fail as parFail, ok as parOk } from './scenarios/base/parallelization/fixtures'
import { fail as owFail, ok as owOk } from './scenarios/orchestration/orchestrator-workers/fixtures'
import { fail as eoFail, ok as eoOk } from './scenarios/base/evaluator-optimizer/fixtures'
import { fail as reactFail, ok as reactOk } from './scenarios/base/react/fixtures'
import { fail as soFail, ok as soOk } from './scenarios/quality/structured-output/fixtures'
import { failSilent as memFailSilent, ok as memOk } from './scenarios/base/memory/fixtures'
import { fail as gdFail, ok as gdOk } from './scenarios/quality/guardrails/fixtures'
import { failSilent as hitlFailSilent, ok as hitlOk } from './scenarios/quality/hitl/fixtures'
import { fail as supFail, ok as supOk } from './scenarios/orchestration/supervisor/fixtures'
import { failSilent as refFailSilent, ok as refOk } from './scenarios/advanced/reflection/fixtures'
import { failSilent as ragFailSilent, ok as ragOk } from './scenarios/advanced/rag/fixtures'
import { fail as durFail, ok as durOk } from './scenarios/orchestration/durable-run/fixtures'
import { failSilent as costFailSilent, ok as costOk } from './scenarios/quality/cost-budget/fixtures'
import { fail as scFail, ok as scOk } from './scenarios/advanced/self-consistency/fixtures'
import { fail as loopFail, ok as loopOk } from './scenarios/orchestration/loop-interop/fixtures'
import { fail as cmpFail, ok as cmpOk } from './scenarios/advanced/complaint-triage/fixtures'
import { fail as procFail, ok as procOk } from './scenarios/advanced/procurement-sourcing/fixtures'
import { fail as eqpFail, ok as eqpOk } from './scenarios/orchestration/equipment-triage/fixtures'
import type { Fixture } from './runtime/mock'

export const fixtureSets: Record<string, { ok: Fixture; fail: Fixture }> = {
  'prompt-chaining': { ok: chainingOk, fail: chainingFail },
  // 本页只有 silent 一档失效（catalog §1 行 2 只有一个标签），fail 位绑专项档。
  routing: { ok: routingOk, fail: routingFailSilent },
  parallelization: { ok: parOk, fail: parFail },
  'orchestrator-workers': { ok: owOk, fail: owFail },
  'evaluator-optimizer': { ok: eoOk, fail: eoFail },
  react: { ok: reactOk, fail: reactFail },
  'structured-output': { ok: soOk, fail: soFail },
  // 本页只有 silent 一档失效（catalog §1 行 8 只有一个标签），fail 位绑专项档。
  memory: { ok: memOk, fail: memFailSilent },
  guardrails: { ok: gdOk, fail: gdFail },
  // 本页只有 silent 一档失效（catalog §1 行 10 只有一个标签），fail 位绑专项档。
  hitl: { ok: hitlOk, fail: hitlFailSilent },
  supervisor: { ok: supOk, fail: supFail },
  // 本页只有 silent 一档失效（catalog §2 行 12 只有一个标签），fail 位绑专项档。
  reflection: { ok: refOk, fail: refFailSilent },
  'self-consistency': { ok: scOk, fail: scFail },
  // 本页只有 silent 一档失效（catalog §2 行 14 只有一个标签），fail 位绑专项档。
  rag: { ok: ragOk, fail: ragFailSilent },
  'durable-run': { ok: durOk, fail: durFail },
  // 本页只有 silent 一档失效（catalog §2 行 16 只有一个标签），fail 位绑专项档。
  'cost-budget': { ok: costOk, fail: costFailSilent },
  // 两档页（mechanism 主档 + silent 专项档）：worker 只认 ok/fail 两位，fail 位绑主档（与 registry 一致）。
  'loop-interop': { ok: loopOk, fail: loopFail },
  'complaint-triage': { ok: cmpOk, fail: cmpFail },
  'procurement-sourcing': { ok: procOk, fail: procFail },
  'equipment-triage': { ok: eqpOk, fail: eqpFail },
}