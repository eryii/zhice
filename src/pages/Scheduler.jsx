/* 工小策 · 调度中心（cron 预告 + 手动触发）
 * 真正的定时执行在服务端常驻调度里，这一页只做预告、手动触发与状态查看。
 */
import { useState, useEffect } from 'react';
import { Card, Table, Button, Tag, App as AntApp } from 'antd';
import { useStore } from '../core/store.js';
import { fmtTime } from '../core/format.js';
import { LEAD_SCENES } from '../core/lake/modelConfig.js';
import { run } from '../core/engine.js';
import { PageHeader } from '../components/Common.jsx';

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

  // "下次执行"按分钟推进，30 秒重算一次够了
  useEffect(() => {
    const t = setInterval(() => tick((v) => v + 1), 30e3);
    return () => clearInterval(t);
  }, []);

  /* 调度页原来把 15 个已实现场景全列出来，每个都显示「下 3 次执行」，
     看着像 15 条流水线在跑。实际只有 3 个有模型给它产线索，其余 12 个
     每次触发都是 NO_SIGNAL。这里如实标出来——缺数据源是要解决的问题，
     不是要藏起来的细节。 */
  const scenes = state.scenes.filter((s) => s.impl)
    .map((s) => ({ ...s, scheduled: LEAD_SCENES.includes(s.code) }))
    .sort((a, b) => Number(b.scheduled) - Number(a.scheduled));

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

      <Card size="small" title="场景调度">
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
              render: (cron, s) => {
                if (!s.scheduled) {
                  return <span className="muted" style={{ fontSize: 11.5 }}>未注册调度，无模型产线索</span>;
                }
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
