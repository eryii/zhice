/* 工小数 · 联邦取数
 *
 * ⚠ 当前无引用。原来由工小策的研判节点在取数时调用，已撤除——联邦是一种
 * **数据来源**而不是研判时按需调的能力，它的产物（1~5 分箱）应当在特征工程
 * 阶段一次性算出并固化进 lake_features，之后所有消费方读的都是那个分箱。
 * 待接入点：工小数「特征与模型」页，替掉 core/lake/features.js 里那个用确定性
 * 哈希伪造分箱的 fedBin()——届时这里的协议才是真正在产出特征值。
 *
 * 分工明确：
 *   数据是造的 —— 同业持仓、税务开票额都是合成数据（真实数据本就拿不到）
 *   协议是真的 —— PSI 与安全求和是 psi.js 里的真实实现，真跑模幂与秘密分享
 *
 * 两个特征对应两种范式：
 *   他行共债   横向：各方持有同一客户的同一类数据 → PSI 求交 + 安全求和
 *   税务开票   纵向：双方持有同一批企业的不同特征 → PSI 对齐 + 密文聚合
 */
import { groupPrime, createPSIParty, runPSI, createSumParty, runSecureSum } from './psi.js';
import { trainVFL } from './vfl.js';

/* ---------- 合成参与方数据（这一层是假的，真实环境替换为对方系统） ---------- */

const PEERS = [
  { id: 'peer-a', name: '同业A · 城商行' },
  { id: 'peer-b', name: '同业B · 股份行' },
  { id: 'peer-c', name: '同业C · 农商行' },
];

const TAX = { id: 'tax', name: '省税务局' };

/** 确定性伪随机：同一客户每次得到同样的合成数据，演示可复现 */
function seeded(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return () => {
    h ^= h << 13; h >>>= 0;
    h ^= h >> 17;
    h ^= h << 5; h >>>= 0;
    return h / 4294967296;
  };
}

/** 某同业是否持有该客户、持有多少（合成） */
function peerHolding(peerId, custId) {
  const rnd = seeded(`${peerId}|${custId}`);
  const has = rnd() > 0.35;                       // 约 2/3 概率有业务往来
  return has ? Math.round(200 + rnd() * 4800) : 0; // 万元
}

/** 双方各自的特征（合成）：银行侧账户表现，税务侧开票纳税 */
function bankSideFeatures(custId) {
  const rnd = seeded(`bank|${custId}`);
  return [rnd() * 2 - 1, rnd() * 2 - 1];        // 结算活跃度、回款稳定性（标准化后）
}
function taxSideFeatures(custId) {
  const rnd = seeded(`tax|${custId}`);
  return [rnd() * 2 - 1, rnd() * 2 - 1];        // 开票同比、纳税信用（标准化后）
}

/* ---------- 银税联合模型：真跑一次纵向联邦训练，之后复用 ---------- */
let vflModel = null;
let vflTrace = null;

export function getVFLModel() {
  if (vflModel) return { model: vflModel, trace: vflTrace, cached: true };
  // 合成训练集：标签与两侧特征都相关，单看任一侧都学不好——这正是要联合建模的理由
  const N = 40;
  const XA = []; const XB = []; const y = [];
  for (let i = 0; i < N; i++) {
    const id = `TRAIN-${i}`;
    const a = bankSideFeatures(id);
    const b = taxSideFeatures(id);
    XA.push(a); XB.push(b);
    y.push(1.5 * a[0] - 1.0 * a[1] + 2.0 * b[0] + 0.5 * b[1] > 0 ? 1 : 0);
  }
  vflModel = trainVFL(XA, XB, y, { iters: 10, lr: 2.0, bits: 512 });
  vflTrace = vflModel.trace;
  return { model: vflModel, trace: vflTrace, cached: false };
}

export function resetVFL() { vflModel = null; vflTrace = null; }

/* ---------- 分箱：拿到聚合结果后压到 1~5 档 ---------- */

const PEER_DEBT_CUTS = [1000, 3000, 6000, 10000];   // 万元
const JOINT_SCORE_CUTS = [0.2, 0.4, 0.6, 0.8];      // 联合模型评分

function binOf(value, cuts) {
  let b = 1;
  for (const c of cuts) if (value >= c) b += 1;
  return Math.min(b, 5);
}

/* ============================================================
 * 他行共债：PSI 求交 + 多方安全求和
 * ============================================================ */
export async function computePeerDebt(custId, custName) {
  const p = await groupPrime();
  const trace = [];

  // 1) 隐私求交：确认哪些同业与我行共有这个客户，且不暴露各自完整客户名单
  //    我方名单只放这一个客户；同业名单里混入若干其它客户，模拟真实规模差异
  const mine = createPSIParty('我行', [custId], p);
  const hits = [];
  for (const peer of PEERS) {
    const held = peerHolding(peer.id, custId) > 0;
    const decoys = Array.from({ length: 4 }, (_, i) => `DECOY-${peer.id}-${i}`);
    const theirIds = held ? [custId, ...decoys] : decoys;
    const them = createPSIParty(peer.name, theirIds, p);
    // eslint-disable-next-line no-await-in-loop
    const r = await runPSI(mine, them);
    if (r.count > 0) hits.push(peer);
    trace.push({
      phase: 'PSI',
      party: peer.name,
      detail: r.count > 0 ? '交集命中，该客户在此机构有业务' : '交集为空，此机构无该客户',
      note: `对方名单 ${theirIds.length} 项，我方仅知交集，其余 ${theirIds.length - r.count} 项不可见`,
    });
  }

  if (hits.length === 0) {
    return {
      bin: 1, parties: 0, trace,
      summary: `PSI 求交：${PEERS.length} 家同业均无该客户，共债水平第 1 档`,
    };
  }

  // 2) 安全求和：命中的同业各自把持仓拆成秘密分片，聚合出总额，
  //    过程中任一方的持仓都不可还原
  const sumParties = hits.map((peer) => createSumParty(peer.name, peerHolding(peer.id, custId)));
  const sum = runSecureSum(sumParties);
  sum.trace.forEach((t) => trace.push({ phase: 'MPC', party: `${hits.length} 方`, detail: t.detail }));

  const bin = binOf(sum.total, PEER_DEBT_CUTS);
  trace.push({
    phase: '分箱',
    party: '我行',
    detail: `聚合总额落入第 ${bin} 档（切点 ${PEER_DEBT_CUTS.join('/')} 万元）`,
    note: '仅分箱结果进入特征宽表，聚合原值随即丢弃，防止与自身敞口联立反推同业持仓',
  });

  return {
    bin,
    parties: hits.length,
    // 原值只用于本次分箱与自检，不落库、不进上下文
    _debugTotal: sum.total,
    trace,
    summary: `${hits.length} 家同业命中，安全求和后落第 ${bin} 档`,
    custName,
  };
}

/* ============================================================
 * 税务开票同比：纵向对齐 + 单方聚合
 * ============================================================ */
export async function computeTaxYoY(custId, custName) {
  const p = await groupPrime();
  const trace = [];

  // 第一步同样是 PSI 样本对齐：确认税务侧有这家企业
  const mine = createPSIParty('我行', [custId], p);
  const decoys = Array.from({ length: 6 }, (_, i) => `TAX-OTHER-${i}`);
  const them = createPSIParty(TAX.name, [custId, ...decoys], p);
  const r = await runPSI(mine, them);

  trace.push({
    phase: 'PSI',
    party: TAX.name,
    detail: r.count > 0 ? '样本对齐命中，该企业在税务侧有开票记录' : '样本对齐未命中',
    note: `税务侧名单 ${decoys.length + 1} 项，我方仅得交集，其余企业不可见`,
  });

  if (r.count === 0) {
    return { bin: 1, trace, summary: '样本对齐未命中，联合评分第 1 档' };
  }

  // 第二步：纵向联邦。模型是真训出来的——Paillier 密文梯度 + 第三方 Arbiter 解密
  const { model, trace: tr, cached } = getVFLModel();
  trace.push({
    phase: 'VFL',
    party: '我行 / 税务 / Arbiter',
    detail: cached
      ? `复用已训练的联合模型（${tr.length} 轮，梯度范数 ${tr[0].gradNorm} → ${tr[tr.length - 1].gradNorm}）`
      : `完成 ${tr.length} 轮联合训练，${model.cipherOps} 次密文运算，耗时 ${model.ms}ms`,
    note: '私钥在不持数据的第三方 Arbiter 手中；我行未见税务特征，税务未见标签，Arbiter 只见掩码梯度',
  });

  // 第三步：联合推理，双方各算一半
  const rowA = bankSideFeatures(custId);
  const rowB = taxSideFeatures(custId);
  const uA = model.bankPartial(rowA);
  const uB = model.taxPartial(rowB);
  const score = 1 / (1 + Math.exp(-(uA + uB)));
  trace.push({
    phase: '联合推理',
    party: '我行 + 税务',
    detail: `我行侧贡献 ${uA.toFixed(3)}，税务侧贡献 ${uB.toFixed(3)}，合并评分 ${score.toFixed(3)}`,
    note: '双方各算一半再相加，任一方单独都得不到完整评分',
  });

  const bin = binOf(score, JOINT_SCORE_CUTS);
  trace.push({
    phase: '分箱',
    party: '我行',
    detail: `联合评分落入第 ${bin} 档（切点 ${JOINT_SCORE_CUTS.join('/')}）`,
    note: '我行始终未取得税务侧的开票额与纳税额原值',
  });

  return { bin, _debugScore: score, trace, summary: `银税联合建模，评分第 ${bin} 档`, custName };
}

export const FED_SOURCES = { fed_peer_debt: computePeerDebt, fed_tax_invoice: computeTaxYoY };
export { PEERS, TAX };
