/* 工小策 · 大整数与素数工具
 *
 * 隐私计算这一层是真算的：模幂、Miller-Rabin 素性检验、素数生成
 * 都在这里用原生 BigInt 实现，没有 mock。
 * 上层的 PSI 与秘密分享依赖这些原语，协议本身也是真跑的。
 */

/** 密码学安全随机字节 */
function randomBytes(n) {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return b;
}

/** 生成指定比特长度的随机 BigInt（最高位置 1，保证长度） */
export function randomBits(bits) {
  const bytes = Math.ceil(bits / 8);
  const b = randomBytes(bytes);
  b[0] |= 0x80;                       // 保证达到目标长度
  let v = 0n;
  for (const x of b) v = (v << 8n) | BigInt(x);
  return v >> BigInt(bytes * 8 - bits);
}

/** [1, max) 内的随机数 */
export function randomBelow(max) {
  const bits = max.toString(2).length;
  for (;;) {
    const v = randomBits(bits);
    if (v > 0n && v < max) return v;
  }
}

/** 模幂：平方-乘法，right-to-left */
export function modPow(base, exp, mod) {
  let result = 1n;
  let b = base % mod;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % mod;
    b = (b * b) % mod;
    e >>= 1n;
  }
  return result;
}

/** 扩展欧几里得 */
export function egcd(a, b) {
  if (b === 0n) return [a, 1n, 0n];
  const [g, x, y] = egcd(b, a % b);
  return [g, y, x - (a / b) * y];
}

export function gcd(a, b) {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y) { [x, y] = [y, x % y]; }
  return x;
}

/** 模逆，不存在则抛错 */
export function modInv(a, m) {
  const [g, x] = egcd(((a % m) + m) % m, m);
  if (g !== 1n) throw new Error('模逆不存在');
  return ((x % m) + m) % m;
}

const SMALL_PRIMES = [
  2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n, 41n, 43n, 47n,
  53n, 59n, 61n, 67n, 71n, 73n, 79n, 83n, 89n, 97n, 101n, 103n, 107n, 109n, 113n,
];

/** Miller-Rabin 概率素性检验 */
export function isProbablePrime(n, rounds = 24) {
  if (n < 2n) return false;
  for (const p of SMALL_PRIMES) {
    if (n === p) return true;
    if (n % p === 0n) return false;
  }
  // n - 1 = d · 2^r
  let d = n - 1n;
  let r = 0;
  while ((d & 1n) === 0n) { d >>= 1n; r++; }

  for (let i = 0; i < rounds; i++) {
    const a = randomBelow(n - 2n) + 1n;
    let x = modPow(a, d, n);
    if (x === 1n || x === n - 1n) continue;
    let ok = false;
    for (let j = 1; j < r; j++) {
      x = (x * x) % n;
      if (x === n - 1n) { ok = true; break; }
    }
    if (!ok) return false;
  }
  return true;
}

/** 生成一个指定比特长度的素数 */
export function randomPrime(bits) {
  for (;;) {
    let p = randomBits(bits);
    p |= 1n;                          // 奇数
    if (isProbablePrime(p)) return p;
  }
}

/** 把任意字符串确定性地映射进 [1, mod) —— PSI 的 H(x) */
export async function hashToGroup(str, mod) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  let v = 0n;
  for (const x of new Uint8Array(buf)) v = (v << 8n) | BigInt(x);
  const h = v % (mod - 2n);
  return h + 1n;                      // 落在 [1, mod-1]
}

export const toHex = (v, len = 16) => {
  const s = v.toString(16);
  return s.length <= len ? s : `${s.slice(0, len)}…`;
};
