/* 工小策 · 场景中心（22 类树 + 零代码新增向导） */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Card, Table, Tag, Button, Modal, Steps, Input, Select, InputNumber,
  Space, Radio, Result, Alert, App as AntApp, Statistic, Row, Col,
} from 'antd';
import { useStore, store } from '../core/store.js';
import { fmtDate } from '../core/format.js';
import { run } from '../core/engine.js';
import { NODE_TYPES, PIPELINES } from '../core/flow.js';
import { ALL_MODELS } from '../core/lake/modelConfig.js';
import { POSITIONS, LINE_DEPT, ownsScene, canCreateScene, primaryLine, ownerForNew, sceneOwner } from '../core/org.js';
import { PageHeader } from '../components/Common.jsx';
import { ActionIcon, AgentIcon } from '../icons.jsx';

const GROUPS = [
  { engine: 'mk', title: '营销引擎 · 客户经营线', stages: ['获客', '激活', '提升', '留存', '挽回'] },
  { engine: 'rk', title: '风控引擎 · 风险管理线', stages: ['贷前', '贷中', '贷后', '合规', '通道'] },
];

/** 本条线内下一个可用编码——两个部门各自编号，不会撞号 */
function nextCode(line) {
  const prefix = line === 'rk' ? 'RK' : 'MK';
  const used = new Set(store.state.scenes.filter((s) => s.engine === line).map((s) => s.code));
  for (let i = 1; i < 100; i++) {
    const code = `${prefix}-${String(i).padStart(2, '0')}`;
    if (!used.has(code)) return code;
  }
  return `${prefix}-99`;
}

export default function Scenes() {
  const state = useStore();
  const nav = useNavigate();
  const { message } = AntApp.useApp();
  const [wizardOpen, setWizardOpen] = useState(false);

  // 场景归口省行业务部门：跨部门可见，但只有归口部门能新增与修改
  const scenes = state.scenes;
  const canCreate = canCreateScene(state.role);
  const mine = scenes.filter((s) => ownsScene(state.role, s));
  const impl = mine.filter((s) => s.impl).length;
  const groups = GROUPS;

  return (
    <>
      <PageHeader
        icon="scenes"
        title="场景中心"
        desc={canCreate ? undefined : '当前身份对场景为只读'}
        extra={canCreate && (
          <Button type="primary" icon={<ActionIcon name="add" />} onClick={() => setWizardOpen(true)}>
            新增场景（4 步向导）
          </Button>
        )}
      />

      <Row gutter={12} style={{ marginBottom: 14 }}>
        <Col xs={8}><Card size="small"><Statistic title="本部门归口" value={mine.length} /></Card></Col>
        <Col xs={8}><Card size="small"><Statistic title="其中已实现" value={impl} valueStyle={{ color: 'var(--status-good-text)' }} /></Card></Col>
        <Col xs={8}><Card size="small"><Statistic title="全行场景" value={scenes.length} valueStyle={{ color: 'var(--ink-3)' }} /></Card></Col>
      </Row>

      {groups.map((g) => (
        <Card
          size="small"
          key={g.engine}
          title={g.title}
          extra={<span className="muted" style={{ fontSize: 12 }}>{scenes.filter((s) => s.engine === g.engine).length} 类</span>}
          style={{ marginBottom: 14 }}
        >
          {g.stages.map((stage) => {
            const items = scenes.filter((s) => s.engine === g.engine && s.stage === stage);
            if (!items.length) return null;
            return (
              <div key={stage} style={{ marginBottom: 14 }}>
                <div style={{ fontSize: 12, color: 'var(--ink-3)', marginBottom: 5 }}>{stage}</div>
                <Table
                  size="small"
                  rowKey="code"
                  pagination={false}
                  dataSource={items}
                  onRow={(s) => ({ onClick: () => nav(`/scene/${s.code}`), style: { cursor: 'pointer' } })}
                  columns={[
                    { title: '编码', dataIndex: 'code', width: 82, render: (v) => <b className="mono">{v}</b> },
                    { title: '场景', dataIndex: 'name', width: 200 },
                    { title: '触发信号', dataIndex: 'signal', ellipsis: true },
                    {
                      title: '归口',
                      width: 132,
                      render: (_, s) => {
                        const own = ownsScene(state.role, s);
                        return (
                          <Tag color={own ? 'blue' : undefined}>
                            {POSITIONS[sceneOwner(s)]?.dept.replace('省行', '') || '—'}
                            {own ? '' : ' · 只读'}
                          </Tag>
                        );
                      },
                    },
                    { title: '输出动作', dataIndex: 'action', ellipsis: true, width: 200 },
                    {
                      title: '状态',
                      dataIndex: 'impl',
                      width: 168,
                      render: (v, s) => (v
                        ? (
                          <Space size={4}>
                            <Tag color="green" icon={<ActionIcon name="ok" />}>已实现</Tag>
                            {s.silent && <Tag>通道型</Tag>}
                            {s.brake && <Tag color="red">联动刹车</Tag>}
                            {s.intervention && <Tag color="gold">人工确认</Tag>}
                          </Space>
                        )
                        : <Tag>可扩展</Tag>),
                    },
                  ]}
                />
              </div>
            );
          })}
        </Card>
      ))}

      <SceneWizard
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        onCreated={(code, res) => {
          if (res?.order) nav(`/order/${res.order.id}`);
          else if (res?.run) nav(`/trace/${res.run.id}`);
          else message.success(`${code} 已创建并生效`);
        }}
      />
    </>
  );
}

/* ============================================================
 * 4 步向导：现场 3 分钟新增一个场景并跑通，全程零代码
 * ============================================================ */
function SceneWizard({ open, onClose, onCreated }) {
  const { message } = AntApp.useApp();
  const me = store.role();
  // 两条线都可建；默认落在本部门主管条线，归口始终是创建者所在部门
  const [line, setLine] = useState(() => primaryLine(me.userId));
  const mk06 = store.scene('MK-06');
  const preset = line === 'mk' && mk06 && !mk06.impl;

  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const [data, setData] = useState({
    code: preset ? 'MK-06' : nextCode(line),
    name: preset ? '结算资金沉淀挖潜' : '自定义场景',
    signal: preset ? '对公账户日均沉淀上台阶' : '',
    action: preset ? '现金管理 / 对公理财' : '',
    squad: [...PIPELINES.full],
    sla: 72,
    channel: 'todo',
  });

  const set = (patch) => setData((d) => ({ ...d, ...patch }));

  const switchLine = (v) => { setLine(v); set({ code: nextCode(v) }); };

  const reset = () => { setStep(0); setDone(null); setBusy(false); };

  const create = () => {
    let scene = store.scene(data.code);
    if (!scene) {
      scene = { code: data.code, engine: line, stage: '提升' };
      store.state.scenes.push(scene);
    }
    Object.assign(scene, {
      owner: ownerForNew(me.userId, line),   // 谁建的归谁管，与条线无关
      createdBy: me.userId,
      createdAt: Date.now(),
      name: data.name,
      signal: data.signal,
      action: data.action,
      impl: true,
      squad: data.squad,
      sla: data.sla,
      channel: data.channel === 'todo' ? undefined : data.channel,
      silent: data.channel !== 'todo',
    });

    if (!store.skillByScene(data.code)) {
      store.state.skills.push({
        id: data.code.toLowerCase().replace('-', ''),
        scene: data.code,
        active: '1.0.0',
        versions: [{
          version: '1.0.0',
          status: 'active',
          owner: store.role().name,
          updated: fmtDate(Date.now()),
          prompt: `你是${data.name}场景顾问。根据信号「${data.signal}」判断客户需求，匹配「${data.action}」类产品，生成跟进建议与话术。禁止承诺收益。`,
          note: '向导创建',
          score: {},
        }],
        evals: [],
      });
    }

    store.audit(me.name, '新增场景', `${data.code} ${data.name}（${POSITIONS[ownerForNew(me.userId, line)].dept}归口，${line === 'mk' ? '营销' : '风控'}线，向导创建）`);
    store.save();
    setDone({ code: data.code });
  };

  const runNow = async () => {
    setBusy(true);
    try {
      const res = await run(data.code, { source: 'wizard' });
      message.success(`${data.code} 执行完成：工单 ${res.run.counts.orders} / 触达 ${res.run.counts.delivered}`);
      onClose();
      reset();
      onCreated(data.code, res);
    } catch (e) {
      message.error(e.message);
    } finally {
      setBusy(false);
    }
  };

  const declaration = {
    code: data.code,
    name: data.name,
    engine: line,
    owner: POSITIONS[ownerForNew(me.userId, line)].dept,
    signal: data.signal,
    action: data.action,
    squad: data.squad,
    sla: data.sla,
    channel: data.channel,
    skill: `${data.code.toLowerCase().replace('-', '')}@1.0.0`,
  };

  return (
    <Modal
      title="新增场景向导"
      open={open}
      width={660}
      onCancel={() => { onClose(); reset(); }}
      footer={done ? null : [
        <Button key="prev" disabled={step === 0} onClick={() => setStep((s) => s - 1)}>上一步</Button>,
        <Button
          key="next"
          type="primary"
          onClick={() => (step === 3 ? create() : setStep((s) => s + 1))}
        >
          {step === 3 ? '创建并生效' : '下一步'}
        </Button>,
      ]}
    >
      {done ? (
        <Result
          status="success"
          title={`${done.code} 已创建并生效`}
          subTitle="Skill v1.0.0 已生效，调度已挂载于工作日 10:00。"
          extra={[
            <Button key="run" type="primary" loading={busy} onClick={runNow}>▶ 立即执行一次</Button>,
            <Button key="later" onClick={() => { onClose(); reset(); }}>稍后</Button>,
          ]}
        />
      ) : (
        <>
          <Steps
            size="small"
            current={step}
            style={{ marginBottom: 20 }}
            items={[{ title: '基本信息' }, { title: '流水线' }, { title: '收件与 SLA' }, { title: '确认' }]}
          />

          {step === 0 && (
            <Space direction="vertical" style={{ width: '100%' }} size={12}>
              <Select
                value={line}
                onChange={switchLine}
                style={{ width: '100%' }}
                options={[
                  { value: 'mk', label: '营销线 MK-* · 产出商机工单' },
                  { value: 'rk', label: '风控线 RK-* · 产出风险工单' },
                ]}
              />
              <div className="muted" style={{ fontSize: 12.5 }}>
                归口 {POSITIONS[ownerForNew(me.userId, line)].dept}——两条线均可建设，建成后由本部门维护
              </div>
              <Input addonBefore="编码" value={data.code} onChange={(e) => set({ code: e.target.value })} />
              <Input addonBefore="名称" value={data.name} onChange={(e) => set({ name: e.target.value })} />
              <Input addonBefore="触发信号" value={data.signal} onChange={(e) => set({ signal: e.target.value })} />
              <Input addonBefore="输出动作" value={data.action} onChange={(e) => set({ action: e.target.value })} />
            </Space>
          )}

          {step === 1 && (
            <>
              <div className="muted" style={{ fontSize: 12.5, marginBottom: 12 }}>
                流水线只有两条基线。节点顺序是硬约束——审查必须在分发之前，
                否则就是未经合规检查触达——所以这里选的是形态，不是节点。
              </div>
              <Radio.Group
                value={PIPELINES.full.every((t) => data.squad.includes(t)) ? 'full' : 'channel'}
                onChange={(e) => set({ squad: [...PIPELINES[e.target.value]] })}
              >
                <Space direction="vertical" size={10}>
                  {Object.entries(PIPELINES).map(([key, types]) => (
                    <Radio key={key} value={key}>
                      <b>{key === 'full' ? '研判型' : '通道型'}</b>
                      <span className="muted" style={{ fontSize: 12 }}>
                        {key === 'full'
                          ? ' · 经智能体研判与合规审查后生成工单'
                          : ' · 命中即按模板触达，不研判也不建工单'}
                      </span>
                      <div style={{ marginTop: 4 }}>
                        {types.map((t) => (
                          <Tag key={t} style={{ marginInlineEnd: 4 }}>
                            <AgentIcon name={t} style={{ color: 'var(--ink-3)' }} /> {NODE_TYPES[t]?.name || t}
                          </Tag>
                        ))}
                      </div>
                    </Radio>
                  ))}
                </Space>
              </Radio.Group>
              <pre className="code-block" style={{ marginTop: 14 }}>
{`squad: [${data.squad.map((x) => `'${x}'`).join(', ')}]`}
              </pre>
            </>
          )}

          {step === 2 && (
            <Space direction="vertical" style={{ width: '100%' }} size={14}>
              <div>
                <div className="muted" style={{ fontSize: 12.5, marginBottom: 6 }}>收件规则</div>
                <Input disabled value="客户归属客户经理，由关系图谱解析" />
              </div>
              <div>
                <div className="muted" style={{ fontSize: 12.5, marginBottom: 6 }}>触达渠道</div>
                <Select
                  style={{ width: '100%' }}
                  value={data.channel}
                  onChange={(v) => set({ channel: v })}
                  options={[
                    { value: 'todo', label: '待办 + 工单（生成可处置的工单）' },
                    { value: 'mail', label: '邮件（通道型，不生成工单）' },
                    { value: 'imsg', label: '信息号（通道型，条线群发）' },
                  ]}
                />
              </div>
              <div>
                <div className="muted" style={{ fontSize: 12.5, marginBottom: 6 }}>SLA 时限</div>
                <InputNumber value={data.sla} onChange={(v) => set({ sla: v || 72 })} addonAfter="小时" style={{ width: 180 }} />
              </div>
            </Space>
          )}

          {step === 3 && (
            <>
              {(() => {
                const src = ALL_MODELS.filter((m) => m.scenes[0] === data.code);
                return src.length ? (
                  <Alert
                    type="success" showIcon style={{ marginBottom: 12 }}
                    message={`线索来源：${src.map((m) => `${m.name} v${m.version}`).join('、')}`}
                    description="这些模型产出的线索会挂到本场景，创建后即可被队列取到。"
                  />
                ) : (
                  <Alert
                    type="warning" showIcon style={{ marginBottom: 12 }}
                    message="这个场景没有线索来源，创建后不会进队列"
                    description={
                      <>
                        队列按模型分值取信号，没有任何模型产出编码为
                        <code className="mono"> {data.code || '（未填）'} </code>
                        的线索，所以它会一直空转——已实现的场景里现在就有 12 个是这样。
                        <br />
                        要让它真的跑起来，得先在工小数登记一个产出本场景线索的模型，
                        或者补一条事件规则（如「新舆情情感分低于阈值且客户有敞口即出线索」）。
                        场景配置可以先建好，但请知道它此刻还领不到东西。
                      </>
                    }
                  />
                );
              })()}
              <div className="muted" style={{ fontSize: 12.5, marginBottom: 10 }}>
                本场景完整声明
              </div>
              <pre className="code-block">{JSON.stringify(declaration, null, 2)}</pre>
            </>
          )}
        </>
      )}
    </Modal>
  );
}
