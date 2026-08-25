-- 工小策 · 补授权（表已建好、但报 42501 permission denied 时跑这一段）
-- 也可以直接重跑完整的 schema.sql，它是幂等的。

grant usage on schema public to anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array[
    'lake_customers','lake_relations','lake_signals',
    'app_scenes','app_skills','app_orders','app_runs',
    'app_inbox','app_audit','app_guardrail_hits','app_evals'
  ] loop
    execute format('grant select, insert, update, delete on public.%I to anon, authenticated', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists demo_all on public.%I', t);
    execute format(
      'create policy demo_all on public.%I for all to anon, authenticated using (true) with check (true)', t);
  end loop;
end $$;

grant usage, select on all sequences in schema public to anon, authenticated;
grant select on public.v_table_counts to anon, authenticated;

alter default privileges in schema public
  grant select, insert, update, delete on tables to anon, authenticated;
alter default privileges in schema public
  grant usage, select on sequences to anon, authenticated;
