#!/usr/bin/env node
/**
 * scripts/seed/generate.mjs
 *
 * 合成演示语料生成器（零依赖，Node 22 ESM）。
 *
 * 设计要点：
 * 1. 确定性：全部随机性来自 mulberry32 种子 PRNG，种子固定为 BASE_SEED，
 *    每份文档由 BASE_SEED + 数据集偏移 + 序号派生独立种子。
 *    同一份代码重复执行必然产出逐字节相同的文件（写盘前后可用 sha256 比对）。
 * 2. 零依赖：只使用 node:fs / node:path / node:crypto，不引入任何 npm 包。
 * 3. 零 PII：主体名一律使用自造占位（甲方示例公司 / 乙方示例公司 / 示例制造厂 /
 *    示例物流公司 …），联系人只用「张工」「李经理」这类泛称，电话只用
 *    000-0000-0000 形态，编号使用固定前缀（HT- / TS- / PO-）。
 *    生成后由 assertNoPii 做一次硬校验，命中即抛错中断。
 * 4. 语料形态：普通 markdown（无 front-matter），每个文件 ≥ MIN_CHARS 字符，
 *    便于入库脚本按 512 字符 / 64 overlap 切成 ≥10 个 chunk。
 *
 * 用法：
 *   node scripts/seed/generate.mjs           # 生成并写盘
 *   node scripts/seed/generate.mjs --check   # 只校验磁盘语料（不写盘），不一致 exit 1
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const HERE = import.meta.dirname; // Node 22 提供 import.meta.dirname，无需再引 node:url
const CORPUS_ROOT = path.join(HERE, 'corpus');
const BASE_SEED = 20261116;
const DOCS_PER_DATASET = 20;
const MIN_CHARS = 4800;
const DATASET_DIRS = ['contract-review', 'customer-complaints', 'procurement'];

// ---------------------------------------------------------------------------
// 随机数：mulberry32 + 常用封装（全部确定性，不使用 Math.random）
// ---------------------------------------------------------------------------

function mulberry32(seedNumber) {
  let a = seedNumber >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeRng(seedNumber) {
  const next = mulberry32(seedNumber);
  const int = (min, max) => min + Math.floor(next() * (max - min + 1));
  const pick = (arr) => arr[Math.floor(next() * arr.length)];
  const shuffle = (arr) => {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = Math.floor(next() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  };
  const chance = (p) => next() < p;
  return { next, int, pick, shuffle, chance };
}

// ---------------------------------------------------------------------------
// 文本工具
// ---------------------------------------------------------------------------

function render(template, ctx) {
  return template.replace(/\{\{(\w+)\}\}/g, (whole, key) => {
    if (!Object.prototype.hasOwnProperty.call(ctx, key)) {
      throw new Error(`模板占位符未提供：${key}`);
    }
    return String(ctx[key]);
  });
}

/** 从句子库中抽取若干未使用的句子组成段落，保证同一文档内不重复用句。 */
function makeParagraph(used, rng, bank, ctx, minSents = 3, maxSents = 4) {
  const available = bank.filter((sentence) => !used.has(sentence));
  if (available.length === 0) return '';
  const count = Math.min(available.length, rng.int(minSents, maxSents));
  const picked = rng.shuffle(available).slice(0, count);
  for (const sentence of picked) used.add(sentence);
  return picked.map((sentence) => render(sentence, ctx)).join('');
}

function mdTable(headers, rows) {
  const lines = [];
  lines.push(`| ${headers.join(' | ')} |`);
  lines.push(`| ${headers.map(() => '---').join(' | ')} |`);
  for (const row of rows) lines.push(`| ${row.join(' | ')} |`);
  return lines;
}

function bullets(items) {
  return items.map((item, i) => `${i + 1}. ${item}`);
}

// ---------------------------------------------------------------------------
// 数字与日期工具（不使用 toLocaleString，避免 ICU 版本差异影响字节一致性）
// ---------------------------------------------------------------------------

function fmtNum(n) {
  const s = String(Math.trunc(n));
  return s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

const RMB_DIGITS = ['零', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖'];
const RMB_UNITS = ['', '拾', '佰', '仟'];
const RMB_SECTIONS = ['', '万', '亿'];

/** 整数金额转人民币大写（例如 1286400 → 壹佰贰拾捌万陆仟肆佰元整）。 */
function toRmbUpper(amount) {
  if (!Number.isInteger(amount) || amount < 0) throw new Error(`金额必须是非负整数：${amount}`);
  if (amount === 0) return '零元整';
  const digits = String(amount);
  if (digits.length > 12) throw new Error(`金额超出支持范围：${amount}`);
  const groups = [];
  let rest = digits;
  while (rest.length > 0) {
    groups.unshift(rest.slice(-4));
    rest = rest.slice(0, -4);
  }
  let out = '';
  let pendingZero = false;
  for (let i = 0; i < groups.length; i += 1) {
    const group = groups[i];
    const sectionIndex = groups.length - 1 - i;
    let groupText = '';
    let innerZero = false;
    for (let j = 0; j < group.length; j += 1) {
      const digit = Number(group[j]);
      const unit = RMB_UNITS[group.length - 1 - j];
      if (digit === 0) {
        innerZero = true;
      } else {
        if (innerZero && groupText !== '') groupText += '零';
        groupText += RMB_DIGITS[digit] + unit;
        innerZero = false;
      }
    }
    if (groupText === '') {
      if (out !== '') pendingZero = true;
      continue;
    }
    const startsWithZero = group.length === 4 && group[0] === '0';
    if (out !== '' && (pendingZero || startsWithZero)) out += '零';
    out += groupText + RMB_SECTIONS[sectionIndex];
    pendingZero = false;
  }
  return `${out}元整`;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function makeDate(year, month, day) {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function addDays(isoDate, days) {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function addMonths(isoDate, months) {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  const day = dt.getUTCDate();
  dt.setUTCMonth(dt.getUTCMonth() + months);
  if (dt.getUTCDate() < day) dt.setUTCDate(0);
  return dt.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// 数据集一：合同审阅（contract-review）
// ---------------------------------------------------------------------------

const CONTRACT_ITEMS = [
  { slug: 'equipment-purchase', kind: '设备采购合同（含安装调试）', subject: '数控加工中心及配套产线设备采购' },
  { slug: 'software-development', kind: '软件定制开发合同', subject: '生产管理系统定制开发与实施' },
  { slug: 'maintenance-outsourcing', kind: '运维服务外包合同', subject: '机房与终端设备年度运维服务' },
  { slug: 'warehouse-logistics', kind: '仓储物流服务合同', subject: '成品仓配一体化服务' },
  { slug: 'technical-consulting', kind: '技术咨询服务合同', subject: '工艺优化与产能提升咨询' },
  { slug: 'annual-frame-purchase', kind: '年度框架采购合同', subject: '包装耗材年度框架采购' },
  { slug: 'showroom-construction', kind: '展厅设计施工合同', subject: '企业展厅设计与施工' },
  { slug: 'inspection-certification', kind: '检测认证服务合同', subject: '产品型式试验与认证服务' },
  { slug: 'line-retrofit', kind: '生产线改造工程合同', subject: '装配线自动化改造工程' },
  { slug: 'data-processing', kind: '数据加工服务合同', subject: '生产数据标注与清洗服务' },
  { slug: 'brand-license', kind: '品牌授权使用合同', subject: '商标与视觉识别系统授权使用' },
  { slug: 'after-sales-service', kind: '售后服务委托合同', subject: '区域售后服务委托' },
  { slug: 'cloud-hosting', kind: '云资源托管服务合同', subject: '生产系统云资源托管' },
  { slug: 'packaging-supply', kind: '包装材料供货合同', subject: '定制包装材料供货' },
  { slug: 'calibration-service', kind: '计量校准服务合同', subject: '仪器设备年度计量校准' },
  { slug: 'security-assessment', kind: '信息安全评估合同', subject: '工控网络安全评估与加固' },
  { slug: 'training-service', kind: '技能培训服务合同', subject: '设备操作与维护技能培训' },
  { slug: 'scrap-disposal', kind: '废旧物资处置合同', subject: '废旧金属与包装物处置' },
  { slug: 'patent-agency', kind: '专利代理服务合同', subject: '专利申请与年费代缴代理' },
  { slug: 'exhibition-booth', kind: '展会展位搭建合同', subject: '行业展会展位设计与搭建' },
];

const CONTRACT_SECTIONS = [
  {
    heading: '一、审阅基本情况与范围',
    bank: [
      '本次审阅依据{{partyA}}提供的《{{subject}}》合同文本（编号 {{docNo}}）进行，文本状态为签署前最终谈判稿。',
      '审阅立场为{{stance}}，审阅目标是在不改变商业实质的前提下，把可识别的法律与履约风险控制在可接受区间。',
      '审阅范围限于合同正文、附件一《技术要求》与附件二《验收标准》，未包含双方往来邮件、会议纪要与口头承诺。',
      '受资料完整度限制，本报告不对{{partyB}}的资信状况、履约能力与财务状况发表意见。',
      '审阅以现行有效的法律规范与行业通行做法为参照，不构成对任何具体争议处理结果的承诺。',
      '全文共 {{clauseCount}} 条，其中实质性条款 {{substantialCount}} 条、格式性条款 {{formalCount}} 条，实质性条款逐条审阅。',
      '本报告按「风险等级—条款位置—修改建议」三段式展开，风险等级分为高、中、低三档。',
      '审阅中发现的疑点已汇总至第十部分的风险汇总表，供商务团队与{{partyB}}逐条磋商。',
      '本报告出具日期为 {{reviewDate}}，若合同文本在此之后发生变更，相关结论需要重新评估。',
      '为便于跟踪，每一处建议均标注了对应的条款序号与修改方向，修改稿可据此逐条落实。',
      '需要说明的是，商业条款的取舍属于经营判断，本报告仅从风险可控性角度提出意见。',
      '正文引用的金额、期限与比例均以合同文本载明为准，如与附件存在冲突，建议以正文为优先并同步修订附件。',
    ],
  },
  {
    heading: '二、合同主体与签署权限',
    bank: [
      '合同首部载明的甲方为{{partyA}}，乙方为{{partyB}}，双方名称应与营业执照登记信息完全一致。',
      '建议在签署前核验{{partyB}}的营业执照、经营范围与授权委托书，避免出现超越经营范围或越权签署的情形。',
      '若由非法定代表人签署，应取得加盖公章的授权委托书，并将委托书原件作为合同附件留存。',
      '合同未约定通知送达地址与联系人，一旦发生争议，送达程序可能因地址不明而延误。',
      '建议增加送达条款，明确{{contactA}}与{{contactB}}为双方指定联系人，并载明各自的书面送达地址。',
      '乙方为分支机构的，应由其总公司出具授权或由总公司共同签署，以覆盖实际偿付能力。',
      '合同中「甲方」与「买方」、「乙方」与「卖方」等称谓并存，建议统一术语以免解释分歧。',
      '双方签署页应加盖公章或合同专用章，并由授权代表签字，两者缺一不可。',
      '建议在签署页注明签署日期与签署地点，签署地点关系到争议管辖的确定。',
      '主体变更条款缺失，一方发生合并、分立或重大股权变动时，缺少通知与同意机制。',
      '建议补充主体资格持续有效的陈述与保证，并约定违反该项保证时的解除权。',
      '附件未随正文一并签署的，应在正文中列明附件清单，并由双方逐页签章确认。',
    ],
  },
  {
    heading: '三、标的、交付与验收',
    bank: [
      '合同标的为{{subject}}，交付地点为{{partyA}}指定的接收场地，交付方式按合同约定的进度与形式执行。',
      '建议明确交付内容包含交付成果本体、随附资料、技术文档与相关授权，避免交付时因缺件产生争议。',
      '交付期限约定为 {{deliverDate}} 前完成交付，但未约定起算点，建议以预付款到账日为起算基准。',
      '合同未约定逾期交付的宽限期与催告程序，建议增加书面催告后仍不履行的解除机制。',
      '验收标准仅表述为「符合国家标准」，缺少可量化指标，实际验收时容易流于形式。',
      '建议将附件二《验收标准》中的关键指标写入正文，并约定验收方法、抽检比例与判定规则。',
      '验收期限为到货后 {{acceptDays}} 个工作日，逾期未提出异议即视为验收合格，该约定对甲方明显不利。',
      '建议将「逾期未异议视为合格」修改为「逾期未异议视为进入试运行，试运行期满另行书面确认」。',
      '风险转移节点约定为交付即转移，与验收挂钩的质量责任应在条款中单独保留。',
      '合同缺少包装、运输与装卸责任的划分，长途运输中的损耗责任归属不清。',
      '若涉及实物交付，建议约定乙方负责运输并承担途中全部风险，交付前的毁损灭失由乙方承担。',
      '后续维护所需的备件与耗材供应年限未约定，建议在附件中列明不少于五年的供应承诺。',
    ],
  },
  {
    heading: '四、价款、付款与发票',
    bank: [
      '合同总价为人民币 {{amount}} 元（大写：{{amountUpper}}），为含税价，税率按现行规定执行。',
      '价款构成未拆分主件款、实施费与培训费，发生部分解除时难以确定返还范围。',
      '建议在附件中列明价格明细，明确各项交付物与服务的单价、数量与计价基础。',
      '付款节点约定为预付三成、到货四成、验收两成、质保金一成，与验收挂钩的部分表述含糊。',
      '建议将每一笔付款与具体交付物或验收单据一一对应，并约定付款前提条件的书面凭证。',
      '合同未约定发票类型与开票时点，仅写「付款后开票」，实践中易产生先票后款的争议。',
      '建议明确乙方应在收款前开具税率合规的增值税专用发票，发票不合规时甲方有权暂缓付款。',
      '逾期付款违约金按日万分之三计算，与逾期交付违约金标准不对等，建议调整为同一口径。',
      '合同未设置价格调整机制，原材料价格大幅波动时乙方可能以亏损为由拖延交付。',
      '建议约定固定总价原则，除甲方书面确认的变更外不作调整。',
      '质保金的返还条件仅约定「质保期满返还」，未约定返还期限与逾期利息。',
      '建议明确质保金于质保期满后 {{retainDays}} 个工作日内无息返还，并可扣除已发生的维修费用。',
    ],
  },
  {
    heading: '五、质量保证与售后责任',
    bank: [
      '质保期约定为验收合格之日起 {{warrantyMonths}} 个月，起算点清晰，但未约定延长情形。',
      '建议增加质保期顺延条款，同一故障重复出现或停机超过约定时长的，质保期相应顺延。',
      '保修响应时限仅约定「及时响应」，缺少量化指标，建议明确响应、到场与修复的分级时限。',
      '建议约定一般故障 {{respA}} 小时内响应、{{respB}} 小时内到场，重大故障 {{respC}} 小时内到场。',
      '合同未约定临时替代或过渡方案，服务中断时间过长将直接影响甲方的生产计划。',
      '建议要求乙方在重大故障超过 {{downtimeDays}} 日未修复时提供同等能力的替代资源。',
      '维修使用的备件来源未限定，建议约定必须为原厂件或经甲方书面认可的同质件。',
      '质保范围的除外条款过宽，「人为损坏」与「不当使用」的认定标准未作任何界定。',
      '建议将除外情形限定为甲方故意或重大过失导致，并由乙方就除外情形承担举证责任。',
      '售后服务费用的计费方式缺失，质保期后的上门费、人工费与备件费缺少价格约束。',
      '建议约定质保期后的服务价格上限，或要求乙方提供不低于三年的报价承诺。',
      '培训条款仅约定「提供培训」，未明确人数、课时、地点与考核方式，建议细化并纳入验收范围。',
    ],
  },
  {
    heading: '六、违约责任、赔偿与解除',
    bank: [
      '逾期交付违约金按日万分之五计算，上限为合同总价的百分之五，上限偏低，对乙方的约束力有限。',
      '建议将违约金上限提高至合同总价的百分之二十，并保留超出部分另行索赔的权利。',
      '「违约金不足以弥补损失时可另行追偿」的表述缺失，建议补充实际损失赔偿的兜底条款。',
      '合同未约定甲方的解除权触发条件，乙方长期不履行时只能诉诸诉讼，救济周期过长。',
      '建议列举解除事由，包括逾期交付超过 {{terminateDays}} 日、核心指标连续两次验收不合格等。',
      '解除后的结算方式未约定，已交付部分的价值折算与已付款项的返还缺少依据。',
      '建议约定解除后 {{settleDays}} 日内完成清点与结算，乙方应返还超付款项并按同期利率计息。',
      '赔偿范围排除了间接损失与可得利益损失，对甲方而言属于实质性的责任限额安排。',
      '建议将排除范围限于纯经济损失，明确停机损失与替代采购差价属于直接损失。',
      '双方违约责任条款明显不对称，甲方逾期付款的责任重于乙方逾期交付的责任。',
      '不可抗力条款未约定通知期限与证明方式，实践中容易被滥用为免责事由。',
      '建议约定不可抗力发生后 {{forceDays}} 日内书面通知并提交证明，超过期限不得主张免责。',
    ],
  },
  {
    heading: '七、知识产权、保密与数据',
    bank: [
      '合同未约定交付成果的知识产权归属，定制开发部分的著作权归属存在争议空间。',
      '建议明确设备本体及其内置软件的知识产权归乙方，甲方取得永久、不可撤销、可转让的使用许可。',
      '定制开发形成的技术文档与源代码，建议约定归甲方所有，或双方共有并明确行使规则。',
      '乙方提供的软件含有第三方组件的，应披露许可类型，并保证不因授权瑕疵影响甲方正常使用。',
      '建议增加知识产权侵权担保条款，第三方主张权利时由乙方负责抗辩并承担全部费用。',
      '保密条款未界定保密信息范围与保密期限，仅笼统表述为「商业秘密」。',
      '建议将技术资料、价格信息、客户名单与生产数据明确列为保密信息，保密期限不少于五年。',
      '合同缺少数据处理的约定，设备联网采集的生产数据归属与使用边界不清。',
      '建议约定甲方数据归甲方所有，乙方仅可在履约必需范围内处理，不得用于模型训练或其他目的。',
      '员工与分包商的保密义务传导机制缺失，建议要求乙方与其人员签署同等义务的书面承诺。',
      '保密义务的例外情形应限于已公开信息、合法取得信息与法律强制披露，并要求事先通知。',
      '违反保密义务的违约金标准未约定，仅依靠损失举证，实际维权成本较高。',
    ],
  },
  {
    heading: '八、争议解决与法律适用',
    bank: [
      '争议解决条款约定「协商不成可向法院起诉」，未明确管辖法院，可能由被告住所地法院管辖。',
      '建议明确约定由{{partyA}}所在地有管辖权的人民法院管辖，以降低异地诉讼成本。',
      '若选择仲裁，应写明仲裁机构全称、仲裁地、仲裁语言与仲裁员人数，避免条款因约定不明而无效。',
      '合同同时出现诉讼与仲裁两种表述的，存在条款冲突风险，建议择一保留。',
      '法律适用条款缺失，出现涉外因素时准据法不确定，建议明确适用中华人民共和国法律。',
      '争议期间的继续履行条款缺失，建议约定争议不影响无争议部分的继续履行。',
      '建议约定败诉方承担律师费、保全费、公证费与差旅费等合理维权支出。',
      '合同未约定通知与催告的形式要求，建议明确书面形式包括专人送达、快递与指定邮箱。',
      '建议约定送达地址条款，并明确地址变更未通知的，按原地址送达即视为有效。',
      '诉讼时效属于法定事项，不得通过合同约定缩短，文本中如出现此类表述应当删除。',
      '调解前置可作为缓冲安排，但应约定调解期限，避免久调不决影响诉讼时效。',
      '建议在签署前由双方确认争议解决条款的最终版本，避免谈判稿与签署稿不一致。',
    ],
  },
  {
    heading: '九、附件与配套文件核查',
    bank: [
      '本次审阅同时核查了四份附件：技术要求、验收标准、报价明细与售后服务承诺，正文与附件之间的引用关系基本清晰。',
      '附件一《技术要求》以表格形式列明参数，但未标注版本号与生效日期，建议补充版本标识。',
      '附件二《验收标准》中的部分指标与正文第三条表述不一致，需以书面方式统一口径。',
      '附件三《报价明细》仅列总价，未拆分主件、实施、培训与后续服务，不利于变更时计价。',
      '附件四《售后服务承诺》未加盖公章，仅由销售人员签字，法律效力存疑。',
      '建议将四份附件统一编号为附件一至附件四，并在正文第三条与第十条分别援引。',
      '附件之间出现指标冲突时，建议在正文中约定优先顺序：技术要求高于验收标准，验收标准高于报价明细。',
      '图纸类附件应注明图号、版次与出图日期，避免施工时误用过期版本。',
      '建议在附件首页设置签署栏，由双方授权代表逐份签字并加盖骑缝章。',
      '电子版附件与纸质版不一致时，建议约定以纸质签署版为准。',
      '附件中引用的国家标准应写明标准号与年份，避免因标准更新产生解释分歧。',
      '涉及第三方许可的附件，应附许可文件副本，并注明许可期限与使用范围。',
      '建议建立附件变更的书面流程，任何修订须由双方确认并替换旧版。',
      '本次核查未发现附件缺失，但四份附件的签署状态不完整，属于需要补齐的形式瑕疵。',
    ],
  },
];

const CONTRACT_RISKS = [
  { level: '高', desc: '验收标准仅有原则性表述，无可量化指标，验收争议时缺乏判定依据。', advice: '将关键性能指标、抽检比例与判定规则写入正文附件并双方签章。' },
  { level: '高', desc: '违约金上限设为合同总价的百分之五，低于同类交易惯例，履约约束不足。', advice: '上限提高至百分之二十，并保留超出部分按实际损失索赔的权利。' },
  { level: '高', desc: '知识产权归属条款缺失，定制开发成果的著作权与使用范围不明。', advice: '明确成果归属、许可范围与第三方组件授权担保。' },
  { level: '高', desc: '未约定甲方单方解除权触发条件，乙方长期不履行时救济路径单一。', advice: '列举逾期、连续验收不合格等解除事由，并约定解除后结算规则。' },
  { level: '高', desc: '赔偿范围排除全部间接损失，停机与替代采购损失无法主张。', advice: '将排除范围限缩为纯经济损失，明确直接损失的边界。' },
  { level: '中', desc: '付款节点与交付节点未一一对应，存在超付风险。', advice: '每笔付款绑定验收单、签收单等书面凭证，并约定凭证形式。' },
  { level: '中', desc: '发票类型与开票时点未约定，先票后款争议概率较高。', advice: '约定收款前开具合规增值税专用发票，票据瑕疵可暂缓付款。' },
  { level: '中', desc: '保修响应时限仅写「及时」，缺少分级时限与违约后果。', advice: '按故障等级设定响应、到场、修复时限，并挂钩违约金。' },
  { level: '中', desc: '质保金返还期限与利息未约定，可能被长期占用。', advice: '约定质保期满后 {{retainDays}} 个工作日内无息返还并可扣除维修费。' },
  { level: '中', desc: '保密信息范围与期限未界定，泄密时难以举证。', advice: '列举保密信息类型，期限不少于五年，并约定违约金标准。' },
  { level: '中', desc: '数据归属与使用边界未约定，设备联网数据存在被二次利用的风险。', advice: '约定数据归甲方所有，乙方仅在履约必需范围内处理。' },
  { level: '中', desc: '不可抗力缺少通知期限与证明要求，存在被滥用为免责事由的空间。', advice: '约定 {{forceDays}} 日内书面通知并提交证明，逾期不得免责。' },
  { level: '低', desc: '合同术语前后不一致，「买方」与「甲方」混用。', advice: '统一术语并在定义条款中作集中解释。' },
  { level: '低', desc: '签署页未注明签署地点，管辖连接点不明确。', advice: '签署页补充签署日期与地点，与争议解决条款保持一致。' },
  { level: '低', desc: '附件未列入正文清单，附件效力存在争议空间。', advice: '在正文列明附件目录并要求双方逐页签章。' },
];

const CONTRACT_ACTIONS = [
  '将第十部分列明的高风险条款整理为修改对照表，于 {{reviewDate}} 后三个工作日内发送{{partyB}}。',
  '请{{partyB}}补充营业执照、授权委托书与近一年财务报表，作为签署前置条件。',
  '与{{dept}}确认验收指标的实测口径，避免条款约定与实际检测能力脱节。',
  '就违约金上限与质保金比例与{{partyB}}商务负责人进行一轮专项谈判。',
  '要求{{partyB}}披露所供软件中的第三方组件清单及其许可类型。',
  '在合同附件中增加数据处理与保密承诺书模板，由双方人员分别签署。',
  '将合同文本纳入内部合同台账，登记编号 {{docNo}} 与关键节点日期。',
  '在 {{signDate}} 签署前完成法务复核，修改稿与谈判稿一并留存归档。',
  '提示{{dept}}在验收环节留存书面记录与影像资料，作为后续争议证据。',
  '对本合同项下的履约节点设置提醒：交付 {{deliverDate}}、质保到期 {{warrantyEnd}}。',
];

const CONTRACT_CONCLUSION = [
  '综合评估，本合同整体框架完整，主要风险集中在验收标准、违约责任上限与知识产权归属三处。',
  '上述三处风险均属于可通过条款修改化解的文本风险，不构成拒绝签署的实质障碍。',
  '建议在签署前完成第十部分列明的高风险条款修改，中风险条款可作为谈判筹码分步推进。',
  '若{{partyB}}拒绝调整违约金上限，建议以延长质保期或增加履约保证金作为替代方案。',
  '建议将修改意见以书面形式一次性提出，避免多轮零散磋商造成条款版本混乱。',
  '修改后的文本应由双方重新确认并留档，签署稿与谈判稿应可追溯到具体版本号。',
  '履约阶段建议由商务与质量部门共同跟踪交付与验收节点，重要节点留存书面记录。',
  '本合同不属于必须招标的范围，但仍建议保留比价与审批记录以备内部审计。',
  '后续如发生设计变更或范围调整，应签署补充协议，不得以口头或邮件方式变更。',
  '本报告结论以现有资料为基础，资料补充后可应委托方要求出具补充意见。',
];

const CONTRACT_STANCES = ['甲方（委托方）立场', '甲方（采购方）立场', '甲方（发包方）立场'];
const CONTRACT_DISPUTES = [
  '提交示例仲裁委员会按其仲裁规则仲裁',
  '由甲方所在地有管辖权的人民法院管辖',
  '协商不成时向合同签订地人民法院起诉',
  '提交示例仲裁委员会，仲裁地为示例城市',
];

function makeContractCtx(rng, index, item) {
  const month = rng.int(1, 11);
  const day = rng.int(1, 27);
  const reviewDate = makeDate(2026, month, day);
  const signDate = addDays(reviewDate, rng.int(7, 21));
  const deliverDate = addDays(signDate, rng.int(30, 95));
  const acceptDate = addDays(deliverDate, rng.int(7, 20));
  const warrantyMonths = rng.pick([12, 18, 24, 36]);
  const warrantyEnd = addMonths(acceptDate, warrantyMonths);
  const amount = rng.int(280, 4200) * 1000 + rng.int(0, 9) * 100;
  const clauseCount = rng.int(18, 34);
  const substantialCount = rng.int(9, 16);
  return {
    docNo: `HT-2026-${String(index + 1).padStart(4, '0')}`,
    reportNo: `RV-2026-${String(101 + index).padStart(4, '0')}`,
    title: item.kind,
    subject: item.subject,
    kind: item.kind,
    partyA: '甲方示例公司',
    partyB: '乙方示例公司',
    partyC: '示例制造厂',
    logistics: '示例物流公司',
    contactA: rng.pick(['张工', '李经理', '王主管']),
    contactB: rng.pick(['刘工', '周经理', '陈专员']),
    amount: fmtNum(amount),
    amountUpper: toRmbUpper(amount),
    reviewDate,
    signDate,
    deliverDate,
    acceptDate,
    warrantyMonths,
    warrantyEnd,
    clauseCount,
    substantialCount,
    formalCount: clauseCount - substantialCount,
    stance: rng.pick(CONTRACT_STANCES),
    dispute: rng.pick(CONTRACT_DISPUTES),
    version: `V${rng.int(3, 9)}.${rng.int(0, 9)}（签署前最终谈判稿）`,
    dept: rng.pick(['设备工程部', '生产制造部', '质量保证部', '法务合规部']),
    acceptDays: rng.pick([5, 7, 10, 15]),
    terminateDays: rng.pick([30, 45, 60]),
    settleDays: rng.pick([15, 20, 30]),
    forceDays: rng.pick([7, 10, 14]),
    retainDays: rng.pick([15, 20, 30]),
    downtimeDays: rng.pick([3, 5, 7]),
    respA: rng.pick([1, 2, 4]),
    respB: rng.pick([4, 8, 12]),
    respC: rng.pick([8, 12, 24]),
    phone: '000-0000-0000',
  };
}

function contractRiskRows(rng, ctx) {
  const picked = rng.shuffle(CONTRACT_RISKS).slice(0, 10);
  const clauseNos = rng
    .shuffle(Array.from({ length: ctx.clauseCount }, (_, i) => i + 1))
    .slice(0, 10)
    .sort((a, b) => a - b);
  return picked.map((risk, i) => [
    String(i + 1),
    `第 ${clauseNos[i]} 条`,
    risk.level,
    render(risk.desc, ctx),
    render(risk.advice, ctx),
  ]);
}

function buildContractDoc(rng, index) {
  const item = CONTRACT_ITEMS[index];
  const ctx = makeContractCtx(rng, index, item);
  const used = new Set();
  const lines = [];

  lines.push(`# 合同审阅意见书：${item.kind}（${ctx.docNo}）`, '');
  lines.push('> 说明：本文件为合成演示语料，文中主体、编号、金额、日期与条款均由脚本虚构生成，不指向任何真实企业或个人。', '');
  lines.push(`**报告编号**：${ctx.reportNo}　**审阅立场**：${ctx.stance}　**出具日期**：${ctx.reviewDate}`, '');
  lines.push('## 合同基本信息', '');
  lines.push(
    ...mdTable(['项目', '内容'], [
      ['合同名称', `《${ctx.subject}》`],
      ['甲方（委托方）', ctx.partyA],
      ['乙方（相对方）', ctx.partyB],
      ['合同类型', item.kind],
      ['合同总价', `人民币 ${ctx.amount} 元`],
      ['大写金额', `人民币${ctx.amountUpper}`],
      ['计划签署日', ctx.signDate],
      ['交付期限', `${ctx.deliverDate} 前`],
      ['质保期', `${ctx.warrantyMonths} 个月，至 ${ctx.warrantyEnd}`],
      ['争议解决', ctx.dispute],
      ['甲方联系人', `${ctx.contactA}（商务）`],
      ['乙方联系人', `${ctx.contactB}（项目经理）`],
      ['文本版本', ctx.version],
      ['资料密级', '内部资料，仅限项目组传阅'],
    ]),
  );
  lines.push('');

  for (const section of CONTRACT_SECTIONS) {
    lines.push(`## ${section.heading}`, '');
    const paragraphs = rng.int(2, 3);
    for (let p = 0; p < paragraphs; p += 1) {
      const text = makeParagraph(used, rng, section.bank, ctx, 4, 5);
      if (text) lines.push(text, '');
    }
  }

  lines.push('## 十、风险等级汇总', '');
  lines.push('下表按条款顺序列出本次审阅识别的实质性风险，风险等级分为高、中、低三档，其中高风险条款建议在签署前完成修改。', '');
  lines.push(...mdTable(['序号', '条款位置', '风险等级', '风险描述', '修改建议'], contractRiskRows(rng, ctx)));
  lines.push('');

  lines.push('## 十一、审阅结论', '');
  const conclusionParagraphs = rng.int(2, 3);
  for (let p = 0; p < conclusionParagraphs; p += 1) {
    const text = makeParagraph(used, rng, CONTRACT_CONCLUSION, ctx, 4, 5);
    if (text) lines.push(text, '');
  }

  lines.push('## 附：后续跟进事项', '');
  const actions = rng.shuffle(CONTRACT_ACTIONS).slice(0, 6);
  lines.push(...bullets(actions.map((action) => render(action, ctx))));
  lines.push('');
  lines.push('## 附：审阅过程记录', '');
  lines.push(
    ...mdTable(['日期', '事项', '责任人', '输出物'], [
      [addDays(ctx.reviewDate, -6), '接收合同文本与附件', ctx.contactA, `文本 ${ctx.version}`],
      [addDays(ctx.reviewDate, -4), '条款逐条比对与风险标注', ctx.contactA, '批注版合同一份'],
      [addDays(ctx.reviewDate, -2), '与业务部门确认商业口径', ctx.contactB, '内部沟通记录'],
      [ctx.reviewDate, '出具审阅意见书', ctx.contactA, `报告 ${ctx.reportNo}`],
      [ctx.signDate, '计划完成修改稿确认', '双方商务', '修改对照表'],
    ]),
  );
  lines.push('');
  lines.push('---', '');
  lines.push(`审阅人：${ctx.contactA}　　复核人：${ctx.contactB}　　联系电话：${ctx.phone}`, '');

  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// 数据集二：客户投诉（customer-complaints）
// ---------------------------------------------------------------------------

const COMPLAINT_ITEMS = [
  { slug: 'thermostat-offline', product: '智能温控设备', model: 'WT-2200', symptom: '上线后频繁离线' },
  { slug: 'gateway-packet-loss', product: '工业网关', model: 'GW-880', symptom: '上行数据大面积丢包' },
  { slug: 'packaging-jam', product: '自动包装机', model: 'PK-3100', symptom: '频繁卡料停机' },
  { slug: 'detector-drift', product: '在线检测仪', model: 'DT-460', symptom: '测量值持续漂移' },
  { slug: 'conveyor-stop', product: '皮带输送线', model: 'CV-1200', symptom: '无规律急停' },
  { slug: 'compressor-noise', product: '螺杆空压机', model: 'AC-750', symptom: '运行噪声明显超标' },
  { slug: 'vision-misjudge', product: '视觉检测单元', model: 'VS-900', symptom: '缺陷误判率偏高' },
  { slug: 'metering-leak', product: '计量泵', model: 'MP-480', symptom: '进出口接头渗漏' },
  { slug: 'cabinet-trip', product: '低压配电柜', model: 'LV-200', symptom: '出线回路频繁跳闸' },
  { slug: 'stacker-collision', product: '巷道堆垛机', model: 'ST-500', symptom: '定位偏差导致报警停机' },
  { slug: 'humidifier-scale', product: '恒温恒湿箱', model: 'HC-660', symptom: '湿度长时间不受控' },
  { slug: 'labeling-skew', product: '自动贴标机', model: 'LB-340', symptom: '标签位置偏移' },
  { slug: 'robot-joint', product: '六轴机器人', model: 'RB-1600', symptom: '二轴关节异响并抖动' },
  { slug: 'press-pressure', product: '液压压装机', model: 'HY-900', symptom: '保压阶段压力不足' },
  { slug: 'chiller-alarm', product: '冷水机组', model: 'CH-1200', symptom: '高温报警频繁触发' },
  { slug: 'scanner-drop', product: '手持扫码终端', model: 'SC-120', symptom: '无线连接频繁断开' },
  { slug: 'sorting-error', product: '自动分拣线', model: 'SR-800', symptom: '分拣落格错误' },
  { slug: 'oven-temp', product: '热风烘干炉', model: 'OV-330', symptom: '炉内温度均匀性超差' },
  { slug: 'sensor-battery', product: '无线振动传感器', model: 'WS-240', symptom: '电池续航异常缩短' },
  { slug: 'dock-leveler', product: '装卸升降平台', model: 'DL-600', symptom: '升降过程卡滞异响' },
];

const COMPLAINT_SECTIONS = [
  {
    heading: '二、故障现象与影响范围',
    bank: [
      '{{partyA}}于 {{createdDate}} 通过{{channel}}报修，反映{{product}}（型号 {{model}}，批次 {{batchNo}}）出现{{symptom}}。',
      '现场共有 {{affectedUnits}} 台同型号设备投入使用，其中 {{recentUnits}} 台在近一周内出现过同类现象。',
      '故障发生时设备未出现冒烟、异味或明火，安全防护装置动作正常，未造成人员伤害。',
      '客户方操作人员描述，故障前无异常操作，设备处于正常生产节拍下运行，工艺参数未做调整。',
      '影响范围覆盖 {{affectedLines}} 条生产线，按产量折算的直接产出损失约 {{downtimeLoss}} 元。',
      '故障呈间歇性出现，平均每班发生三至五次，重启后可短时恢复，但无法稳定运行。',
      '客户已自行尝试断电重启与恢复出厂参数，现象未消除，遂要求厂家到场处理。',
      '设备配套的上位系统同时出现数据缺失，历史曲线在故障时段存在明显断点。',
      '客户强调该设备为关键工序唯一机台，缺少替代产能，停机会直接传导至下游装配。',
      '同区域布置的 {{affectedUnits}} 台设备共用一条动力支路，通风条件一般，粉尘浓度处于可控范围。',
      '客户质量部门已对故障时段产品做加严抽检，未发现批量性质量异常，但存在漏检风险。',
      '客户提出希望在两日内给出明确结论与恢复计划，否则将启动商务层面的索赔沟通。',
      '上述现象已由{{partyA}}与{{owner}}双方现场确认，并留存照片与运行日志各一份。',
      '故障复现条件尚不稳定，工程师到达时设备处于正常运行状态，需借助日志回溯定位。',
    ],
  },
  {
    heading: '三、紧急程度判定与处理时限',
    bank: [
      '依据服务协议第 6 条的分级标准，本次工单判定为二级（重要）故障，处理时限 {{deadlineHours}} 小时。',
      '判定依据为设备停机已影响主生产线交付，但尚未触发安全、环保或人身伤害风险。',
      '客户等级为{{tier}}，按约定适用优先派工，工程师须在 {{firstRespMinutes}} 分钟内完成首次响应。',
      '{{owner}}于受理后 {{firstRespMinutes}} 分钟电话回访，确认现象并指导客户完成基础检查。',
      '工程师于受理后 {{arriveHours}} 小时抵达现场，符合二级故障 {{respC}} 小时到场的约定。',
      '处理时限自工单受理时刻起算，节假日不顺延，超时须在系统内提交原因说明并经客户确认。',
      '若 {{deadlineHours}} 小时内未能恢复，工单将自动升级为一级，由售后中心负责人介入。',
      '本单实际恢复时间为受理后 {{restoreHours}} 小时，处于时限范围内，未触发升级流程。',
      '处理过程中客户两次催办，均已在系统内记录，并在半小时内回复进展。',
      '考虑到客户等级为{{tier}}，本次处理在标准流程外增加了一次现场复检，费用由{{product2}}承担。',
      '时限管理由系统自动计时，工程师无法手工修改受理时间，确保记录可追溯。',
      '若涉及跨区域调件，备件在途时间单独计算，但须在工单中注明运单号与预计到达时间。',
      '本单处理结束后，时限达成情况纳入当月服务考核，与区域服务组的绩效直接挂钩。',
      '客户对响应速度表示认可，但对首次判断的准确性提出改进期望。',
    ],
  },
  {
    heading: '四、排查过程与临时处置',
    bank: [
      '工程师到场后首先核对设备铭牌、固件版本与运行日志，确认设备为 {{model}} 标准配置，固件为出厂版本。',
      '第一步排查供电与接地，实测输入电压波动在正负百分之五以内，接地电阻符合安装规范要求。',
      '第二步读取控制器报警记录，发现近七日累计 {{repairCount}} 类报警，其中多数为通讯超时。',
      '第三步对通讯链路做抓包分析，发现上行报文在高峰时段存在明显重传，重传率超过百分之八。',
      '第四步检查传感器与执行元件，外观无破损，接线端子无松动，但一处端子存在轻微氧化痕迹。',
      '第五步复核工艺参数，客户曾将某一阈值上调，导致设备在临界工况下反复触发保护逻辑。',
      '为尽快恢复生产，工程师先执行临时处置：复位控制器、清洁端子并恢复推荐参数。',
      '临时处置后设备连续运行四小时无报警，客户同意先行恢复生产，观察至次日交接班。',
      '同时向客户交付临时操作指引一页，明确异常时的处置顺序与禁止操作项。',
      '现场采集的日志与配置已打包回传研发，用于离线复现与根因确认。',
      '排查过程中未更换任何备件，未产生额外费用，客户对处置方式表示理解。',
      '为防止同类问题扩散，工程师同步检查了同区域其余 {{affectedUnits}} 台设备的固件与参数配置。',
      '临时措施的有效期约定为十五个自然日，期间须完成永久对策的实施与验证。',
      '现场排查共耗时 {{arriveHours}} 小时，其中链路抓包与参数复核占用了大部分时间。',
    ],
  },
  {
    heading: '五、根因分析',
    bank: [
      '综合日志、抓包与现场复测，初步判断根因为通讯链路在高峰时段带宽不足，叠加参数阈值设置不当。',
      '设备本身的硬件功能正常，控制器自检全部通过，未发现元器件失效的直接证据。',
      '客户侧网络由多条支路汇聚，交换机端口未做流量隔离，广播报文挤占了设备的上行带宽。',
      '参数被上调后，设备采样周期缩短，单位时间报文量增加约三成，进一步加剧了链路拥塞。',
      '端子氧化导致接触电阻上升，属于次要因素，但会放大通讯误码率，在潮湿季节尤为明显。',
      '研发侧复核固件后确认，重传策略在连续三次失败后未做退避，存在设计上的优化空间。',
      '同类问题在过去半年内于另外两个现场出现过，均与网络规划不当有关，属于已知的部署风险。',
      '从故障树角度分析，直接原因是报文超时触发保护停机，根本原因是部署阶段的网络容量评估缺失。',
      '安装验收时仅验证了单机通讯，未做多设备并发压力测试，留下了隐患。',
      '根因结论已与客户技术负责人当面沟通，客户认可分析逻辑，但要求提供书面报告。',
      '为验证结论，工程师在低峰时段做了对照实验，隔离广播后重传率降至百分之一以内。',
      '本单根因归类为「部署配置类」，不涉及产品设计缺陷，也不属于客户违规操作。',
      '相关证据链包括抓包文件、控制器日志、参数变更记录与对照实验结果，已随工单归档。',
      '若后续复现相同现象，将按设计缺陷流程升级至研发质量部门处理。',
    ],
  },
  {
    heading: '六、永久对策与横向排查',
    bank: [
      '永久对策分为三步：网络侧做端口隔离与限速，设备侧升级固件并调整重传退避策略，现场侧规范端子防护。',
      '网络整改由客户信息化部门实施，{{owner}}提供配置建议与验证方案，双方约定在一周内完成。',
      '固件升级包由研发提供，版本已通过实验室回归测试，升级窗口安排在夜间停产时段。',
      '端子防护采用防氧化处理并加装防护罩，纳入季度巡检项目，巡检记录由客户设备科留存。',
      '横向排查范围覆盖客户厂内同型号的 {{affectedUnits}} 台设备，逐台核对固件版本与网络接入方式。',
      '排查发现其中 {{repairCount}} 台设备仍在使用出厂固件，已列入本次统一升级清单。',
      '整改完成后须做不少于七十二小时的连续运行验证，验证期内不得撤除临时措施。',
      '验证通过的标准为：无通讯超时报警、重传率低于百分之一、连续运行无人工干预。',
      '整改责任人为{{owner}}，客户侧配合人为{{contactA}}，双方在整改单上签字确认。',
      '对策实施后，同类工单在随后一个月内未再发生，验证有效。',
      '相关整改经验已整理为部署检查清单，纳入新项目交付前的必检项。',
      '对于无法整改网络环境的现场，提供本地缓存与断点续传的替代方案。',
      '整改费用由{{product2}}承担，不含客户侧网络改造支出，该部分由客户自行安排预算。',
      '本次整改的完成情况将在一个月后的质量例会上做专项回顾。',
    ],
  },
  {
    heading: '七、赔付与补偿方案',
    bank: [
      '依据服务协议约定，本次故障累计停机约 {{outageHours}} 小时，未达到免除责任的不可抗力情形。',
      '赔付计算口径为：停机时长乘以约定的小时补偿标准，单次工单补偿上限为年度服务费的两成。',
      '经双方核对停机起止时间与产量记录，本次补偿金额确定为人民币 {{claimAmount}} 元（大写：{{claimUpper}}）。',
      '补偿方式为服务费抵扣，在下一次结算周期内直接冲减，不单独支付现金。',
      '客户初期主张按整线停产损失计算，金额远高于合同约定上限，双方经两轮沟通后达成一致。',
      '沟通中明确：间接损失与商誉损失不在赔付范围，这与合同第六条的约定一致。',
      '除金额补偿外，{{product2}}额外提供一次免费的全线巡检与操作培训，折价不计入赔付金额。',
      '赔付方案以书面确认单形式固定，由客户设备科与采购部双签，避免后续反复。',
      '若客户对金额仍有异议，可提请第三方检测机构出具报告，费用由责任方承担。',
      '本单未触发保险理赔流程，因金额低于保单免赔额，走内部质量成本科目列支。',
      '赔付记录已同步至客户档案，作为后续续约谈判中的服务履约依据。',
      '补偿条款的执行情况由财务在结算时核销，业务部门不得以其他名目重复补偿。',
      '客户对补偿方案表示接受，并确认不再就本次事件提出其他主张。',
      '本次赔付金额占该客户年度服务费的比例低于一成，处于可控范围，未影响本年度服务毛利目标。',
    ],
  },
  {
    heading: '八、客户沟通与回访计划',
    bank: [
      '受理当日由{{contactB}}完成首次电话沟通，说明分级判定结果与预计到场时间，客户确认知悉。',
      '处理过程中实行「一小时一同步」，由工程师在客户服务群内更新进展，避免信息不对称。',
      '故障恢复后当日提交简要处理说明，次日提交书面报告，报告含现象、根因、对策与责任划分。',
      '客户方对接人为{{contactA}}，日常沟通以其为准，涉及商务条款的沟通须抄送采购部。',
      '回访安排在 {{visitDate}}，由{{owner}}负责人带队，重点确认整改效果与操作习惯。',
      '回访内容包括：设备运行状态复核、操作人员访谈、备件库存核对与下一步服务建议。',
      '回访采用结构化问卷，满意度分为响应速度、技术能力、沟通态度、整改效果四个维度。',
      '本次回访满意度评分为响应速度 5 分、技术能力 4 分、沟通态度 5 分、整改效果 4 分，综合 4.5 分。',
      '客户提出的改进期望集中在首次判断准确性与备件到场速度两项，已记入服务改进清单。',
      '回访记录与满意度结果在系统内归档，作为服务团队季度考核的输入之一。',
      '对于{{tier}}，另行安排季度技术交流会，提前介入客户的设备更新与扩容计划。',
      '若回访中发现新的隐患，应当场开立新工单，不得以口头承诺替代系统记录。',
      '客户明确表示愿意在下一轮采购中继续合作，但要求在合同中细化响应时限条款。',
      '回访结束后三个工作日内，由{{contactB}}输出一页纸的客户健康度简报。',
    ],
  },
  {
    heading: '九、横向排查与同类风险',
    bank: [
      '以本工单为线索，{{owner}}对{{partyA}}厂内同型号设备做了横向排查，覆盖 {{affectedUnits}} 台在用设备。',
      '排查采用「日志抽查加现场确认」的方式，重点核查固件版本、网络接入与参数配置三项。',
      '排查发现 {{repairCount}} 台设备存在参数被手工修改的情况，已统一恢复为推荐配置。',
      '另有 {{staleFirmware}} 台设备的固件版本落后两个小版本，已列入升级计划。',
      '网络侧发现两台交换机端口未做隔离，已提交客户信息化部门整改。',
      '排查未发现同批次的来料质量问题，端子氧化属于个别现象，与使用环境湿度相关。',
      '同类风险清单已更新，新增「多设备并发带宽评估」与「参数修改审批」两项检查点。',
      '对于尚未整改的项，已与客户约定时限，并在系统中开立跟踪单，避免以口头承诺替代记录。',
      '横向排查结果同步至{{partyA}}设备科，客户确认排查范围与结论，未提出异议。',
      '建议将横向排查固化为重大工单的必选动作，排查范围由责任工程师在报告中说明。',
      '排查中发现的两处隐患虽未造成停机，但属于潜在风险，已纳入下一次计划检修。',
      '本次横向排查未产生额外费用，工时计入服务组的日常巡检额度。',
      '排查记录与照片已随工单归档，可供后续审计与同类工单参考。',
      '若后续三个月内同类问题复发，将启动专题分析，由质量部门牵头复盘。',
    ],
  },
  {
    heading: '十、客户侧配合与后续安排',
    bank: [
      '客户侧需在整改期内保持网络配置不变，如需调整须提前书面告知{{owner}}。',
      '客户设备科负责落实参数修改审批，操作人员不得自行调整阈值。',
      '客户需在每周五提交一次运行记录，内容包含报警次数与停机时长。',
      '{{owner}}在整改完成后一个月内提供一次免费巡检，巡检项目与本次排查一致。',
      '备件方面，建议客户常备两类易损件，库存下限在服务协议附件中已列明。',
      '后续如新增同型号设备，须在投用前完成固件核对与网络容量评估。',
      '双方约定的沟通机制为：日常问题走服务群，重大问题走书面函件并抄送采购部。',
      '客户提出希望在下一版服务协议中增加「到场超时按小时补偿」的条款，已记录待商务评估。',
      '{{partyA}}承诺在整改期内不将本次故障对外披露为产品质量问题，双方另行签署口径确认函。',
      '下一次回访安排在 {{visitDate}}，回访结果将影响本年度服务评级。',
      '若客户在整改期内提出新增需求，按变更流程单独报价，不纳入本次工单范围。',
      '本工单的后续事项由{{contactB}}统一跟踪，任何变更须在系统内留痕。',
    ],
  },
  {
    heading: '十一、服务档案与经验沉淀',
    bank: [
      '本工单的全部材料按「受理—排查—处置—赔付—回访」五段归档，目录结构与服务系统一致。',
      '归档材料包括工单正文、现场照片、日志文件、整改单、赔付确认单与回访问卷，共六类。',
      '日志文件以原始格式保存，不做二次编辑，便于后续离线复现与责任界定。',
      '照片须包含设备铭牌、故障部位与整体环境三个视角，缺少任一视角视为记录不完整。',
      '归档在结单后三个工作日内完成，逾期由服务组负责人说明原因并纳入考核。',
      '服务档案的保存期限不少于五年，涉及安全与赔付的档案保存期限延长至十年。',
      '本次工单已提炼为一份案例卡，内容包括现象特征、判别要点与处置路径，篇幅控制在一页以内。',
      '案例卡纳入区域服务组的月度培训材料，新入职工程师须完成案例学习并通过口头答辩。',
      '同类问题的判别要点已补充进知识库条目，检索关键词包括「通讯超时」「重传」「端口隔离」。',
      '知识库条目须标注适用型号与固件版本范围，避免跨型号误用造成二次故障。',
      '本次工单的处理时长与用件情况已纳入服务成本统计，作为年度预算测算的输入。',
      '若同类工单在一个季度内超过三次，将触发专项改进立项，由质量部门牵头。',
      '案例沉淀的成效以「同类工单重复率」衡量，本季度该指标已纳入服务组考核。',
      '档案管理员每季度抽查一成工单的归档完整性，抽查结果在质量例会上通报。',
    ],
  },
];

const COMPLAINT_ROOT_CAUSES = [
  { category: '部署配置', desc: '现场网络未做端口隔离，高峰时段带宽被广播报文挤占，导致通讯超时。' },
  { category: '参数设置', desc: '客户自行上调阈值并缩短采样周期，设备在临界工况下反复触发保护。' },
  { category: '来料质量', desc: '批次 {{batchNo}} 中部分端子镀层厚度不足，潮湿环境下接触电阻上升。' },
  { category: '固件缺陷', desc: '重传策略在连续失败后未做退避，链路抖动时放大拥塞程度。' },
  { category: '安装工艺', desc: '接线端子压接不到位，长期振动后出现轻微松动与氧化。' },
  { category: '维护缺失', desc: '随机过滤器超过保养周期未更换，风量下降导致温升偏高。' },
  { category: '使用方式', desc: '设备长时间运行在超出额定工况的负载下，保护逻辑被频繁触发。' },
];

const COMPLAINT_MEASURES = [
  { text: '完成交换机端口隔离与限速配置，并提供配置核对清单', owner: '客户信息化部门' },
  { text: '升级至修复版本固件，补充重传退避与超时告警', owner: '研发质量部门' },
  { text: '更换问题端子并加装防护罩，纳入季度巡检项目', owner: '区域服务组' },
  { text: '恢复推荐工艺参数并锁定修改权限，变更须书面申请', owner: '客户设备科' },
  { text: '补充多设备并发压力测试用例，纳入交付前必检项', owner: '交付工程组' },
  { text: '更新现场作业指导书，明确保养周期与判定标准', owner: '技术支持部' },
  { text: '建立同类现场风险清单，新项目部署前逐项核对', owner: '项目管理办公室' },
];

const COMPLAINT_CONCLUSION = [
  '本次工单在约定时限内完成响应、到场与恢复，未触发升级流程，客户对处理过程整体认可。',
  '根因定位为部署配置与参数设置叠加，不属于产品设计缺陷，但暴露了交付前检查清单的执行缺口。',
  '永久对策已全部落地并完成七十二小时连续运行验证，验证期内无同类报警。',
  '建议将网络并发压力测试固化为交付必检项，避免同类问题在新增现场重复出现。',
  '赔付金额按合同口径核算，采用服务费抵扣方式执行，客户已书面确认不再另行主张。',
  '回访中客户提出的备件到场速度问题，需由备件计划部门在下季度给出改进方案。',
  '本单处理记录、证据链与整改单已完整归档，可作为后续同类工单的参考模板。',
  '建议在下一版服务协议中细化响应时限与补偿标准，减少争议时的解释成本。',
  '该客户为{{tier}}，建议安排季度技术交流，提前识别扩容与更新需求。',
  '本工单结单后进入观察期，观察期为一个月，期内同类问题复发将按设计缺陷流程升级。',
];

const COMPLAINT_CHANNELS = ['服务热线 000-0000-0000', '在线工单系统', '客户邮件', '现场服务工程师转报', '经销商转报'];
const COMPLAINT_TIERS = ['A 类重点客户', 'B 类常规客户', 'C 类试用客户', '战略合作客户'];
const COMPLAINT_OWNERS = ['示例制造厂区域服务组', '示例制造厂售后中心', '示例物流公司现场组', '乙方示例公司技术支持部'];

function makeComplaintCtx(rng, index, item) {
  const month = rng.int(1, 11);
  const day = rng.int(1, 26);
  const createdDate = makeDate(2026, month, day);
  const deadlineHours = rng.pick([4, 8, 12, 24, 48]);
  const claim = rng.int(2, 60) * 100;
  const ctx = {
    ticketNo: `TS-2026-${String(101 + index).padStart(4, '0')}`,
    reportNo: `IR-2026-${String(201 + index).padStart(4, '0')}`,
    product: item.product,
    model: item.model,
    symptom: item.symptom,
    batchNo: `B2026${pad2(month)}${String(rng.int(1, 28)).padStart(2, '0')}`,
    createdDate,
    acceptDate: createdDate,
    channel: rng.pick(COMPLAINT_CHANNELS),
    tier: rng.pick(COMPLAINT_TIERS),
    owner: rng.pick(COMPLAINT_OWNERS),
    contactA: rng.pick(['张工', '李经理', '王主管']),
    contactB: rng.pick(['刘工', '陈专员', '周经理']),
    site: '示例制造厂二号车间',
    partyA: '甲方示例公司',
    partyB: '乙方示例公司',
    product2: '示例制造厂',
    logistics: '示例物流公司',
    phone: '000-0000-0000',
    deadlineHours,
    firstRespMinutes: rng.int(8, 45),
    respC: rng.pick([8, 12, 24]),
    arriveHours: rng.int(2, 30),
    restoreHours: rng.int(4, 72),
    outageHours: rng.int(3, 96),
    claimAmount: fmtNum(claim),
    claimUpper: toRmbUpper(claim),
    visitDate: addDays(createdDate, rng.int(5, 15)),
    closeDate: addDays(createdDate, rng.int(1, 4)),
    affectedUnits: rng.int(1, 40),
    recentUnits: 0,
    affectedLines: rng.int(1, 3),
    downtimeLoss: fmtNum(rng.int(3, 90) * 1000),
    repairCount: rng.int(1, 4),
    staleFirmware: rng.int(1, 6),
  };
  ctx.recentUnits = Math.min(ctx.affectedUnits, rng.int(1, ctx.affectedUnits));
  return ctx;
}

function buildComplaintDoc(rng, index) {
  const item = COMPLAINT_ITEMS[index];
  const ctx = makeComplaintCtx(rng, index, item);
  const used = new Set();
  const lines = [];

  lines.push(`# 客户投诉处理工单：${item.product}${item.symptom}（${ctx.ticketNo}）`, '');
  lines.push('> 说明：本文件为合成演示语料，工单号、客户、设备编号、金额与人员均为虚构，不指向任何真实主体。', '');
  lines.push(`**工单号**：${ctx.ticketNo}　**受理日期**：${ctx.createdDate}　**责任单位**：${ctx.owner}`, '');
  lines.push('## 一、工单基本信息', '');
  lines.push(
    ...mdTable(['项目', '内容'], [
      ['工单编号', ctx.ticketNo],
      ['受理渠道', ctx.channel],
      ['受理时间', `${ctx.createdDate} 09:${pad2(rng.int(1, 55))}`],
      ['客户等级', ctx.tier],
      ['客户名称', ctx.partyA],
      ['设备名称', ctx.product],
      ['设备型号', ctx.model],
      ['出厂批次', ctx.batchNo],
      ['使用场地', ctx.site],
      ['故障现象', ctx.symptom],
      ['影响设备台数', `${ctx.affectedUnits} 台`],
      ['受理人', ctx.contactB],
      ['责任单位', ctx.owner],
      ['处理时限', `${ctx.deadlineHours} 小时`],
      ['当前状态', '已结单，待回访'],
    ]),
  );
  lines.push('');

  for (const section of COMPLAINT_SECTIONS) {
    lines.push(`## ${section.heading}`, '');
    const paragraphs = rng.int(2, 3);
    for (let p = 0; p < paragraphs; p += 1) {
      const text = makeParagraph(used, rng, section.bank, ctx, 4, 5);
      if (text) lines.push(text, '');
    }
  }

  lines.push('## 十二、根因判定与整改措施', '');
  lines.push('经现场复现与数据分析，本次工单的根因判定与对应整改措施如下表，整改项已纳入质量例会跟踪。', '');
  const causes = rng.shuffle(COMPLAINT_ROOT_CAUSES).slice(0, 4);
  const measures = rng.shuffle(COMPLAINT_MEASURES).slice(0, 4);
  lines.push(
    ...mdTable(
      ['序号', '根因类别', '根因说明', '整改措施', '责任人', '完成时限'],
      causes.map((cause, i) => [
        String(i + 1),
        cause.category,
        render(cause.desc, ctx),
        measures[i].text,
        measures[i].owner,
        addDays(ctx.createdDate, rng.int(10, 60)),
      ]),
    ),
  );
  lines.push('');

  lines.push('## 十三、处理结论', '');
  const conclusionParagraphs = rng.int(2, 3);
  for (let p = 0; p < conclusionParagraphs; p += 1) {
    const text = makeParagraph(used, rng, COMPLAINT_CONCLUSION, ctx, 4, 5);
    if (text) lines.push(text, '');
  }

  lines.push('## 附：处理时间轴', '');
  lines.push(
    ...mdTable(['时间', '动作', '执行方', '记录'], [
      [`${ctx.createdDate} 09:${pad2(rng.int(1, 55))}`, '客户报修，工单登记', ctx.partyA, `渠道：${ctx.channel}`],
      [`${ctx.createdDate} 10:${pad2(rng.int(1, 55))}`, `首次响应，${ctx.firstRespMinutes} 分钟内回电确认`, ctx.owner, '已确认现象与影响范围'],
      [`${ctx.createdDate} 14:${pad2(rng.int(1, 55))}`, `工程师到场，${ctx.arriveHours} 小时内抵达`, ctx.owner, '现场复现并采集日志'],
      [`${addDays(ctx.createdDate, 1)} 11:${pad2(rng.int(1, 55))}`, `临时措施上线，${ctx.restoreHours} 小时内恢复基本生产`, ctx.owner, '设备恢复运行'],
      [`${ctx.closeDate} 17:${pad2(rng.int(1, 55))}`, '方案确认，工单结单', ctx.partyA, '客户签字确认'],
      [`${ctx.visitDate} 15:${pad2(rng.int(1, 55))}`, '回访并回收满意度', ctx.contactB, '回访记录归档'],
    ]),
  );
  lines.push('');
  lines.push('---', '');
  lines.push(`受理人：${ctx.contactB}　　审核人：${ctx.contactA}　　服务热线：${ctx.phone}`, '');

  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// 数据集三：设备采购（procurement）
// ---------------------------------------------------------------------------

const PROCUREMENT_ITEMS = [
  { slug: 'cnc-machining-center', equipment: '立式数控加工中心', model: 'VMC-850', spec: '三轴联动，工作台 1000×500 毫米，主轴转速 12000 转每分钟', line: '精密加工线' },
  { slug: 'cmm-measuring', equipment: '三坐标测量机', model: 'CMM-700', spec: '行程 700×1000×600 毫米，示值误差 1.8 微米', line: '计量室' },
  { slug: 'laser-cutter', equipment: '光纤激光切割机', model: 'LC-3015', spec: '切割幅面 3000×1500 毫米，功率 6000 瓦', line: '钣金下料线' },
  { slug: 'injection-molder', equipment: '伺服注塑机', model: 'IM-260', spec: '锁模力 260 吨，螺杆直径 45 毫米', line: '注塑车间' },
  { slug: 'agv-fleet', equipment: '潜伏式搬运机器人', model: 'AGV-500', spec: '额定载重 500 公斤，导航方式为激光 SLAM', line: '仓储物流线' },
  { slug: 'vision-inspection', equipment: '在线视觉检测设备', model: 'VI-1200', spec: '相机分辨率 500 万像素，检测节拍 30 件每分钟', line: '总装检测线' },
  { slug: 'air-compressor-set', equipment: '螺杆空压机组', model: 'ACS-75', spec: '排气量 12 立方米每分钟，工作压力 0.8 兆帕', line: '动力站' },
  { slug: 'lv-switchgear', equipment: '低压配电柜', model: 'LVS-400', spec: '额定电流 4000 安，防护等级 IP42', line: '配电房' },
  { slug: 'climate-chamber', equipment: '恒温恒湿试验箱', model: 'THC-800', spec: '温度范围零下 40 至 150 摄氏度，湿度 20% 至 98%', line: '可靠性实验室' },
  { slug: 'auto-packaging-line', equipment: '自动包装生产线', model: 'APL-600', spec: '包装速度 60 箱每分钟，支持三种箱型切换', line: '成品包装线' },
  { slug: 'welding-robot-cell', equipment: '焊接机器人工作站', model: 'WRC-1400', spec: '六轴臂展 1400 毫米，配双工位变位机', line: '结构件焊接线' },
  { slug: 'surface-grinder', equipment: '数控平面磨床', model: 'SG-600', spec: '工作台 600×300 毫米，定位精度 3 微米', line: '精加工线' },
  { slug: 'industrial-chiller', equipment: '工业冷水机组', model: 'IC-300', spec: '制冷量 300 千瓦，出水温度精度正负 0.5 摄氏度', line: '公用动力系统' },
  { slug: 'sorting-system', equipment: '交叉带分拣系统', model: 'CBS-1200', spec: '分拣能力 12000 件每小时，格口 240 个', line: '分拣中心' },
  { slug: 'dust-collector', equipment: '集中除尘系统', model: 'DC-240', spec: '处理风量 24000 立方米每小时，过滤效率 99.5%', line: '打磨车间' },
  { slug: 'palletizer', equipment: '码垛机器人系统', model: 'PLT-800', spec: '码垛能力 800 箱每小时，负载 130 公斤', line: '成品下线区' },
  { slug: 'leak-tester', equipment: '气密性检漏仪', model: 'LT-120', spec: '检测灵敏度 0.5 毫升每分钟，压力量程 1 兆帕', line: '装配检测线' },
  { slug: 'paint-booth', equipment: '水帘喷漆房', model: 'PB-900', spec: '内腔尺寸 9000×4000×3200 毫米，送风量 48000 立方米每小时', line: '涂装车间' },
  { slug: 'warehouse-shelving', equipment: '横梁式货架系统', model: 'RK-4500', spec: '四层横梁，单层承载 2000 公斤，总货位 1200 个', line: '成品仓库' },
  { slug: 'environment-monitor', equipment: '车间环境监测终端', model: 'EM-60', spec: '监测温湿度、粉尘与噪声，支持总线组网', line: '全厂环境监测' },
];

const PROCUREMENT_SECTIONS = [
  {
    heading: '二、设备清单与技术配置',
    extra: 'bom',
    bank: [
      '本次采购的{{equipment}}共 {{qty}} 台（套），参考型号 {{model}}，主要技术参数为{{spec}}。',
      '技术配置以附件《技术规格书》为准，供应商报价须逐项对应参数表，不得以「同等性能」笼统替代。',
      '设备须适配{{line}}的现有工艺节拍，进场后不得因基础条件不符要求甲方追加改造投入。',
      '随机附件包含操作手册、电气原理图、易损件清单与专用工具，缺件视为交付不完整。',
      '控制系统要求开放常用通讯接口，能够将运行状态与产量数据上传至{{partyA}}的既有平台。',
      '关键部件应标明品牌与型号，伺服、减速机与控制器须为原厂正品并可查验序列号。',
      '设备颜色与标识按{{partyA}}的视觉规范执行，色号在合同附件中已封样确认。',
      '备件清单须列明建议库存与更换周期，常用易损件随设备交付不少于一年的用量。',
      '技术偏离表由{{partyB}}填写并签字，任何偏离须经{{partyA}}书面确认后方可生效。',
      '设备外形尺寸与重量须提前提供，便于{{partyA}}安排基础施工与吊装通道。',
      '能耗指标须在报价中明示，单位产品能耗高于同类设备平均值百分之十的应作出说明。',
      '交付范围不含土建与公用工程接入，界面划分在附件《供货界面表》中逐项列明。',
      '随机软件的使用许可须为永久授权，且不得绑定单台计算机或限制安装次数。',
      '对于定制部分，供应商须在合同生效后提供总装图与接口图，供{{partyA}}确认。',
    ],
  },
  {
    heading: '三、供应商选择与资质审查',
    bank: [
      '本次采购采用{{method}}方式，共邀请三家供应商报价，{{partyB}}在技术与商务综合评分中排名第一。',
      '资质审查核验了营业执照、生产许可、质量管理体系认证与近三年同类业绩，材料齐全。',
      '{{partyB}}提供的业绩清单包含四个同类项目，其中两个项目已稳定运行超过两年。',
      '财务方面核查了近两年营业收入与资产负债情况，未发现重大异常，具备履约能力。',
      '{{partyB}}为{{maker}}的授权代理，授权书在有效期内，授权范围覆盖本次采购标的。',
      '评审中发现{{partyB}}的报价较次优方案高约百分之六，但技术偏离项最少，综合得分领先。',
      '评审小组由{{dept}}、财务与安全部门共五人组成，评分表与会议记录已归档。',
      '供应商未被列入失信名单，历史合作中无重大质量事故与恶意违约记录。',
      '合同签署前要求{{partyB}}提供履约保证金或银行保函，金额为合同总价的百分之五。',
      '供应商的社会责任与安全生产记录纳入评审，近三年无行政处罚信息。',
      '对于代理类供应商，须在合同中约定制造商连带责任，避免代理更换后服务中断。',
      '评审结论报分管负责人审批后生效，审批单编号与本次采购单号一并归档。',
      '本次未采用最低价中标，理由已在评审报告中说明，符合内部采购管理办法的规定。',
      '如后续发生供应商合并或股权变更，须在三十日内书面通知{{partyA}}。',
    ],
  },
  {
    heading: '四、交货进度与到货安排',
    bank: [
      '合同约定交货期为 {{contractEta}} 前，交货地点为{{warehouse}}，运输方式为整车公路运输。',
      '{{partyB}}须在发货前七日提交发运计划，列明件数、体积、重量与预计到达时间。',
      '运输由{{logistics}}承运，运输途中的风险由{{partyB}}承担，直至{{partyA}}签收为止。',
      '到货前{{partyA}}须完成基础施工、电源接入与场地清理，具备开箱与通电条件。',
      '卸货与就位由{{partyB}}负责，吊装方案须提前报{{partyA}}安全部门审批。',
      '因{{partyA}}场地原因导致无法进场安装的，交货期相应顺延，双方书面确认。',
      '实际到货日期为 {{etaDate}}，较合同约定提前两天，发运计划与实际一致。',
      '到货当日完成外观检查与件数清点，外箱编号与装箱单逐项核对，未发现短少。',
      '其中一箱外包装存在轻微磕碰，已拍照留证并在签收单上注明，待开箱确认内部状态。',
      '开箱在双方人员共同在场的情况下进行，开箱记录由双方签字，影像资料随单归档。',
      '随机文件与设备本体分箱发运，资料箱单独标识，避免卸货时混入其他物料。',
      '安装调试计划安排在到货后 {{installDays}} 日内完成，占用{{line}}停产窗口两个班次。',
      '安装期间的用水用电由{{partyA}}免费提供，施工单位须遵守厂区安全管理制度。',
      '如遇不可抗力导致延期，{{partyB}}应在三日内书面通知并提供证明材料。',
    ],
  },
  {
    heading: '五、到货验收方案',
    extra: 'accept',
    bank: [
      '验收分为到货验收、安装调试验收与试运行验收三个阶段，各阶段单独出具记录。',
      '到货验收重点核对型号、数量、外观与随机文件，不涉及性能指标的最终判定。',
      '安装调试验收由{{partyB}}自检合格后提出申请，{{partyA}}在 {{installDays}} 日内组织复验。',
      '试运行验收以连续 {{trialDays}} 天的生产数据为依据，直通率与节拍为主要判定指标。',
      '验收小组由{{dept}}牵头，质量、工艺与使用部门各派一人参加，形成合议结论。',
      '验收使用的计量器具须在检定有效期内，检定证书随验收记录一并归档。',
      '性能测试的环境条件须记录在案，温度、湿度与电源质量偏离约定条件的应作修正。',
      '对于抽检项目，抽检比例不低于百分之二十，不合格时加倍抽检，仍不合格则整批退回。',
      '验收记录采用统一表单，实测数据当场填写，不得事后补填或涂改。',
      '发现偏差时先区分一般偏差与重大偏差，一般偏差可限期整改，重大偏差触发拒收程序。',
      '整改完成后须重新验收，重新验收的范围覆盖原不合格项及其关联项。',
      '验收合格后由双方签署验收单，验收单是支付验收款与起算质保期的唯一依据。',
      '验收资料一式三份，{{partyA}}留存两份，{{partyB}}留存一份，均加盖骑缝章。',
      '未经验收即投入使用的，视为{{partyA}}单方接受，但不免除{{partyB}}的质量责任。',
    ],
  },
  {
    heading: '六、验收结论与偏差处理',
    bank: [
      '本次验收共检查十项，其中九项判定合格，一项存在偏差，偏差项已在整改后复测通过。',
      '偏差项为重复定位精度实测值略高于约定值，经重新标定与紧固后复测合格。',
      '偏差成因初步判断为基础水平度不足，安装时未按规范做二次灌浆找平。',
      '整改由{{partyB}}实施，费用由其承担，整改过程未影响{{line}}的正常生产计划。',
      '复测在整改完成后的次日进行，连续三次测量结果均在允许偏差范围内。',
      '{{partyA}}保留对隐蔽工程的抽查权利，必要时可要求拆除部分装饰面层核查。',
      '本次验收未发现影响安全、环保与消防的实质性缺陷，相关装置联动测试全部通过。',
      '验收结论为「有条件合格」，条件为一个月内提交完整的竣工资料与备件清单。',
      '竣工资料包括总装图、电气图、参数配置表、维护手册与培训记录，缺一不可。',
      '对于未按期提交资料的情形，{{partyA}}有权暂缓支付验收款，直至资料补齐。',
      '验收结论经双方项目负责人签字确认，异议应在签字后五日内书面提出。',
      '本次验收形成的记录与影像资料已录入设备台账，作为后续点检与维修的基线。',
      '偏差处理过程未产生合同变更，也未影响合同总价与交付节点。',
      '验收中发现的两处改进建议已转交{{partyB}}，作为下一代机型的优化输入。',
    ],
  },
  {
    heading: '七、质保、备件与售后',
    bank: [
      '质保期为验收合格之日起 {{warrantyMonths}} 个月，至 {{warrantyEnd}} 止，覆盖整机与随机软件。',
      '质保期内非人为原因的故障由{{partyB}}免费维修，含人工、差旅与备件费用。',
      '响应时限约定为接报后 {{respHours}} 小时内响应，四十八小时内到场，重大故障另行约定。',
      '{{partyB}}须在{{partyA}}所在地设有备件库或常驻服务人员，确保常用件二十四小时内到位。',
      '质保期后提供有偿维保，年度维保费用不高于合同总价的百分之五，服务内容逐项列明。',
      '停产后备件供应期限不少于 {{spareYears}} 年，关键部件的替代方案须提前告知。',
      '每次维修须填写服务记录，记录故障现象、处理措施与更换件，双方签字确认。',
      '同一部件在质保期内更换两次以上仍不能正常使用的，{{partyA}}可要求整机更换。',
      '因设备原因导致的停机超过约定时长，质保期按停机时长顺延，顺延不设上限。',
      '培训包含操作、日常保养与简单故障排除三部分，培训后进行书面考核，不合格者补训。',
      '{{partyB}}须提供远程诊断支持，允许在{{partyA}}授权下读取设备运行日志。',
      '质保期内的软件升级免费提供，升级前须说明变更内容与回退方案。',
      '服务人员进入厂区须遵守安全、消防与保密规定，违规造成损失由{{partyB}}承担。',
      '质保金的返还与质保期内的服务质量挂钩，存在未闭环问题的可暂缓返还。',
    ],
  },
  {
    heading: '八、资产入账与培训交接',
    bank: [
      '验收合格后由{{dept}}办理固定资产入账，资产编号按厂内规则编制并与采购单号关联。',
      '入账价值包含设备款、运输费、安装调试费与培训费，按实际发生额分摊。',
      '资产卡片须记录型号、序列号、存放位置、责任人与质保到期日，信息与设备台账保持一致。',
      '培训在验收后一周内完成，对象为操作人员、班组长与维修人员，{{qty}} 台设备对应岗位全覆盖。',
      '培训内容包括开机自检、日常保养、参数调整边界与常见报警处置，共四个模块。',
      '培训后进行书面与实操两项考核，考核不合格者安排补训，补训记录随培训档案保存。',
      '交接资料包含操作手册、维护手册、电气图、参数备份与备件清单，一式两份。',
      '参数备份由{{partyA}}与{{partyB}}各存一份，执行恢复出厂设置前须经双方确认。',
      '设备责任人由{{line}}班组长担任，负责日常点检与异常上报，点检表按班次填写。',
      '点检项目包括气压、油位、滤芯、导轨润滑与安全装置，点检结果每周汇总一次。',
      '备件由{{partyA}}仓库统一管理，常用件设置安全库存，低于下限自动触发补货申请。',
      '设备投用后前三个月为强化观察期，每周记录一次运行数据，异常情况当日上报。',
      '观察期内发生的故障按质保条款处理，{{partyB}}须在两个工作日内提交原因分析。',
      '资产入账与培训交接完成后，本次采购项目在系统中关闭，资料移交档案室保存五年。',
    ],
  },
  {
    heading: '九、验收资料与档案归档',
    bank: [
      '本次采购形成的资料分为商务、技术、验收与财务四类，分别由对应部门归档并在系统内登记。',
      '商务类资料包括采购申请、比价记录、评审报告、合同与补充协议，保存期限不少于十年。',
      '技术类资料包括技术规格书、技术偏离表、总装图、电气图与参数配置表，随设备全生命周期保存。',
      '验收类资料包括到货签收单、开箱记录、验收单、整改单与复测记录，保存期限与质保期一致。',
      '财务类资料包括发票、付款凭证、资产入账凭证与折旧记录，按会计档案管理办法执行。',
      '纸质资料与电子资料须保持一致，电子件采用只读格式保存，命名规则为「单号加资料类型加版次」。',
      '资料移交时填写移交清单，双方签字确认，清单本身也作为档案的一部分保存。',
      '{{dept}}为本项目的资料归口部门，负责汇总、编号与借阅登记。',
      '借阅须登记借阅人、用途与归还日期，涉及价格的资料仅限内部审批范围内借阅。',
      '本次归档发现两处资料缺失，已在整改期内补齐，未影响付款与资产入账进度。',
      '归档完成后由档案管理员做一次完整性核对，核对结果在项目关闭会上通报。',
      '对于后续审计可能关注的环节，建议单独建立「变更与偏差」子目录，便于快速定位。',
      '本次采购未发生合同变更，因此档案中不含补充协议，相关情况已在验收结论中说明。',
      '档案编号规则将纳入下一版采购管理办法，统一由信息系统自动生成，减少手工编号差错。',
    ],
  },
];

const PROCUREMENT_DEVIATIONS = [
  '到货外包装一处轻微磕碰，开箱后设备本体无损伤，已拍照留证并记入签收单。',
  '随机备件箱缺少两只专用扳手，{{partyB}}承诺七个工作日内补发，费用由其承担。',
  '重复定位精度实测值略高于约定值，经重新标定与基础找平后复测合格。',
  '电气图纸为通用版本，未标注本项目实际线号，要求{{partyB}}在竣工资料中补充。',
  '操作手册为英文版，要求补充中文版并同步提供电子文档。',
  '设备铭牌上的生产日期与装箱单不一致，已由{{maker}}出具说明函澄清。',
  '试运行第三天出现一次非计划停机，原因为气源压力波动，已加装稳压装置。',
  '安全光栅的安装高度与人体工学要求存在偏差，已调整支架并复测有效。',
  '能耗实测值高于报价承诺约百分之四，{{partyB}}同意在质保期内免费优化。',
  '培训课时较合同约定少两个课时，已安排在下一批次补足。',
];

const PROCUREMENT_CONCLUSION = [
  '本次采购从立项到验收共历时约两个月，各节点基本按计划推进，未发生合同变更。',
  '设备已投入{{line}}使用，连续运行稳定，节拍与直通率均达到合同约定指标。',
  '验收结论为有条件合格，剩余条件为竣工资料补充与随机备件补发，均已明确责任人与时限。',
  '本次采购的实际支出低于预算上限，节约部分按规定退回部门预算池。',
  '建议将本次验收使用的表单与判定标准固化为标准模板，供后续同类采购复用。',
  '偏差处理的经验表明，基础施工阶段的水平度复核应纳入安装前的强制检查项。',
  '质保期内的服务表现将纳入供应商年度评价，评价结果影响后续邀请比价的资格。',
  '设备台账、验收记录与培训记录已完成归档，资产编号已同步至固定资产系统。',
  '后续如需扩容，建议沿用同一型号以减少备件种类与培训成本。',
  '本次采购的付款节点与验收节点对应清晰，未出现提前付款或超付情形。',
];

const PROCUREMENT_METHODS = ['邀请比价', '公开询价', '框架协议内直接下单', '竞争性谈判'];
const PROCUREMENT_WAREHOUSE = ['示例制造厂一号仓', '示例制造厂二号车间收货区', '示例制造厂装配车间', '示例物流公司中转仓'];

function makeProcurementCtx(rng, index, item) {
  const month = rng.int(1, 10);
  const day = rng.int(1, 26);
  const applyDate = makeDate(2026, month, day);
  const poDate = addDays(applyDate, rng.int(5, 18));
  const etaDate = addDays(poDate, rng.int(25, 80));
  const acceptDate = addDays(etaDate, rng.int(2, 8));
  const warrantyMonths = rng.pick([12, 24, 36]);
  const qty = rng.int(1, 12);
  const unitPrice = rng.int(8, 420) * 1000;
  const total = qty * unitPrice;
  const prepayRatio = rng.pick([10, 20, 30]);
  const acceptRatio = 50 - prepayRatio;
  const prepayAmount = Math.round((total * prepayRatio) / 100);
  const arriveAmount = Math.round((total * 40) / 100);
  const acceptAmount = Math.round((total * acceptRatio) / 100);
  const retainAmount = total - prepayAmount - arriveAmount - acceptAmount;
  return {
    poNo: `PO-2026-${String(201 + index).padStart(4, '0')}`,
    applyNo: `PR-2026-${String(301 + index).padStart(4, '0')}`,
    acceptanceNo: `AC-2026-${String(401 + index).padStart(4, '0')}`,
    equipment: item.equipment,
    model: item.model,
    spec: item.spec,
    line: item.line,
    qty,
    unitPrice: fmtNum(unitPrice),
    total: fmtNum(total),
    totalUpper: toRmbUpper(total),
    partyA: '甲方示例公司',
    partyB: '乙方示例公司',
    maker: '示例制造厂',
    logistics: '示例物流公司',
    contactA: rng.pick(['张工', '李经理', '周经理']),
    contactB: rng.pick(['刘工', '王主管', '陈专员']),
    dept: rng.pick(['设备工程部', '生产制造部', '质量保证部', '工艺技术部']),
    method: rng.pick(PROCUREMENT_METHODS),
    warehouse: rng.pick(PROCUREMENT_WAREHOUSE),
    applyDate,
    poDate,
    etaDate,
    contractEta: addDays(etaDate, 2),
    acceptDate,
    warrantyMonths,
    warrantyEnd: addMonths(acceptDate, warrantyMonths),
    budget: fmtNum(Math.round((total * 1.12) / 1000) * 1000),
    prepay: fmtNum(prepayAmount),
    prepayRatio,
    acceptRatio,
    retain: fmtNum(retainAmount),
    onArrive: fmtNum(arriveAmount),
    onAccept: fmtNum(acceptAmount),
    installDays: rng.int(2, 12),
    trialDays: rng.int(3, 15),
    respHours: rng.pick([4, 8, 24]),
    spareYears: rng.pick([5, 8, 10]),
    phone: '000-0000-0000',
  };
}

function buildProcurementDoc(rng, index) {
  const item = PROCUREMENT_ITEMS[index];
  const ctx = makeProcurementCtx(rng, index, item);
  const used = new Set();
  const lines = [];

  lines.push(`# 设备采购与到货验收记录：${item.equipment}（${ctx.poNo}）`, '');
  lines.push('> 说明：本文件为合成演示语料，供应商、编号、型号、金额与日期均为虚构，不指向任何真实企业或个人。', '');
  lines.push(`**采购单号**：${ctx.poNo}　**申请单号**：${ctx.applyNo}　**验收单号**：${ctx.acceptanceNo}`, '');
  lines.push('## 一、采购立项与预算', '');
  lines.push(
    ...mdTable(['项目', '内容'], [
      ['采购单号', ctx.poNo],
      ['申请单号', ctx.applyNo],
      ['申请部门', ctx.dept],
      ['采购方式', ctx.method],
      ['采购标的', ctx.equipment],
      ['参考型号', ctx.model],
      ['采购数量', `${ctx.qty} 台（套）`],
      ['含税单价', `${ctx.unitPrice} 元`],
      ['含税总价', `${ctx.total} 元`],
      ['大写金额', `人民币${ctx.totalUpper}`],
      ['预算上限', `${ctx.budget} 元`],
      ['申请日期', ctx.applyDate],
      ['下单日期', ctx.poDate],
      ['供应商', ctx.partyB],
      ['制造商', ctx.maker],
      ['签约联系人', `${ctx.contactA}（${ctx.dept}）`],
      ['质保期', `${ctx.warrantyMonths} 个月，至 ${ctx.warrantyEnd}`],
    ]),
  );
  lines.push('');

  for (const section of PROCUREMENT_SECTIONS) {
    lines.push(`## ${section.heading}`, '');
    const paragraphs = rng.int(2, 3);
    for (let p = 0; p < paragraphs; p += 1) {
      const text = makeParagraph(used, rng, section.bank, ctx, 4, 5);
      if (text) lines.push(text, '');
    }
    if (section.extra === 'bom') {
      const rows = [];
      const qtyPool = [1, 2, 3, 4, 6, 8];
      const modules = ['主机单元', '控制柜', '伺服驱动组', '气动执行组件', '安全光栅', '视觉传感器', '上料机械手', '下料输送段', '冷却水机组', '除尘装置', '操作终端', '随机工具与备件箱'];
      const picked = rng.shuffle(modules).slice(0, 8);
      for (const [i, name] of picked.entries()) {
        const q = qtyPool[(i + rng.int(0, 2)) % qtyPool.length];
        rows.push([String(i + 1), name, `${ctx.model}-${String(i + 1).padStart(2, '0')}`, String(q), rng.pick(['原厂', '原厂', '指定协作厂']), rng.pick(['整机随附', '单独包装', '框架加固'])]);
      }
      lines.push('### 配置清单与随机附件', '');
      lines.push(...mdTable(['序号', '组件名称', '物料编码', '数量', '来源', '包装方式'], rows));
      lines.push('');
    }
    if (section.extra === 'accept') {
      const precisionMeas = rng.int(8, 23) / 1000;
      const taktStd = rng.int(20, 45);
      const taktMeas = taktStd + rng.int(-2, 3);
      lines.push('### 验收项目与实测记录', '');
      lines.push(
        ...mdTable(
          ['序号', '验收项目', '验收标准', '实测结果', '判定'],
          [
            ['1', '外观与涂装', '无划伤、无变形，色号与封样一致', '外观完好，色号一致', '合格'],
            ['2', '随机文件', '合格证、说明书、电气图齐全', `资料 ${rng.int(4, 9)} 份齐全`, '合格'],
            ['3', '铭牌与型号', `铭牌型号为 ${ctx.model}，与合同一致`, '型号一致，铭牌清晰', '合格'],
            ['4', '通电与空载运行', '连续空载运行 2 小时无报警', `空载 ${rng.int(2, 4)} 小时无异常`, '合格'],
            ['5', '精度与重复定位', '重复定位误差不大于 0.020 毫米', `实测最大偏差 ${precisionMeas.toFixed(3)} 毫米`, precisionMeas <= 0.02 ? '合格' : '偏差待复测'],
            ['6', '节拍与产能', `稳定节拍不高于 ${taktStd} 秒每件`, `实测 ${taktMeas} 秒每件`, taktMeas <= taktStd ? '合格' : '偏差待复测'],
            ['7', '安全联锁', '安全门、光栅、急停联动有效', '联动测试 5 次全部有效', '合格'],
            ['8', '噪声与温升', '噪声不高于 78 分贝，轴承温升不高于 35 开尔文', `噪声 ${rng.int(62, 77)} 分贝`, '合格'],
            ['9', '数据接口', '支持约定协议并上传运行数据', '对接联调通过', '合格'],
            ['10', '试运行', `连续试运行 ${ctx.trialDays} 天，直通率不低于 98%`, `直通率 ${(98 + rng.int(0, 15) / 10).toFixed(1)}%`, '合格'],
          ],
        ),
      );
      lines.push('');
    }
  }

  lines.push('## 十、付款节点与结算', '');
  lines.push(
    ...mdTable(['节点', '触发条件', '比例', '金额（元）', '计划日期', '票据要求'], [
      ['预付款', '合同生效并收到履约保函', `${ctx.prepayRatio}%`, ctx.prepay, addDays(ctx.poDate, 5), '增值税专用发票'],
      ['到货款', '全部设备到货并签收', '40%', ctx.onArrive, ctx.etaDate, '增值税专用发票'],
      ['验收款', '验收合格并签署验收单', `${ctx.acceptRatio}%`, ctx.onAccept, ctx.acceptDate, '验收单与发票'],
      ['质保金', '质保期满且无未决质量问题', '10%', ctx.retain, ctx.warrantyEnd, '结算清单'],
    ]),
  );
  lines.push('');

  lines.push('## 十一、风险提示与验收结论', '');
  const deviations = rng.shuffle(PROCUREMENT_DEVIATIONS).slice(0, 3);
  lines.push('本次到货验收发现的偏差与处理意见如下：', '');
  lines.push(...bullets(deviations.map((d) => render(d, ctx))));
  lines.push('');
  const conclusionParagraphs = rng.int(2, 3);
  for (let p = 0; p < conclusionParagraphs; p += 1) {
    const text = makeParagraph(used, rng, PROCUREMENT_CONCLUSION, ctx, 4, 5);
    if (text) lines.push(text, '');
  }

  lines.push('## 附：到货批次记录', '');
  lines.push(
    ...mdTable(['批次', '到货日期', '承运方', '件数', '包装状态', '签收人'], [
      ['第一批', ctx.etaDate, ctx.logistics, `${rng.int(3, 12)} 件`, '外箱完好，无受潮', ctx.contactB],
      ['第二批', addDays(ctx.etaDate, 3), ctx.logistics, `${rng.int(2, 8)} 件`, '一箱轻微磕碰，已拍照留证', ctx.contactB],
      ['随机备件', addDays(ctx.etaDate, 5), ctx.maker, `${rng.int(1, 4)} 件`, '封条完整', ctx.contactA],
    ]),
  );
  lines.push('');
  lines.push('---', '');
  lines.push(`验收人：${ctx.contactB}　　采购经办：${ctx.contactA}　　联系电话：${ctx.phone}`, '');

  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// 生成、校验、写盘
// ---------------------------------------------------------------------------

const DATASET_SPECS = [
  { dir: 'contract-review', seedOffset: 1000, items: CONTRACT_ITEMS, build: buildContractDoc },
  { dir: 'customer-complaints', seedOffset: 2000, items: COMPLAINT_ITEMS, build: buildComplaintDoc },
  { dir: 'procurement', seedOffset: 3000, items: PROCUREMENT_ITEMS, build: buildProcurementDoc },
];

/** 零 PII 硬校验：命中真实标识符形态则抛错。 */
function assertNoPii(content, label) {
  const forbidden = [
    { name: '手机号', re: /(?<!\d)1[3-9]\d{9}(?!\d)/ },
    { name: '身份证号', re: /(?<!\d)\d{17}[\dXx](?!\d)/ },
    { name: '邮箱', re: /[\w.-]+@[\w-]+\.[A-Za-z]{2,}/ },
    { name: '网址', re: /https?:\/\// },
    { name: '工商全称后缀', re: /有限公司/ },
    { name: '疑似固定电话', re: /(?<!\d)0\d{2,3}-\d{7,8}(?!\d)/ },
  ];
  for (const rule of forbidden) {
    const hit = content.match(rule.re);
    if (hit) throw new Error(`${label} 命中禁止模式（${rule.name}）：${hit[0]}`);
  }
}

function buildAll() {
  const docs = [];
  for (const spec of DATASET_SPECS) {
    if (spec.items.length !== DOCS_PER_DATASET) {
      throw new Error(`${spec.dir} 条目数应为 ${DOCS_PER_DATASET}，实际 ${spec.items.length}`);
    }
    for (let i = 0; i < DOCS_PER_DATASET; i += 1) {
      const item = spec.items[i];
      if (!/^[a-z0-9-]+$/.test(item.slug)) throw new Error(`非法 slug：${item.slug}`);
      const rng = makeRng(BASE_SEED + spec.seedOffset + i * 7919);
      const content = spec.build(rng, i);
      const fileName = `${String(i + 1).padStart(2, '0')}-${item.slug}.md`;
      assertNoPii(content, `${spec.dir}/${fileName}`);
      const charCount = [...content].length;
      if (charCount < MIN_CHARS) {
        throw new Error(`${spec.dir}/${fileName} 字符数不足：${charCount} < ${MIN_CHARS}`);
      }
      docs.push({
        dataset: spec.dir,
        fileName,
        relPath: `${spec.dir}/${fileName}`,
        content: content.endsWith('\n') ? content : `${content}\n`,
      });
    }
  }
  return docs;
}

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function writeCorpus(docs) {
  const expected = new Set(docs.map((d) => d.relPath));
  let written = 0;
  let removed = 0;
  for (const dir of DATASET_DIRS) {
    const absDir = path.join(CORPUS_ROOT, dir);
    fs.mkdirSync(absDir, { recursive: true });
    for (const entry of fs.readdirSync(absDir)) {
      if (!entry.endsWith('.md')) continue;
      if (!expected.has(`${dir}/${entry}`)) {
        fs.unlinkSync(path.join(absDir, entry));
        removed += 1;
        console.log(`[clean] 删除非预期文件：${dir}/${entry}`);
      }
    }
  }
  for (const doc of docs) {
    const abs = path.join(CORPUS_ROOT, doc.relPath);
    fs.writeFileSync(abs, doc.content, 'utf8');
    written += 1;
  }
  const chars = docs.map((d) => [...d.content].length);
  const total = chars.reduce((sum, n) => sum + n, 0);
  const aggregate = sha256(docs.map((d) => `${d.relPath}\n${sha256(d.content)}`).join('\n'));
  console.log(`[write] 写入 ${written} 个文件，清理 ${removed} 个残留文件`);
  console.log(`[write] 字符数：最小 ${Math.min(...chars)}，最大 ${Math.max(...chars)}，合计 ${total}`);
  console.log(`[write] 语料聚合指纹 sha256=${aggregate}`);
}

function checkCorpus(docs) {
  const problems = [];
  const expected = new Set(docs.map((d) => d.relPath));

  for (const doc of docs) {
    const abs = path.join(CORPUS_ROOT, doc.relPath);
    const generated = Buffer.from(doc.content, 'utf8');
    const charCount = [...doc.content].length;
    if (charCount < MIN_CHARS) {
      problems.push(`${doc.relPath}: 字符数 ${charCount} < ${MIN_CHARS}`);
    }
    if (!fs.existsSync(abs)) {
      problems.push(`${doc.relPath}: 文件缺失`);
      continue;
    }
    const disk = fs.readFileSync(abs);
    if (!disk.equals(generated)) {
      problems.push(
        `${doc.relPath}: 字节不一致（磁盘 ${disk.length} B，生成 ${generated.length} B，` +
          `磁盘 sha256=${crypto.createHash('sha256').update(disk).digest('hex').slice(0, 16)}，` +
          `生成 sha256=${sha256(doc.content).slice(0, 16)}）`,
      );
    }
  }

  for (const dir of DATASET_DIRS) {
    const absDir = path.join(CORPUS_ROOT, dir);
    if (!fs.existsSync(absDir)) {
      problems.push(`${dir}: 目录缺失`);
      continue;
    }
    for (const entry of fs.readdirSync(absDir)) {
      if (entry.endsWith('.md') && !expected.has(`${dir}/${entry}`)) {
        problems.push(`${dir}/${entry}: 非预期文件`);
      }
    }
  }

  if (problems.length > 0) {
    console.error(`[check] 失败，共 ${problems.length} 处问题：`);
    for (const problem of problems) console.error(`  - ${problem}`);
    return 1;
  }

  for (const dir of DATASET_DIRS) {
    const group = docs.filter((d) => d.dataset === dir);
    const chars = group.map((d) => [...d.content].length);
    const aggregate = sha256(group.map((d) => `${d.relPath}\n${sha256(d.content)}`).join('\n'));
    console.log(
      `[check] ${dir}: ${group.length} 个文件，字符数 ${Math.min(...chars)}–${Math.max(...chars)}，` +
        `sha256=${aggregate.slice(0, 16)}`,
    );
  }
  const allChars = docs.map((d) => [...d.content].length);
  const allAggregate = sha256(docs.map((d) => `${d.relPath}\n${sha256(d.content)}`).join('\n'));
  console.log(
    `[check] 合计 ${docs.length} 个文件，总字符 ${allChars.reduce((s, n) => s + n, 0)}，` +
      `最小 ${Math.min(...allChars)}，语料聚合指纹 sha256=${allAggregate}`,
  );
  console.log('[check] 磁盘语料与生成结果逐字节一致，字符数全部达标');
  return 0;
}

function main(argv) {
  const unknown = argv.filter((arg) => arg !== '--check');
  if (unknown.length > 0) {
    console.error(`未知参数：${unknown.join(' ')}`);
    console.error('用法：node scripts/seed/generate.mjs [--check]');
    return 2;
  }
  const docs = buildAll();
  if (argv.includes('--check')) return checkCorpus(docs);
  writeCorpus(docs);
  return 0;
}

process.exitCode = main(process.argv.slice(2));