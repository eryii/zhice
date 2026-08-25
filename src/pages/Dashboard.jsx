/* 工小策 · 双擎驾驶舱 */
import { useState, useMemo } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Card, Segmented, Table, Button, Row, Col } from 'antd';
import { motion } from 'motion/react';
import { useStore, store } from '../core/store.js';
import { SCOPE_LABEL } from '../core/seed.js';
import { clock } from '../core/clock.js';
import { fmtMoney, fmtTime, sum } from '../core/format.js';
import { PageHeader, StatTile, EmptyState } from '../components/Common.jsx';
import { LineChart, BarChart } from '../components/Charts.jsx';
import { ENGINE_COLOR } from '../theme.js';
import { ActionIcon, ENGINE_ICON } from '../icons.jsx';
import { staggerContainer, staggerItem, useMotionPrefs } from '../shell/MotionProvider.jsx';

const ACTIVE = ['NEW', 'WORKING', 'ESCALATED'];

function dayLabels(n) {
  const out = [];
  for (let d = n - 1; d >= 0; d--) {
    const t = new Date(clock.now() - d * 86400e3);
    out.push(`${t.getMonth() + 1}/${t.getDate()}`);
  }
  return out;
}

function dailyCounts(items, n, key = 'time') {
  const now = clock.now();
  const arr = new Array(n).fill(0);
  items.forEach((it) => {
    const d = Math.floor((now - it[key]) / 86400e3);
    if (d >= 0 && d < n) arr[n - 1 - d] += 1;
  });
  return arr;
}

export default function Dashboard() {
  const state = useStore();
  const nav = useNavigate();
  const role = store.role();
  const { enabled } = useMotionPrefs();

  const d = useMemo(() => {
    const orders = store.scopedOrders(state.role);
    const mk = orders.filter((o) => o.engine === 'mk');
    const rk = orders.filter((o) => o.engine === 'rk');
    const mkDone = mk.filter((o) => o.status === 'DONE').length;
    const rkDone = rk.filter((o) => o.status === 'DONE').length;
    const adopted = orders.filter((o) => o.adopted).length;

    return {
      mk,
      rk,
      mkActive: mk.filter((o) => ['NEW', 'WORKING'].includes(o.status)).length,
      mkConv: mk.length ? Math.round((mkDone / mk.length) * 100) : 0,
      mkValue: sum(mk.map((o) => o.value || 0)),
      rkActive: rk.filter((o) => ACTIVE.includes(o.status)).length,
      rkRate: rk.length ? Math.round((rkDone / rk.length) * 100) : 0,
      rkOverdue: rk.filter((o) => ACTIVE.includes(o.status) && o.slaDue < clock.now()).length,
      adoptRate: Math.min(100, Math.round(
        ((adopted + state.feedbackStats.useful)
          / Math.max(orders.length + state.feedbackStats.useful + state.feedbackStats.useless, 1)) * 100,
      )),
      mkRuns: dailyCounts(state.runs.filter((r) => r.engine === 'mk'), 14),
      rkRuns: dailyCounts(state.runs.filter((r) => r.engine === 'rk'), 14),
      grHits: dailyCounts(state.guardrailHits, 14),
    };
  }, [state]);

  const allOrders = store.scopedOrders(state.role);

  // 场景分布：两条线放在同一张图里，用颜色区分引擎
  const dist = useMemo(() => {
    const agg = {};
    allOrders.forEach((o) => { agg[o.scene] = (agg[o.scene] || 0) + 1; });
    return Object.entries(agg)
      .sort((a, b) => b[1] - a[1])
      .map(([code, value]) => ({
        label: code,
        value,
        color: ENGINE_COLOR[code.startsWith('RK') ? 'rk' : 'mk'],
        tipTitle: `${code} ${(store.scene(code) || {}).name || ''}`,
        tip: '工单数',
      }));
  }, [allOrders]);

  // 机构排行：营销 / 风控 两列并排，一眼看出哪个机构偏科
  const orgRows = useMemo(() => {
    const agg = {};
    allOrders.forEach((o) => {
      const c = store.customer(o.customerId);
      const org = c ? c.org : '其他';
      agg[org] = agg[org] || { mk: 0, rk: 0, total: 0, done: 0 };
      agg[org][o.engine] += 1;
      agg[org].total += 1;
      if (o.status === 'DONE') agg[org].done += 1;
    });
    return Object.entries(agg)
      .sort((a, b) => b[1].total - a[1].total)
      .map(([org, v]) => ({
        key: org, org, mk: v.mk, rk: v.rk, total: v.total, done: v.done,
        rate: Math.round((v.done / v.total) * 100),
      }));
  }, [allOrders]);

  const events = useMemo(() => {
    const list = [];
    state.runs.slice(0, 10).forEach((r) => list.push({
      time: r.time,
      color: ENGINE_COLOR[r.engine],
      text: `${r.scene} 推送完成 · ${r.counts.orders} 工单 / ${r.counts.delivered} 触达${r.degraded ? ' · 已降级' : ''}`,
      to: `/trace/${r.id}`,
    }));
    state.audit.slice(0, 6).forEach((a) => list.push({
      time: a.time,
      color: 'var(--ink-3)',
      text: `${a.who} · ${a.action}：${a.detail.slice(0, 46)}`,
    }));
    return list.sort((a, b) => b.time - a.time).slice(0, 14);
  }, [state]);

  const mkTiles = [
    { label: '在途商机', value: d.mkActive, unit: '条', delta: 12, spark: d.mkRuns, color: ENGINE_COLOR.mk, onClick: () => nav('/marketing') },
    { label: '商机转化率', value: d.mkConv, unit: '%', delta: 4 },
    { label: '预估价值合计', value: fmtMoney(d.mkValue), delta: 8, hint: '在途与已办结商机工单预估价值合计' },
    { label: 'AI 建议采纳率', value: d.adoptRate, unit: '%', delta: 5, hint: '采纳次数与正向反馈占推送总量的比例' },
  ];
  const rkTiles = [
    { label: '待处置风险', value: d.rkActive, unit: '条', delta: -6, invert: true, spark: d.rkRuns, color: ENGINE_COLOR.rk, onClick: () => nav('/risk') },
    { label: '处置率', value: d.rkRate, unit: '%', delta: 3 },
    { label: 'SLA 超时', value: d.rkOverdue, unit: '条', delta: -2, deltaUnit: ' 条', invert: true, onClick: () => nav('/risk') },
    { label: '合规检查命中', value: state.guardrailHits.length, unit: '次', delta: -9, invert: true, hint: '近 14 天累计', onClick: () => nav('/guardrails') },
  ];
  // 只有双线角色才两组都看；单条线角色只看自己那组
  const groups = role.line === 'mk' ? [['营销引擎', 'mk', mkTiles]]
    : role.line === 'rk' ? [['风控引擎', 'rk', rkTiles]]
      : [['营销引擎', 'mk', mkTiles], ['风控引擎', 'rk', rkTiles]];

  return (
    <>
      <PageHeader
        icon="dashboard"
        title="双擎驾驶舱"
        desc={`数据范围${SCOPE_LABEL[role.scope]} · 截至 ${fmtTime(clock.now())}`}
        extra={<Button icon={<ActionIcon name="demo" />} onClick={() => nav('/settings?tab=demo')}>演示控制台</Button>}
      />

      {groups.map(([title, key, tiles]) => (
        <div key={key} style={{ marginBottom: 14 }}>
          <div className="section-label">
            {key === 'mk' ? <ENGINE_ICON.mk style={{ color: ENGINE_COLOR.mk }} /> : <ENGINE_ICON.rk style={{ color: ENGINE_COLOR.rk }} />}
            {title}
          </div>
          <motion.div
            className="metric-grid"
            variants={enabled ? staggerContainer(0.05) : undefined}
            initial="initial"
            animate="animate"
          >
            {tiles.map((t) => (
              <motion.div key={t.label} variants={enabled ? staggerItem : undefined}>
                <StatTile {...t} />
              </motion.div>
            ))}
          </motion.div>
        </div>
      ))}

      <Row gutter={[14, 14]} style={{ marginTop: 14 }}>
        <Col xs={24} lg={14}>
          <Card size="small" title="近 14 天推送趋势">
            <LineChart
              labels={dayLabels(14)}
              series={[
                { name: '营销引擎', color: ENGINE_COLOR.mk, values: d.mkRuns },
                { name: '风控引擎', color: ENGINE_COLOR.rk, values: d.rkRuns },
              ]}
              unit=" 次"
            />
          </Card>
        </Col>
        <Col xs={24} lg={10}>
          <Card size="small" title="场景分布">
            {dist.length
              ? <BarChart items={dist} onBarClick={(it) => nav(String(it.label).startsWith('RK') ? '/risk' : '/marketing')} />
              : <EmptyState text="暂无工单" hint="去设置 → 演示与数据触发一次推送" />}
          </Card>
        </Col>
      </Row>

      <Row gutter={[14, 14]} style={{ marginTop: 14 }}>
        <Col xs={24} lg={14}>
          <Card
            size="small"
            title="合规检查命中趋势"
            extra={<Link to="/guardrails">命中明细 →</Link>}
          >
            <LineChart
              labels={dayLabels(14)}
              series={[{ name: '命中次数', color: 'var(--series-2)', values: d.grHits }]}
              unit=" 次"
            />
          </Card>
        </Col>
        <Col xs={24} lg={10}>
          <Card size="small" title="机构排行" extra={<span className="hint">双线合计</span>}>
            <Table
              size="small"
              pagination={false}
              dataSource={orgRows}
              locale={{ emptyText: <EmptyState text="暂无数据" /> }}
              columns={[
                { title: '机构', dataIndex: 'org' },
                { title: '营销', dataIndex: 'mk', align: 'right', width: 56, render: (v) => <span className="num" style={{ color: v ? ENGINE_COLOR.mk : 'var(--ink-3)' }}>{v}</span> },
                { title: '风控', dataIndex: 'rk', align: 'right', width: 56, render: (v) => <span className="num" style={{ color: v ? ENGINE_COLOR.rk : 'var(--ink-3)' }}>{v}</span> },
                { title: '办结', dataIndex: 'done', align: 'right', width: 56 },
                {
                  title: '办结率',
                  dataIndex: 'rate',
                  align: 'right',
                  width: 78,
                  render: (v) => <span className="num" style={{ fontWeight: 600 }}>{v}%</span>,
                },
              ]}
            />
          </Card>
        </Col>
      </Row>

      <Card size="small" title="实时事件流" style={{ marginTop: 14 }} extra={<Link to="/runs">运行台账 →</Link>}>
        <div className="event-stream">
          {events.map((e, i) => (
            <div className="event-line" key={i}>
              <span className="ev-time">{fmtTime(e.time).slice(6)}</span>
              <span className="ev-dot" style={{ background: e.color }} />
              <span>{e.to ? <Link to={e.to}>{e.text}</Link> : e.text}</span>
            </div>
          ))}
        </div>
      </Card>
    </>
  );
}
