/* 工小策 · Neo4j 图库连接
 *
 * graphQuery 端口与「顺着担保关系查一圈」的真实现落在这里。
 * 原来那版是在内存数组上做 BFS——能出结果，但担保圈这种多跳、带环、
 * 要按边类型过滤的查询，正是图库存在的理由。
 */
import neo4j from 'neo4j-driver';
import { config } from '../config.js';

let driver = null;

export function getDriver() {
  if (!driver) {
    driver = neo4j.driver(
      config.neo4j.url,
      neo4j.auth.basic(config.neo4j.user, config.neo4j.password),
      { disableLosslessIntegers: true },
    );
  }
  return driver;
}

/** 读事务跑一段 Cypher，返回普通对象数组 */
export async function cypher(text, params = {}) {
  const session = getDriver().session({ defaultAccessMode: neo4j.session.READ });
  try {
    const res = await session.run(text, params);
    return res.records.map((r) => r.toObject());
  } finally {
    await session.close();
  }
}

/** 写事务，造数与增量同步走这个 */
export async function cypherWrite(text, params = {}) {
  const session = getDriver().session({ defaultAccessMode: neo4j.session.WRITE });
  try {
    const res = await session.run(text, params);
    return res.records.map((r) => r.toObject());
  } finally {
    await session.close();
  }
}

export async function ping() {
  const t0 = Date.now();
  await getDriver().verifyConnectivity();
  return Date.now() - t0;
}

export async function close() {
  if (driver) { await driver.close(); driver = null; }
}
