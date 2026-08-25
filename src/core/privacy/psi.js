/* 工小策 · 隐私求交（DH-PSI）与安全求和（加法秘密分享）
 *
 * 这两个协议是真跑的，不是模拟：
 *   PSI    —— 基于 Diffie-Hellman 盲化。双方各自用私钥对 H(id) 做模幂，
 *             交换后再用自己的私钥模幂一次。因为 (H^a)^b = (H^b)^a，
 *             同一个 id 在双方手里会得到相同的值；不同的 id 双方都看不出对方有什么。
 *   安全求和 —— 加法秘密分享。每方把自己的值拆成 n 个随机分片（模 P 求和等于原值），
 *             分发给各方；各方把收到的分片求和后广播，广播值之和即为总和。
 *             任何一方拿不到其它任一方的原值。
 *
 * 参与方用闭包持有私有数据，外部没有任何途径读到它——
 * 只能调用协议方法拿到协议允许输出的消息。这是代码层面的隔离，
 * 不是物理隔离（同一个浏览器进程），这个边界要如实说明。
 */
import { modPow, randomBelow, randomPrime, gcd, hashToGroup, toHex } from './bigint.js';

const PRIME_BITS = 512;   // 演示尺寸：单次模幂约 0.1ms，300 户可秒级完成
const LS_KEY = 'zhice.psi.p';

let cachedP = null;

/** 群参数：一个大素数。生成一次后缓存，之后各方共用 */
export async function groupPrime() {
  if (cachedP) return cachedP;
  const saved = localStorage.getItem(LS_KEY);
  if (saved) { cachedP = BigInt(saved); return cachedP; }
  cachedP = randomPrime(PRIME_BITS);
  localStorage.setItem(LS_KEY, cachedP.toString());
  return cachedP;
}

/** 重新生成群参数（设置页可手动触发） */
export function regenerateGroup() {
  localStorage.removeItem(LS_KEY);
  cachedP = null;
}

/**
 * 创建一个参与方。
 * @param name  参与方名称
 * @param ids   本方持有的实体标识（如统一社会信用代码）
 * @param p     群素数
 *
 * 返回对象只暴露协议方法；ids 与私钥留在闭包里，外部取不到。
 */
export function createPSIParty(name, ids, p) {
  // ↓↓↓ 闭包私有：外部无法访问 ↓↓↓
  const privateIds = [...ids];
  let secret;
  do {
    secret = randomBelow(p - 1n);
  } while (gcd(secret, p - 1n) !== 1n);   // 保证 x → x^secret 是双射
  // ↑↑↑ 闭包私有 ↑↑↑

  let myBlinded = null;

  return {
    name,
    size: privateIds.length,
    secretFingerprint: () => toHex(secret, 12),   // 只给指纹，不给私钥

    /** 第一轮：输出 H(id)^secret —— 对方看到的是群元素，反推 id 等价于解离散对数 */
    async round1() {
      const out = [];
      for (const id of privateIds) {
        // eslint-disable-next-line no-await-in-loop
        const h = await hashToGroup(id, p);
        out.push(modPow(h, secret, p));
      }
      myBlinded = out;
      return out.map((v) => v.toString(16));
    },

    /** 第二轮：对收到的对方盲化值再做一次自己的模幂 */
    round2(theirBlindedHex) {
      return theirBlindedHex.map((hex) => modPow(BigInt(`0x${hex}`), secret, p).toString(16));
    },

    /**
     * 求交：把「对方对我的盲化值再盲化」的结果与「我对对方盲化值再盲化」的结果比对。
     * 相同的位置即为交集成员——我只知道自己的哪几个 id 在交集里，
     * 拿不到对方交集外的任何 id。
     */
    intersect(myDoubleBlindedHex, theirDoubleBlindedHex) {
      const theirSet = new Set(theirDoubleBlindedHex);
      const hitIdx = [];
      myDoubleBlindedHex.forEach((v, i) => { if (theirSet.has(v)) hitIdx.push(i); });
      return {
        ids: hitIdx.map((i) => privateIds[i]),   // 只有本方能解出自己的明文 id
        count: hitIdx.length,
      };
    },

    _blindedCount: () => (myBlinded ? myBlinded.length : 0),
  };
}

/**
 * 跑完整的两方 PSI，返回交集与过程留痕。
 * 注意执行顺序：A.round1 → B.round2(A) 得到 A 的双盲；B.round1 → A.round2(B) 得到 B 的双盲。
 */
export async function runPSI(partyA, partyB) {
  const a1 = await partyA.round1();          // A: H(x)^a
  const b1 = await partyB.round1();          // B: H(y)^b
  const aDouble = partyB.round2(a1);         // B 帮 A 再盲：H(x)^{ab}
  const bDouble = partyA.round2(b1);         // A 帮 B 再盲：H(y)^{ba}
  const fromA = partyA.intersect(aDouble, bDouble);

  return {
    intersection: fromA.ids,
    count: fromA.count,
    trace: [
      { step: 'A.round1', detail: `${partyA.name} 输出 ${a1.length} 个盲化值 H(id)^a`, sample: a1[0]?.slice(0, 24) },
      { step: 'B.round1', detail: `${partyB.name} 输出 ${b1.length} 个盲化值 H(id)^b`, sample: b1[0]?.slice(0, 24) },
      { step: 'B.round2', detail: `${partyB.name} 对 A 的盲化值再盲化 → H(id)^(ab)`, sample: aDouble[0]?.slice(0, 24) },
      { step: 'A.round2', detail: `${partyA.name} 对 B 的盲化值再盲化 → H(id)^(ba)`, sample: bDouble[0]?.slice(0, 24) },
      { step: 'intersect', detail: `双盲值比对，交集 ${fromA.count} 户；交集外标识双方均未泄露` },
    ],
  };
}

/* ============================================================
 * 安全求和：加法秘密分享
 * ============================================================ */

/** 分享域：足够大的素数，保证不溢出且分片看起来均匀随机 */
const SHARE_P = (1n << 127n) - 1n;      // 梅森素数 2^127 - 1

/**
 * 创建一个持有数值的参与方。value 在闭包里，外部拿不到。
 */
export function createSumParty(name, value) {
  const privateValue = BigInt(Math.round(value));   // ← 闭包私有
  let received = [];

  return {
    name,
    /** 把自己的值拆成 n 个分片：前 n-1 个随机，最后一个补差 */
    split(n) {
      const shares = [];
      let acc = 0n;
      for (let i = 0; i < n - 1; i++) {
        const s = randomBelow(SHARE_P);
        shares.push(s);
        acc = (acc + s) % SHARE_P;
      }
      shares.push(((privateValue - acc) % SHARE_P + SHARE_P) % SHARE_P);
      return shares;                                 // 单个分片不含任何原值信息
    },
    receive(share) { received.push(share); },
    /** 广播自己收到的分片之和——这个值本身不泄露任何单方的原值 */
    partialSum() {
      return received.reduce((a, b) => (a + b) % SHARE_P, 0n);
    },
    reset() { received = []; },
    valueFingerprint: () => toHex(privateValue, 8),
  };
}

/** 跑完整的多方安全求和 */
export function runSecureSum(parties) {
  const n = parties.length;
  parties.forEach((p) => p.reset());
  // 每方拆分并分发：第 j 个分片给第 j 方
  const dispatched = parties.map((p) => p.split(n));
  dispatched.forEach((shares) => shares.forEach((s, j) => parties[j].receive(s)));
  // 各方广播部分和，相加即为总和
  const partials = parties.map((p) => p.partialSum());
  const total = partials.reduce((a, b) => (a + b) % SHARE_P, 0n);

  return {
    total: Number(total),
    trace: [
      { step: 'split', detail: `${n} 方各将本方数值拆为 ${n} 个随机分片（模 2^127-1）` },
      { step: 'dispatch', detail: `分片交叉分发，任一方仅持有他方的 1/${n} 分片，无法还原` },
      { step: 'partial', detail: `各方广播分片和：${partials.map((v) => toHex(v, 10)).join('、')}` },
      { step: 'reconstruct', detail: `广播值求和即为总额；过程中无任何单方原值出现` },
    ],
  };
}
