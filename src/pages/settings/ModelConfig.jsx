/* 工小策 · 模型接入配置（设置 → 数据源 → 模型端口切到「真实」后展开） */
import { useState } from 'react';
import {
  Card, Select, Input, InputNumber, Button, Space, Alert, Tag, Descriptions, App as AntApp,
} from 'antd';
import { PROVIDERS, getLLMConfig, setLLMConfig, clearLLMKey, maskKey, testConnection } from '../../core/llm.js';

export function ModelConfig() {
  const { message } = AntApp.useApp();
  const [cfg, setCfg] = useState(getLLMConfig);
  const [keyDraft, setKeyDraft] = useState(null); // null = 未编辑，显示掩码
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState(null);

  const patch = (p) => setCfg(setLLMConfig(p));

  const pickProvider = (id) => {
    const p = PROVIDERS[id];
    patch({ provider: id, ...(id === 'custom' ? {} : { baseURL: p.baseURL, model: p.model }) });
    setResult(null);
  };

  const saveKey = () => {
    if (keyDraft === null) return;
    patch({ apiKey: keyDraft.trim() });
    setKeyDraft(null);
    setResult(null);
    message.success('密钥已保存到本机浏览器');
  };

  const runTest = async () => {
    setTesting(true);
    setResult(null);
    try {
      setResult({ ok: true, ...(await testConnection()) });
    } catch (e) {
      setResult({ ok: false, message: e.message });
    } finally {
      setTesting(false);
    }
  };

  return (
    <Card size="small" title="模型接入" style={{ marginBottom: 12 }}>
      <Alert
        type="warning"
        showIcon
        style={{ marginBottom: 14 }}
        message="密钥保存在本机浏览器，请求由浏览器直发模型端点"
        description="任何能打开本页的人都可以在开发者工具里读到它。请只使用可随时吊销的演示密钥，并设置额度上限。生产环境必须由后端代理转发，前端不持有密钥。"
      />

      <Descriptions size="small" column={1} bordered>
        <Descriptions.Item label="供应商">
          <Select
            size="small"
            style={{ width: 220 }}
            value={cfg.provider}
            onChange={pickProvider}
            options={Object.entries(PROVIDERS).map(([k, v]) => ({ value: k, label: v.name }))}
          />
        </Descriptions.Item>

        <Descriptions.Item label="端点 baseURL">
          <Input
            size="small"
            value={cfg.baseURL}
            placeholder="https://…/v1"
            onChange={(e) => patch({ baseURL: e.target.value })}
          />
        </Descriptions.Item>

        <Descriptions.Item label="模型">
          <Input
            size="small"
            value={cfg.model}
            placeholder="模型 ID"
            onChange={(e) => patch({ model: e.target.value })}
          />
        </Descriptions.Item>

        <Descriptions.Item label="API Key">
          <Space.Compact style={{ width: '100%' }}>
            <Input.Password
              size="small"
              value={keyDraft ?? maskKey(cfg.apiKey)}
              placeholder={cfg.provider === 'ollama' ? '本地 Ollama 无需密钥' : '粘贴密钥后点保存'}
              onChange={(e) => setKeyDraft(e.target.value)}
              onFocus={() => keyDraft === null && setKeyDraft('')}
            />
            <Button size="small" type="primary" disabled={keyDraft === null} onClick={saveKey}>保存</Button>
            <Button
              size="small"
              danger
              disabled={!cfg.apiKey}
              onClick={() => { setCfg(clearLLMKey()); setKeyDraft(null); setResult(null); message.success('已清除'); }}
            >
              清除
            </Button>
          </Space.Compact>
        </Descriptions.Item>

        <Descriptions.Item label="温度">
          <InputNumber
            size="small" min={0} max={2} step={0.1}
            value={cfg.temperature}
            onChange={(v) => patch({ temperature: v ?? 0.3 })}
          />
          <span className="muted" style={{ fontSize: 11.5, marginLeft: 10 }}>
            风控分析建议 0.2–0.4，过高会降低结论稳定性
          </span>
        </Descriptions.Item>

        <Descriptions.Item label="超时">
          <InputNumber
            size="small" min={5000} max={120000} step={1000}
            value={cfg.timeout}
            formatter={(v) => `${v / 1000}s`}
            parser={(v) => Number(String(v).replace('s', '')) * 1000}
            onChange={(v) => patch({ timeout: v ?? 20000 })}
          />
          <span className="muted" style={{ fontSize: 11.5, marginLeft: 10 }}>
            超时后走责任链降级为规则模板，Trace 上标 degraded
          </span>
        </Descriptions.Item>
      </Descriptions>

      <Space style={{ marginTop: 14 }} wrap>
        <Button size="small" type="primary" loading={testing} onClick={runTest}>测试连接</Button>
        {result && (result.ok
          ? <Tag color="green">{result.model} · {result.ms}ms · 回复「{result.reply}」</Tag>
          : <Tag color="red">{result.message}</Tag>)}
      </Space>

      <div className="muted" style={{ fontSize: 11.5, marginTop: 12, lineHeight: 1.7 }}>
        智能体人设取自各场景 Skill 的当前版本提示词（场景中心 → 场景 → Skill）。
        输出契约在 <code className="mono">core/ports.js · OUTPUT_CONTRACT</code>，
        要点 evidence 的字段名会与上下文字段表比对，杜撰的引用将被剔除并按「缺少依据」处理。
      </div>
    </Card>
  );
}
