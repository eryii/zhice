/* 工小策 · 纵向联邦逻辑回归（三方 Arbiter 架构，对齐 FATE 的做法）
 *
 * 场景：银税互动。同一批企业，特征互补。
 *   Bank    我行，持账户侧特征 X_A 与标签 y
 *   Tax     税务，持开票纳税特征 X_B
 *   Arbiter 第三方，只持 Paillier 私钥，不持任何业务数据
 *
 * 为什么必须要 Arbiter：如果私钥在 Bank 手里，Bank 就能解开 [[u_B]]，
 * 直接反推税务的特征值——两方版在这一点上是有实质缺陷的。
 * 把密钥交给不持数据的第三方，Bank 与 Tax 都只拿到公钥，谁也解不开密文。
 *
 * 每轮迭代：
 *   1. Tax 算 u_B = X_B·w_B，加密 0.25·u_B 发给 Bank
 *   2. Bank 同态加上明文项 (0.5 + 0.25·u_A − y)，得到加密残差 [[d]]，发回 Tax
 *   3. 双方各自用密文数乘算本侧加密梯度，加随机掩码后送 Arbiter
 *   4. Arbiter 解密，只看到加了掩码的梯度，回传
 *   5. 各方减去自己的掩码，得到真实梯度并更新权重
 *
 * 结果：Bank 未见 X_B，Tax 未见 y，Arbiter 未见任何真实梯度。
 * sigmoid 在密文域算不了，用泰勒近似 σ(u) ≈ 0.5 + 0.25u——这是标准做法。
 */
import {
  keyGen, encFloat, encFloat2, decFloat2, encode, encode2,
  addEnc, addPlain, mulPlain, sumEnc,
} from './paillier.js';

const sigmoid = (z) => 1 / (1 + Math.exp(-z));
const dot = (v, w) => v.reduce((s, x, i) => s + x * w[i], 0);
const norm = (v) => Math.sqrt(v.reduce((s, x) => s + x * x, 0));

/** Arbiter：只有私钥，没有业务数据 */
function createArbiter(bits) {
  const { pub, priv } = keyGen(bits);
  const _priv = priv;                       // ← 闭包私有，任何一方都拿不到
  return {
    name: '第三方 Arbiter',
    pub,
    /** 解密带掩码的梯度——Arbiter 看到的是被掩码污染的值，无业务含义 */
    decryptMasked(encList) { return encList.map((c) => decFloat2(_priv, c)); },
  };
}

/** Bank：持标签与账户侧特征，只有公钥 */
function createBank(XA, y, pub) {
  const _XA = XA; const _y = y;             // ← 闭包私有，Tax 与 Arbiter 都拿不到
  let w = new Array(XA[0].length).fill(0);
  let mask = null;

  return {
    name: '我行（持标签）',
    dim: XA[0].length,
    /** 用 Tax 的密文合成加密残差：[[d]] = [[0.25·u_B]] + (0.5 + 0.25·u_A − y) */
    makeResidual(encQuarterUB) {
      return _XA.map((row, i) => {
        const plain = 0.5 + 0.25 * dot(row, w) - _y[i];
        return addPlain(pub, encQuarterUB[i], encode(plain, pub.n));
      });
    },
    /** 本侧加密梯度 + 掩码。密文×浮点 ⇒ 结果落在 S² 上 */
    maskedGradient(encD) {
      const m = _XA.length;
      mask = w.map(() => (Math.random() - 0.5) * 4);
      return w.map((_, j) => {
        const terms = _XA.map((row, i) => mulPlain(pub, encD[i], encode(row[j] / m, pub.n)));
        return addEnc(pub, sumEnc(pub, terms), encFloat2(pub, mask[j]));
      });
    },
    applyMasked(maskedPlain, lr) {
      const g = maskedPlain.map((v, j) => v - mask[j]);
      w = w.map((x, j) => x - lr * g[j]);
      return g;
    },
    partial(row) { return dot(row, w); },
    weights: () => [...w],
  };
}

/** Tax：持互补特征，只有公钥，全程见不到标签 */
function createTax(XB, pub) {
  const _XB = XB;                           // ← 闭包私有
  let w = new Array(XB[0].length).fill(0);
  let mask = null;

  return {
    name: '省税务局',
    dim: XB[0].length,
    /** 加密 0.25·u_B：把系数提前折进明文，避免密文二次缩放 */
    encryptQuarterPartial() {
      return _XB.map((row) => encFloat(pub, 0.25 * dot(row, w)));
    },
    maskedGradient(encD) {
      const m = _XB.length;
      mask = w.map(() => (Math.random() - 0.5) * 4);
      return w.map((_, j) => {
        const terms = _XB.map((row, i) => mulPlain(pub, encD[i], encode(row[j] / m, pub.n)));
        return addEnc(pub, sumEnc(pub, terms), encFloat2(pub, mask[j]));
      });
    },
    applyMasked(maskedPlain, lr) {
      const g = maskedPlain.map((v, j) => v - mask[j]);
      w = w.map((x, j) => x - lr * g[j]);
      return g;
    },
    partial(row) { return dot(row, w); },
    weights: () => [...w],
  };
}

export function trainVFL(XA, XB, y, { iters = 8, lr = 1.0, bits = 512 } = {}) {
  const arbiter = createArbiter(bits);
  const bank = createBank(XA, y, arbiter.pub);
  const tax = createTax(XB, arbiter.pub);
  const trace = [];
  const t0 = Date.now();
  let cipherOps = 0;

  for (let t = 0; t < iters; t++) {
    const encQuarterUB = tax.encryptQuarterPartial();
    const encD = bank.makeResidual(encQuarterUB);
    const gB = tax.maskedGradient(encD);
    const gA = bank.maskedGradient(encD);
    // Arbiter 一次性解密两侧掩码梯度
    const plainB = arbiter.decryptMasked(gB);
    const plainA = arbiter.decryptMasked(gA);
    const realB = tax.applyMasked(plainB, lr);
    const realA = bank.applyMasked(plainA, lr);
    cipherOps += encQuarterUB.length + encD.length * (bank.dim + tax.dim) + gA.length + gB.length;

    trace.push({
      iter: t + 1,
      gradNorm: Number((norm(realA) + norm(realB)).toFixed(4)),
      detail: `Tax 送 ${encQuarterUB.length} 条密文；Bank 同态合成残差；`
        + `双方密文域各算 ${bank.dim}/${tax.dim} 维梯度并掩码；Arbiter 解密仅得掩码值`,
    });
  }

  return {
    predict: (rowA, rowB) => sigmoid(bank.partial(rowA) + tax.partial(rowB)),
    // 供推理时分别调用，体现"各算一半"
    bankPartial: (rowA) => bank.partial(rowA),
    taxPartial: (rowB) => tax.partial(rowB),
    trace,
    bankWeights: bank.weights(),
    taxWeights: tax.weights(),
    ms: Date.now() - t0,
    cipherOps,
  };
}
