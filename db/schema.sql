-- ============================================================
-- 工小策 · 数据库结构
--
-- 由 docker-compose 挂进 Postgres 容器的 initdb 目录，数据卷为空时自动执行一次；
-- 手工重放也行（全部 if not exists / or replace，可重复执行）。
--
-- 分两层，对应真实银行里的职责边界：
--
--   lake_*  数据湖侧：客户主数据、关系图谱、信号事实表。
--           这些数据平台**不拥有**，只读。真实环境里由数仓 / Hudi 落表，
--           这里由工小数的「造数与库表」批量写入来模拟。
--
--   app_*   平台侧：工单、推送台账、Trace、审计、收件箱、Skill、场景、评测。
--           这些是平台自己产生的，读写。
--
-- 没有 RLS 与 anon 角色：库只监听本机、只被 API 服务用属主角色连，浏览器够不着。
-- 真实部署要按连库的身份重做授权，并把 lake_* 对平台侧收成只读。
-- ============================================================

-- ---------- 数据湖侧 ----------

create table if not exists lake_customers (
  id           text primary key,
  name         text not null,
  type         text not null default '企业',
  industry     text,
  rating       text,
  org          text,
  manager      text,
  credit       numeric default 0,          -- 授信总额（万元）
  used         numeric default 0,          -- 用信余额（万元）
  guarantee    numeric default 0,          -- 对外担保（万元）
  aum          numeric,
  phone        text,
  acct         text,
  reg_year     int,
  tags         text[] default '{}',
  updated_at   timestamptz default now()
);
create index if not exists idx_lake_customers_org on lake_customers (org);
create index if not exists idx_lake_customers_tags on lake_customers using gin (tags);

create table if not exists lake_relations (
  id       bigserial primary key,
  a        text not null references lake_customers(id) on delete cascade,
  b        text not null references lake_customers(id) on delete cascade,
  type     text not null,                  -- guarantee / equity / supply / txn / person
  label    text,
  mutual   boolean default false,
  amount   numeric
);
create index if not exists idx_lake_relations_a on lake_relations (a);
create index if not exists idx_lake_relations_b on lake_relations (b);
create index if not exists idx_lake_relations_type on lake_relations (type);

-- 信号事实表：平台「感知」这一步真正 SELECT 的地方
create table if not exists lake_signals (
  id           text primary key,
  source       text not null,              -- news / gov / collateral / loan / txn / bond / credit / payroll
  scene_code   text not null,              -- 命中的场景，如 RK-01
  customer_id  text references lake_customers(id) on delete cascade,
  level        text not null default '绿', -- 红 / 橙 / 黄 / 绿
  title        text not null,
  detail       text,
  occurred_at  timestamptz not null default now(),
  consumed     boolean default false,      -- 是否已被推送消费
  consumed_at  timestamptz,
  payload      jsonb default '{}'::jsonb
);
create index if not exists idx_lake_signals_pick
  on lake_signals (scene_code, consumed, occurred_at desc);
create index if not exists idx_lake_signals_customer on lake_signals (customer_id);

-- ---------- 平台侧 ----------

create table if not exists app_scenes (
  code         text primary key,
  name         text not null,
  engine       text not null,              -- mk / rk
  stage        text,
  signal       text,
  action       text,
  impl         boolean default false,
  squad        text[] default '{}',
  sla          int,
  cron         text,
  channel      text,
  silent       boolean default false,
  brake        boolean default false,
  intervention jsonb,
  -- 事件型线索规则：入湖即判，命中就出线索。状态型信号走模型打分，不用这个
  lead_rule    jsonb,
  extra        jsonb default '{}'::jsonb,
  updated_at   timestamptz default now()
);

create table if not exists app_skills (
  id         text primary key,             -- rk01 / mk07 …
  scene      text not null,
  active     text not null,
  versions   jsonb not null default '[]'::jsonb,
  updated_at timestamptz default now()
);

create table if not exists app_orders (
  id           text primary key,
  scene        text not null,
  engine       text not null,
  customer_id  text,
  title        text,
  level        text,
  status       text not null default 'NEW',
  assignee     text,
  created_at   timestamptz not null default now(),
  sla_due      timestamptz,
  ai_summary   text,
  analysis     jsonb,
  advice       jsonb,
  run_id       text,
  human_review boolean default false,
  adopted      boolean default false,
  feedback     text,
  result       text,
  escalated    int default 0,
  value        numeric,
  prob         numeric,
  timeline     jsonb default '[]'::jsonb,
  signal_id    text,
  -- 信号原始等级。研判可以上调等级（不能下调），两个都留着界面才说得清
  signal_level text,
  -- 并单：这张工单覆盖的其余信号（跨场景或同场景堆积的）。
  -- signal_id 仍是主信号，保持不变；这里存被并进来的那些
  merged_signals jsonb default '[]'::jsonb,
  updated_at   timestamptz default now()
);
create index if not exists idx_app_orders_assignee on app_orders (assignee, status);
create index if not exists idx_app_orders_engine on app_orders (engine, created_at desc);
create index if not exists idx_app_orders_customer on app_orders (customer_id);

create table if not exists app_runs (
  id            text primary key,
  scene         text not null,
  engine        text not null,
  ts            timestamptz not null default now(),
  skill_version text,
  source        text,
  status        text,
  dur_ms        int,
  counts        jsonb default '{}'::jsonb,
  degraded      boolean default false,
  guardrails    int default 0,
  scenario      text,
  spans         jsonb,
  historical    boolean default false
);
create index if not exists idx_app_runs_ts on app_runs (ts desc);
create index if not exists idx_app_runs_scene on app_runs (scene, ts desc);

create table if not exists app_inbox (
  id        text primary key,
  "to"      text not null,
  channel   text not null default 'todo',  -- todo / mail / imsg / workorder
  title     text,
  body      text,
  order_id  text,
  ts        timestamptz not null default now(),
  receipt   text default 'sent'            -- sent / delivered / read / clicked
);
create index if not exists idx_app_inbox_to on app_inbox ("to", ts desc);

create table if not exists app_audit (
  id      bigserial primary key,
  ts      timestamptz not null default now(),
  who     text,
  action  text,
  detail  text
);
create index if not exists idx_app_audit_ts on app_audit (ts desc);

create table if not exists app_guardrail_hits (
  id      bigserial primary key,
  ts      timestamptz not null default now(),
  rule    text not null,
  scene   text,
  detail  text,
  action  text,
  run_id  text
);
create index if not exists idx_app_guardrail_ts on app_guardrail_hits (ts desc);
create index if not exists idx_app_guardrail_rule on app_guardrail_hits (rule);

create table if not exists app_evals (
  id      text primary key,
  skill   text not null,
  name    text,
  input   text,
  expect  text,
  "from"  text
);
create index if not exists idx_app_evals_skill on app_evals (skill);

-- ---------- 便捷视图：给数据湖控制台看行数 ----------
create or replace view v_table_counts as
  select 'lake_customers'     as table_name, count(*) as rows from lake_customers
  union all select 'lake_relations',     count(*) from lake_relations
  union all select 'lake_signals',       count(*) from lake_signals
  union all select 'app_scenes',         count(*) from app_scenes
  union all select 'app_skills',         count(*) from app_skills
  union all select 'app_orders',         count(*) from app_orders
  union all select 'app_runs',           count(*) from app_runs
  union all select 'app_inbox',          count(*) from app_inbox
  union all select 'app_audit',          count(*) from app_audit
  union all select 'app_guardrail_hits', count(*) from app_guardrail_hits
  union all select 'app_evals',          count(*) from app_evals;

-- ---------- 知识库：制度条款 ----------
-- 制度条款不是数据湖的 raw data，是行内制度文本，供 policy_lookup 取用。
create table if not exists kb_policies (
  id     text primary key,
  title  text not null,
  body   text not null,
  scope  text,          -- 适用范围，便于按场景检索
  ord    int default 0
);
