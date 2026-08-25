/* 工小策 · 风控工作台 */
import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, Button, Space, Tag } from 'antd';
import { useStore, store } from '../core/store.js';
import { clock } from '../core/clock.js';
import { PageHeader } from '../components/Common.jsx';
import { OrderTable } from '../components/OrderTable.jsx';

const ACTIVE = ['NEW', 'WORKING', 'ESCALATED'];
const STAGES = ['贷前', '贷中', '贷后', '合规', '通道'];

export default function Risk() {
  const state = useStore();
  const nav = useNavigate();
  const [stage, setStage] = useState('all');

  const orders = useMemo(() => {
    let list = store.scopedOrders(state.role, 'rk');
    if (stage !== 'all') list = list.filter((o) => (store.scene(o.scene) || {}).stage === stage);
    // 在办的排前面，再按 SLA 紧迫度排——最该先看的在最上面
    return list.slice().sort((a, b) => {
      const act = (o) => (ACTIVE.includes(o.status) ? 0 : 1);
      return act(a) - act(b) || (a.slaDue || 9e15) - (b.slaDue || 9e15);
    });
  }, [state, stage]);

  const overdue = orders.filter((o) => ACTIVE.includes(o.status) && o.slaDue < clock.now()).length;

  return (
    <>
      <PageHeader
        icon="risk"
        title="风控工作台"
        tags={overdue > 0 && <Tag color="red">{overdue} 条已超时</Tag>}
      />

      <Space wrap style={{ marginBottom: 12 }}>
        <Button size="small" type={stage === 'all' ? 'primary' : 'default'} onClick={() => setStage('all')}>
          全部
        </Button>
        {STAGES.map((s) => (
          <Button key={s} size="small" type={stage === s ? 'primary' : 'default'} onClick={() => setStage(s)}>
            {s}
          </Button>
        ))}
      </Space>

      <Card size="small" styles={{ body: { padding: 0 } }}>
        <OrderTable
          orders={orders}
          valueColumn="exposure"
          emptyText="本周期段暂无风险工单"
          emptyHint="去设置 → 演示与数据触发一次 RK-01 舆情推送"
          emptyAction={<Button type="primary" size="small" onClick={() => nav('/settings?tab=demo')}>打开演示控制台</Button>}
        />
      </Card>
    </>
  );
}
