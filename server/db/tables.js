/* 工小策 · 可经 API 读写的表清单
 *
 * 浏览器不再直连数据库，读写一律打 /api/db/*，由服务端代为执行 SQL。
 * 于是表名变成了请求参数——必须白名单，否则 `select * from ${table}` 就是
 * 一段拼进 SQL 的用户输入。这份清单同时记住主键：upsert 的冲突列由它决定，
 * 调用方既不需要、也不允许自己指定。
 *
 * pk 为 null 表示这张表是 bigserial 主键、没有业务唯一键，只能 insert 不能 upsert。
 */
export const TABLES = {
  /* ---------- 工小数：数据湖 ---------- */
  /* 知识库：制度条款，不是湖里的 raw data，但同样要能在控制台看行数 */
  kb_policies: { pk: ['id'] },

  lake_customers: { pk: ['id'] },
  lake_relations: { pk: null },
  lake_signals: { pk: ['id'] },
  lake_models: { pk: ['id'] },
  lake_txn_daily: { pk: ['customer_id', 'dt'] },
  lake_features: { pk: ['customer_id', 'as_of'] },
  lake_repayment: { pk: null },
  lake_collateral: { pk: null },
  lake_filings: { pk: null },
  lake_news: { pk: null },

  /* ---------- 工小策：平台侧 ---------- */
  app_orders: { pk: ['id'] },
  app_runs: { pk: ['id'] },
  app_inbox: { pk: ['id'] },
  app_scenes: { pk: ['code'] },
  app_skills: { pk: ['id'] },
  app_evals: { pk: ['id'] },
  app_audit: { pk: null },
  app_guardrail_hits: { pk: null },
};

/** 排序列同样进不了参数占位符，一并白名单 */
export const ORDER_COLS = new Set([
  'id', 'created_at', 'updated_at', 'ts', 'occurred_at', 'score', 'dt', 'as_of',
  'due_date', 'valuation_date', 'filing_date', 'published_at',
]);

export const isTable = (t) => Object.prototype.hasOwnProperty.call(TABLES, t);
