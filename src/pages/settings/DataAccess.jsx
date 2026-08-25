/* 工小策 · 设置 → 数据接入
 *
 * 数据湖、特征、模型、线索都不在这个系统里——它们归「工小数」（行内数据湖与用数平台）。
 * 这一页只做消费方该做的四件事：连上去、切过去、拉下来、把自己那部分配置推上去。
 * 造数、清湖、跑模型的入口一律不在这里，去工小数。
 */
import { useState, useEffect, useCallback } from 'react';
import {
  Card, Segmented, Input, Button, Space, Tag, Alert, Descriptions,
  App as AntApp, Row, Col, Typography,
} from 'antd';
import { ExportOutlined } from '@ant-design/icons';
import { useStore, store, restoreLocalLake } from '../../core/store.js';
import {
  readConfig, writeConfig, clearConfig, isConfigured, ping,
} from '../../core/db/client.js';
import {
  DATASOURCE, hydrate, seedAppConfig, truncateApp, signalBacklog, isRemote,
} from '../../core/db/repo.js';
import { startSync, stopSync, flushNow, markAllShipped } from '../../core/db/sync.js';

const SCHEMA_HINT = 'supabase/schema.sql';
/** 工小数与本系统同仓库构建，产物平级放，所以是相对路径 */
const SHU_URL = './platform.html';

export default function DataAccess() {
  const state = useStore();
  const { message, modal } = AntApp.useApp();

  const [conf, setConf] = useState(() => readConfig());
  const [url, setUrl] = useState(conf.url);
  const [key, setKey] = useState(conf.anonKey);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(null);
  const [backlog, setBacklog] = useState(null);
  const [progress, setProgress] = useState(null);

  const source = state.settings.datasource;
  const configured = isConfigured();

  const refreshStats = useCallback(async () => {
    if (!isConfigured()) return;
    try { setBacklog(await signalBacklog()); } catch { setBacklog(null); }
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
      content: '清除本机保存的连接配置并切回本地模式，工小数那边的数据不受影响。',
      okText: '断开',
      cancelText: '取消',
      onOk: () => {
        stopSync();
        clearConfig();
        setConf(readConfig());
        setUrl(''); setKey(''); setStatus(null); setBacklog(null);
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
      // 接工小数时湖数据不落盘，切回来要从种子重建，否则客户列表是空的
      if (restoreLocalLake()) message.info('已切回本地模式，客户与线索已从内置种子重建');
      else message.info('已切回本地模式，数据读写限于本机');
      return;
    }
    if (!isConfigured()) { message.error('请先填写并测试连接'); return; }
    const r = await ping();
    setStatus(r);
    if (!r.ok) { message.error(r.message); return; }

    setBusy('hydrate');
    store.setSetting('datasource', v);
    try {
      const n = await hydrate((label) => setProgress({ label }));
      markAllShipped();
      startSync();
      message.success(`已接入工小数：客户 ${n.lake_customers} · 工单 ${n.app_orders} · 推送 ${n.app_runs}`);
      refreshStats();
    } catch (e) {
      store.setSetting('datasource', DATASOURCE.LOCAL);
      restoreLocalLake();
      message.error(`拉取失败：${e.message}`);
    } finally {
      setBusy(null); setProgress(null);
    }
  };

  const pull = async () => {
    setBusy('hydrate');
    try {
      flushNow();
      const n = await hydrate((label) => setProgress({ label }));
      markAllShipped();
      message.success(`已重新拉取：客户 ${n.lake_customers} · 工单 ${n.app_orders} · 推送 ${n.app_runs}`);
      refreshStats();
    } catch (e) { message.error(e.message); } finally { setBusy(null); setProgress(null); }
  };

  /* ---------- 平台侧自己的数据 ---------- */
  const pushConfig = async () => {
    setBusy('seed');
    try {
      await seedAppConfig((label) => setProgress({ label }));
      message.success('场景、Skill 与评测用例已推送到库');
    } catch (e) { message.error(e.message); } finally { setBusy(null); setProgress(null); }
  };

  const clearApp = () => {
    modal.confirm({
      title: '清空平台侧业务数据',
      content: '删除库中的工单、推送台账、收件箱、合规命中与审计流水，保留场景与 Skill 配置。工小数的湖表不受影响。',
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

  const backlogTotal = backlog
    ? Object.values(backlog).reduce((s, n) => s + n, 0)
    : null;

  return (
    <div>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 14 }}
        message="数据湖不在这个系统里"
        description={(
          <span>
            客户主数据、原始事实、特征、模型与线索都由<b>工小数</b>（行内数据湖与用数平台）产出，
            本平台只读它的 <code className="mono">lake_*</code> 表，并把领走的线索标记为已消费。
            造数、跑模型、清湖请到工小数操作。
          </span>
        )}
        action={(
          <Button size="small" icon={<ExportOutlined />} href={SHU_URL} target="_blank" rel="noreferrer">
            打开工小数
          </Button>
        )}
      />

      <Card size="small" title="数据源" style={{ marginBottom: 14 }}>
        <Space wrap align="center">
          <Segmented
            value={source}
            onChange={switchSource}
            disabled={!!busy}
            options={[
              { label: '本地（localStorage）', value: DATASOURCE.LOCAL },
              { label: '工小数（Supabase）', value: DATASOURCE.SUPABASE, disabled: !configured },
            ]}
          />
          {source === DATASOURCE.SUPABASE && isRemote() && <Tag color="green">已接入 · 读写走数据库</Tag>}
          {source === DATASOURCE.LOCAL && <Tag>离线可用</Tag>}
          {busy === 'hydrate' && <Tag color="processing">{progress?.label || '拉取中'}…</Tag>}
          {busy === 'seed' && <Tag color="processing">{progress?.label || '推送中'}…</Tag>}
        </Space>
        <div className="muted" style={{ fontSize: 12.5, marginTop: 10, lineHeight: 1.7 }}>
          本地模式不产生网络请求，客户与线索取自内置种子；
          接入工小数后客户与线索取自它的湖表，工单、台账与审计写回 <code className="mono">app_*</code>（约 1 秒防抖批量提交）。
        </div>

        <Space wrap style={{ marginTop: 12 }}>
          <Button disabled={!isRemote()} loading={busy === 'hydrate'} onClick={pull}>重新拉取</Button>
          <Button disabled={!configured} loading={busy === 'seed'} onClick={pushConfig}>推送平台配置</Button>
          <Button danger disabled={!configured} loading={busy === 'clear'} onClick={clearApp}>
            清空平台业务数据
          </Button>
        </Space>
        <div className="muted" style={{ fontSize: 11.5, marginTop: 8 }}>
          「推送平台配置」把本机的场景注册表、Skill 与评测用例写进 <code className="mono">app_scenes / app_skills / app_evals</code>——
          换一个空库时用一次即可。
        </div>
      </Card>

      <Row gutter={[14, 14]}>
        <Col xs={24} lg={14}>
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
                <Button type="primary" loading={busy === 'test'} onClick={saveAndTest}>保存并测试</Button>
                <Button disabled={!configured} loading={busy === 'test'} onClick={test}>重新测试</Button>
                <Button danger disabled={!configured} onClick={disconnect}>断开</Button>
              </Space>

              {conf.fromEnv && <Tag color="blue">当前使用 .env.local 中的配置</Tag>}

              {status && (
                <Alert
                  type={status.ok ? 'success' : status.needsSchema ? 'warning' : 'error'}
                  showIcon
                  message={status.ok ? `连接正常（${status.ms}ms）` : status.needsSchema ? '还没有建表' : '连接失败'}
                  description={status.ok ? undefined : (
                    <span>
                      {status.message}
                      {status.needsSchema && (
                        <>
                          <br />
                          建表与造数都在工小数那边做：先执行
                          <Typography.Text code>{SCHEMA_HINT}</Typography.Text>，再到工小数「造数与库表」生成数据。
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

        <Col xs={24} lg={10}>
          <Card size="small" title="可领取的线索" extra={<Button size="small" disabled={!configured} onClick={refreshStats}>刷新</Button>}>
            {backlog && Object.keys(backlog).length ? (
              <>
                <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>
                  工小数还剩 <b className="num">{backlogTotal}</b> 条未被本平台领走
                </div>
                <Descriptions size="small" column={1} bordered>
                  {Object.entries(backlog)
                    .sort((a, b) => b[1] - a[1])
                    .map(([scene, n]) => (
                      <Descriptions.Item key={scene} label={<code className="mono">{scene}</code>}>
                        <b className="num">{n}</b> 条
                      </Descriptions.Item>
                    ))}
                </Descriptions>
              </>
            ) : (
              <div className="muted" style={{ fontSize: 12.5, padding: '12px 0', lineHeight: 1.8 }}>
                {configured
                  ? '暂无未消费线索——到工小数重新执行造数作业即可补充。领不到线索时，感知环节会回落到内置剧本，演示照常跑。'
                  : '未连接。'}
              </div>
            )}
          </Card>
        </Col>
      </Row>
    </div>
  );
}
