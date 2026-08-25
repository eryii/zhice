-- 工小策 · 补 Supabase 的两个内置角色
--
-- supabase/schema.sql 里的 grant 与 RLS policy 都写给 anon / authenticated，
-- 这两个角色 Supabase 自带、原生 Postgres 没有。这里先建出来，schema.sql
-- 才能原样执行——这样同一份建表脚本本地和 Supabase Cloud 通用，不用维护两份。
--
-- 服务端用 gongxiao 这个属主角色连库，属主不受 RLS 约束（服务端是可信的，
-- RLS 是为浏览器直连数据库那条路径准备的）。

create role anon nologin;
create role authenticated nologin;

grant usage on schema public to anon, authenticated;
