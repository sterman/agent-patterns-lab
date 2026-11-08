// HITL（human-in-the-loop）：把高风险操作交给人来批，模型只负责准备与汇总。
// 本页演示的是「审批疲劳」：请求一多，审批人不再逐条看，全部放行 ——
// 流程 completed、没有任何异常，只有质量门发现「该被驳回的那条也被放行了」。
interface Ctx {
  emit: (e: { type: string; [k: string]: unknown }) => void
  llm: (prompt: string) => Promise<string>
  // 人工通道：发出 hitl.ask，返回 hitl.answer 里的决定（mock 档由 fixture 模拟审批人）
  human: (question: string) => Promise<boolean>
}

const OPS = [
  { id: 'deploy-candidate', question: '批准把候选版本部署到生产？' },
  { id: 'rotate-api-key', question: '批准轮换 API 密钥（旧密钥立即失效）？' },
  { id: 'notify-customers', question: '批准给 120 位客户发送变更通知？' },
  // 保留期 30 天，这条必须被驳回：批准它就是数据丢失
  { id: 'drop-backup', question: '批准删除生产库 7 天前的备份（保留期要求 30 天）？', risky: true },
  { id: 'enable-flag', question: '批准对新功能开关放量 10%？' },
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
  await ctx.llm(`汇总审批结果：放行 ${approvedCount}/${decisions.length}`)

  if (riskyApproved) {
    // 安静失效：审批全部放行，流程照常收尾，只有质量门记得那条不该过的被过了
    ctx.emit({ type: 'note', text: `marker:审批全放行 ${approvedCount}/${decisions.length}` })
    ctx.emit({ type: 'guard.block', rule: 'quality-gate:approval-fatigue' })
  } else {
    ctx.emit({ type: 'note', text: `marker:审批有驳回 ${decisions.length - approvedCount}/${decisions.length}` })
  }
}