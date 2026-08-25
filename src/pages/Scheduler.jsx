/* 工小策 · 调度中心（cron + 虚拟时钟） */
import { useState, useEffect } from 'react';
import { Card, Table, Button, Space, Tag, App as AntApp } from 'antd';
import { useStore, store } from '../core/store.js';
import { clock } from '../core/clock.js';
import { on } from '../core/bus.js';
import { fmtTime, fmtClock } from '../core/format.js';
import { run, checkEscalation } from '../core/engine.js';
import { PageHeader } from '../components/Common.jsx';
import { ActionIcon } from '../icons.jsx';

// 极简 cron 预览：支持 "m h * * dow" 与按小时步进的 "m */k * * *"
function nextRuns(cron, n) {
  if (!cron) return [];
  const parts = cron.split(' ');
  const out = [];
  let t = new Date(clock.now());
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

  // 时钟在走，页面上的"当前时间"和"下次执行"要跟着走
  useEffect(() => {
    const t = setInterval(() => tick((v) => v + 1), 1000);
    const off = on('clock:change', () => tick((v) => v + 1));
    return () => { clearInterval(t); off(); };
  }, []);

  const scenes = state.scenes.filter((s) => s.impl);
  const speed = clock.speed();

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

  const jump = (hours) => {
    clock.jump(hours * 3600e3);
    const n = checkEscalation();
    message.info(`已拨快 ${hours} 小时${n ? `，${n} 条工单因 SLA 超时被自动升级` : ''}`);
  };

  return (
    <>
      <PageHeader
        icon="scheduler"
        title="调度中心"
      />

      <Card
        size="small"
        title="虚拟时钟"
        extra={<span className="mono" style={{ fontSize: 15, fontWeight: 600 }}>{fmtClock(clock.now())}</span>}
      >
        <Space wrap>
          {[1, 60, 3600].map((x) => (
            <Button
              key={x}
              size="small"
              type={speed === x ? 'primary' : 'default'}
              onClick={() => { clock.setSpeed(x); message.info(`时钟已设为 ${x}×`); }}
            >
              {x === 1 ? '实时 1×' : `加速 ${x}×`}
            </Button>
          ))}
          <Button size="small" icon={<ActionIcon name="fastforward" />} onClick={() => jump(4)}>拨快 4 小时</Button>
          <Button size="small" icon={<ActionIcon name="fastforward" />} onClick={() => jump(24)}>拨快 1 天</Button>
          <Button size="small" danger onClick={() => { clock.reset(); message.info('时钟已复位'); }}>复位时钟</Button>
        </Space>
      </Card>

      <Card size="small" title="场景调度" style={{ marginTop: 14 }}>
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
                </span>
              ),
            },
            {
              title: 'cron',
              dataIndex: 'cron',
              width: 120,
              render: (v) => <code className="mono">{v || '—'}</code>,
            },
            { title: 'SLA', dataIndex: 'sla', width: 70, render: (v) => (v ? `${v}h` : '—') },
            {
              title: '下 3 次执行',
              dataIndex: 'cron',
              key: 'next',
              width: 180,
              render: (cron) => {
                const list = nextRuns(cron, 3);
                return list.length
                  ? <span className="mono muted" style={{ fontSize: 11.5 }}>{list.map((t) => fmtTime(t)).join(' · ')}</span>
                  : <span className="muted">—</span>;
              },
            },
            {
              title: '操作',
              width: 100,
              render: (_, s) => (
                <Button size="small" type="primary" loading={busy === s.code} onClick={() => runNow(s.code)}>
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
