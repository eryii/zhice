/* 工小策 · 设置 → 数据湖
 * 连接配置、建表引导、造数、拉取、行数统计、清理。
 */
import { useState, useEffect, useCallback } from 'react';
import {
  Card, Segmented, Input, Button, Space, Tag, Alert, Table, Descriptions,
  Progress, App as AntApp, Row, Col, Select, InputNumber, Typography, Steps,
} from 'antd';
import { useStore, store, restoreLocalLake } from '../../core/store.js';
import {
  readConfig, writeConfig, clearConfig, isConfigured, ping, tableCounts,
} from '../../core/db/client.js';
import {
  DATASOURCE, hydrate, writeLake, seedAppConfig, truncateLake, truncateApp,
  signalBacklog, isRemote, writeFacts, writeFeatures, writeLeads, writeModels,
  truncateFacts, appendLakeRows, fetchCustomerIds,
} from '../../core/db/repo.js';
import { startSync, stopSync, flushNow, markAllShipped } from '../../core/db/sync.js';
import { generateLake, LAKE_PRESETS } from '../../core/lake/generator.js';
import { generateFacts } from '../../core/lake/facts.js';
import LLMGenPanel from './LLMGen.jsx';
import { buildFeatures } from '../../core/lake/features.js';
import { runScoring } from '../../core/lake/pipeline.js';
import { clock } from '../../core/clock.js';
import { ActionIcon } from '../../icons.jsx';

const SCHEMA_HINT = 'supabase/schema.sql';

export default function DataLake() {
  const state = useStore();
  const { message, modal } = AntApp.useApp();

  const [conf, setConf] = useState(() => readConfig());
  const [url, setUrl] = useState(conf.url);
  const [key, setKey] = useState(conf.anonKey);
  const [status, setStatus] = useState(null); // {ok, ms, needsSchema, message}
  const [busy, setBusy] = useState(null);
  const [counts, setCounts] = useState(null);
  const [backlog, setBacklog] = useState(null);
  const [progress, setProgress] = useState(null); // {label, done, total}

  const [preset, setPreset] = useState('medium');
  const [customers, setCustomers] = useState(LAKE_PRESETS.medium.customers);
  const [months, setMonths] = useState(LAKE_PRESETS.medium.months);

  const source = state.settings.datasource;
  const configured = isConfigured();

  const refreshStats = useCallback(async () => {
    if (!isConfigured()) return;
    try {
      setCounts(await tableCounts());
      setBacklog(await signalBacklog());
    } catch (e) {
      // 没建表时 v_table_counts 也不存在，交给连接检测去提示
      setCounts(null);
    }
  }, []);

  useEffect(() => {
    if (source === DATASOURCE.SUPABASE && configured) refreshStats();
  }, [source, configured, refreshStats]);

  /* ---------- 连接 ---------- */
  const saveAndTest = async () => {
    if (!url.trim() || !key.trim()) { message.error('请填写 Project URL 与 API key'); return; }
    if (/^sb_secret_|service_role/.test(key) || key.startsWith('postgres')) {
      message.error('这看起来是 service_role 密钥或数据库连接串——前端只能用 publishable / anon key');
      return;
    }
    setBusy('test');
    writeConfig({ url, anonKey: key });
    setConf(readConfig());
    const r = await ping();
    setStatus(r);
    setBusy(null);
    if (r.ok) { message.success(`连接成功（${r.ms}ms）`); refreshStats(); }
    else message.warning(r.message);
  };

  const test = async () => {
    setBusy('test');
    const r = await ping();
    setStatus(r);
    setBusy(null);
    if (r.ok) refreshStats();
  };

  const disconnect = () => {
    modal.confirm({
      title: '断开连接',
      content: '清除本机保存的连接配置并切回本地模式，数据库内容不受影响。',
      okText: '断开',
      cancelText: '取消',
      onOk: () => {
        stopSync();
        clearConfig();
        setConf(readConfig());
        setUrl(''); setKey(''); setStatus(null); setCounts(null);
        store.setSetting('datasource', DATASOURCE.LOCAL);
        restoreLocalLake();
        message.success('已断开，切回本地模式');
      },
    });
  };

  /* ---------- 数据源切换 ---------- */
  const switchSource = async (v) => {
    if (v === DATASOURCE.LOCAL) {
      flushNow();
      stopSync();
      store.setSetting('datasource', v);
      // 远程模式下湖数据不落盘，切回来要从种子重建，否则客户列表是空的
      if (restoreLocalLake()) message.info('已切回本地模式，湖数据已从内置种子重建');
      else message.info('已切回本地模式，数据读写限于本机');
      return;
    }
    if (!isConfigured()) { message.error('请先填写并测试 Supabase 连接'); return; }
    const r = await ping();
    setStatus(r);
    if (!r.ok) { message.error(r.message); return; }

    setBusy('hydrate');
    store.setSetting('datasource', v);
    try {
      const n = await hydrate((label) => setProgress({ label }));
      markAllShipped();
      startSync();
      message.success(`已切到 Supabase：客户 ${n.lake_customers} · 工单 ${n.app_orders} · 推送 ${n.app_runs}`);
      refreshStats();
    } catch (e) {
      store.setSetting('datasource', DATASOURCE.LOCAL);
      restoreLocalLake();
      message.error(`拉取失败：${e.message}`);
    } finally {
      setBusy(null); setProgress(null);
    }
  };

  /* ---------- 造数 ---------- */
  const generate = async () => {
    modal.confirm({
      title: '生成数据湖',
      width: 520,
      content: (
        <div>
          <p>
            将生成 <b>{customers}</b> 家客户及约 <b>{(customers * 177).toLocaleString()}</b> 行原始事实
            （{months} 个月），依次执行特征工程与模型打分，覆盖写入 lake_* 全部表。
          </p>
          <p className="muted" style={{ fontSize: 12.5, lineHeight: 1.8 }}>
            平台侧工单与审计不受影响。生成过程为确定性，相同参数结果一致。
            <br />
            数据量较大，写入约需 30~60 秒。
          </p>
        </div>
      ),
      okText: '开始生成',
      cancelText: '取消',
      onOk: async () => {
        setBusy('generate');
        try {
          const now = clock.now();
          const prog = (label, done, total) => setProgress({ label, done, total });

          /* 1. 客户与关系 */
          prog('生成客户与关系图谱');
          const lake = generateLake({ customers, months, now });

          /* 2. 原始事实——数据湖真正给的东西 */
          prog('生成原始事实（逐日流水 / 还款 / 押品 / 工商 / 舆情）');
          const facts = generateFacts(lake.customers, { days: months * 30, now });

          /* 3. 特征工程：跨表 join、时间窗聚合、结构占比 */
          prog('特征工程');
          const featureRows = buildFeatures(lake.customers, facts, { now, labels: facts.labels });

          /* 4. 模型打分：评分卡 / 异常检测 / 图传导 */
          prog('模型打分');
          const { leads, modelRuns } = runScoring({
            customers: lake.customers, featureRows, facts, relations: lake.relations, now,
          });

          /* 5. 落库 */
          prog('清空旧数据湖');
          await truncateFacts();
          await truncateLake();

          await writeLake({ ...lake, signals: lake.signals }, prog);
          await writeFacts(facts, prog);
          await writeFeatures(
            featureRows.map((r) => ({
              customer_id: r.customer_id, as_of: r.as_of,
              features: r.features, sources: r.sources, label_bad: r.label_bad,
            })), prog,
          );
          await writeLeads(leads, prog);
          await writeModels(modelRuns, prog);

          prog('同步平台配置');
          await seedAppConfig(prog);

          const factRows = facts.txn.length + facts.repayment.length + facts.collateral.length
            + facts.filings.length + facts.news.length;
          message.success(
            `数据湖已生成：客户 ${lake.customers.length} · 原始事实 ${factRows.toLocaleString()} 行 · 特征 ${featureRows.length} 户 · 模型线索 ${leads.length} 条`,
            6,
          );

          if (source === DATASOURCE.SUPABASE) {
            setProgress({ label: '重新拉取到本地' });
            await hydrate((label) => setProgress({ label }));
            markAllShipped();
          }
          refreshStats();
        } catch (e) {
          console.error('[datalake] 造数失败', e);
          message.error(e.message, 8);
        } finally {
          setBusy(null); setProgress(null);
        }
      },
    });
  };

  const clearApp = () => {
    modal.confirm({
      title: '清空平台侧业务数据',
      content: '删除数据库中的工单、推送台账、收件箱、合规命中与审计流水，保留场景与 Skill 配置及数据湖。',
      okText: '清空',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: async () => {
        setBusy('clear');
        try {
          await truncateApp();
          message.success('平台侧业务数据已清空');
          refreshStats();
        } catch (e) { message.error(e.message); } finally { setBusy(null); }
      },
    });
  };

  const pull = async () => {
    setBusy('hydrate');
    try {
      flushNow();
      const n = await hydrate((label) => setProgress({ label }));
      markAllShipped();
      message.success(`已重新拉取：工单 ${n.app_orders} · 推送 ${n.app_runs}`);
      refreshStats();
    } catch (e) { message.error(e.message); } finally { setBusy(null); setProgress(null); }
  };

  /* ---------- 渲染 ---------- */
  const countRows = counts
    ? Object.entries(counts).map(([t, n]) => ({
      key: t,
      table: t,
      layer: t.startsWith('lake_') ? '数据湖' : '平台',
      rows: n,
    }))
    : [];

  return (
    <div>
      <Card size="small" title="数据源" style={{ marginBottom: 14 }}>
        <Space wrap align="center">
          <Segmented
            value={source}
            onChange={switchSource}
            disabled={!!busy}
            options={[
              { label: '本地（localStorage）', value: DATASOURCE.LOCAL },
              { label: 'Supabase', value: DATASOURCE.SUPABASE, disabled: !configured },
            ]}
          />
          {source === DATASOURCE.SUPABASE && isRemote() && <Tag color="green">已连接 · 读写走数据库</Tag>}
          {source === DATASOURCE.LOCAL && <Tag>离线可用</Tag>}
          {busy === 'hydrate' && <Tag color="processing">{progress?.label || '拉取中'}…</Tag>}
        </Space>
        <div className="muted" style={{ fontSize: 12.5, marginTop: 10, lineHeight: 1.7 }}>
          本地模式不产生网络请求；Supabase 模式下客户与线索取自数据库，
          工单、台账与审计写回数据库（约 1 秒防抖批量提交）。
        </div>
      </Card>

      <Row gutter={[14, 14]}>
        <Col xs={24} lg={12}>
          <Card size="small" title="连接配置">
            <Space direction="vertical" style={{ width: '100%' }} size={10}>
              <Input
                addonBefore="Project URL"
                placeholder="https://xxxxxxxx.supabase.co"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
              <Input.Password
                addonBefore="API key"
                placeholder="sb_publishable_… 或 eyJhbGciOi…"
                value={key}
                onChange={(e) => setKey(e.target.value)}
              />
              <Space wrap>
                <Button type="primary" loading={busy === 'test'} onClick={saveAndTest}>
                  保存并测试
                </Button>
                <Button disabled={!configured} loading={busy === 'test'} onClick={test}>
                  重新测试
                </Button>
                <Button danger disabled={!configured} onClick={disconnect}>断开</Button>
              </Space>

              {conf.fromEnv && (
                <Tag color="blue">当前使用 .env.local 中的配置</Tag>
              )}

              {status && (
                <Alert
                  type={status.ok ? 'success' : status.needsSchema ? 'warning' : 'error'}
                  showIcon
                  message={status.ok ? `连接正常（${status.ms}ms）` : status.needsSchema ? '还没有建表' : '连接失败'}
                  description={status.ok
                    ? undefined
                    : (
                      <span>
                        {status.message}
                        {status.needsSchema && (
                          <>
                            <br />
                            在 Supabase 控制台 → SQL Editor 里粘贴执行仓库中的
                            <Typography.Text code>{SCHEMA_HINT}</Typography.Text>，然后回来重新测试。
                          </>
                        )}
                      </span>
                    )}
                />
              )}
            </Space>

            <Alert
              style={{ marginTop: 12 }}
              type="warning"
              showIcon
              message="密钥随前端分发"
              description="publishable / anon key 为公开密钥，可打包至前端；service_role key 与数据库连接串不得写入前端。本项目 RLS 策略对演示完全开放，请仅连接测试项目。"
            />
          </Card>
        </Col>

        <Col xs={24} lg={12}>
          <Card
            size="small"
            title="造数控制台"
          >
            <Space direction="vertical" style={{ width: '100%' }} size={12}>
              <Segmented
                block
                value={preset}
                onChange={(v) => {
                  setPreset(v);
                  setCustomers(LAKE_PRESETS[v].customers);
                  setMonths(LAKE_PRESETS[v].months);
                }}
                options={Object.entries(LAKE_PRESETS).map(([k, v]) => ({ label: v.label.split(' · ')[0], value: k }))}
              />
              <Space wrap>
                <span className="muted" style={{ fontSize: 12.5 }}>客户数</span>
                <InputNumber min={30} max={5000} step={10} value={customers} onChange={(v) => setCustomers(v || 300)} />
                <span className="muted" style={{ fontSize: 12.5 }}>历史</span>
                <InputNumber min={1} max={36} value={months} onChange={(v) => setMonths(v || 6)} addonAfter="月" />
              </Space>

              <div className="muted" style={{ fontSize: 12.5, lineHeight: 1.7 }}>
                客户主数据与担保圈关系网 → 约 {(customers * 177).toLocaleString()} 行原始事实
                → 特征宽表 → 模型打分 → 线索候选，线索含分值与判定依据。
              </div>

              <Space wrap>
                <Button
                  type="primary"
                  disabled={!configured}
                  loading={busy === 'generate'}
                  icon={<ActionIcon name="run" />}
                  onClick={generate}
                >
                  生成并写入数据湖
                </Button>
                <Button disabled={!isRemote()} loading={busy === 'hydrate'} onClick={pull}>
                  重新拉取
                </Button>
                <Button danger disabled={!configured} loading={busy === 'clear'} onClick={clearApp}>
                  清空平台业务数据
                </Button>
              </Space>

              {progress && (
                <div>
                  <Progress
                    percent={progress.total ? Math.round((progress.done / progress.total) * 100) : 100}
                    status="active"
                    size="small"
                  />
                  <div className="muted" style={{ fontSize: 12 }}>
                    {progress.label}
                    {progress.total ? ` ${progress.done}/${progress.total}` : '…'}
                  </div>
                </div>
              )}
            </Space>
          </Card>
        </Col>
      </Row>

      {configured && (
        <Row gutter={[14, 14]} style={{ marginTop: 14 }}>
          <Col xs={24} lg={14}>
            <Card
              size="small"
              title="库表行数"
              extra={<Button size="small" onClick={refreshStats}>刷新</Button>}
            >
              <Table
                size="small"
                pagination={false}
                dataSource={countRows}
                locale={{ emptyText: '未连接或尚未建表' }}
                columns={[
                  {
                    title: '层',
                    dataIndex: 'layer',
                    width: 84,
                    render: (v) => <Tag color={v === '数据湖' ? 'cyan' : 'blue'}>{v}</Tag>,
                  },
                  { title: '表', dataIndex: 'table', render: (v) => <code className="mono">{v}</code> },
                  {
                    title: '行数',
                    dataIndex: 'rows',
                    align: 'right',
                    width: 110,
                    render: (v) => <span className="num" style={{ fontWeight: 600 }}>{v.toLocaleString()}</span>,
                  },
                ]}
              />
            </Card>
          </Col>
          <Col xs={24} lg={10}>
            <Card size="small" title="未消费线索">
              {backlog && Object.keys(backlog).length ? (
                <Descriptions size="small" column={1} bordered>
                  {Object.entries(backlog)
                    .sort((a, b) => b[1] - a[1])
                    .map(([scene, n]) => (
                      <Descriptions.Item key={scene} label={<code className="mono">{scene}</code>}>
                        <b className="num">{n}</b> 条
                      </Descriptions.Item>
                    ))}
                </Descriptions>
              ) : (
                <div className="muted" style={{ fontSize: 12.5, padding: '12px 0' }}>
                  {configured ? '暂无未消费线索，可重新执行造数作业' : '未连接'}
                </div>
              )}
            </Card>
          </Col>
        </Row>
      )}

      <LLMGenPanel />

      <Card size="small" title="接入步骤" style={{ marginTop: 14 }}>
        <Steps
          direction="vertical"
          size="small"
          current={configured ? (status?.ok ? (counts?.lake_customers ? 3 : 2) : 1) : 0}
          items={[
            { title: '建 Supabase 项目', description: '在 supabase.com 创建项目，免费额度即可满足' },
            { title: '执行建表脚本', description: <span>SQL Editor 里粘贴执行仓库根目录的 <code className="mono">supabase/schema.sql</code></span> },
            { title: '填连接配置', description: 'Project Settings → API 里复制 Project URL 与 publishable / anon key，填到上面' },
            { title: '生成数据湖并切换数据源', description: '点「生成并写入数据湖」，然后把上方数据源切到 Supabase' },
          ]}
        />
      </Card>
    </div>
  );
}
