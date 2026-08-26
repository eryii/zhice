/* 工小策 · 工单详情与处置 */
import { useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  Card, Descriptions, Button, Space, Timeline, Alert, Modal, Input,
  Tag, App as AntApp, Result, Row, Col, Drawer,
} from 'antd';
import { motion } from 'motion/react';
import { useStore, store } from '../core/store.js';
import { fmtTime, fmtAgo, fmtMoney, fmtCountdown } from '../core/format.js';
import { deliver } from '../core/ports.js';
import { uid } from '../core/bus.js';
import {
  PageHeader, StatusTag, LevelTag, EngineTag, SlaText, ConfidenceBar, EmptyState,
} from '../components/Common.jsx';
import { FEATURE_CATALOG } from '../core/lake/features.js';
import { useMotionPrefs } from '../shell/MotionProvider.jsx';
import { ActionIcon, PageIcon } from '../icons.jsx';
import { profile } from '../core/org.js';

const ACTIVE = ['NEW', 'WORKING', 'ESCALATED'];

export default function OrderDetail() {
  const { id } = useParams();
  const state = useStore();
  const nav = useNavigate();
  const { message, modal } = AntApp.useApp();
  const { enabled, dur } = useMotionPrefs();
  const [evidence, setEvidence] = useState(null);
  const [doneOpen, setDoneOpen] = useState(false);
  const [doneNote, setDoneNote] = useState('');

  const o = store.order(id);
  if (!o) {
    return (
      <Result
        status="404"
        title="工单不存在"
        subTitle={`没有找到 ${id}——可能已被「清空平台业务数据」清掉了`}
        extra={<Button type="primary" onClick={() => nav('/inbox')}>返回收件箱</Button>}
      />
    );
  }

  const c = store.customer(o.customerId);
  const scene = store.scene(o.scene) || {};
  const role = store.role();
  const a = o.analysis;
  const adv = o.advice;
  const sla = o.slaDue && ACTIVE.includes(o.status) ? fmtCountdown(o.slaDue) : null;

  /* ---------- 动作 ---------- */
  const push = (text) => o.timeline.push({ time: Date.now(), text });

  const feedback = (kind) => {
    o.feedback = kind;
    if (kind === '无用') {
      state.evals.push({
        id: uid('ev'), skill: o.scene, name: `来自工单反馈 · ${o.id}`,
        input: (o.aiSummary || '').slice(0, 60),
        expect: '（待运营补充期望要点：用户标记本条分析无用）',
        from: '工单反馈',
      });
      state.feedbackStats.useless += 1;
      message.success('已存为评测用例，将驱动下一版 Skill（评测中心可见）');
    } else {
      state.feedbackStats.useful += 1;
      message.success('感谢反馈');
    }
    push(`${role.name} 反馈 AI 分析「${kind}」${kind === '无用' ? '，已回流评测集' : ''}`);
    store.audit(role.name, 'AI 反馈', `${o.id} · ${kind}`);
  };

  const adopt = () => {
    o.adopted = true;
    push(`${role.name} 一键采纳 AI 行动建议`);
    store.audit(role.name, '采纳建议', o.id);
    message.success('已采纳，行动项进入待办');
  };

  const act = (kind) => {
    if (kind === 'claim') {
      o.status = 'WORKING';
      push(`${role.name} 认领工单`);
    }
    if (kind === 'escalate') {
      o.status = 'ESCALATED';
      o.escalated = (o.escalated || 0) + 1;
      push(`${role.name} 升级至主管（第 ${o.escalated} 级）`);
    }
    if (kind === 'unfreeze') {
      o.status = 'NEW';
      push(`${role.name} 解冻工单（风险解除）`);
    }
    if (kind === 'urge') {
      push(`王涛 一键催办，已通知 ${o.assignee}`);
      deliver({ to: o.assignee, channel: 'imsg', title: `【催办】${o.id} 请尽快处置`, body: o.title, orderId: o.id });
      message.success('催办已发出');
    }
    store.audit(role.name, `工单动作·${kind}`, o.id);
    store.save();
  };

  const finish = () => {
    o.status = 'DONE';
    o.result = doneNote || '已处置';
    push(`${role.name} 办结：${doneNote || '已处置'}`);
    store.audit(role.name, '工单动作·done', o.id);
    store.save();
    setDoneOpen(false);
    setDoneNote('');
    message.success('工单已办结');
  };

  const actions = [];
  if (o.status === 'NEW') actions.push(['claim', '认领', 'primary']);
  if (ACTIVE.includes(o.status)) {
    actions.push(['done', '办结', 'default']);
    if (o.engine === 'rk') actions.push(['escalate', '升级主管', 'default']);
  }
  if (o.status === 'FROZEN') actions.push(['unfreeze', '解冻（风险解除后）', 'default']);
  if (state.role === 'wang' && ACTIVE.includes(o.status)) actions.push(['urge', '一键催办', 'danger']);

  return (
    <>
      <PageHeader
        title={o.id}
        desc={o.title}
        tags={(
          <Space size={0} wrap>
            <EngineTag engine={o.engine} />
            <LevelTag level={o.level} />
            <StatusTag status={o.status} />
            {o.humanReview && <Tag color="orange">需人工复核</Tag>}
            {o.adopted && <Tag color="green" icon={<ActionIcon name="ok" />}>建议已采纳</Tag>}
          </Space>
        )}
        extra={o.runId && <Button onClick={() => nav(`/trace/${o.runId}`)} icon={<PageIcon name="trace" />}>本次推送 Trace</Button>}
      />

      {o.status === 'FROZEN' && (
        <Alert
          type="error" showIcon style={{ marginBottom: 14 }}
          message="本工单已被联动自动冻结"
          description="该客户命中红色风险，营销动作暂停。风险解除后可于处置动作中解冻。"
        />
      )}
      {o.status === 'ESCALATED' && (
        <Alert
          type="warning" showIcon style={{ marginBottom: 14 }}
          message={`已升级至主管（第 ${o.escalated || 1} 级）`}
          description="SLA 超时或人工升级触发，督办消息已推送至支行行长。"
        />
      )}

      <Row gutter={[14, 14]}>
        <Col xs={24} lg={16}>
          <Card size="small" title="① 概览">
            <Descriptions size="small" column={{ xs: 1, sm: 2 }} colon={false}>
              <Descriptions.Item label="场景">
                <Link to="/scenes">{o.scene}</Link> · {scene.name}
                <span className="muted">（{scene.stage}）</span>
              </Descriptions.Item>
              <Descriptions.Item label="客户">
                {c ? <Link to={`/customer/${c.id}`}>{c.name}</Link> : '—'}
                {c && <span className="muted"> · {c.org} · {profile(c.managerId)?.name || '待分配'}</span>}
              </Descriptions.Item>
              <Descriptions.Item label="SLA">
                {sla ? <><SlaText sla={sla} /> <span className="muted">（时限 {scene.sla || 24}h）</span></> : <span className="muted">—</span>}
              </Descriptions.Item>
              <Descriptions.Item label="创建时间">
                {fmtTime(o.createdAt)} <span className="muted">（{fmtAgo(o.createdAt)}）</span>
              </Descriptions.Item>
              {o.value != null && (
                <Descriptions.Item label="预估价值">
                  <b>{fmtMoney(o.value)}</b>
                  {o.prob && <span className="muted"> · 成功率 {(o.prob * 100).toFixed(0)}%</span>}
                </Descriptions.Item>
              )}
              {o.result && <Descriptions.Item label="处置结果">{o.result}</Descriptions.Item>}
            </Descriptions>
          </Card>

          <Card
            size="small"
            title="② AI 分析"
            extra={<span className="hint">分析员</span>}
            style={{ marginTop: 14 }}
          >
            {!a ? (
              <EmptyState
                text={`本工单为${o.scene === 'RK-02' ? '批量排查副单' : '通道型 / 批量'}工单，未生成独立 AI 分析`}
                hint={o.runId ? '可查看本次推送的 Trace 了解全过程' : undefined}
                action={o.runId && <Button size="small" onClick={() => nav(`/trace/${o.runId}`)}>查看 Trace</Button>}
              />
            ) : (
              <>
                {a.degraded && (
                  <Alert
                    type="warning" showIcon style={{ marginBottom: 12 }}
                    message="本次为降级输出（规则模板）"
                    description="模型调用超时，责任链降级。降级标记已写入 Trace。"
                  />
                )}
                {a.lead && (
                  <div className="lead-evidence">
                    <div className="lead-evidence-head">
                      <span>模型判定</span>
                      <Tag className="mono">{a.lead.model} v{a.lead.modelVersion}</Tag>
                      <span className="lead-score">{a.lead.score}</span>
                      <span className="muted" style={{ fontSize: 11.5 }}>分</span>
                      <span className="muted mono" style={{ fontSize: 11, marginLeft: 'auto' }}>{a.lead.id}</span>
                    </div>
                    <div className="lead-reasons">
                      {(a.lead.reasonCodes || []).map((r, i) => <div key={i}>· {r}</div>)}
                    </div>
                    {Object.keys(a.lead.features || {}).length > 0 && (
                      <div className="lead-features">
                        {Object.entries(a.lead.features).map(([k, v]) => {
                          const cat = FEATURE_CATALOG.find((f) => f.key === k);
                          return (
                            <span className="lead-feature" key={k}>
                              {cat ? cat.name : k}
                              <b>{String(v)}</b>
                              {cat?.federated && <Tag color="purple" style={{ marginLeft: 4 }}>联邦</Tag>}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
                <div style={{ fontSize: 14, lineHeight: 1.7, marginBottom: 10 }}>
                  <b>结论：</b>{a.conclusion}
                </div>
                <Space size="large" wrap style={{ marginBottom: 12, fontSize: 12.5 }}>
                  {/* 信号说黄、研判上调到橙——两个等级都得看得见，
                      否则页头标「黄级」而这里标「橙级」，看的人不知道哪个管 SLA */}
                  <span>
                    风险等级 <LevelTag level={a.riskLevel} />
                    {o.signalLevel && o.signalLevel !== o.level && (
                      <Tag color="orange" style={{ marginLeft: 6 }}>
                        由信号 {o.signalLevel} 级上调 · SLA 已收紧
                      </Tag>
                    )}
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    置信度 <ConfidenceBar value={a.confidence} />
                    {a.confidence < 0.6 && <Tag color="orange">低置信 · 已转人工复核</Tag>}
                  </span>
                  <span>Skill <Link to={`/scene/${o.scene}?tab=flow`}>v{a.skillVersion}</Link></span>
                  {a.from === 'subagent' && <Tag color="cyan">子智能体独立研判</Tag>}
                </Space>

                {/* 独立复核的结论原来只存在 analysis.crossCheck 里，界面上没有任何落点。
                    而分歧时它正是「这条为什么被转人工」的唯一解释——最该给人看的东西。 */}
                {a.crossCheck && (
                  <div className={`cross-check${a.crossCheck.agree ? '' : ' diverged'}`}>
                    <div className="cc-head">
                      <ActionIcon name={a.crossCheck.agree ? 'ok' : 'warn'} />
                      独立复核 · {a.crossCheck.agree ? '认同原判定' : `分歧：复核判为 ${a.crossCheck.level}`}
                      {a.crossCheck.by === 'subagent' && <span className="cc-by">复核子智能体</span>}
                    </div>
                    {a.crossCheck.reason && <div className="cc-reason">{a.crossCheck.reason}</div>}
                    {!a.crossCheck.agree && (
                      <div className="cc-note">两方判定不一致，置信度已压至门禁以下并转人工复核</div>
                    )}
                  </div>
                )}

                {a.points.map((p, i) => (
                  <motion.div
                    key={i}
                    className={`analysis-point ${p.evidence ? '' : 'no-evidence'}`}
                    initial={enabled ? { opacity: 0, x: -8 } : false}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ duration: dur(0.25), delay: dur(i * 0.06) }}
                  >
                    {p.text}
                    <div>
                      {p.evidence
                        ? <span className="evidence-link" onClick={() => setEvidence(p)}><ActionIcon name="evidence" /> 依据：{p.evidence.field}</span>
                        : <span style={{ fontSize: 11.5, color: 'var(--status-serious)' }}>缺少依据引用，已标记低置信</span>}
                    </div>
                  </motion.div>
                ))}

                <div style={{ marginTop: 12, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <span className="muted" style={{ fontSize: 12.5 }}>分析质量反馈</span>
                  <Button size="small" icon={<ActionIcon name="useful" />} onClick={() => feedback('有用')}>有用</Button>
                  <Button size="small" icon={<ActionIcon name="useless" />} onClick={() => feedback('无用')}>无用（存为评测用例）</Button>
                  {o.feedback && (
                    <Tag color={o.feedback === '有用' ? 'green' : 'orange'}>已反馈：{o.feedback}</Tag>
                  )}
                </div>
              </>
            )}
          </Card>

          <Card
            size="small"
            title="③ 行动建议"
            extra={adv?.from === 'agent'
              ? <Tag color="blue" style={{ marginInlineEnd: 0 }}>模型产出 · 产品经准入校验</Tag>
              : <span className="hint">场景 playbook</span>}
            style={{ marginTop: 14 }}
          >
            {!adv ? (
              <EmptyState text="无行动建议（通道型场景或批量副单）" />
            ) : (
              <div style={{
                border: `1px solid ${o.adopted ? 'var(--status-good)' : 'var(--line-1)'}`,
                background: o.adopted ? 'color-mix(in srgb, var(--status-good) 5%, var(--surface-1))' : undefined,
                borderRadius: 10, padding: 13,
              }}>
                {adv.actions.map((x, i) => (
                  <div key={i} style={{ display: 'flex', gap: 8, marginBottom: 5, fontSize: 13.5 }}>
                    <span className="muted">{o.adopted ? '✔' : '·'}</span>
                    <span>
                      <b>{x.title}</b>
                      <span className="muted" style={{ fontSize: 12 }}> · {x.owner} · 优先级{x.priority}</span>
                    </span>
                  </div>
                ))}
                {adv.script && <div className="script-box">{adv.script}</div>}
                {adv.successProb && (
                  <div className="muted" style={{ marginTop: 10, fontSize: 12.5 }}>
                    预估成功率 {(adv.successProb * 100).toFixed(0)}% · 预估价值 {fmtMoney(adv.estValue)}
                  </div>
                )}
                <div style={{ marginTop: 11 }}>
                  {o.adopted
                    ? <Tag color="green" icon={<ActionIcon name="ok" />}>已采纳，行动项已进入待办</Tag>
                    : <Button type="primary" size="small" onClick={adopt}>一键采纳建议</Button>}
                </div>
              </div>
            )}
          </Card>
        </Col>

        <Col xs={24} lg={8}>
          <Card size="small" title="④ 处置动作">
            <Space wrap>
              {actions.length === 0
                ? <span className="muted" style={{ fontSize: 13 }}>已办结，无可用动作</span>
                : actions.map(([k, label, kind]) => (
                  <Button
                    key={k}
                    type={kind === 'primary' ? 'primary' : 'default'}
                    danger={kind === 'danger'}
                    onClick={() => (k === 'done' ? setDoneOpen(true) : act(k))}
                  >
                    {label}
                  </Button>
                ))}
            </Space>
          </Card>

          <Card size="small" title="⑤ 全链路时间轴" style={{ marginTop: 14 }}>
            <Timeline
              style={{ marginTop: 6 }}
              items={(o.timeline || []).slice().reverse().map((t) => ({
                color: t.text.includes('联动') || t.text.includes('超时') ? 'red'
                  : t.text.includes('办结') ? 'green' : 'blue',
                children: (
                  <div>
                    <div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{fmtTime(t.time)}</div>
                    <div>{t.text}</div>
                  </div>
                ),
              }))}
            />
          </Card>
        </Col>
      </Row>

      {/* 依据链抽屉 */}
      <Drawer
        title={evidence ? `依据链 · ${evidence.evidence.field}` : ''}
        open={!!evidence}
        onClose={() => setEvidence(null)}
        width={420}
      >
        {evidence && (
          <>
            <Descriptions column={1} size="small" bordered>
              <Descriptions.Item label="源字段">
                <code className="mono">{evidence.evidence.field}</code>
              </Descriptions.Item>
              <Descriptions.Item label="取值">{evidence.evidence.value}</Descriptions.Item>
              <Descriptions.Item label="采集环节">取数员 · 工具调用（见 Trace 的 tool span）</Descriptions.Item>
              <Descriptions.Item label="支撑要点">{evidence.text}</Descriptions.Item>
            </Descriptions>
            {o.runId && (
              <Button block style={{ marginTop: 14 }} onClick={() => { setEvidence(null); nav(`/trace/${o.runId}`); }}>
                去 Trace 看这次工具调用
              </Button>
            )}
          </>
        )}
      </Drawer>

      <Modal
        title="办结反馈"
        open={doneOpen}
        onOk={finish}
        onCancel={() => setDoneOpen(false)}
        okText="确认办结"
        cancelText="取消"
      >
        <Input.TextArea
          rows={4}
          value={doneNote}
          onChange={(e) => setDoneNote(e.target.value)}
          placeholder="填写处置结论（如：已完成现场核查，风险可控 / 客户已开户并叙作结算）"
        />
      </Modal>
    </>
  );
}
