/* 工小策 · 内存 → 库 的写回同步
 *
 * 为什么用「脏行 diff」而不是在每个写入点插一行推库代码：
 * 全站有几十处 `o.status = ...; store.save()`，逐个挂钩子既啰嗦又容易漏。
 * 这里改成订阅 store 的版本号，防抖后把变化的行挑出来批量 upsert——
 * 页面和 engine 都不需要知道有没有数据库这回事，分层约束保住了。
 */
import { getState, subscribeStore } from '../store.js';
import { emit } from '../bus.js';
import * as repo from './repo.js';

/* gate() 保留是因为服务端要在工作集载入之前挡住写回——那时内存里还没有数据，
 * 推上去等于把空状态覆盖到库里。浏览器侧恒真。
 *
 * 写回目标可替换：浏览器走 repo.js（HTTP 打到本机 API 服务），服务端在启动时用
 * configureSync() 换成直连 Postgres 的写入器。上面那套脏行 diff 与防抖
 * 两边完全一样，只有"最后一步写到哪儿"不同，所以只把这一层抽出来。
 *
 * writer 需要实现的 8 个函数与 repo.js 同名同签名；gate() 返回 false 时
 * 整个同步静默跳过（浏览器在"本地"数据源下就是这个状态）。 */
let writer = repo;
let gate = () => true;

export function configureSync({ writer: w, gate: g } = {}) {
  if (w) writer = w;
  if (g) gate = g;
  shipped = null; // 换了目标就得重新算一遍谁没推过
}

/* 写回是即发即忘的：界面不等落盘，失败只提示不回滚。
   但「即发即忘」不等于「无从等待」——每次派出的 promise 收进 inflight，
   flushNow() 据此可以真的等到本批写完。队列作业需要这个保证：
   信号的消费是直接写库的，工单却走批量 upsert，两者之间被杀就会出现
   「线索没了、单子也没有」。 */
let inflight = [];
const track = (p) => { if (p && typeof p.then === 'function') inflight.push(p); return p; };

const pushOrders = (...a) => track(writer.pushOrders(...a));
const pushRun = (...a) => track(writer.pushRun(...a));
const pushMessage = (...a) => track(writer.pushMessage(...a));
const pushAudit = (...a) => track(writer.pushAudit(...a));
const pushGuardrailHits = (...a) => track(writer.pushGuardrailHits(...a));
const pushSkill = (...a) => track(writer.pushSkill(...a));
const pushScene = (...a) => track(writer.pushScene(...a));
const pushEval = (...a) => track(writer.pushEval(...a));

const DEBOUNCE = 900;

/** 上一次已推送的内容指纹：table → Map(key → hash) */
let shipped = null;
let timer = null;
let unsub = null;
let pending = false;

const hash = (o) => JSON.stringify(o);

function emptyShipped() {
  return {
    orders: new Map(), runs: new Map(), inbox: new Map(),
    audit: new Map(), hits: new Map(), skills: new Map(),
    scenes: new Map(), evals: new Map(),
  };
}

/** 把当前内存状态整体记为「已推送」——水合之后调用，避免把刚拉下来的数据又推回去 */
export function markAllShipped() {
  const st = getState();
  shipped = emptyShipped();
  st.orders.forEach((o) => shipped.orders.set(o.id, hash(o)));
  st.runs.forEach((r) => shipped.runs.set(r.id, hash(r)));
  st.inbox.forEach((m) => shipped.inbox.set(m.id, hash(m)));
  st.audit.forEach((a) => shipped.audit.set(auditKey(a), 1));
  st.guardrailHits.forEach((h) => shipped.hits.set(hitKey(h), 1));
  st.skills.forEach((k) => shipped.skills.set(k.id, hash(k)));
  st.scenes.forEach((s) => shipped.scenes.set(s.code, hash(s)));
  st.evals.forEach((e) => shipped.evals.set(e.id, hash(e)));
}

// 审计与合规命中没有主键，用内容组合当幂等键
const auditKey = (a) => `${a.time}|${a.who}|${a.action}|${a.detail}`;
const hitKey = (h) => `${h.time}|${h.rule}|${h.scene}|${h.detail}`;

function flush() {
  if (!gate()) return;
  if (!shipped) markAllShipped();
  const st = getState();

  /* 工单：批量 upsert 变化的 */
  const dirtyOrders = [];
  st.orders.forEach((o) => {
    const h = hash(o);
    if (shipped.orders.get(o.id) !== h) {
      dirtyOrders.push(o);
      shipped.orders.set(o.id, h);
    }
  });
  if (dirtyOrders.length) {
    pushOrders(dirtyOrders, () => dirtyOrders.forEach((o) => shipped.orders.delete(o.id)));
  }

  /* 推送台账 */
  st.runs.forEach((r) => {
    const h = hash(r);
    if (shipped.runs.get(r.id) !== h) {
      shipped.runs.set(r.id, h);
      if (!r.historical) pushRun(r, () => shipped.runs.delete(r.id));
    }
  });

  /* 收件箱（含回执推进） */
  st.inbox.forEach((m) => {
    const h = hash(m);
    if (shipped.inbox.get(m.id) !== h) {
      shipped.inbox.set(m.id, h);
      pushMessage(m, () => shipped.inbox.delete(m.id));
    }
  });

  /* 审计流水：只增不改 */
  st.audit.forEach((a) => {
    const k = auditKey(a);
    if (!shipped.audit.has(k)) {
      shipped.audit.set(k, 1);
      pushAudit(a, () => shipped.audit.delete(k));
    }
  });

  /* 合规命中：只增不改，攒一批一起发 */
  const newHits = [];
  st.guardrailHits.forEach((h) => {
    const k = hitKey(h);
    if (!shipped.hits.has(k)) {
      shipped.hits.set(k, 1);
      newHits.push(h);
    }
  });
  if (newHits.length) {
    pushGuardrailHits(newHits, () => newHits.forEach((h) => shipped.hits.delete(hitKey(h))));
  }

  /* 配置类：Skill / 场景 / 评测用例 */
  st.skills.forEach((k) => {
    const h = hash(k);
    if (shipped.skills.get(k.id) !== h) {
      shipped.skills.set(k.id, h);
      pushSkill(k, () => shipped.skills.delete(k.id));
    }
  });
  st.scenes.forEach((s) => {
    const h = hash(s);
    if (shipped.scenes.get(s.code) !== h) {
      shipped.scenes.set(s.code, h);
      pushScene(s, () => shipped.scenes.delete(s.code));
    }
  });
  st.evals.forEach((e) => {
    const h = hash(e);
    if (shipped.evals.get(e.id) !== h) {
      shipped.evals.set(e.id, h);
      pushEval(e, () => shipped.evals.delete(e.id));
    }
  });

  if (pending) {
    pending = false;
    emit('repo:synced', { orders: dirtyOrders.length });
  }
}

function schedule() {
  if (!gate()) return;
  pending = true;
  clearTimeout(timer);
  timer = setTimeout(flush, DEBOUNCE);
}

export function startSync() {
  if (unsub) return;
  unsub = subscribeStore(schedule);
}

export function stopSync() {
  if (unsub) { unsub(); unsub = null; }
  clearTimeout(timer);
  shipped = null;
}

/** 立即把积压的变化推上去，并等到本批真的写完（切走数据源、手动同步、队列收尾用） */
export async function flushNow() {
  clearTimeout(timer);
  flush();
  const batch = inflight;
  inflight = [];
  // 单条失败不该让整批的等待挂掉——失败的行已经从 shipped 里摘掉，下轮会重推
  await Promise.allSettled(batch);
}

/** 全量重推：把所有行当成没同步过再来一遍，用于失败后手动补救 */
export function resyncAll() {
  shipped = emptyShipped();
  clearTimeout(timer);
  flush();
}
