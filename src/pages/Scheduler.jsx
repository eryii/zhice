/* 工小策 · 调度中心（作业预告 + 手动触发）
 *
 * 场景不再是调度单位。原来 22 个场景各挂一条 cron 各自去领信号，于是
 * 哪条先处理由时刻表定而不由风险高低定。现在是一条队列作业，按模型分值
 * 从高到低取——这一页因此分成两块：上面是作业（真在跑的东西），
 * 下面是场景（配置表，附带说明它有没有数据来源）。
 * 真正的定时执行在服务端常驻调度里，这一页只做预告、手动触发与状态查看。
 */
import { useState, useEffect } from 'react';
import { Card, Table, Button, Tag, Space, App as AntApp } from 'antd';
import { useStore } from '../core/store.js';
import { fmtTime } from '../core/format.js';
import { LEAD_SCENES, ALL_MODELS } from '../core/lake/modelConfig.js';
import { run, runNext } from '../core/engine.js';
import { PageHeader } from '../components/Common.jsx';
import { api } from '../shell/serverPorts.js';

// 极简 cron 预览：支持 "m h * * dow" 与按小时步进的 "m */k * * *"
function nextRuns(cron, n) {
  if (!cron) return [];
  const parts = cron.split(' ');
  const out = [];
  let t = new Date(Date.now());
  const stepHours = /^\*\/(\d+)$/.exec(parts[1]);
  for (let i = 0; i < 96 && out.length < n; i++) {
    t = new Date(t.getTime() + 3600e3);
    const h = t.getHours();
    const dow = t.getDay();
    if (stepHours) {
      if (h % Number(stepHours[1]) === 0) out.push(new Date(t).setMinutes(0, 0, 0));
      continue;
    }
    const wantH = Number(parts[1]);
    const dowOk = parts[4] === '*' || (parts[4] === '1-5' ? dow >= 1 && dow <= 5 : true);
    if (h === wantH && dowOk) out.push(new Date(t).setMinutes(Number(parts[0]) || 0, 0, 0));
  }
  return out;
}

export default function Scheduler() {
  const state = useStore();
  const { message } = AntApp.useApp();
  const [, tick] = useState(0);
  const [busy, setBusy] = useState(null);
  const [queueResult, setQueueResult] = useState(null);
  // 在册作业来自服务端——cron 与批量上限是服务端配置，前端不该自己猜一份
  const [jobs, setJobs] = useState(null);

  // "下次执行"按分钟推进，30 秒重算一次够了
  useEffect(() => {
    const t = setInterval(() => tick((v) => v + 1), 30e3);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    api.get('/api/scheduler')
      .then((r) => setJobs(r.jobs || []))
      .catch(() => setJobs([]));   // 服务端没起就只显示手动触发
  }, []);

  /* 场景表里如实标出有没有数据来源。缺数据源是要解决的问题，
     不是要藏起来的细节——12 个场景队列永远取不到它们。 */
  const scenes = state.scenes.filter((s) => s.impl)
    .map((s) => ({ ...s, scheduled: LEAD_SCENES.includes(s.code) }))
    .sort((a, b) => Number(b.scheduled) - Number(a.scheduled));

  const runQueueOnce = async () => {
    setBusy('__queue__');
    setQueueResult(null);
    try {
      const res = await runNext({ source: 'manual', fast: true, autoConfirm: true });
      const c = res.run.counts;
      setQueueResult(`队列头 → ${res.run.scene} · ${res.signal?.customer || '—'}`
        + `（${res.signal?.score ?? '—'} 分）：信号 ${c.signals} 条并为工单 ${c.orders} 张`);
    } catch (e) {
      setQueueResult(e.code === 'NO_SIGNAL' ? e.message : `执行失败：${e.message}`);
    } finally {
      setBusy(null);
    }
  };

  const runNow = async (code) => {
    setBusy(code);
    try {
      const res = await run(code, { source: 'scheduler', fast: true, autoConfirm: true });
      message.success(`${code} 执行完成：工单 ${res.run.counts.orders} / 触达 ${res.run.counts.delivered}`);
    } catch (e) {
      message.error(e.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <PageHeader
        icon="scheduler"
        title="调度中心"
      />

      <Card size="small" title="队列作业" style={{ marginBottom: 14 }}>
        <Space wrap align="center" style={{ marginBottom: jobs?.length ? 12 : 0 }}>
          <Tag color="red">按模型分值从高到低</Tag>
          <span className="muted" style={{ fontSize: 12.5 }}>
            谁分高先看谁，不按场景轮询。同一客户名下的信号并入同一次研判，一户一张单。
          </span>
          <Button
            size="small"
            type="primary"
            loading={busy === '__queue__'}
            onClick={runQueueOnce}
            style={{ marginLeft: 'auto' }}
          >
            取队列头跑一次
          </Button>
        </Space>

        {queueResult && (
          <div style={{
            fontSize: 12.5, marginBottom: 12, padding: '8px 12px',
            border: '1px solid var(--line-1)', borderRadius: 8,
            background: 'var(--surface-2)',
          }}>{queueResult}</div>
        )}

        {jobs === null && <span className="muted" style={{ fontSize: 12.5 }}>正在读取在册作业…</span>}
        {jobs?.length === 0 && (
          <span className="muted" style={{ fontSize: 12.5 }}>
            服务端未连接，读不到在册作业。上面的按钮仍可手动取队列头。
          </span>
        )}
        {!!jobs?.length && (
          <Table
            size="small"
            rowKey="key"
            pagination={false}
            dataSource={jobs}
            columns={[
              {
                title: '作业', dataIndex: 'name', width: 130,
                render: (v, j) => (
                  <span>
                    <b>{v}</b>
                    {j.running && <Tag color="processing" style={{ marginLeft: 6 }}>执行中</Tag>}
                  </span>
                ),
              },
              { title: 'cron', dataIndex: 'cron', width: 120, render: (v) => <code className="mono">{v}</code> },
              { title: '说明', dataIndex: 'detail' },
              {
                title: '下 3 次执行', dataIndex: 'cron', key: 'next', width: 180,
                render: (cron) => {
                  const list = nextRuns(cron, 3);
                  return list.length
                    ? <span className="mono muted" style={{ fontSize: 11.5 }}>{list.map((t) => fmtTime(t)).join(' · ')}</span>
                    : <span className="muted" style={{ fontSize: 11.5 }}>每分钟</span>;
                },
              },
            ]}
          />
        )}
      </Card>

      <Card size="small" title="场景配置">
        <Table
          size="small"
          rowKey="code"
          pagination={false}
          dataSource={scenes}
          columns={[
            {
              title: '场景',
              dataIndex: 'code',
              render: (code, s) => (
                <span>
                  <b className="mono">{code}</b> {s.name}
                  {s.silent && <Tag style={{ marginLeft: 6 }}>通道型</Tag>}
                  {!s.scheduled && (
                    <Tag color="default" style={{ marginLeft: 6 }}>无线索来源</Tag>
                  )}
                </span>
              ),
            },
            { title: 'SLA', dataIndex: 'sla', width: 70, render: (v) => (v ? `${v}h` : '—') },
            {
              title: '线索来源',
              key: 'source',
              render: (_, s) => {
                const models = ALL_MODELS.filter((m) => m.scenes[0] === s.code);
                if (!models.length) {
                  return (
                    <span className="muted" style={{ fontSize: 12 }}>
                      无——没有模型产出这个场景的线索，队列永远取不到它
                    </span>
                  );
                }
                return models.map((m) => (
                  <Tag key={m.id} style={{ marginInlineEnd: 4 }}>
                    {m.name} v{m.version}
                  </Tag>
                ));
              },
            },
            {
              title: '操作',
              width: 100,
              render: (_, s) => (
                <Button
                  size="small"
                  type={s.scheduled ? 'primary' : 'default'}
                  loading={busy === s.code}
                  onClick={() => runNow(s.code)}
                >
                  立即执行
                </Button>
              ),
            },
          ]}
        />
      </Card>
    </>
  );
}
