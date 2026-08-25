/* 工小数 · 造数与库表
 *
 * 从工小策的「设置 → 数据湖」剥离过来：连接配置、建表引导、造数、行数统计。
 * 这里只写 lake_* 表——app_* 是工小策自己的地盘，本平台不碰。
 */
import { useState, useEffect, useCallback } from 'react';
import {
  Card, Input, Button, Space, Tag, Alert, Table, Progress,
  App as AntApp, Row, Col, Segmented, InputNumber, Typography, Steps,
} from 'antd';
import {
  readConfig, writeConfig, clearConfig, isConfigured, ping, tableCounts,
} from '../../core/db/client.js';
import {
  writeLake, truncateLake, writeFacts, writeFeatures, writeLeads, writeModels, truncateFacts,
} from '../../core/db/repo.js';
import { generateLake, LAKE_PRESETS } from '../lake/generator.js';
import { generateFacts } from '../lake/facts.js';
import { buildFeatures } from '../../core/lake/features.js';
import { runScoring } from '../lake/pipeline.js';
import { clock } from '../../core/clock.js';
import { PageHeader } from '../../components/Common.jsx';
import { ActionIcon } from '../../icons.jsx';

const SCHEMA_HINT = 'supabase/schema.sql';

export default function Lake() {
  const { message, modal } = AntApp.useApp();

  const [conf, setConf] = useState(() => readConfig());
  const [url, setUrl] = useState(conf.url);
  const [key, setKey] = useState(conf.anonKey);
  const [status, setStatus] = useState(null); // {ok, ms, needsSchema, message}
  const [busy, setBusy] = useState(null);
  const [counts, setCounts] = useState(null);
  const [progress, setProgress] = useState(null); // {label, done, total}

  const [preset, setPreset] = useState('medium');
  const [customers, setCustomers] = useState(LAKE_PRESETS.medium.customers);
  const [months, setMonths] = useState(LAKE_PRESETS.medium.months);

  const configured = isConfigured();

  const refreshStats = useCallback(async () => {
    if (!isConfigured()) return;
    try {
      setCounts(await tableCounts());
    } catch {
      // 没建表时 v_table_counts 也不存在，交给连接检测去提示
      setCounts(null);
    }
  }, []);

  useEffect(() => { if (configured) refreshStats(); }, [configured, refreshStats]);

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
      content: '清除本机保存的连接配置，数据库内容不受影响。',
      okText: '断开',
      cancelText: '取消',
      onOk: () => {
        clearConfig();
        setConf(readConfig());
        setUrl(''); setKey(''); setStatus(null); setCounts(null);
        message.success('已断开');
      },
    });
  };

  /* ---------- 造数 ---------- */
  const generate = () => {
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
            工小策侧的工单与审计（app_* 表）不受影响。生成过程为确定性，相同参数结果一致。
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

          const factRows = facts.txn.length + facts.repayment.length + facts.collateral.length
            + facts.filings.length + facts.news.length;
          message.success(
            `数据湖已生成：客户 ${lake.customers.length} · 原始事实 ${factRows.toLocaleString()} 行 · 特征 ${featureRows.length} 户 · 模型线索 ${leads.length} 条。`
            + '工小策侧点「重新拉取」即可看到。',
            8,
          );
          refreshStats();
        } catch (e) {
          console.error('[工小数] 造数失败', e);
          message.error(e.message, 8);
        } finally {
          setBusy(null); setProgress(null);
        }
      },
    });
  };

  const clearLake = () => {
    modal.confirm({
      title: '清空数据湖',
      content: '删除 lake_* 全部表的数据（客户、关系、原始事实、特征、线索、模型登记）。工小策侧的工单与审计不受影响。',
      okText: '清空',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: async () => {
        setBusy('clear');
        try {
          await truncateFacts();
          await truncateLake();
          message.success('数据湖已清空');
          refreshStats();
        } catch (e) { message.error(e.message); } finally { setBusy(null); }
      },
    });
  };

  /* ---------- 渲染 ---------- */
  const countRows = counts
    ? Object.entries(counts).map(([t, n]) => ({
      key: t,
      table: t,
      layer: t.startsWith('lake_') ? '本平台' : '工小策',
      rows: n,
    }))
    : [];

  return (
    <>
      <PageHeader
        icon="models"
        title="造数与库表"
        desc="模拟行内数仓落表：确定性生成，固定种子，相同参数结果一致"
        tags={configured
          ? <Tag color="green">已连库</Tag>
          : <Tag>未连库</Tag>}
      />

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

              {conf.fromEnv && <Tag color="blue">当前使用 .env.local 中的配置</Tag>}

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
          <Card size="small" title="造数控制台">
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
                <Button danger disabled={!configured} loading={busy === 'clear'} onClick={clearLake}>
                  清空数据湖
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
        <Card
          size="small"
          title="库表行数"
          style={{ marginTop: 14 }}
          extra={<Button size="small" onClick={refreshStats}>刷新</Button>}
        >
          <Table
            size="small"
            pagination={false}
            dataSource={countRows}
            locale={{ emptyText: '未连接或尚未建表' }}
            columns={[
              {
                title: '归属',
                dataIndex: 'layer',
                width: 96,
                render: (v) => <Tag color={v === '本平台' ? 'cyan' : 'default'}>{v}</Tag>,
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
          <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>
            <code className="mono">app_*</code> 表由工小策读写，本平台只是同库共存，不做增删。
          </div>
        </Card>
      )}

      <Card size="small" title="接入步骤" style={{ marginTop: 14 }}>
        <Steps
          direction="vertical"
          size="small"
          current={configured ? (status?.ok ? (counts?.lake_customers ? 3 : 2) : 1) : 0}
          items={[
            { title: '建 Supabase 项目', description: '在 supabase.com 创建项目，免费额度即可满足' },
            { title: '执行建表脚本', description: <span>SQL Editor 里粘贴执行仓库根目录的 <code className="mono">supabase/schema.sql</code></span> },
            { title: '填连接配置', description: 'Project Settings → API 里复制 Project URL 与 publishable / anon key，填到上面' },
            { title: '生成数据湖', description: '点「生成并写入数据湖」，再到工小策的「设置 → 数据接入」把数据源切到本平台' },
          ]}
        />
      </Card>
    </>
  );
}
