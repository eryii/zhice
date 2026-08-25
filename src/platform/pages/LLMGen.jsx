/* 工小数 · LLM 造数
 *
 * 确定性造数负责规模，LLM 负责业务语义。
 * 生成结果先落预览表，逐行标出校验结果，确认后才写库——不做静默入库。
 */
import { useState } from 'react';
import {
  Card, Select, Input, InputNumber, Button, Space, Table, Tag, Alert, App as AntApp,
} from 'antd';
import { LAKE_SCHEMAS, generateRows } from '../lake/llmgen.js';
import { appendLakeRows, fetchCustomerIds } from '../../core/db/repo.js';
import { isConfigured } from '../../core/db/client.js';
import { isLLMReady, getLLMConfig } from '../../core/llm.js';
import { PageHeader } from '../../components/Common.jsx';
import { ModelConfig } from '../../components/ModelConfig.jsx';

const INTENT_PRESETS = {
  lake_customers: [
    '30% 制造业、20% 建筑业，其中 3 家授信超 5000 万且对外担保占授信一半以上',
    '全部为高新区科技型小微，注册 3 年内，授信集中在 500 万以下',
    '5 家同一担保圈的关联企业，评级从 AA- 到 BB 递降',
  ],
  lake_signals: [
    '8 条 RK-01 舆情信号，其中 2 条红色（被执行人、行政处罚），其余为黄色',
    '6 条 MK-01 新注册企业开户线索，全部绿色，含注册资本与股东背景',
    '5 条 RK-04 押品异动，含评估价下调百分比与抵押率',
  ],
};

export default function LLMGen() {
  const { message } = AntApp.useApp();
  const [table, setTable] = useState('lake_customers');
  const [count, setCount] = useState(8);
  const [intent, setIntent] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [writing, setWriting] = useState(false);

  const ready = isLLMReady();
  const remote = isConfigured();
  const schema = LAKE_SCHEMAS[table];

  const gen = async () => {
    setBusy(true);
    setResult(null);
    try {
      const ctx = {};
      if (table === 'lake_signals') {
        const ids = remote ? await fetchCustomerIds() : [];
        if (!ids.length) throw new Error('湖里还没有客户，请先造客户主数据');
        ctx.knownCustomers = new Set(ids);
      }
      setResult(await generateRows(table, count, intent, ctx));
    } catch (e) {
      message.error(e.message);
    } finally {
      setBusy(false);
    }
  };

  const write = async () => {
    setWriting(true);
    try {
      await appendLakeRows(table, result.rows);
      message.success(`已写入 ${result.rows.length} 行至 ${table}`);
      setResult(null);
    } catch (e) {
      message.error(`写入失败：${e.message}`);
    } finally {
      setWriting(false);
    }
  };

  const cols = Object.keys(schema.fields).slice(0, 7).map((k) => ({
    title: k, dataIndex: k, ellipsis: true,
    render: (v) => (Array.isArray(v) ? v.join('、') : String(v ?? '—')),
  }));

  return (
    <>
      <PageHeader
        icon="skills"
        title="LLM 造数"
        desc="确定性造数负责规模，大模型负责业务语义；生成结果先预览校验，确认后才写库"
      />
      <Card size="small">
      {!ready && (
        <Alert
          type="warning" showIcon style={{ marginBottom: 12 }}
          message="未配置模型端点"
          description="LLM 造数需要先在下方「模型接入」填写端点与密钥。"
        />
      )}

      <Space direction="vertical" style={{ width: '100%' }} size={10}>
        <Space wrap>
          <Select
            size="small" style={{ width: 190 }} value={table}
            onChange={(v) => { setTable(v); setIntent(''); setResult(null); }}
            options={Object.entries(LAKE_SCHEMAS).map(([k, v]) => ({ value: k, label: `${v.label}　${k}` }))}
          />
          <InputNumber size="small" min={1} max={30} value={count} onChange={(v) => setCount(v || 8)} addonAfter="行" />
          <Button size="small" type="primary" loading={busy} disabled={!ready} onClick={gen}>生成</Button>
          {ready && <span className="muted" style={{ fontSize: 11.5 }}>{getLLMConfig().model}</span>}
        </Space>

        <Input.TextArea
          rows={2} size="small" value={intent} onChange={(e) => setIntent(e.target.value)}
          placeholder="用一句话描述想要的分布，留空则由模型自由发挥"
        />
        <Space wrap size={4}>
          {(INTENT_PRESETS[table] || []).map((p) => (
            <Tag key={p} style={{ cursor: 'pointer' }} onClick={() => setIntent(p)}>{p.slice(0, 22)}…</Tag>
          ))}
        </Space>
      </Space>

      {result && (
        <div style={{ marginTop: 14 }}>
          <Space wrap style={{ marginBottom: 8 }}>
            <Tag color={result.rejected.length ? 'orange' : 'green'}>{result.summary}</Tag>
            <span className="muted" style={{ fontSize: 11.5 }}>
              {result.model} · {result.ms}ms · in {result.usage.input} / out {result.usage.output} tokens
            </span>
          </Space>

          <Table
            size="small" rowKey={(r) => r[schema.pk]} pagination={false} scroll={{ x: true }}
            dataSource={result.rows} columns={cols}
          />

          {result.rejected.length > 0 && (
            <Alert
              type="error" showIcon style={{ marginTop: 10 }}
              message={`${result.rejected.length} 行未通过校验，已丢弃`}
              description={(
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12 }}>
                  {result.rejected.slice(0, 5).map((r, i) => (
                    <li key={i}>{r.row[schema.pk] || '(无主键)'}：{r.errs.join('；')}</li>
                  ))}
                </ul>
              )}
            />
          )}

          <Space style={{ marginTop: 12 }}>
            <Button
              type="primary" size="small" loading={writing}
              disabled={!remote || !result.rows.length}
              onClick={write}
            >
              写入 {table}（{result.rows.length} 行）
            </Button>
            <Button size="small" onClick={() => setResult(null)}>丢弃</Button>
            {!remote && <span className="muted" style={{ fontSize: 11.5 }}>未连库，先到「造数与库表」填连接配置</span>}
          </Space>
        </div>
      )}
      </Card>

      <div style={{ marginTop: 14 }}>
        <ModelConfig />
      </div>
    </>
  );
}
