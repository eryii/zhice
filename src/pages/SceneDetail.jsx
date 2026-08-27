/* 工小策 · 场景详情
 *
 * 一个场景的全部配置集中于此：编排、Skill、调度、评测。
 * 此前这四项分散在四个页面，每个都要先选一次场景——按功能切页而对象是场景，
 * 现改为按对象组织。
 */
import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Card, Tabs, Select, Button, Space, Tag, Modal, Result, Table, Input,
  Dropdown, Slider, InputNumber, Row, Col, Statistic, Progress, Alert,
  Descriptions, Drawer, App as AntApp,
} from 'antd';
import { motion, AnimatePresence } from 'motion/react';
import { useStore, store, SKILL_LIFECYCLE } from '../core/store.js';
import { AGENTS, KNOWLEDGE } from '../core/seed.js';
import { on } from '../core/bus.js';
import { run, confirmPending, preview } from '../core/engine.js';
import { fmtDur, fmtDate, fmtTime } from '../core/format.js';
import { PageHeader, EmptyState, ConfidenceBar, EngineTag } from '../components/Common.jsx';
import { FlowEditor } from '../components/FlowEditor.jsx';
import { canEditScene, sceneOwnerName } from '../core/org.js';
import { normalizeFlow, setNodeConfig, NODE_TYPES } from '../core/flow.js';
import { GroupedHBar } from '../components/Charts.jsx';
import { runEval, DIMS } from '../core/evalrun.js';
import { FEATURE_CATALOG } from '../core/lake/features.js';
import { ALL_MODELS, MODEL_KIND_LABEL } from '../core/lake/modelConfig.js';
import { PageIcon, ActionIcon } from '../icons.jsx';
import { useMotionPrefs } from '../shell/MotionProvider.jsx';


/** cron → 中文描述。只覆盖本项目用到的两种写法，覆盖不了就原样显示 */
function cronText(cron) {
  if (!cron) return '未配置';
  const p = cron.split(' ');
  const step = /^\*\/(\d+)$/.exec(p[1]);
  if (step) return `每 ${step[1]} 小时`;
  const hm = `${String(p[1]).padStart(2, '0')}:${String(p[0]).padStart(2, '0')}`;
  if (p[4] === '1-5') return `工作日 ${hm}`;
  if (p[4] === '*') return `每天 ${hm}`;
  return cron;
}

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
    if (h === Number(parts[1])
      && (parts[4] === '*' || (parts[4] === '1-5' ? dow >= 1 && dow <= 5 : true))) {
      out.push(new Date(t).setMinutes(Number(parts[0]) || 0, 0, 0));
    }
  }
  return out;
}

export default function SceneDetail() {
  const { code } = useParams();
  const state = useStore();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'flow';

  const scene = store.scene(code);
  if (!scene) {
    return (
      <Result
        status="404" title="场景不存在"
        extra={<Button type="primary" onClick={() => nav('/scenes')}>返回场景中心</Button>}
      />
    );
  }
  const skill = store.skillByScene(code);
  const editable = canEditScene(state.role, scene);

  return (
    <>
      <PageHeader
        icon="scenes"
        title={<span><span className="mono">{scene.code}</span> {scene.name}</span>}
        desc={`${scene.signal} → ${scene.action}`}
        tags={(
          <Space size={0} wrap>
            <EngineTag engine={scene.engine} />
            <Tag>{scene.stage}</Tag>
            {scene.impl ? <Tag color="green">已实现</Tag> : <Tag>可扩展</Tag>}
            {scene.silent && <Tag>通道型</Tag>}
            {scene.brake && <Tag color="red">联动刹车</Tag>}
            <Tag color="blue">归口 {sceneOwnerName(scene)}</Tag>
            {!editable && <Tag>只读</Tag>}
          </Space>
        )}
        extra={<Button onClick={() => nav('/scenes')}>← 场景中心</Button>}
      />

      {!editable && scene.impl && (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message={`该场景归口${sceneOwnerName(scene)}，当前身份可查看但不可修改编排、Skill 与调度`}
        />
      )}

      {!scene.impl ? (
        <Card size="small">
          <EmptyState
            text="该场景尚未实现"
            hint="可在场景中心通过新增向导补全声明后启用"
            action={<Button type="primary" onClick={() => nav('/scenes')}>前往场景中心</Button>}
          />
        </Card>
      ) : (
        <Card size="small" styles={{ body: { paddingTop: 4 } }}>
          <Tabs
            activeKey={tab}
            onChange={(k) => setParams({ tab: k })}
            items={[
              { key: 'flow', label: '编排', children: <FlowTab scene={scene} skill={skill} editable={editable} /> },
              { key: 'cron', label: '调度', children: <CronTab scene={scene} editable={editable} /> },
            ]}
          />
        </Card>
      )}
    </>
  );
}

/* ============================================================
 * 编排
 * ============================================================ */
function FlowTab({ scene, skill, editable = true }) {
  const nav = useNavigate();
  const { message } = AntApp.useApp();
  const { enabled, dur } = useMotionPrefs();

  const [flow, setFlow] = useState(() => normalizeFlow(scene));
  const [statuses, setStatuses] = useState({});
  // 每个节点的实时日志：nid → 事件数组。跑完之后不清空，点节点还能回看
  const [logs, setLogs] = useState({});
  // 每个确定性步骤的处理结果：nid → { attrs, events, ms }
  const [steps, setSteps] = useState({});
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState(null);
  const [confirmData, setConfirmData] = useState(null);
  const runIdRef = useRef(null);

  useEffect(() => {
    const offs = [
      on('step:start', (d) => setStatuses((s) => ({ ...s, [d.agent]: 'running' }))),
      on('run:start', () => { setLogs({}); setSteps({}); }),
      on('step:done', (d) => {
        setStatuses((s) => ({ ...s, [d.agent]: d.status === 'degraded' ? 'degraded' : 'done' }));
        // 确定性步骤没有 agent:log，它们的处理内容靠这里带出来
        setSteps((m) => ({ ...m, [d.agent]: { attrs: d.attrs, events: d.events, ms: d.ms } }));
      }),
      on('agent:log', (d) => setLogs((m) => ({
        ...m, [d.node]: [...(m[d.node] || []), d],
      }))),
      on('step:waiting', (d) => {
        runIdRef.current = d.runId;
        setStatuses((s) => ({ ...s, [d.agent]: 'waiting' }));
        setConfirmData(d);
      }),
    ];
    return () => offs.forEach((f) => f());
  }, []);

  /* 形态固定之后可调的只剩两样：节点配置、要不要人工确认。
     两条路径都直接改场景，再从场景重新生成流水线——界面不再持有可编辑的
     flow 数组，也就不会出现「画布上的顺序和库里存的对不上」这种状态。 */
  const refresh = () => { setFlow(normalizeFlow(scene)); store.save(); };

  const onConfigChange = (type, key, value) => {
    setNodeConfig(scene, type, key, value);
    store.audit(store.role().name, '节点配置',
      `${scene.code} ${NODE_TYPES[type]?.name || type}·${key} → ${value}`);
    refresh();
  };

  const onConfirmToggle = (on) => {
    scene.intervention = on ? { ...(scene.intervention || {}), assess: 'confirm' } : undefined;
    store.audit(store.role().name, '编排调整',
      `${scene.code} 研判后人工确认 → ${on ? '开' : '关'}`);
    refresh();
  };

  const trigger = async () => {
    setRunning(true);
    setResult(null);
    setStatuses({});
    try {
      // 信号来自工小数的队列，按模型分值取最高的一条；没有就明确报出来
      const res = await run(scene.code, { fromLeads: true, source: 'scene' });
      setResult({ ...res.run, _orderId: res.order?.id });
    } catch (e) {
      if (e.code === 'NO_SIGNAL') {
        message.warning({ content: e.message, duration: 6 });
      } else {
        message.error(`运行失败：${e.message}`);
      }
    } finally {
      setRunning(false);
    }
  };

  return (
    <>
      <Space wrap style={{ marginBottom: 6, width: '100%' }}>
        <span className="muted" style={{ fontSize: 12.5 }}>
信号取自工小数线索队列，按分值最高的一条
        </span>
        <Tag color="blue">Skill v{skill ? skill.active : '—'}</Tag>
        {scene.intervention && (
          <Tag color="gold">
            {Object.keys(scene.intervention).map((a) => (AGENTS.find((x) => x.id === a) || {}).name).join('、')} 后人工确认
          </Tag>
        )}
        <Button
          type="primary"
          icon={<ActionIcon name="run" />}
          loading={running}
          disabled={!editable}
          onClick={trigger}
          style={{ marginLeft: 'auto' }}
        >
          触发一次推送
        </Button>
      </Space>

      <FlowEditor
        flow={flow}
        statuses={statuses}
        logs={logs}
        steps={steps}
        onConfigChange={onConfigChange}
        onConfirmToggle={onConfirmToggle}
        editable={editable}
        running={running}
        renderNodeExtra={(node) => {
          // 取数与分析合并之后，Skill、评测、特征血缘都挂在研判这一个节点下
          if (node.type === 'assess') {
            return (
              <>
                <SkillPanel scene={scene} skill={skill} editable={editable} />
                <EvalTab scene={scene} skill={skill} />
                <FeaturePanel scene={scene} />
              </>
            );
          }
          return null;
        }}
      />

      <AnimatePresence>
        {result && (
          <motion.div
            initial={enabled ? { opacity: 0, height: 0 } : false}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: dur(0.28) }}
            style={{ overflow: 'hidden' }}
          >
            <div style={{
              marginTop: 12, padding: 13,
              border: '1px solid var(--status-good)', borderRadius: 10,
              background: 'color-mix(in srgb, var(--status-good) 5%, transparent)',
            }}>
              <div style={{ fontSize: 13.5, marginBottom: 9 }}>
                <b>本次推送完成</b>
                <span className="muted">
                  {' '}· 耗时 {fmtDur(result.durMs)} · 信号 {result.counts.signals} /
                  工单 {result.counts.orders} / 触达 {result.counts.delivered}
                </span>
                {result.guardrails > 0 && <Tag color="orange" style={{ marginLeft: 8 }}>合规命中 {result.guardrails}</Tag>}
                {result.degraded && <Tag color="red">含降级</Tag>}
              </div>
              <Space wrap>
                <Button size="small" type="primary" icon={<PageIcon name="trace" />} onClick={() => nav(`/trace/${result.id}`)}>
                  查看 Trace
                </Button>
                {result._orderId && (
                  <Button size="small" icon={<PageIcon name="orders" />} onClick={() => nav(`/order/${result._orderId}`)}>
                    查看工单 {result._orderId}
                  </Button>
                )}
                <Button size="small" icon={<PageIcon name="inbox" />} onClick={() => nav('/inbox')}>收件箱</Button>
              </Space>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <Descriptions size="small" column={{ xs: 1, sm: 2, lg: 4 }} bordered style={{ marginTop: 16 }}>
        <Descriptions.Item label="处置时限">
          {scene.sla ? `${scene.sla} 小时` : '不限'}
        </Descriptions.Item>
        <Descriptions.Item label="调度频率">{cronText(scene.cron)}</Descriptions.Item>
        <Descriptions.Item label="触达方式">
          {scene.silent
            ? `${scene.channel === 'imsg' ? '信息号' : '邮件'}（不生成工单）`
            : '待办 + 工单'}
        </Descriptions.Item>
        <Descriptions.Item label="联动">
          {scene.brake ? '红色风险冻结在途营销工单' : '无'}
        </Descriptions.Item>
      </Descriptions>

      <Modal
        title="人工确认点 · 建议"
        open={!!confirmData}
        onOk={() => { confirmPending(runIdRef.current); setConfirmData(null); }}
        onCancel={() => { confirmPending(runIdRef.current); setConfirmData(null); }}
        okText="确认，继续流转"
        cancelText="同上"
        closable={false}
        maskClosable={false}
      >
        {confirmData && (
          <>
            <p className="muted" style={{ fontSize: 12.5, marginTop: 0 }}>流转已暂停，确认后继续。</p>
            <div style={{ border: '1px solid var(--line-1)', borderRadius: 10, padding: 12 }}>
              {(confirmData.advice.actions || []).map((x, i) => (
                <div key={i} style={{ marginBottom: 4 }}>· <b>{x.title}</b></div>
              ))}
              {confirmData.advice.script && <div className="script-box">{confirmData.advice.script}</div>}
            </div>
          </>
        )}
      </Modal>
    </>
  );
}

/* ============================================================
 * Skill
 * ============================================================ */
/* 取数的特征与模型：这里只展示本场景切片，全量目录在工小数。
   特征与模型是工小数的资产，不是本场景、也不是本平台的资产——不能把外部资产伪装成自己的。 */
function FeaturePanel({ scene }) {
  const mine = ALL_MODELS.filter((m) => (m.scenes || []).includes(scene.code));
  // 三类模型的输入声明方式不同：评分卡是 items[].key，异常检测是 field，图模型是 edgeTypes
  const inputsOf = (m) => {
    if (m.items) return m.items.map((i) => i.key);
    if (m.field) return [m.field];
    if (m.edgeTypes) return m.edgeTypes.map((t) => `edge:${t}`);
    return [];
  };
  const feats = [...new Set(mine.flatMap(inputsOf))];

  return (
    <>
      <Card size="small" title="特征与模型" style={{ marginTop: 14 }}
        extra={(
          <Button size="small" href="./platform.html#/models" target="_blank" rel="noreferrer">
            在工小数查看
          </Button>
        )}
      >
        {mine.length === 0
          ? <EmptyState text="本场景的信号不来自模型，由规则或外部事件直接触发" hint={undefined} />
          : (
            <Descriptions size="small" column={1} bordered>
              {mine.map((m) => (
                <Descriptions.Item
                  key={m.id}
                  label={(
                    <span>{m.name}
                      <div className="muted" style={{ fontSize: 11, fontWeight: 400 }}>
                        {MODEL_KIND_LABEL[m.kind]} · v{m.version}
                      </div>
                    </span>
                  )}
                >
                  <Space wrap size={4}>
                    {inputsOf(m).map((k) => {
                      const f = FEATURE_CATALOG.find((x) => x.key === k);
                      return <Tag key={k} color={f?.federated ? 'purple' : undefined} className="mono">{f?.name || k}</Tag>;
                    })}
                  </Space>
                </Descriptions.Item>
              ))}
            </Descriptions>
          )}
        <div className="muted" style={{ fontSize: 11.5, marginTop: 10 }}>
          本场景涉及 {mine.length} 个模型、{feats.length} 项输入；工小数共登记 {FEATURE_CATALOG.length} 个特征。
          紫色为隐私计算（联邦）特征，仅返回分箱。
          模型的训练与打分在工小数完成，本平台只读结果。
        </div>
      </Card>
    </>
  );
}

/** 导出为 Agent Skills 惯用的 markdown：YAML frontmatter + body */
function exportSkillMd(skill, ver) {
  const refs = (ver.references || [])
    .map((id) => KNOWLEDGE.find((k) => k.id === id))
    .filter(Boolean);
  const md = [
    '---',
    `name: ${skill.id}`,
    `description: ${ver.description || ''}`,
    `version: ${ver.version}`,
    `scene: ${skill.scene}`,
    `status: ${ver.status}`,
    `owner: ${ver.owner}`,
    ...(refs.length ? ['references:', ...refs.map((k) => `  - ${k.id}  # ${k.title}`)] : []),
    '---',
    '',
    ver.prompt,
    ...(refs.length ? ['', '## 适用制度', '', ...refs.map((k) => `### ${k.title}\n\n${k.text}`)] : []),
    '',
  ].join('\n');
  const url = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${skill.id}-v${ver.version}.SKILL.md`;
  a.click();
  URL.revokeObjectURL(url);
}

function SkillPanel({ scene, skill, editable = true }) {
  const { message, modal } = AntApp.useApp();
  const { enabled, dur } = useMotionPrefs();
  const [selVer, setSelVer] = useState(null);
  const [promptText, setPromptText] = useState(null);
  const [previewOut, setPreviewOut] = useState(null);
  const [previewing, setPreviewing] = useState(false);
  const [newVerOpen, setNewVerOpen] = useState(false);
  const [newVerName, setNewVerName] = useState('');
  const [canaryOpen, setCanaryOpen] = useState(null);
  const [canaryPct, setCanaryPct] = useState(20);

  if (!skill) return <EmptyState text="该场景没有关联 Skill" />;

  const current = selVer && skill.versions.some((v) => v.version === selVer) ? selVer : skill.active;
  const ver = skill.versions.find((v) => v.version === current);
  const editing = promptText != null ? promptText : ver.prompt;
  const dirty = promptText != null && promptText !== ver.prompt;

  const advance = (v, next) => {
    const before = v.status;
    if (next === 'active') {
      skill.versions.forEach((x) => { if (x.status === 'active') x.status = 'deprecated'; });
      skill.active = v.version;
      v.canaryPct = undefined;
    }
    v.status = next;
    store.audit(store.role().name, 'Skill 状态流转',
      `${skill.id} v${v.version}：${SKILL_LIFECYCLE[before].label} → ${SKILL_LIFECYCLE[next].label}`);
    store.save();
    message.success(`v${v.version} 已推进到「${SKILL_LIFECYCLE[next].label}」`);
  };

  const rollback = (target) => {
    modal.confirm({
      title: '一键回滚',
      width: 520,
      content: (
        <div>
          <p>将 <b>{skill.id}</b> 的生效版本由 v{skill.active} 切回 <b>v{target}</b>？</p>
          <p className="muted" style={{ fontSize: 12.5 }}>
            切换即时生效，无需发版。此后推送的 Trace 版本号与输出将同步变更
            {scene.code === 'RK-01' && '；v2.0.0 输出不含依据引用，将触发依据可溯检查并标记低置信'}。
          </p>
        </div>
      ),
      okText: '确认回滚',
      cancelText: '取消',
      onOk: () => {
        const prev = skill.active;
        skill.versions.forEach((x) => { if (x.status === 'active') x.status = 'deprecated'; });
        const t = skill.versions.find((x) => x.version === target);
        if (t) t.status = 'active';
        skill.active = target;
        store.audit(store.role().name, 'Skill 回滚', `${skill.id}：v${prev} → v${target}`);
        store.save();
        setSelVer(target);
        message.success(`已回滚：${skill.id} v${prev} → v${target}`);
      },
    });
  };

  const createVersion = () => {
    const name = newVerName.trim();
    if (!name || skill.versions.some((v) => v.version === name)) {
      message.error('版本号为空或已存在');
      return;
    }
    skill.versions.push({
      version: name, status: 'draft', owner: store.role().name,
      updated: fmtDate(Date.now()), prompt: editing,
      note: `基于 v${current} 派生`, score: {},
    });
    store.audit(store.role().name, 'Skill 新建版本', `${skill.id} v${name}（基于 v${current}）`);
    store.save();
    setNewVerOpen(false); setNewVerName(''); setSelVer(name); setPromptText(null);
    message.success(`已创建草稿 v${name}`);
  };

  const scoreRows = Object.entries(ver.score || {}).map(([label, a]) => ({ label, a }));

  return (
    <Row gutter={[14, 14]}>
      <Col xs={24} xl={14}>
        <Card
          size="small"
          title="版本"
          extra={(
            <Button size="small" type="primary" icon={<ActionIcon name="add" />} onClick={() => setNewVerOpen(true)}>
              新建草稿
            </Button>
          )}
        >
          <Table
            size="small"
            rowKey="version"
            pagination={false}
            dataSource={skill.versions.slice().reverse()}
            rowClassName={(v) => (v.version === current ? 'ant-table-row-selected' : '')}
            columns={[
              { title: '版本', dataIndex: 'version', width: 88, render: (v) => <span className="mono" style={{ fontWeight: 600 }}>v{v}</span> },
              {
                title: '状态', dataIndex: 'status', width: 118,
                render: (s, v) => {
                  const st = SKILL_LIFECYCLE[v.version === skill.active ? 'active' : s] || SKILL_LIFECYCLE.draft;
                  return (
                    <>
                      <Tag color={st.color}>{st.label}</Tag>
                      {v.canaryPct && v.status === 'canary' && <span className="muted mono">{v.canaryPct}%</span>}
                    </>
                  );
                },
              },
              { title: '负责人', dataIndex: 'owner', width: 78 },
              { title: '更新', dataIndex: 'updated', width: 100, render: (v) => <span className="mono muted">{v}</span> },
              {
                title: '操作', width: 210,
                render: (_, v) => {
                  const isActive = v.version === skill.active;
                  const nexts = (SKILL_LIFECYCLE[isActive ? 'active' : v.status] || {}).next || [];
                  return (
                    <Space size={4} wrap>
                      <Button size="small" onClick={() => { setSelVer(v.version); setPromptText(null); setPreviewOut(null); }}>查看</Button>
                      {!isActive && editable && <Button size="small" danger onClick={() => rollback(v.version)}>回滚</Button>}
                      {nexts.length > 0 && editable && (
                        <Dropdown menu={{
                          items: nexts.map((n) => ({ key: n, label: `推进到「${SKILL_LIFECYCLE[n].label}」` })),
                          onClick: ({ key }) => (key === 'canary' ? setCanaryOpen(v) : advance(v, key)),
                        }}>
                          <Button size="small">流转 ▾</Button>
                        </Dropdown>
                      )}
                    </Space>
                  );
                },
              },
            ]}
          />
        </Card>

        <Card size="small" title="能力包元数据" style={{ marginTop: 14 }}>
          <Descriptions size="small" column={1} bordered>
            <Descriptions.Item
              label={<span>description<div className="muted" style={{ fontSize: 11, fontWeight: 400 }}>常驻上下文的一行，说明本 Skill 何时适用</div></span>}
            >
              <Input.TextArea
                size="small" rows={2} readOnly={!editable}
                value={ver.description || ''}
                placeholder="何时应当启用这个 Skill"
                onChange={(e) => { ver.description = e.target.value; store.save(); }}
              />
            </Descriptions.Item>
            <Descriptions.Item
              label={<span>制度引用<div className="muted" style={{ fontSize: 11, fontWeight: 400 }}>命中本场景时才加载全文，未引用的不进上下文</div></span>}
            >
              <Select
                size="small" mode="multiple" style={{ width: '100%' }} disabled={!editable}
                placeholder="不引用制度条款"
                value={ver.references || []}
                onChange={(v) => { ver.references = v; store.save(); }}
                options={KNOWLEDGE.map((k) => ({ value: k.id, label: `${k.id}　${k.title}` }))}
              />
            </Descriptions.Item>
          </Descriptions>
          <Space style={{ marginTop: 12 }}>
            <Button size="small" icon={<ActionIcon name="export" />} onClick={() => exportSkillMd(skill, ver)}>
              导出 SKILL.md
            </Button>
            <span className="muted" style={{ fontSize: 11.5 }}>
              上下文占用：description {(ver.description || '').length} 字常驻，prompt {ver.prompt.length} 字命中后展开，
              制度条款 {(ver.references || []).length} / {KNOWLEDGE.length} 条按需加载
            </span>
          </Space>
        </Card>

        <Card
          size="small"
          title={<span>提示词 · <span className="mono">v{current}</span></span>}
          extra={(
            <Space>
              {current === skill.active ? <Tag color="green">当前生效</Tag> : <Tag>{SKILL_LIFECYCLE[ver.status]?.label}</Tag>}
              {dirty && <Tag color="gold">未保存</Tag>}
            </Space>
          )}
          style={{ marginTop: 14 }}
        >
          <Input.TextArea
            rows={8}
            value={editing}
            readOnly={!editable}
            onChange={(e) => setPromptText(e.target.value)}
            style={{ fontFamily: 'ui-monospace, Menlo, Consolas, monospace', fontSize: 12.5 }}
          />
          <Space style={{ marginTop: 10 }} wrap>
            <Button
              type="primary"
              icon={<ActionIcon name="run" />}
              loading={previewing}
              onClick={async () => {
                setPreviewing(true);
                try {
                  // 试运行拿的是队列里那条真实信号（不消费），和正式跑的是同一条
                  setPreviewOut(await preview(scene.code, current, dirty ? promptText : null));
                } catch (e) {
                  message.warning({ content: e.message, duration: 6 });
                } finally {
                  setPreviewing(false);
                }
              }}
            >
              试运行（不落工单）
            </Button>
            <Button
              disabled={!dirty || !editable}
              onClick={() => {
                ver.prompt = promptText;
                ver.updated = fmtDate(Date.now());
                store.audit(store.role().name, 'Skill 提示词修改', `${skill.id} v${current}`);
                store.save();
                setPromptText(null);
                message.success('已保存');
              }}
            >
              保存
            </Button>
            {dirty && <Button type="text" onClick={() => setPromptText(null)}>放弃修改</Button>}
          </Space>

          <AnimatePresence>
            {previewOut && (
              <motion.div
                initial={enabled ? { opacity: 0, y: 8 } : false}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: dur(0.25) }}
                style={{ marginTop: 14, border: '1px dashed var(--line-2)', borderRadius: 10, padding: 13 }}
              >
                <Tag color="blue" style={{ marginBottom: 8 }}>试运行输出 · v{current}</Tag>
                {previewOut.realModel && <Tag color="orange" style={{ marginBottom: 8 }}>{previewOut.realModel}</Tag>}
                {previewOut.degraded
                  ? <Alert type="error" showIcon message="模型调用失败" description={previewOut.degradeReason} />
                  : <div style={{ marginBottom: 8 }}><b>结论：</b>{previewOut.conclusion}</div>}
                {previewOut.points.map((p, i) => (
                  <div key={i} className={`analysis-point ${p.evidence ? '' : 'no-evidence'}`}>
                    {p.text}
                    <div style={{ fontSize: 11.5, marginTop: 3 }}>
                      {p.evidence
                        ? <span style={{ color: 'var(--brand)' }}>{p.evidence.field}</span>
                        : <span style={{ color: 'var(--status-serious)' }}>缺少依据引用</span>}
                    </div>
                  </div>
                ))}
                <div style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                  置信度 <ConfidenceBar value={previewOut.confidence} />
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </Card>
      </Col>

      <Col xs={24} xl={10}>
        <Card size="small" title={`评测得分 · v${current}`}>
          {scoreRows.length === 0
            ? <EmptyState text="该版本尚无评测得分" />
            : <GroupedHBar rows={scoreRows} nameA={`v${current}`} />}
        </Card>
      </Col>

      <Modal
        title="基于当前版本新建草稿"
        open={newVerOpen}
        onOk={createVersion}
        onCancel={() => setNewVerOpen(false)}
        okText="创建" cancelText="取消"
      >
        <Input addonBefore="v" placeholder="如 2.2.0" value={newVerName}
          onChange={(e) => setNewVerName(e.target.value)} onPressEnter={createVersion} />
      </Modal>

      <Modal
        title={canaryOpen ? `灰度发布 v${canaryOpen.version}` : ''}
        open={!!canaryOpen}
        onOk={() => {
          canaryOpen.status = 'canary';
          canaryOpen.canaryPct = canaryPct;
          store.audit(store.role().name, 'Skill 灰度', `${skill.id} v${canaryOpen.version} 灰度 ${canaryPct}%`);
          store.save();
          setCanaryOpen(null);
          message.success(`v${canaryOpen.version} 已灰度 ${canaryPct}%`);
        }}
        onCancel={() => setCanaryOpen(null)}
        okText="开始灰度" cancelText="取消"
      >
        <Space align="center" style={{ width: '100%' }}>
          <Slider style={{ width: 260 }} min={5} max={100} step={5} value={canaryPct} onChange={setCanaryPct} />
          <InputNumber min={5} max={100} value={canaryPct} onChange={setCanaryPct} addonAfter="%" />
        </Space>
      </Modal>
    </Row>
  );
}

/* ============================================================
 * 调度
 * ============================================================ */
function CronTab({ scene, editable = true }) {
  const { message } = AntApp.useApp();
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);

  useEffect(() => {
    const t = setInterval(() => tick((v) => v + 1), 30e3);
    return () => clearInterval(t);
  }, []);

  const list = nextRuns(scene.cron, 5);

  return (
    <Row gutter={[14, 14]}>
      <Col xs={24} lg={14}>
        <Card size="small" title="调度配置">
          <Descriptions size="small" column={1} bordered>
            <Descriptions.Item label="cron"><code className="mono">{scene.cron || '—'}</code></Descriptions.Item>
            <Descriptions.Item label="SLA 时限">{scene.sla ? `${scene.sla} 小时` : '—'}</Descriptions.Item>
            <Descriptions.Item label="触达渠道">
              {scene.silent ? (scene.channel === 'imsg' ? '信息号（不生成工单）' : '邮件（不生成工单）') : '待办 + 工单'}
            </Descriptions.Item>
            <Descriptions.Item label="联动">{scene.brake ? '红色风险冻结在途营销工单' : '—'}</Descriptions.Item>
          </Descriptions>
          <Space style={{ marginTop: 12 }}>
            <Button
              type="primary"
              loading={busy}
              disabled={!editable}
              icon={<ActionIcon name="run" />}
              onClick={async () => {
                setBusy(true);
                try {
                  const res = await run(scene.code, { source: 'scheduler', fast: true, autoConfirm: true });
                  message.success(`执行完成：工单 ${res.run.counts.orders} / 触达 ${res.run.counts.delivered}`);
                } catch (e) { message.error(e.message); } finally { setBusy(false); }
              }}
            >
              立即执行
            </Button>
          </Space>
        </Card>
      </Col>
      <Col xs={24} lg={10}>
        <Card size="small" title="下 5 次执行" extra={<span className="mono muted">{fmtTime(Date.now())}</span>}>
          {list.length
            ? list.map((t) => (
              <div key={t} className="mono" style={{ fontSize: 12.5, padding: '4px 0', borderBottom: '1px dashed var(--line-1)' }}>
                {fmtTime(t)}
              </div>
            ))
            : <EmptyState text="未配置 cron" />}
        </Card>
      </Col>
    </Row>
  );
}

/* ============================================================
 * 评测
 * ============================================================ */
function EvalTab({ scene, skill }) {
  const state = useStore();
  const { message, modal } = AntApp.useApp();
  const { enabled, dur } = useMotionPrefs();
  const [verB, setVerB] = useState(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState(null);
  const [repeat, setRepeat] = useState(1);
  const [caseOpen, setCaseOpen] = useState(null);
  const [expectDraft, setExpectDraft] = useState('');

  if (!skill) return <EmptyState text="该场景没有关联 Skill" />;

  const scored = skill.versions.filter((v) => Object.keys(v.score || {}).length);
  const a = skill.versions.find((v) => v.version === skill.active) || scored[scored.length - 1];
  const b = skill.versions.find((v) => v.version === verB) || scored.find((v) => v.version !== a?.version);
  const cases = state.evals.filter((e) => e.skill === scene.code);

  /* 真跑，不是 sleep 一遍再比 seed 里写死的分数。
     两个版本跑的是同一条信号——peekSignal 不标 consumed，所以可以重放；
     repeat 用来看方差，大模型不是确定性的，只跑一次的差值可能全是噪声。 */
  const runRegression = async () => {
    setRunning(true); setResult(null); setProgress(0);
    try {
      const half = (p) => Math.round(p / 2);
      const ra = await runEval([scene.code], {
        skillVersion: a.version, repeat,
        onProgress: (p) => setProgress(half(p)),
      });
      const rb = await runEval([scene.code], {
        skillVersion: b.version, repeat,
        onProgress: (p) => setProgress(50 + half(p)),
      });
      const gateFail = DIMS.filter((d) => d.gate && (rb.summary[d.key] || 0) > 0);
      setResult({ a: ra.summary, b: rb.summary, rowsB: rb.rows, gateFail });
    } catch (e) {
      message.error(`评测失败：${e.message}`);
    } finally {
      setRunning(false);
    }
  };

  const fmtDim = (d, v) => {
    if (v === null || v === undefined) return '—';
    if (d.pct) return `${Math.round(v * 100)}%`;
    return typeof v === 'number' ? Math.round(v * 100) / 100 : v;
  };

  return (
    <>
      <Card
        size="small"
        title="回归对比"
        extra={<span className="hint">门禁：总分不低于对照版本且合规维度零回退</span>}
      >
        {scored.length < 2 ? (
          <Alert type="warning" showIcon message="回归对比需要两个具备评测得分的版本" />
        ) : (
          <>
            <Space wrap style={{ marginBottom: 14 }}>
              <Tag color="green">v{a.version}（生效）</Tag>
              <span className="muted">vs</span>
              <Select
                value={b?.version}
                onChange={setVerB}
                style={{ width: 140 }}
                options={scored.filter((v) => v.version !== a.version).map((v) => ({ value: v.version, label: `v${v.version}` }))}
              />
              <span className="muted" style={{ fontSize: 12 }}>重复</span>
              <InputNumber size="small" min={1} max={5} value={repeat} onChange={(v) => setRepeat(v || 1)} style={{ width: 62 }} />
              <Button type="primary" icon={<ActionIcon name="run" />} loading={running} onClick={runRegression}>
                跑回归对比
              </Button>
            </Space>

            {running && <Progress percent={progress} status="active" />}

            <AnimatePresence>
              {result && (
                <motion.div
                  initial={enabled ? { opacity: 0, y: 8 } : false}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: dur(0.28) }}
                >
                  <Row gutter={12} style={{ marginBottom: 14 }}>
                    <Col span={6}><Statistic title="跑通 / 总数" value={`${result.b.ok} / ${result.b.n}`} /></Col>
                    <Col span={6}><Statistic title="降级次数" value={result.b.degraded} /></Col>
                    <Col span={6}><Statistic title="合规命中" value={result.b.guardrails} /></Col>
                    <Col span={6}>
                      <Statistic
                        title="token 合计"
                        value={(result.b.tokIn || 0) + (result.b.tokOut || 0)}
                      />
                    </Col>
                  </Row>
                  <Table
                    size="small"
                    pagination={false}
                    rowKey="key"
                    dataSource={DIMS.map((d) => ({ ...d, key: d.key, va: result.a[d.key], vb: result.b[d.key] }))}
                    columns={[
                      { title: '维度', dataIndex: 'label', width: 130 },
                      {
                        title: `v${a.version}（生效）`, width: 110,
                        render: (_, d) => <span className="mono">{fmtDim(d, d.va)}</span>,
                      },
                      {
                        title: `v${b.version}`, width: 110,
                        render: (_, d) => <span className="mono">{fmtDim(d, d.vb)}</span>,
                      },
                      {
                        title: '方向',
                        render: (_, d) => {
                          if (d.va === null || d.vb === null || d.better === 'flat') {
                            return <span className="muted" style={{ fontSize: 12 }}>{d.better === 'flat' ? '不判方向' : '—'}</span>;
                          }
                          const diff = d.vb - d.va;
                          if (Math.abs(diff) < 1e-9) return <span className="muted">持平</span>;
                          const good = d.better === 'up' ? diff > 0 : diff < 0;
                          return (
                            <span style={{ color: good ? 'var(--status-good-text)' : 'var(--status-critical)' }}>
                              {diff > 0 ? '▲' : '▼'} {fmtDim(d, Math.abs(diff))}
                            </span>
                          );
                        },
                      },
                    ]}
                  />
                  <Alert
                    style={{ marginTop: 14 }}
                    type={result.gateFail.length ? 'error' : 'success'}
                    showIcon
                    message={result.gateFail.length
                      ? `未通过门禁：${result.gateFail.map((d) => d.label).join('、')}不为 0`
                      : '通过门禁'}
                    description={result.gateFail.length
                      ? undefined
                      : '注意：这里度量的是过程质量与成本，不含结论正确性——那需要人工标注，'
                        + '来源是工单上的「有用 / 无用」反馈。'}
                  />
                </motion.div>
              )}
            </AnimatePresence>
          </>
        )}
      </Card>

      <Card size="small" title={`评测用例（${cases.length}）`} style={{ marginTop: 14 }}>
        <Table
          size="small"
          rowKey="id"
          pagination={cases.length > 10 ? { pageSize: 10, size: 'small' } : false}
          dataSource={cases}
          locale={{ emptyText: <EmptyState text="暂无评测用例" hint="工单反馈标记为「无用」时自动新增" /> }}
          columns={[
            { title: '用例', dataIndex: 'name', width: 210 },
            { title: '输入摘要', dataIndex: 'input', ellipsis: true },
            {
              title: '期望要点', dataIndex: 'expect', ellipsis: true,
              render: (v) => (v && !v.startsWith('（待运营补充')
                ? v : <span style={{ color: 'var(--status-serious)' }}>待补充</span>),
            },
            { title: '来源', dataIndex: 'from', width: 92, render: (f) => <Tag color={f === '工单反馈' ? 'orange' : undefined}>{f}</Tag> },
            {
              title: '操作', width: 92,
              render: (_, c) => (
                <Button size="small" onClick={() => { setCaseOpen(c); setExpectDraft(c.expect || ''); }}>补期望</Button>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        title={caseOpen ? `补充期望要点 · ${caseOpen.name}` : ''}
        open={!!caseOpen}
        onOk={() => {
          caseOpen.expect = expectDraft;
          store.save();
          setCaseOpen(null);
          message.success('已保存');
        }}
        onCancel={() => setCaseOpen(null)}
        okText="保存" cancelText="取消"
      >
        {caseOpen && (
          <>
            <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>输入：{caseOpen.input}</div>
            <Input.TextArea rows={4} value={expectDraft} onChange={(e) => setExpectDraft(e.target.value)} />
          </>
        )}
      </Modal>
    </>
  );
}
