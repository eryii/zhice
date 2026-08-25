/* 工小策 · 图库同步与查询
 *
 * 客户是节点，担保 / 持股 / 供应链 / 交易对手 / 关联自然人是边。
 * 原来这些关系存在内存数组里，graphQuery 端口靠一段 BFS 求多跳邻居——
 * 能出结果，但担保圈这种「多跳、带环、按边类型过滤、要算路径」的查询
 * 正是图库存在的理由，压在数组上写不出也跑不快。
 *
 * 边在图里存成无向语义：Cypher 里用 -[r]- 不带箭头匹配，双向都能走通，
 * 所以不需要为「互保」再插一条反向边。
 */
import { cypher, cypherWrite } from './db/graph.js';
import { getState } from '../src/core/store.js';

const REL = 'REL'; // 单一关系类型 + type 属性，比每种关系一个标签更好按类型过滤

/* ---------- 建约束与索引 ---------- */
export async function ensureSchema() {
  await cypherWrite(
    'create constraint customer_id if not exists for (c:Customer) require c.id is unique',
  );
  await cypherWrite(
    `create index rel_type if not exists for ()-[r:${REL}]-() on (r.type)`,
  );
}

/* ---------- 全量灌图 ---------- */
export async function syncGraph({ customers, edges } = {}) {
  const st = getState();
  const cs = customers || st.customers;
  const es = edges || st.edges;

  await ensureSchema();

  // 分批写，一次几千条参数会把 bolt 的消息撑爆
  const CHUNK = 500;
  for (let i = 0; i < cs.length; i += CHUNK) {
    // eslint-disable-next-line no-await-in-loop
    await cypherWrite(
      `unwind $rows as row
       merge (c:Customer { id: row.id })
       set c.name = row.name, c.type = row.type, c.industry = row.industry,
           c.rating = row.rating, c.org = row.org, c.manager = row.manager,
           c.credit = row.credit, c.used = row.used, c.guarantee = row.guarantee`,
      {
        rows: cs.slice(i, i + CHUNK).map((c) => ({
          id: c.id, name: c.name, type: c.type || null, industry: c.industry || null,
          rating: c.rating || null, org: c.org || null, manager: c.manager || null,
          credit: c.exposure?.credit ?? 0, used: c.exposure?.used ?? 0,
          guarantee: c.exposure?.guarantee ?? 0,
        })),
      },
    );
  }

  for (let i = 0; i < es.length; i += CHUNK) {
    // eslint-disable-next-line no-await-in-loop
    await cypherWrite(
      `unwind $rows as row
       match (a:Customer { id: row.a })
       match (b:Customer { id: row.b })
       merge (a)-[r:${REL} { type: row.type }]->(b)
       set r.label = row.label, r.mutual = row.mutual`,
      {
        rows: es.slice(i, i + CHUNK).map((e) => ({
          a: e.a, b: e.b, type: e.type, label: e.label || null, mutual: !!e.mutual,
        })),
      },
    );
  }

  const [{ n }] = await cypher('match (c:Customer) return count(c) as n');
  const [{ m }] = await cypher(`match ()-[r:${REL}]-() return count(distinct r) as m`);
  return { nodes: n, edges: m };
}

/* ---------- graphQuery 端口的真实现 ---------- */
/**
 * 从 customerId 出发按 types 过滤走 depth 跳，返回与 mock 版同构的
 * { nodes: [id], edges: [{a,b,type,label,mutual}] }，调用方一行不用改。
 */
export async function neighborhood(customerId, types, depth = 1) {
  const d = Math.max(1, Math.min(Number(depth) || 1, 6)); // 跳数写进模式里，必须是字面量
  const filter = types && types.length ? 'where all(x in relationships(p) where x.type in $types)' : '';
  const rows = await cypher(
    `match p = (start:Customer { id: $id })-[:${REL}*1..${d}]-(other:Customer)
     ${filter}
     unwind relationships(p) as r
     with collect(distinct r) as rels, collect(distinct other.id) as others
     return others,
            [x in rels | { a: startNode(x).id, b: endNode(x).id,
                           type: x.type, label: x.label, mutual: x.mutual }] as edges`,
    { id: customerId, types: types || [] },
  );
  if (!rows.length) return { nodes: [customerId], edges: [] };
  const { others, edges } = rows[0];
  return { nodes: [customerId, ...others.filter((x) => x !== customerId)], edges: edges || [] };
}

/**
 * 担保圈：从种子客户出发，沿担保边找出所有能互相到达的主体，
 * 并给出每一户到种子的最短跳数——跳数就是风险传导的距离，
 * 界面上按它决定排查工单的优先级。数组版做不到这一步。
 */
export async function guaranteeCircle(seedId, types = ['guarantee']) {
  const rows = await cypher(
    `match p = shortestPath((start:Customer { id: $id })-[:${REL}*1..5]-(other:Customer))
     where all(x in relationships(p) where x.type in $types)
     return other.id as id, other.name as name, other.rating as rating,
            other.credit as credit, other.used as used, other.guarantee as guarantee,
            length(p) as hops
     order by hops, id`,
    { id: seedId, types },
  );
  return rows;
}

/** 图库里当前有多少节点与边，健康检查与「造数与库表」页用 */
export async function stats() {
  const [{ n }] = await cypher('match (c:Customer) return count(c) as n');
  const [{ m }] = await cypher(`match ()-[r:${REL}]->() return count(r) as m`);
  const byType = await cypher(
    `match ()-[r:${REL}]->() return r.type as type, count(r) as n order by n desc`,
  );
  return { nodes: n, edges: m, byType };
}
