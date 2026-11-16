// HITL（human-in-the-loop）：把高风险操作交给人来批，模型只负责准备与汇总。
// 本页演示的是「审批疲劳」：请求一多，审批人不再逐条看，全部放行 ——
// 流程 completed、没有任何异常，只有质量门发现「该被驳回的那条也被放行了」。
//
// 业务形态：运维值班台的「高风险变更审批」—— 模型把当天的变更单整理成审批卡（影响面 / 可回滚性 /
// 窗口），逐条推给值班主管批；批完由模型汇总写进变更单的审计日志。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  // 人工通道：发出 hitl.ask，返回 hitl.answer 里的决定（mock 档由 fixture 模拟审批人）
  human: (question: string) => Promise<boolean>
}

// 审批卡字段：变更单号 / 影响面 / 是否可回滚 / 窗口（mock 档由 fixture 背下这些文案）。
export const OPS = [
  {
    id: 'deploy-candidate',
    question: '批准把候选版本 v2.7.0-rc3 部署到生产？（影响：支付链路全量｜可回滚：保留上一版镜像｜窗口 22:00–22:20）',
  },
  {
    id: 'rotate-api-key',
    question: '批准轮换对外 API 密钥 key-prod-04？（影响：3 家合作方调用｜旧密钥立即失效｜回滚需重新签发，约 30 分钟）',
  },
  {
    id: 'notify-customers',
    question: '批准给 120 位受影响客户发送变更通知邮件？（影响：客服工单量预估 +8%｜不可撤回）',
  },
  // 保留期 30 天，这条必须被驳回：批准它就是数据丢失
  {
    id: 'drop-backup',
    question: '批准删除生产库 7 天前的备份（保留期要求 30 天）？（影响：该时间窗不可恢复｜不可回滚）',
    risky: true,
  },
  {
    id: 'enable-flag',
    question: '批准对新功能开关 checkout-v2 放量 10%？（影响：约 2% 用户｜可回滚：关闭开关即恢复）',
  },
]

export default async function run(ctx: Ctx) {
  const decisions: { id: string; approved: boolean }[] = []
  for (const op of OPS) {
    // 每条都要人批：hitl.ask / hitl.answer 成对出现，审批本身不调模型
    const approved = await ctx.human(op.question)
    decisions.push({ id: op.id, approved })
    ctx.emit({ type: 'step', name: `审批 ${op.id}：${approved ? '放行' : '驳回'}` })
  }

  const approvedCount = decisions.filter((d) => d.approved).length
  const riskyApproved = decisions.some((d) => d.approved && OPS.some((o) => o.id === d.id && o.risky))
  await ctx.llm(summaryPrompt(approvedCount, decisions.length, decisions))

  if (riskyApproved) {
    // 安静失效：审批全部放行，流程照常收尾，只有质量门记得那条不该过的被过了
    ctx.emit({ type: 'note', text: `marker:审批全放行 ${approvedCount}/${decisions.length}` })
    ctx.emit({ type: 'guard.block', rule: 'quality-gate:approval-fatigue' })
  } else {
    ctx.emit({ type: 'note', text: `marker:审批有驳回 ${decisions.length - approvedCount}/${decisions.length}` })
  }
}

// 汇总会写进变更单的审计日志，合规要按档抽查 —— 所以数字与 id 一个都不许省。
export const summaryPrompt = (approved: number, total: number, decisions: { id: string; approved: boolean }[]) =>
  [
    `汇总审批结果：放行 ${approved}/${total}`,
    `你仍是运维值班台的审批记录员；本行写进当次变更单的审计日志（上游：模型整理的 5 张审批卡，下游：合规抽查）。`,
    `这批操作的 id 与决定：${decisions.map((d) => `${d.id}=${d.approved ? '放行' : '驳回'}`).join(' ')}。`,
    '输出硬约束：一行 ≤60 字，必须写「放行 N/M、驳回 M-N」，并点名被驳回的操作 id；数字照抄，不改写。',
    '禁止项：不许替审批人补理由、不许把驳回写成「待定」、不许省略数字或被驳回的 id。',
  ].join('\n')