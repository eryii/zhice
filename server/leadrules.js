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
import { queryEvents } from './datasvc.js';
import { writeRows } from './db/write.js';
import { RULE_SOURCES, OP_LABEL, LEVEL_SCORE, validateRule } from '../src/core/lake/leadRules.js';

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

  /* 判定与写线索在这一层（工小策），取数走用数平台的只读接口——
     不再直连 lake_news 这类 raw 表。「只有用数平台读 raw 表」因此重新成立。 */
  const hits = await queryEvents(rule);
  if (!hits.length) return 0;

  const level = rule.level;
  const score = Number.isFinite(Number(rule.score)) ? Number(rule.score) : LEVEL_SCORE[level];
  const src = RULE_SOURCES[rule.table];

  /* 同一客户在本场景已有未消费线索时不再产出——池子只涨不消是既有的毛病。
     这一步以前写在 SQL 的 not exists 里，但那个子查询看的是语句开始时的快照，
     同客户多行会一起通过；取数改成两步之后，反而可以先查一次已占用的客户。 */
  const busy = new Set((await query(
    'select customer_id from lake_signals where scene_code = $1 and consumed = false',
    [sceneCode],
  )).map((r) => r.customer_id));

  const rows = hits
    .filter((h) => !busy.has(h.customer_id))
    .map((h) => ({
      id: `EVT-${sceneCode}-${h.row_id}`,
      source: 'event',
      scene_code: sceneCode,
      customer_id: h.customer_id,
      level,
      score,
      // 舆情与工商司法的标题本来就带公司名，押品那种不带的才补前缀
      title: String(h.title || '').includes(h.customer_name)
        ? h.title : `${h.customer_name}：${h.title}`,
      detail: rule.where
        .map((c) => `${src.fields[c.field].label} ${OP_LABEL[c.op]} ${c.value}`
          + `（实际 ${h[c.field] ?? '—'}）`)
        .join('；'),
      occurred_at: h.occurred_at,
      consumed: false,
      payload: { rule_table: rule.table, source_row: h.row_id },
    }));
  if (!rows.length) return 0;

  // 同一天重跑不会灌两遍：id 由场景 + 源行主键拼出
  await writeRows('lake_signals', rows, 'upsert');
  return rows.length;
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
