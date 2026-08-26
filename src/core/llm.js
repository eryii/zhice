/* 工小策 · 大模型客户端（OpenAI 兼容 /chat/completions）
 *
 * 只依赖 OpenAI 兼容协议，因此 OpenRouter / DeepSeek / 硅基流动 / 百炼兼容模式 /
 * 本地 Ollama 都能接，切换只是换 baseURL 与 model。
 *
 * 配置独立存放在 kv 的 zhice.llm 键下，刻意不进 store.state.settings：
 * 平台状态会同步到数据库，密钥绝不能跟着走。
 *
 * 安全边界：这是纯前端应用，密钥保存在浏览器且请求由浏览器直发，
 * 任何能打开这个页面的人都能在 DevTools 里读到它。仅用于演示环境的临时密钥，
 * 生产必须由后端代理转发，前端不持有密钥。
 */

import { kv, envVar, isBrowser } from './env.js';

const LS_KEY = 'zhice.llm';

export const PROVIDERS = {
  openrouter: { name: 'OpenRouter', baseURL: 'https://openrouter.ai/api/v1', model: 'anthropic/claude-sonnet-4.5' },
  deepseek: { name: 'DeepSeek', baseURL: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  siliconflow: { name: '硅基流动', baseURL: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-72B-Instruct' },
  dashscope: { name: '阿里云百炼', baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  ollama: { name: 'Ollama 本地', baseURL: 'http://localhost:11434/v1', model: 'qwen2.5:7b' },
  custom: { name: '自定义', baseURL: '', model: '' },
};

const DEFAULTS = {
  provider: 'openrouter',
  baseURL: PROVIDERS.openrouter.baseURL,
  model: PROVIDERS.openrouter.model,
  apiKey: '',
  temperature: 0.3,
  timeout: 20000,
  maxTokens: 1600,
};

/* 服务端的 kv 是进程内存，没有设置页可填——所以从环境变量读。
   密钥留在服务端进程里，本来就该这样：浏览器那份（localStorage）是演示用的
   临时配置，llm.js 顶部那段安全说明讲的就是它。
   浏览器侧不读环境变量，免得把 key 打进构建产物。 */
function fromEnv() {
  if (isBrowser) return null;
  const baseURL = envVar('LLM_BASE_URL');
  const model = envVar('LLM_MODEL');
  const apiKey = envVar('LLM_API_KEY');
  if (!baseURL && !model && !apiKey) return null;
  const out = { provider: 'custom' };
  if (baseURL) out.baseURL = baseURL;
  if (model) out.model = model;
  if (apiKey) out.apiKey = apiKey;
  const t = envVar('LLM_TEMPERATURE');
  if (t) out.temperature = Number(t);
  return out;
}

export function getLLMConfig() {
  let saved = {};
  try { saved = JSON.parse(kv.get(LS_KEY)) || {}; } catch { /* 坏缓存忽略 */ }
  // 顺序：默认 → 环境变量 → 运行时手动设置（setLLMConfig 优先级最高，测试要用）
  return { ...DEFAULTS, ...(fromEnv() || {}), ...saved };
}

export function setLLMConfig(patch) {
  const next = { ...getLLMConfig(), ...patch };
  kv.set(LS_KEY, JSON.stringify(next));
  return next;
}

export function clearLLMKey() {
  return setLLMConfig({ apiKey: '' });
}

export const isLLMReady = () => {
  const c = getLLMConfig();
  // Ollama 本机不校验密钥
  return Boolean(c.baseURL && c.model && (c.apiKey || c.provider === 'ollama'));
};

/** 只显示首尾，用于设置页回显已保存的密钥 */
export const maskKey = (k) => (!k ? '' : k.length <= 12 ? '••••' : `${k.slice(0, 6)}${'•'.repeat(8)}${k.slice(-4)}`);

export class LLMError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = 'LLMError';
    this.cause = cause;
  }
}

/**
 * 发一次对话请求。
 *
 * messages 与 tools 是为 ReAct 循环加的：调用方自己维护对话历史，把上一轮的
 * tool_calls 与 role:'tool' 结果追加进来再发下一轮。这里刻意不封装循环——
 * 循环的步数上限、工具白名单、每轮落 span 都是编排层的事，llm.js 只管发一次请求。
 *
 * @returns {{ text, toolCalls, usage:{input,output,cached}, model, ms }}
 */
export async function chat({ system, user, messages, tools, json = false, signal }) {
  const cfg = getLLMConfig();
  if (!cfg.baseURL || !cfg.model) throw new LLMError('未配置模型端点或模型名');

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cfg.timeout);
  if (signal) signal.addEventListener('abort', () => ctrl.abort());

  const headers = { 'Content-Type': 'application/json' };
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
  // OpenRouter 用这两个头做用量归属，其它端点会忽略
  if (cfg.provider === 'openrouter') headers['X-Title'] = 'Zhice';

  const body = {
    model: cfg.model,
    messages: messages || [{ role: 'system', content: system }, { role: 'user', content: user }],
    temperature: cfg.temperature,
    max_tokens: cfg.maxTokens,
  };
  // 带工具时不能强制 json_object：模型这一轮可能要发 tool_calls 而不是最终答案
  if (tools && tools.length) body.tools = tools;
  else if (json) body.response_format = { type: 'json_object' };

  const t0 = Date.now();
  let res;
  try {
    res = await fetch(`${cfg.baseURL.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST', headers, body: JSON.stringify(body), signal: ctrl.signal,
    });
  } catch (e) {
    clearTimeout(timer);
    if (e.name === 'AbortError') throw new LLMError(`模型调用超时（${cfg.timeout / 1000}s）`, e);
    // 浏览器直连被 CORS 拦下时也走这里，提示要具体
    throw new LLMError(`无法连接模型端点：${e.message}（检查 baseURL，或该端点是否允许浏览器直连）`, e);
  }
  clearTimeout(timer);

  if (!res.ok) {
    let detail = '';
    try {
      const j = await res.json();
      detail = j?.error?.message || JSON.stringify(j).slice(0, 200);
    } catch { detail = await res.text().catch(() => ''); }
    throw new LLMError(`模型端点返回 ${res.status}：${detail.slice(0, 200)}`);
  }

  const data = await res.json();
  const msg = data?.choices?.[0]?.message;
  const text = msg?.content;
  const toolCalls = msg?.tool_calls || [];
  // 发 tool_calls 的那一轮 content 本来就是空的，不能当成出错
  if (!text && !toolCalls.length) throw new LLMError('模型返回内容为空');

  const u = data.usage || {};
  return {
    text: text || '',
    toolCalls,
    raw: msg,
    model: data.model || cfg.model,
    ms: Date.now() - t0,
    usage: {
      input: u.prompt_tokens || 0,
      output: u.completion_tokens || 0,
      cached: u.prompt_tokens_details?.cached_tokens || 0,
    },
  };
}

/** 从可能带 ```json 围栏或前后说明文字的回复里抠出 JSON 对象 */
export function extractJSON(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = fenced ? fenced[1] : text;
  const s = raw.indexOf('{');
  const e = raw.lastIndexOf('}');
  if (s === -1 || e <= s) throw new LLMError('模型未返回 JSON 对象');
  return JSON.parse(raw.slice(s, e + 1));
}

/** 设置页「测试连接」 */
export async function testConnection() {
  const r = await chat({
    system: '你是一个连通性测试端点。只回复两个字：正常。',
    user: 'ping',
  });
  return { ok: true, model: r.model, ms: r.ms, reply: r.text.trim().slice(0, 40), usage: r.usage };
}
