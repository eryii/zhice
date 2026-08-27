/* 工小数 · 造数与库表
 *
 * 从工小策的「设置 → 数据湖」剥离过来：连接配置、建表引导、造数、行数统计。
 * 这里只写 lake_* 表——app_* 是工小策自己的地盘，本平台不碰。
 */
import { useState, useEffect, useCallback } from 'react';
import {
  Card, Input, Button, Space, Tag, Alert, Table, Progress,
  App as AntApp, Row, Col, Segmented, InputNumber, Steps,
} from 'antd';
import {
  readConfig, writeConfig, clearConfig, ping, tableCounts, DEFAULT_BASE,
} from '../../core/db/client.js';
import {
  writeLake, truncateLake, writeFacts, writeFeatures, writeLeads, writeModels, truncateFacts,
  lakeStatus, runLakeDaily,
} from '../../core/db/repo.js';
import { generateLake, LAKE_PRESETS } from '../lake/generator.js';
import { generateFacts } from '../lake/facts.js';
import { buildFeatures } from '../../core/lake/features.js';
import { TABLE_DOMAIN, DOMAIN_LABEL } from '../../core/lake/domains.js';
import { runScoring } from '../lake/pipeline.js';
import { PageHeader } from '../../components/Common.jsx';
import { ActionIcon } from '../../icons.jsx';

export default function Lake() {
  const { message, modal } = AntApp.useApp();

  const [conf, setConf] = useState(() => readConfig());
  const [base, setBase] = useState(conf.base);
  const [status, setStatus] = useState(null); // {ok, ms, needsSchema, message}
  const [busy, setBusy] = useState(null);
  const [counts, setCounts] = useState(null);
  const [progress, setProgress] = useState(null); // {label, done, total}

  // 日更作业：cron 在后台跑，界面上得能看到它上次落到哪个批次
  const [daily, setDaily] = useState(null);

  const [preset, setPreset] = useState('medium');
  const [customers, setCustomers] = useState(LAKE_PRESETS.medium.customers);
  const [months, setMonths] = useState(LAKE_PRESETS.medium.months);

  const online = !!status?.ok;

  const refreshStats = useCallback(async () => {
    lakeStatus().then(setDaily).catch(() => setDaily(null));
    try {
      setCounts(await tableCounts());
    } catch {
      // 没建表时 v_table_counts 也不存在，交给连接检测去提示
      setCounts(null);
    }
  }, []);

  /* ---------- 连接 ---------- */
  const test = useCallback(async () => {
    setBusy('test');
    const r = await ping();
    setStatus(r);
    setBusy(null);
    if (r.ok) refreshStats(); else setCounts(null);
    return r;
  }, [refreshStats]);

  // 地址有默认值，进页面就该知道服务在不在，不用等人点一下
  useEffect(() => { test(); }, [test]);

  const saveAndTest = async () => {
    if (!base.trim()) { message.error('请填写 API 地址'); return; }
    writeConfig({ base });
    setConf(readConfig());
    const r = await test();
    if (r.ok) message.success(`连接成功（${r.ms}ms）`);
    else message.warning(r.message);
  };

  const resetBase = () => {
    clearConfig();
    const c = readConfig();
    setConf(c);
    setBase(c.base);
    message.info(`已恢复默认地址 ${c.base}`);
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
          const now = Date.now();
          const prog = (label, done, total) => setProgress({ label, done, total });

          /* 1. 客户与关系 */
          prog('生成客户与关系图谱');
          const lake = generateLake({ customers, months, now });

          /* 2. 原始事实——数据湖真正给的东西 */
          prog('生成原始事实（逐日流水 / 还款 / 押品 / 工商 / 舆情）');
          const facts = generateFacts(lake.customers, { days: months * 30, now });

          /* 3. 特征工程：跨表 join、时间窗聚合、结构占比 */
          prog('特征工程');
          const featureRows = buildFeatures(lake.customers, facts, { now, labels: facts.labels, relations: lake.relations });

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
      domain: TABLE_DOMAIN[t]?.domain || null,
      from: TABLE_DOMAIN[t]?.from || null,
      rows: n,
    }))
    : [];

  return (
    <>
      <PageHeader
        icon="models"
        title="造数与库表"
        desc="模拟行内数仓落表：确定性生成，固定种子，相同参数结果一致"
        tags={online
          ? <Tag color="green">已连库</Tag>
          : <Tag color={status ? 'red' : 'default'}>{status ? '未就绪' : '检测中'}</Tag>}
      />

      <Row gutter={[14, 14]}>
        <Col xs={24} lg={12}>
          <Card size="small" title="连接配置">
            <Space direction="vertical" style={{ width: '100%' }} size={10}>
              <Input
                addonBefore="API 地址"
                placeholder={DEFAULT_BASE}
                value={base}
                onChange={(e) => setBase(e.target.value)}
              />
              <Space wrap>
                <Button type="primary" loading={busy === 'test'} onClick={saveAndTest}>
                  保存并测试
                </Button>
                <Button loading={busy === 'test'} onClick={test}>重新测试</Button>
                <Button disabled={conf.isDefault} onClick={resetBase}>恢复默认</Button>
              </Space>

              {conf.fromEnv && <Tag color="blue">当前使用构建期的 VITE_API_BASE</Tag>}
              {conf.isDefault && <Tag>默认地址，未做过任何配置</Tag>}

              {status && (
                <Alert
                  type={status.ok ? 'success' : status.needsSchema ? 'warning' : 'error'}
                  showIcon
                  message={status.ok
                    ? `连接正常（${status.ms}ms）`
                    : status.needsSchema ? '还没有建表' : '连接失败'}
                  description={status.ok
                    ? undefined
                    : (
                      <span>
                        {status.message}
                        {status.needsSchema && (
                          <>
                            <br />
                            建表脚本挂在容器的 initdb 目录里，只在数据卷为空时执行一次。
                          </>
                        )}
                      </span>
                    )}
                />
              )}
            </Space>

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
                  disabled={!online}
                  loading={busy === 'generate'}
                  icon={<ActionIcon name="run" />}
                  onClick={generate}
                >
                  生成并写入数据湖
                </Button>
                <Button danger disabled={!online} loading={busy === 'clear'} onClick={clearLake}>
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

      {online && (
        <Card
          size="small"
          title="日更作业"
          style={{ marginTop: 14 }}
          extra={daily && (
            <Tag color={daily.enabled ? 'green' : 'default'}>
              {daily.enabled ? `已在册 · ${daily.cron}` : '未启用'}
            </Tag>
          )}
        >
          <Space wrap align="center" size={16}>
            <span style={{ fontSize: 13 }}>
              上次批次
              <b className="mono" style={{ marginLeft: 6 }}>{daily?.lastBatch || '—'}</b>
              {daily?.lastRows > 0 && (
                <span className="muted" style={{ fontSize: 12, marginLeft: 6 }}>
                  {daily.lastRows.toLocaleString()} 行流水
                </span>
              )}
            </span>
            <Button
              size="small"
              loading={busy === 'daily'}
              onClick={async () => {
                setBusy('daily');
                try {
                  const r = await runLakeDaily();
                  message.success(r.skipped
                    ? '湖里还没有客户，先生成一次数据湖'
                    : `日更完成：流水 ${r.txn} · 舆情 ${r.news} · 工商 ${r.filings} · 线索 ${r.signals}`, 6);
                  refreshStats();
                } catch (e) { message.error(e.message); } finally { setBusy(null); }
              }}
            >
              立即跑一次
            </Button>
          </Space>
          <div className="muted" style={{ fontSize: 12, marginTop: 8, lineHeight: 1.7 }}>
            每天给存量客户追加一个批次日的 raw（批次取 T-1），重算特征与模型分，新线索进池。
            与上面的「生成并写入数据湖」不同：那个是全量重建，这个是增量。
          </div>
        </Card>
      )}

      {online && (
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
                title: '来源',
                dataIndex: 'domain',
                width: 190,
                render: (d, row) => (d
                  ? (
                    <span>
                      <Tag color={d === 'external' ? 'orange' : d === 'derived' ? 'purple' : 'blue'}>
                        {DOMAIN_LABEL[d]}
                      </Tag>
                      <span className="muted" style={{ fontSize: 11.5 }}>{row.from}</span>
                    </span>
                  )
                  : <span className="muted">—</span>),
              },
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
          current={online ? (counts?.lake_customers ? 3 : 2) : (status?.needsSchema ? 1 : 0)}
          items={[
            { title: '起本地基建', description: <span>仓库根目录跑 <code className="mono">docker compose up -d</code>，拉起 Postgres 与 Neo4j 两个容器</span> },
            { title: '起 API 服务', description: <span><code className="mono">npm run server</code>（或 <code className="mono">npm run dev:all</code> 前后端一起）。建表脚本由容器首次启动时自动执行，不用手工贴 SQL</span> },
            { title: '确认连接', description: '上面的「重新测试」显示连接正常即可；换机器或改了端口才需要动 API 地址' },
            { title: '生成数据湖', description: '点「生成并写入数据湖」，工小策即可领取线索' },
          ]}
        />
      </Card>
    </>
  );
}
