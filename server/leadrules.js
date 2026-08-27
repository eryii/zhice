/* 工小策 · 事件型线索规则的执行
 *
 * 规则的声明与校验在 src/core/lake/leadRules.js（两边共用）。这里只做一件事：
 * 把一条校验过的规则翻成参数化 SQL 跑出来。
 *
 * ── 安全边界 ──
 * 规则是配置（存在场景上，运营可改），但**不接受配置里来的 SQL**。
 * 表名、字段名一律经白名单，比较符取自固定集合，值走参数占位符。
 * 这跟 server/db/tables.js 是同一条纪律：表名可以是请求参数，标识符不能。
 */
import { query } from './db/pg.js';
import { RULE_SOURCES, OPS, OP_LABEL, LEVEL_SCORE, validateRule } from '../src/core/lake/leadRules.js';

/**
 * 跑一条规则，把命中的行写成线索。
 *
 * 三个约束写在 SQL 里而不是事后过滤：
 *   · 只看窗口内新入湖的行——事件的价值在于「新发生」
 *   · 同一客户在本场景已有未消费线索时不再产出——池子只涨不消是既有的毛病
 *   · id 由场景 + 源行主键拼出，on conflict do nothing——同一天重跑不会灌两遍
 */
export async function runRule(sceneCode, rule) {
  const check = validateRule(rule);
  if (!check.ok) throw new Error(`规则不合法：${check.errors.join('；')}`);

  const src = RULE_SOURCES[rule.table];
  const score = Number.isFinite(Number(rule.score)) ? Number(rule.score) : LEVEL_SCORE[rule.level];
  const params = [sceneCode, String(rule.windowDays), rule.level, score];
  const conds = rule.where.map((c) => {
    params.push(c.value);   // 占位符从 $5 起——前四个是场景、窗口、等级、分值
    // 字段名来自白名单校验过的 key，比较符来自固定映射，值是占位符
    return `x.${c.field} ${OPS[c.op]} $${params.length}`;
  });
  if (rule.requireExposure) conds.push('c.used > 0');

  const detail = detailExpr(rule, src);

  const rows = await query(
    /* distinct on 是必须的：not exists 那个子查询在单条 INSERT 里看到的是语句
       开始时的快照，同一客户命中多行时会一起通过——一户三条负面舆情就出三条
       线索。取每户最新的一条，其余的下一轮（那一条被领走之后）再说。

       标题不再拼客户名：舆情与工商司法的标题本来就带公司名，拼出来是
       「东部恒工程有限公司：东部恒工程有限公司被曝产能闲置」。押品那种
       不带名字的才补前缀。 */
    `insert into lake_signals
       (id, source, scene_code, customer_id, level, title, detail, occurred_at, consumed, score, payload)
     select distinct on (x.customer_id)
       'EVT-' || $1 || '-' || x.id,
       'event',
       $1,
       x.customer_id,
       $3,
       case when position(c.name in x.${src.titleField}) > 0
            then x.${src.titleField}
            else c.name || '：' || x.${src.titleField} end,
       ${detail},
       x.${src.dateField},
       false,
       $4,
       jsonb_build_object('rule_table', '${rule.table}', 'source_row', x.id)
     from ${rule.table} x
     join lake_customers c on c.id = x.customer_id
     where x.${src.dateField} >= now() - ($2 || ' days')::interval
       and ${conds.join(' and ')}
       and not exists (
         select 1 from lake_signals s
          where s.scene_code = $1 and s.customer_id = x.customer_id and s.consumed = false
       )
     order by x.customer_id, x.${src.dateField} desc, x.id desc
     on conflict (id) do nothing
     returning id`,
    params,
  );
  return rows.length;
}

/* detail 里把命中的条件原样写出来——工单上「为什么是它」要有出处，
   事件型没有模型分与 reason code，那这句话就是它的全部依据。 */
function detailExpr(rule, src) {
  const parts = rule.where.map((c) => {
    const f = src.fields[c.field];
    return `'${f.label} ${OP_LABEL[c.op]} ${String(c.value).replace(/'/g, "''")}（实际 ' || coalesce(x.${c.field}::text, '—') || '）'`;
  });
  return parts.join(" || '；' || ");
}

/** 跑所有配了规则的场景。供日更作业与手动触发共用 */
export async function runAllRules(scenes, log) {
  let total = 0;
  for (const sc of scenes) {
    if (!sc.impl || !sc.leadRule) continue;
    try {
      // eslint-disable-next-line no-await-in-loop
      const n = await runRule(sc.code, sc.leadRule);
      total += n;
      if (n) log?.info?.(`[事件规则] ${sc.code} 新增线索 ${n} 条`);
    } catch (e) {
      log?.error?.(`[事件规则] ${sc.code} 执行失败：${e.message}`);
    }
  }
  return total;
}
