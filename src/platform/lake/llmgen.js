/* 工小数 · LLM 造数
 *
 * 确定性伪随机造得出规模，造不出业务语义——
 * 「一家表面正常但担保圈里有雷的制造企业」这种边缘案例只能靠语言模型生成。
 *
 * 但模型输出不可信：这里 schema 驱动生成，逐行校验后才入库。
 * 校验不通过的行直接丢弃并计数，不做静默修补——数据质量问题必须看得见。
 */
import { chat, extractJSON, isLLMReady } from '../../core/llm.js';

/* ---------- 表结构声明：既用于拼提示词，也用于校验 ---------- */
export const LAKE_SCHEMAS = {
  lake_customers: {
    label: '客户主数据',
    pk: 'id',
    fields: {
      id: { type: 'string', pattern: /^C\d{3,}$/, desc: '客户号，形如 C101' },
      name: { type: 'string', max: 60, desc: '企业全称，须像真实工商名称' },
      type: { type: 'enum', values: ['企业', '小微', '个人'] },
      industry: { type: 'string', max: 20, desc: '国民经济行业门类' },
      rating: { type: 'enum', values: ['AAA', 'AA+', 'AA', 'AA-', 'A+', 'A', 'A-', 'BBB+', 'BBB', 'BB+', 'BB', 'B', '—'] },
      org: { type: 'enum', values: ['城东支行', '高新支行', '未开户'] },
      credit: { type: 'number', min: 0, max: 200000, desc: '授信总额（万元）' },
      used: { type: 'number', min: 0, max: 200000, desc: '用信余额，不得超过授信' },
      guarantee: { type: 'number', min: 0, max: 100000, desc: '对外担保（万元）' },
      reg_year: { type: 'number', min: 1990, max: 2026 },
      tags: { type: 'array', max: 4, desc: '标签，如 授信客户 / 担保圈A / 战略客户' },
    },
  },
  lake_signals: {
    label: '信号事实表',
    pk: 'id',
    fields: {
      id: { type: 'string', pattern: /^SIG-[\w-]+$/, desc: '信号号，形如 SIG-1001' },
      source: { type: 'enum', values: ['news', 'gov', 'collateral', 'loan', 'txn', 'bond', 'credit', 'payroll'] },
      scene_code: { type: 'string', pattern: /^(MK|RK)-\d{2}$/, desc: '命中场景编码' },
      customer_id: { type: 'string', pattern: /^[CP]\d{3,}$/, desc: '必须是已存在的客户号（C 开头对公 / P 开头个人）' },
      level: { type: 'enum', values: ['红', '橙', '黄', '绿'] },
      title: { type: 'string', max: 80, desc: '一句话事实，须含可核验的具体数字' },
      detail: { type: 'string', max: 200, desc: '补充细节，含金额、时间、主体' },
    },
  },
};

/* ---------- 校验：一行一行查，不合规就丢 ---------- */
function validateRow(row, schema, ctx) {
  const errs = [];
  for (const [key, spec] of Object.entries(schema.fields)) {
    const v = row[key];
    if (v === undefined || v === null || v === '') {
      errs.push(`${key} 缺失`);
      continue;
    }
    if (spec.type === 'number') {
      const n = Number(v);
      if (!Number.isFinite(n)) errs.push(`${key} 非数字`);
      else if (n < spec.min || n > spec.max) errs.push(`${key}=${n} 越界 [${spec.min}, ${spec.max}]`);
      else row[key] = n;
    } else if (spec.type === 'enum') {
      if (!spec.values.includes(v)) errs.push(`${key}="${v}" 不在枚举内`);
    } else if (spec.type === 'array') {
      if (!Array.isArray(v)) errs.push(`${key} 非数组`);
      else if (v.length > spec.max) row[key] = v.slice(0, spec.max);
    } else {
      if (typeof v !== 'string') errs.push(`${key} 非字符串`);
      else if (spec.pattern && !spec.pattern.test(v)) errs.push(`${key}="${v}" 不符格式`);
      else if (spec.max && v.length > spec.max) errs.push(`${key} 超长`);
    }
  }
  // 跨字段约束：业务规则也要查，光看类型不够
  if (schema === LAKE_SCHEMAS.lake_customers && Number(row.used) > Number(row.credit)) {
    errs.push(`用信 ${row.used} 超过授信 ${row.credit}`);
  }
  if (ctx?.knownCustomers && row.customer_id && !ctx.knownCustomers.has(row.customer_id)) {
    errs.push(`customer_id=${row.customer_id} 不存在于客户表`);
  }
  if (ctx?.usedPks?.has(row[schema.pk])) errs.push(`主键 ${row[schema.pk]} 重复`);
  return errs;
}

function schemaPrompt(schema) {
  const lines = Object.entries(schema.fields).map(([k, s]) => {
    const t = s.type === 'enum' ? `枚举：${s.values.join(' / ')}`
      : s.type === 'number' ? `数字 ${s.min}~${s.max}`
        : s.type === 'array' ? `数组，最多 ${s.max} 项`
          : '字符串';
    return `  ${k}  ${t}${s.desc ? `　${s.desc}` : ''}`;
  });
  return lines.join('\n');
}

/**
 * 生成一批行。
 * @param table   LAKE_SCHEMAS 的键
 * @param count   目标行数
 * @param intent  自然语言描述，如「30% 制造业，其中 5 家近三月回款下滑」
 * @param ctx     { knownCustomers:Set, usedPks:Set, startIndex }
 */
export async function generateRows(table, count, intent, ctx = {}) {
  if (!isLLMReady()) throw new Error('未配置模型端点（设置 → 数据源 → 模型接入）');
  const schema = LAKE_SCHEMAS[table];
  if (!schema) throw new Error(`未知表 ${table}`);

  const system = [
    '你是银行数据湖的测试数据生成器。只输出 JSON，不要解释文字。',
    `目标表：${table}（${schema.label}）`,
    '字段定义：',
    schemaPrompt(schema),
    '',
    '硬性要求：',
    `1. 返回 {"rows": [...]}，rows 长度恰好 ${count}`,
    '2. 每行必须包含上述全部字段，类型与取值范围严格遵守',
    '3. 企业名称、行业、金额要相互自洽——不能出现「个体工商户」授信 5 亿这种组合',
    '4. 用信余额不得超过授信总额',
    ctx.knownCustomers ? `5. customer_id 只能取自：${[...ctx.knownCustomers].slice(0, 40).join(', ')}` : '',
    ctx.startIndex ? `6. id 从第 ${ctx.startIndex} 号开始顺序编号，不得与已有主键冲突` : '',
  ].filter(Boolean).join('\n');

  const user = intent?.trim()
    ? `请按以下分布生成：${intent.trim()}`
    : '请生成一批分布合理的数据。';

  const r = await chat({ system, user, json: true });
  const parsed = extractJSON(r.text);
  const raw = Array.isArray(parsed.rows) ? parsed.rows : (Array.isArray(parsed) ? parsed : []);
  if (!raw.length) throw new Error('模型未返回 rows 数组');

  const usedPks = new Set(ctx.usedPks || []);
  const ok = [];
  const rejected = [];
  raw.forEach((row) => {
    const errs = validateRow(row, schema, { ...ctx, usedPks });
    if (errs.length) rejected.push({ row, errs });
    else { ok.push(row); usedPks.add(row[schema.pk]); }
  });

  return {
    rows: ok,
    rejected,
    usage: r.usage,
    model: r.model,
    ms: r.ms,
    summary: `模型返回 ${raw.length} 行，通过校验 ${ok.length} 行，丢弃 ${rejected.length} 行`,
  };
}
