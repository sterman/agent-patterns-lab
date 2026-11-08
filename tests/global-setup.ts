// 门 2（docs/acceptance-gates.md §2）的执行期守门：快照一旦可写，门就自我失效
// —— 改一个字符再 `-u`，快照被顺手改写、测试转绿，「没变」这件事就再没有证据了。
//
// vitest 5.1 的实际上限：`test.update: 'none'`（见 vitest.config.ts）只决定**默认**模式，
// CLI 的 `-u` / `--update` / `UPDATE_SNAPSHOT=all` 会把 'all' 盖上来（实测，见门 2 卡）。
// 配置改不动 CLI，所以由这里在开跑前把「可写模式」直接拒掉。
//
// 允许：'none'（本仓默认，只读）、'new'（首次落地时补缺失快照）。
// 拒绝：'all'（= -u / --update / UPDATE_SNAPSHOT=all）。
// 唯一例外：SNAPSHOT_UPDATE=1 —— 用于一次性的落地或成规模的文案迁移，
// 那种改动必须把 .snap 的 diff 单独提交审阅，不能混在业务改动里悄悄发生。
type ProjectLike = {
  config?: { snapshotOptions?: { updateSnapshot?: string } }
  projects?: ProjectLike[]
}

export default function snapshotReadOnly(project: ProjectLike): void {
  const mode =
    project?.config?.snapshotOptions?.updateSnapshot ??
    project?.projects?.[0]?.config?.snapshotOptions?.updateSnapshot ??
    process.env.UPDATE_SNAPSHOT ??
    ''
  if (mode !== 'all') return
  if (process.env.SNAPSHOT_UPDATE === '1') return
  throw new Error(
    '门 2（§2）：快照门拒绝在可写模式下运行（检测到 -u / --update / UPDATE_SNAPSHOT=all）。' +
      '快照是「没变」的证据，不能在跑测试时被顺手改写；确需更新 .snap 时用 ' +
      '`SNAPSHOT_UPDATE=1 npx vitest run -u`，并把 .snap 的 diff 一起提交审阅。',
  )
}