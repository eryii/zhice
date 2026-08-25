-- ============================================================
-- 工小策 · 数据库结构
-- 在 Supabase → SQL Editor 里整段粘贴执行即可（可重复执行）。
--
-- 分两层，对应真实银行里的职责边界：
--
--   lake_*  数据湖侧：客户主数据、关系图谱、信号事实表。
--           这些数据平台**不拥有**，只读。真实环境里由数仓 / Hudi 落表，
--           这里由「设置 → 数据湖」的造数控制台批量写入来模拟。
--
--   app_*   平台侧：工单、推送台账、Trace、审计、收件箱、Skill、场景、评测。
--           这些是平台自己产生的，读写。
--
-- ⚠️ 安全说明：下面的 RLS 策略对 anon 角色完全开放，因为这是一个
--    无后端、无登录的演示程序，anon key 会随前端分发。
--    真实部署必须换成基于 auth.uid() / JWT 的策略，并把 lake_* 收为只读。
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

-- ---------- 权限：GRANT 与 RLS 是两层，必须都给 ----------
-- GRANT 决定「这个角色能不能碰这张表」，RLS 决定「能碰哪些行」。
-- 只写 policy 不写 grant，请求会被挡在 42501 permission denied。
-- 真实部署请替换为基于 auth 的策略，并把 lake_* 收成 select only。

grant usage on schema public to anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array[
    'lake_customers','lake_relations','lake_signals',
    'app_scenes','app_skills','app_orders','app_runs',
    'app_inbox','app_audit','app_guardrail_hits','app_evals'
  ] loop
    -- 表级授权
    execute format('grant select, insert, update, delete on public.%I to anon, authenticated', t);
    -- 行级策略
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists demo_all on public.%I', t);
    execute format(
      'create policy demo_all on public.%I for all to anon, authenticated using (true) with check (true)', t);
  end loop;
end $$;

-- bigserial 主键（lake_relations / app_audit / app_guardrail_hits）插入时要用序列
grant usage, select on all sequences in schema public to anon, authenticated;

-- 以后再建的表自动带上同样的授权，省得漏
alter default privileges in schema public
  grant select, insert, update, delete on tables to anon, authenticated;
alter default privileges in schema public
  grant usage, select on sequences to anon, authenticated;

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

grant select on v_table_counts to anon, authenticated;
