// 本页两档，差异只来自 Fixture.llm 的返回（scenario.ts 与预算口径完全不变）：
//   ok        → 分段稿写得短 → 输入+输出合计仍在预算内 → 收尾（没有 guard）
//   failSilent → 分段稿写得很长 → 记账只记输入，刹车没撞线 → 跑完才由审计发现超支（silent）
// oneshot：同任务单次直调的字符基线（catalog §7.6）—— page 上 premiumRatio 的分母，
// 由 fixture 声明、确定性可快照，不来自实时测量。
// 期望值不在这里写（U10 死规格源）：金值在 tests/scenario-gates.test.ts 的 EXPECTED 表里。
import type { Fixture } from '../../../runtime/mock'

/**
 * 单次直调基线：一次 `llm.call`（把五节一次写完的 prompt，101 字符）
 * + 一份整稿（output 100 字符）= 201。
 * 提示词改成业务口径后这个基线跟着变 —— 它声明的是「同一个任务、一次调用」，不是常量。
 */
const ONESHOT = { promptChars: 101, outputChars: 100 }

const CONCISE: Record<string, string> = {
  背景: '版本说明：本次为常规迭代。',
  改动: '改动：三项功能上线。',
  风险: '风险：低，已有监控。',
  回滚: '回滚：保留上一版镜像。',
  时间线: '时间线：周五晚发布。',
}

const VERBOSE: Record<string, string> = {
  背景: '背景：本次迭代覆盖三条业务线的常规需求，历史版本在本季度内已连续发布四次，每次发布均伴有灰度与观察窗口，整体节奏稳定，团队对流程已经非常熟悉，现阶段的主要目标是把发布说明写得更完整更可追溯。',
  改动: '改动：三项功能上线，分别是检索结果排序优化、批量导出支持分段、通知中心增加批量已读，其中排序优化涉及线上排序参数调整，需要在发布后观察点击率与转化率是否有异常波动。',
  风险: '风险：低，已有监控覆盖核心链路与错误率指标，若出现异常将在五分钟内触发告警，值班同学按既定流程回滚，回滚窗口内不接受新的发布请求。',
  回滚: '回滚：保留上一版镜像与数据库迁移脚本的逆向脚本，回滚步骤已在预发环境验证两轮，单次回滚预计耗时八分钟，回滚后需要重新观察半小时确认指标恢复。',
  时间线: '时间线：周五晚发布，发布窗口为二十分钟，发布后进入四小时观察期，观察期内由值班同学每半小时记录一次核心指标，观察期结束后再进入常规值班状态。',
}

export const ok: Fixture = {
  oneshot: ONESHOT,
  llm: (prompt) => CONCISE[prompt.match(/写「(.+?)」/)?.[1] ?? ''] ?? '（无内容）',
}

export const failSilent: Fixture = {
  oneshot: ONESHOT,
  llm: (prompt) => VERBOSE[prompt.match(/写「(.+?)」/)?.[1] ?? ''] ?? '（无内容）',
}