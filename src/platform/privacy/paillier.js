/* 工小策 · Paillier 加法同态加密
 *
 * 真实实现，不是占位：
 *   KeyGen   n = pq，λ = lcm(p-1,q-1)，g = n+1，μ = λ⁻¹ mod n
 *   Enc(m)   c = gᵐ · rⁿ mod n²，r 随机
 *   Dec(c)   m = L(c^λ mod n²) · μ mod n，L(x) = (x-1)/n
 *   同态      Enc(a)·Enc(b) = Enc(a+b)      密文相乘 = 明文相加
 *            Enc(a)^k       = Enc(a·k)      密文幂    = 明文数乘
 *
 * 纵向联邦要传的是梯度——浮点且可能为负，所以额外做定点编码：
 * 负数用 n - |x| 表示，解密后落在上半区间即判为负。
 */
import { modPow, modInv, randomBelow, randomPrime, gcd } from './bigint.js';

const SCALE = 1n << 24n;   // 定点精度：2^24 ≈ 6 位十进制小数

export function keyGen(bits = 512) {
  const half = Math.floor(bits / 2);
  let p; let q;
  do {
    p = randomPrime(half);
    q = randomPrime(half);
  } while (p === q || gcd(p * q, (p - 1n) * (q - 1n)) !== 1n);

  const n = p * q;
  const nn = n * n;
  const lambda = ((p - 1n) * (q - 1n)) / gcd(p - 1n, q - 1n);   // lcm
  const g = n + 1n;                                             // 标准简化取法
  const mu = modInv(lambda, n);

  return {
    pub: { n, nn, g, bits },
    // 私钥单独返回，调用方负责只交给该持有它的一方
    priv: { lambda, mu, n, nn },
  };
}

/** 浮点 → 域内整数（负数映射到上半区间） */
export function encode(x, n) {
  const v = BigInt(Math.round(x * Number(SCALE)));
  return ((v % n) + n) % n;
}

/** 域内整数 → 浮点 */
export function decode(v, n) {
  const signed = v > n / 2n ? v - n : v;
  return Number(signed) / Number(SCALE);
}

export function encrypt(pub, m) {
  const { n, nn, g } = pub;
  let r;
  do { r = randomBelow(n); } while (gcd(r, n) !== 1n);
  return (modPow(g, m, nn) * modPow(r, n, nn)) % nn;
}

export function decrypt(priv, c) {
  const { lambda, mu, n, nn } = priv;
  const x = modPow(c, lambda, nn);
  const l = (x - 1n) / n;
  return (l * mu) % n;
}

/** 密文相加：Enc(a)·Enc(b) mod n² */
export const addEnc = (pub, c1, c2) => (c1 * c2) % pub.nn;

/** 密文加明文：Enc(a)·g^b mod n² */
export const addPlain = (pub, c, m) => (c * modPow(pub.g, m, pub.nn)) % pub.nn;

/** 密文数乘：Enc(a)^k mod n² */
export const mulPlain = (pub, c, k) => modPow(c, ((k % pub.n) + pub.n) % pub.n, pub.nn);

/** 密文向量求和 */
export function sumEnc(pub, list) {
  return list.reduce((acc, c) => (acc * c) % pub.nn, 1n);
}

/** 便捷封装：直接加解密浮点（单倍缩放 S） */
export const encFloat = (pub, x) => encrypt(pub, encode(x, pub.n));
export const decFloat = (priv, c) => decode(decrypt(priv, c), priv.n);

/* 密文数乘的缩放会翻倍：密文在 S 上，乘以编码后的明文（也在 S 上），
   结果落在 S² 上。所以密文×浮点后必须按 S² 解码，掩码也要在 S² 上加。
   这一点最容易出错——权重会静默炸成天文数字而不报错。 */
export const encode2 = (x, n) => {
  const v = BigInt(Math.round(x * Number(SCALE) * Number(SCALE)));
  return ((v % n) + n) % n;
};
export const decode2 = (v, n) => {
  const signed = v > n / 2n ? v - n : v;
  return Number(signed) / (Number(SCALE) * Number(SCALE));
};
export const encFloat2 = (pub, x) => encrypt(pub, encode2(x, pub.n));
export const decFloat2 = (priv, c) => decode2(decrypt(priv, c), priv.n);
