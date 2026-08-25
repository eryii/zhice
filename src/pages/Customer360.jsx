/* 工小策 · 客户信息（关系图谱 + 顺着担保关系查一圈） */
import { useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  Card, Descriptions, Button, Space, Tag, Segmented, Timeline, Result,
  Modal, Table, Progress, App as AntApp, Row, Col,
} from 'antd';
import { useStore, store } from '../core/store.js';
import { on } from '../core/bus.js';
import { relatedScan } from '../core/engine.js';
import { fmtMoney, fmtTime, maskPhone, maskAcct } from '../core/format.js';
import { PageHeader, StatusTag, LevelTag, EmptyState } from '../components/Common.jsx';
import { RelationGraph } from '../components/RelationGraph.jsx';
import { ActionIcon } from '../icons.jsx';
import { profile } from '../core/org.js';

export default function Customer360() {
  const { id } = useParams();
  const state = useStore();
  const nav = useNavigate();
  const { message } = AntApp.useApp();

  const [depth, setDepth] = useState(1);
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0, customer: '' });
  const [result, setResult] = useState(null);

  const c = store.customer(id);
  if (!c) {
    return (
      <Result
        status="404" title="客户不存在"
        extra={<Button type="primary" onClick={() => nav('/customers')}>返回客户列表</Button>}
      />
    );
  }

  const orders = store.ordersOf(c.id).slice().sort((a, b) => b.createdAt - a.createdAt);
  const inCircle = c.tags.some((t) => t.includes('担保圈'));
  const openOrders = orders.filter((o) => o.status !== 'DONE');

  const events = [
    ...state.signals.filter((s) => s.customerId === c.id).map((s) => ({ time: s.time, text: `信号：${s.title}` })),
    ...orders.flatMap((o) => (o.timeline || []).map((t) => ({ time: t.time, text: `[${o.id}] ${t.text}`, oid: o.id }))),
  ].sort((a, b) => b.time - a.time).slice(0, 12);

  const runScan = async () => {
    setScanning(true);
    setProgress({ done: 0, total: 0, customer: '' });
    const off = on('scan:progress', (d) => setProgress(d));
    try {
      const created = await relatedScan(c.id, ['guarantee']);
      setResult(created);
      message.success(`关联排查完成：圈内 ${created.length} 家主体已生成排查工单`);
    } finally {
      off();
      setScanning(false);
    }
  };

  return (
    <>
      <PageHeader
        title={c.name}
        desc={`${c.type} · ${c.industry} · ${c.org} · 客户经理 ${profile(c.managerId)?.name || '待分配'}`}
        tags={(
          <Space size={[0, 4]} wrap>
            {c.tags.map((t) => (
              <Tag key={t} color={t.includes('担保圈') || t === '关注类' ? 'orange' : undefined}>{t}</Tag>
            ))}
          </Space>
        )}
        extra={<Button onClick={() => nav('/customers')}>← 客户列表</Button>}
      />

      <Row gutter={[14, 14]}>
        <Col xs={24} md={8}>
          <Card size="small" title="基本信息" style={{ height: '100%' }}>
            <Descriptions column={1} size="small" colon={false}>
              <Descriptions.Item label="评级">{c.rating}</Descriptions.Item>
              <Descriptions.Item label="成立年份">{c.regYear}</Descriptions.Item>
              <Descriptions.Item label="联系电话">
                <span className="mono">{maskPhone(c.phone)}</span>
                <span className="hint" style={{ marginLeft: 6 }}>已脱敏</span>
              </Descriptions.Item>
              <Descriptions.Item label="账号">
                {c.acct === '—'
                  ? <span className="muted">未开户</span>
                  : <span className="mono">{maskAcct(c.acct)}</span>}
              </Descriptions.Item>
            </Descriptions>
          </Card>
        </Col>

        <Col xs={24} md={8}>
          <Card size="small" title="敞口" style={{ height: '100%' }}>
            <Descriptions column={1} size="small" colon={false}>
              <Descriptions.Item label="授信总额"><b>{fmtMoney(c.exposure.credit)}</b></Descriptions.Item>
              <Descriptions.Item label="用信余额">
                <div style={{ width: '100%' }}>
                  <b>{fmtMoney(c.exposure.used)}</b>
                  {c.exposure.credit > 0 && (
                    <Progress
                      percent={Math.round((c.exposure.used / c.exposure.credit) * 100)}
                      size="small"
                      strokeColor={c.exposure.used / c.exposure.credit > 0.9 ? 'var(--status-critical)' : 'var(--series-1)'}
                    />
                  )}
                </div>
              </Descriptions.Item>
              <Descriptions.Item label="对外担保">{fmtMoney(c.exposure.guarantee)}</Descriptions.Item>
              {c.aum != null && <Descriptions.Item label="AUM">{fmtMoney(c.aum)}</Descriptions.Item>}
            </Descriptions>
          </Card>
        </Col>

        <Col xs={24} md={8}>
          <Card size="small" title={`在途工单（${openOrders.length}）`} style={{ height: '100%' }}>
            {orders.length === 0
              ? <EmptyState text="该客户暂无工单" />
              : orders.slice(0, 5).map((o) => (
                <div key={o.id} style={{ marginBottom: 8, fontSize: 12.5 }}>
                  <Link to={`/order/${o.id}`}>{o.id}</Link>
                  <StatusTag status={o.status} />
                  <div className="muted" style={{ fontSize: 11.5 }}>{o.title.slice(0, 30)}…</div>
                </div>
              ))}
          </Card>
        </Col>
      </Row>

      <Card
        size="small"
        title="关系图谱"
        style={{ marginTop: 14 }}
        extra={(
          <Space>
            <span className="hint">点击节点可跳转</span>
            <Segmented
              size="small"
              value={depth}
              onChange={setDepth}
              options={[{ label: '1 度', value: 1 }, { label: '2 度', value: 2 }]}
            />
            {inCircle && (
              <Button danger size="small" icon={<ActionIcon name="scan" />} loading={scanning} onClick={runScan}>
                顺着担保关系查一圈
              </Button>
            )}
          </Space>
        )}
      >
        {scanning && (
          <div style={{ marginBottom: 10 }}>
            <Progress
              percent={progress.total ? Math.round((progress.done / progress.total) * 100) : 5}
              status="active"
              format={() => `${progress.done}/${progress.total || '?'}`}
            />
            <div className="muted" style={{ fontSize: 12 }}>
              正在沿担保链扫描…{progress.customer && ` 当前：${progress.customer}`}
            </div>
          </div>
        )}
        <RelationGraph
          centerId={c.id}
          depth={depth}
          onSelect={(cid) => cid !== c.id && nav(`/customer/${cid}`)}
          highlight={result ? result.map((o) => o.customerId) : []}
        />
      </Card>

      <Card size="small" title="事件时间轴" style={{ marginTop: 14 }}>
        {events.length === 0
          ? <EmptyState text="暂无事件" />
          : (
            <Timeline
              style={{ marginTop: 6 }}
              items={events.map((e) => ({
                color: e.text.includes('联动') || e.text.includes('超时') ? 'red' : 'blue',
                children: (
                  <div>
                    <div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{fmtTime(e.time)}</div>
                    <div>{e.oid ? <Link to={`/order/${e.oid}`}>{e.text}</Link> : e.text}</div>
                  </div>
                ),
              }))}
            />
          )}
      </Card>

      <Modal
        title="关联排查结果"
        open={!!result}
        onCancel={() => setResult(null)}
        width={640}
        footer={[
          <Button key="stay" onClick={() => setResult(null)}>留在本页</Button>,
          <Button key="go" type="primary" onClick={() => { setResult(null); nav('/risk'); }}>
            去风控工作台查看
          </Button>,
        ]}
      >
        {result && (
          <>
            <p>
              以 <b>{c.name}</b> 为风险源沿担保关系扫描 2 度，命中 {result.length} 家关联主体，已批量生成排查工单。
            </p>
            <Table
              size="small"
              rowKey="id"
              pagination={false}
              dataSource={result}
              onRow={(o) => ({ onClick: () => { setResult(null); nav(`/order/${o.id}`); }, style: { cursor: 'pointer' } })}
              columns={[
                { title: '工单', dataIndex: 'id', width: 130 },
                {
                  title: '客户',
                  dataIndex: 'customerId',
                  render: (cid) => (store.customer(cid) || {}).name,
                },
                { title: '等级', dataIndex: 'level', width: 70, render: (l) => <LevelTag level={l} /> },
              ]}
            />
          </>
        )}
      </Modal>
    </>
  );
}
