-- ============================================================
-- 工小策 · 增量脚本 v2：原始事实层 + 特征层 + 模型线索层
--
-- 在 Supabase → SQL Editor 里整段粘贴执行（可重复执行）。
-- 不影响已有的 lake_customers / lake_relations / app_* 表。
--
-- 补上的是原来缺的那两层：
--
--   lake_txn_daily / lake_repayment / lake_collateral / lake_filings / lake_news
--        ↓  特征工程（跨表 join、时间窗聚合、同比环比、结构占比）
--   lake_features   特征宽表（含 federated 来源标记，联邦特征只存分箱）
--        ↓  模型打分（评分卡 / 异常检测 / 图传导）
--   lake_signals    线索候选（新增 score / reason_codes / model 等列）
--        ↓  筛选员 → 六智能体 → 工单
-- ============================================================

-- ---------- 原始事实层：数据湖给的是这些，没有哪张表直接说"这是条线索" ----------

-- 账户逐日汇总
create table if not exists lake_txn_daily (
  customer_id text not null references lake_customers(id) on delete cascade,
  dt          date not null,
  inflow      numeric default 0,        -- 当日入账（万元）
  outflow     numeric default 0,        -- 当日出账
  balance_eod numeric default 0,        -- 日终余额
  is_loan_in  boolean default false,    -- 当日是否有放款到账（用于排除"假上台阶"）
  primary key (customer_id, dt)
);
create index if not exists idx_txn_cust_dt on lake_txn_daily (customer_id, dt desc);

-- 还款记录（还款来源是判断劣变的关键字段）
create table if not exists lake_repayment (
  id           bigserial primary key,
  customer_id  text not null references lake_customers(id) on delete cascade,
  due_date     date not null,
  due_amt      numeric default 0,
  paid_amt     numeric default 0,
  paid_date    date,
  overdue_days int default 0,
  source       text                     -- 经营回款 / 股东借款 / 变卖资产 / 其他
);
create index if not exists idx_repay_cust on lake_repayment (customer_id, due_date desc);

-- 押品估值历史
create table if not exists lake_collateral (
  id             bigserial primary key,
  customer_id    text not null references lake_customers(id) on delete cascade,
  collateral_id  text,
  name           text,
  valuation_date date not null,
  value          numeric,               -- 评估价（万元）
  ltv            numeric,               -- 抵押率
  status         text                   -- 正常 / 查封 / 顺位变化
);
create index if not exists idx_coll_cust on lake_collateral (customer_id, valuation_date desc);

-- 工商 / 司法 / 行政处罚条目
create table if not exists lake_filings (
  id          bigserial primary key,
  customer_id text not null references lake_customers(id) on delete cascade,
  filing_date date not null,
  type        text,                     -- 司法 / 行政处罚 / 工商变更 / 失信 / 股权冻结
  title       text,
  amount      numeric,
  severity    int default 1             -- 1~5
);
create index if not exists idx_filing_cust on lake_filings (customer_id, filing_date desc);

-- 舆情原文
create table if not exists lake_news (
  id           bigserial primary key,
  customer_id  text references lake_customers(id) on delete cascade,
  published_at timestamptz not null,
  source       text,
  title        text,
  sentiment    numeric,                 -- -1 ~ 1
  relevance    numeric                  -- 0 ~ 1
);
create index if not exists idx_news_cust on lake_news (customer_id, published_at desc);

-- ---------- 特征层 ----------
create table if not exists lake_features (
  customer_id text not null references lake_customers(id) on delete cascade,
  as_of       date not null,
  features    jsonb not null default '{}'::jsonb,   -- { 特征名: 数值 }
  sources     jsonb not null default '{}'::jsonb,   -- { 特征名: internal | federated }
  label_bad   boolean,                              -- 表现期标签：未来 90 天是否 M2+ 逾期
  primary key (customer_id, as_of)
);
create index if not exists idx_feat_asof on lake_features (as_of desc);

-- ---------- 线索层：给 lake_signals 补模型产出的列 ----------
alter table lake_signals add column if not exists score        numeric;
alter table lake_signals add column if not exists reason_codes text[];
alter table lake_signals add column if not exists model        text;
alter table lake_signals add column if not exists model_version text;
alter table lake_signals add column if not exists features     jsonb default '{}'::jsonb;

create index if not exists idx_signals_score on lake_signals (scene_code, score desc);

-- ---------- 模型登记表（版本、指标、权重配置） ----------
create table if not exists lake_models (
  id          text primary key,          -- rk07_decay_scorecard 等
  name        text not null,
  kind        text not null,             -- scorecard / anomaly / graph
  version     text not null,
  scene_codes text[] default '{}',
  config      jsonb default '{}'::jsonb, -- 分箱、WOE、权重、阈值
  metrics     jsonb default '{}'::jsonb, -- { ks, auc, samples, bad_rate }
  trained_at  timestamptz default now(),
  status      text default 'active'
);

-- ---------- 权限 ----------
do $$
declare t text;
begin
  foreach t in array array[
    'lake_txn_daily','lake_repayment','lake_collateral','lake_filings',
    'lake_news','lake_features','lake_models'
  ] loop
    execute format('grant select, insert, update, delete on public.%I to anon, authenticated', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists demo_all on public.%I', t);
    execute format(
      'create policy demo_all on public.%I for all to anon, authenticated using (true) with check (true)', t);
  end loop;
end $$;

grant usage, select on all sequences in schema public to anon, authenticated;

-- ---------- 行数视图：把新表也纳进去 ----------
create or replace view v_table_counts as
  select 'lake_customers'  as table_name, count(*) as rows from lake_customers
  union all select 'lake_relations',   count(*) from lake_relations
  union all select 'lake_txn_daily',   count(*) from lake_txn_daily
  union all select 'lake_repayment',   count(*) from lake_repayment
  union all select 'lake_collateral',  count(*) from lake_collateral
  union all select 'lake_filings',     count(*) from lake_filings
  union all select 'lake_news',        count(*) from lake_news
  union all select 'lake_features',    count(*) from lake_features
  union all select 'lake_models',      count(*) from lake_models
  union all select 'lake_signals',     count(*) from lake_signals
  union all select 'app_scenes',       count(*) from app_scenes
  union all select 'app_skills',       count(*) from app_skills
  union all select 'app_orders',       count(*) from app_orders
  union all select 'app_runs',         count(*) from app_runs
  union all select 'app_inbox',        count(*) from app_inbox
  union all select 'app_audit',        count(*) from app_audit
  union all select 'app_guardrail_hits', count(*) from app_guardrail_hits
  union all select 'app_evals',        count(*) from app_evals;

grant select on public.v_table_counts to anon, authenticated;
