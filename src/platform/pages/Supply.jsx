/* 工小数 · 对外供数
 *
 * 本平台与消费方的边界就写在这一页：
 *   · lake_* 归本平台，对外只读
 *   · app_*  归工小策，本平台不碰
 * 线索存量按场景列出来——消费方领走一条就 consumed=true，这里的数会往下掉。
 */
import { useState, useEffect, useCallback } from 'react';
import { Card, Table, Tag, Button, Alert, Descriptions, Row, Col, App as AntApp } from 'antd';
import { isConfigured } from '../../core/db/client.js';
import { signalBacklog } from '../../core/db/repo.js';
import { PageHeader, EmptyState } from '../../components/Common.jsx';

/* 表归属矩阵：README 里那张表，搬到界面上，省得演示时靠嘴解释 */
const OWNERSHIP = [
  { key: 'facts', layer: '原始事实', owner: '本平台', access: '消费方只读', tables: 'lake_txn_daily · lake_repayment · lake_collateral · lake_filings · lake_news' },
  { key: 'master', layer: '主数据与图谱', owner: '本平台', access: '消费方只读', tables: 'lake_customers · lake_relations' },
  { key: 'feature', layer: '特征', owner: '本平台', access: '消费方只读', tables: 'lake_features' },
  { key: 'model', layer: '模型与线索', owner: '本平台', access: '消费方只读 + 回写 consumed', tables: 'lake_models · lake_signals' },
  { key: 'app', layer: '工单与留痕', owner: '工小策', access: '本平台不访问', tables: 'app_orders · app_runs · app_inbox · app_audit · app_guardrail_hits' },
  { key: 'conf', layer: '场景与 Skill 配置', owner: '工小策', access: '本平台不访问', tables: 'app_scenes · app_skills · app_evals' },
];

export default function Supply() {
  const { message } = AntApp.useApp();
  const [backlog, setBacklog] = useState(null);
  const [loading, setLoading] = useState(false);
  const connected = isConfigured();

  const load = useCallback(async () => {
    if (!isConfigured()) return;
    setLoading(true);
    try {
      setBacklog(await signalBacklog());
    } catch (e) {
      message.error(`读取失败：${e.message}`);
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => { load(); }, [load]);

  const rows = Object.entries(backlog || {})
    .sort((a, b) => b[1] - a[1])
    .map(([scene, n]) => ({ key: scene, scene, n }));
  const total = rows.reduce((s, r) => s + r.n, 0);

  return (
    <>
      <PageHeader
        icon="journey"
        title="对外供数"
        desc="谁在用这个库、还剩多少条线索没被领走"
        extra={<Button loading={loading} onClick={load} disabled={!connected}>刷新</Button>}
      />

      <Row gutter={[14, 14]}>
        <Col xs={24} lg={10}>
          <Card size="small" title={<>未消费线索 {total > 0 && <Tag color="cyan">{total} 条</Tag>}</>}>
            {!connected ? (
              <EmptyState text="尚未连库" hint="到「造数与库表」填连接配置。" />
            ) : rows.length ? (
              <Table
                size="small"
                pagination={false}
                dataSource={rows}
                columns={[
                  { title: '场景', dataIndex: 'scene', render: (v) => <code className="mono">{v}</code> },
                  {
                    title: '剩余',
                    dataIndex: 'n',
                    align: 'right',
                    width: 90,
                    render: (v) => <b className="num">{v}</b>,
                  },
                ]}
              />
            ) : (
              <EmptyState text="暂无未消费线索" hint="可到「造数与库表」重新执行造数作业。" />
            )}
          </Card>
        </Col>

        <Col xs={24} lg={14}>
          <Card size="small" title="消费方">
            <Descriptions size="small" column={1} bordered>
              <Descriptions.Item label="系统">工小策 · 银行营销风控双擎智能体平台</Descriptions.Item>
              <Descriptions.Item label="取数方式">
                <code className="mono">
                  SELECT * FROM lake_signals WHERE consumed = false ORDER BY score DESC
                </code>
              </Descriptions.Item>
              <Descriptions.Item label="回写">仅 <code className="mono">lake_signals.consumed</code>，标记已领取</Descriptions.Item>
              <Descriptions.Item label="降级">领不到线索时消费方回落到自带剧本，本平台不感知</Descriptions.Item>
            </Descriptions>
            <Alert
              style={{ marginTop: 12 }}
              type="info"
              showIcon
              message="线索判定在本平台完成"
              description="消费方拿到的是带 score / reason_codes / 特征快照的线索，不是原始事实。评分卡的分箱与权重可审计，reason code 由 |WOE × 权重| 排序直接得出——消费方不重算，只解释与处置。"
            />
          </Card>
        </Col>
      </Row>

      <Card size="small" title="表归属" style={{ marginTop: 14 }}>
        <Table
          size="small"
          pagination={false}
          dataSource={OWNERSHIP}
          columns={[
            { title: '层', dataIndex: 'layer', width: 140 },
            {
              title: '归属',
              dataIndex: 'owner',
              width: 100,
              render: (v) => <Tag color={v === '本平台' ? 'cyan' : 'default'}>{v}</Tag>,
            },
            { title: '对方权限', dataIndex: 'access', width: 190 },
            { title: '表', dataIndex: 'tables', render: (v) => <code className="mono" style={{ fontSize: 11.5 }}>{v}</code> },
          ]}
        />
      </Card>
    </>
  );
}
