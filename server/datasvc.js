/* 工小数 · 用数平台的取数能力
 *
 * 工小策的研判 agent 需要什么数据，就调这里的一个工具。分层约束在这一层落地：
 * **只有用数平台读 raw 表**——lake_txn_daily / lake_repayment / lake_collateral /
 * lake_filings / lake_news 这五张事实表（约 5 万行）此前造出来就躺在那儿，
 * 工小策从湖里只取过一条信号和一份客户名录，事实表一行没读过。
 *
 * 每个工具返回 { summary, data }：summary 进 Trace 给人看，data 进模型上下文。
 * 全部只读、无副作用，所以将来可以交给 agent 自主决定调哪几个、调几轮。
 */
import { query } from './db/pg.js';
import { sellableTo } from '../src/core/lake/products.js';

/* 湖表里的金额单位就是万元（schema 里每一列都标了「（万元）」），直接带单位输出。
   早先这里除了一次 1e4——按「元」理解的，于是 4000 万的授信显示成「0 万」，
   而占用率照样算对，读起来自相矛盾。模型拿到的也是这个错数。 */
const money = (n) => (n == null ? '—' : `${Number(n).toLocaleString('zh-CN')} 万`);

/* 抵押率存的是百分数（59.5 表示 59.5%），不是比率 */
const pct = (n) => (n == null ? '—' : `${Number(n).toFixed(1)}%`);

const TOOL_IMPL = {
  async customer_profile(id) {
    const [c] = await query(
      `select id, name, type, industry, rating, org, manager, reg_year, tags
         from lake_customers where id = $1`, [id],
    );
    if (!c) return { summary: '湖里没有这个客户', data: null };
    return {
      summary: `${c.name}｜${c.industry}｜评级 ${c.rating}｜${c.org}`,
      data: c,
    };
  },

  async credit_exposure(id) {
    const [c] = await query(
      'select credit, used, guarantee, aum from lake_customers where id = $1', [id],
    );
    if (!c) return { summary: '湖里没有这个客户', data: null };
    const rate = c.credit ? ((c.used / c.credit) * 100).toFixed(1) : '0.0';
    return {
      summary: `授信 ${money(c.credit)}／已用 ${money(c.used)}（${rate}%）｜对外担保 ${money(c.guarantee)}`,
      data: { ...c, use_rate_pct: Number(rate) },
    };
  },

  async collateral(id) {
    const rows = await query(
      `select collateral_id, name, valuation_date, value, ltv, status
         from lake_collateral where customer_id = $1
        order by valuation_date desc limit 20`, [id],
    );
    if (!rows.length) return { summary: '无押品记录', data: [] };
    const latest = rows[0];
    const seized = rows.filter((r) => r.status && r.status !== '正常');
    return {
      summary: `${rows.length} 条估值记录，最新抵押率 ${pct(latest.ltv)}`
        + (seized.length ? `；${seized.length} 项状态异常（${seized[0].status}）` : ''),
      data: rows,
    };
  },

  async news_search(id) {
    const rows = await query(
      `select published_at, source, title, sentiment, relevance
         from lake_news where customer_id = $1
        order by published_at desc limit 20`, [id],
    );
    if (!rows.length) return { summary: '近期无相关舆情', data: [] };
    const neg = rows.filter((r) => Number(r.sentiment) < 0);
    return {
      summary: `${rows.length} 条舆情，其中负面 ${neg.length} 条`
        + (neg.length ? `；最负面：${neg[0].title}` : ''),
      data: rows,
    };
  },

  async product_match(id) {
    const [c] = await query(
      'select type, industry, rating from lake_customers where id = $1', [id],
    );
    if (!c) return { summary: '湖里没有这个客户', data: [] };
    // 返回的是**可售清单**（准入结果），不是推荐——推荐由研判 agent 从中挑
    const list = sellableTo(c);
    return {
      summary: `可售 ${list.length} 项：${list.map((p) => p.name).join('、') || '无'}`,
      data: list.map((p) => ({ id: p.id, name: p.name, kind: p.kind, value: p.value, note: p.note })),
    };
  },

  /* 制度条款走 kb_policies——它不是数据湖的 raw data，是行内制度文本。
     refs 是 Skill 声明适用的条款 id，只用来排序，不做过滤：
     适用性由模型自己判断，硬过滤会让它看不到本该考虑的条款。 */
  async policy_lookup(_id, ctx) {
    const refs = Array.isArray(ctx?.refs) ? ctx.refs : [];
    const rows = await query(
      `select id, title, body, scope,
              (id = any($1::text[])) as declared
         from kb_policies
        order by declared desc, ord`,
      [refs],
    );
    const head = rows.filter((r) => r.declared).map((r) => r.title);
    return {
      summary: head.length
        ? `${rows.length} 条制度，本场景声明适用：${head.join('、')}`
        : `${rows.length} 条制度，本场景未声明适用条款`,
      data: rows,
    };
  },

  async repayment(id) {
    const rows = await query(
      `select due_date, due_amt, paid_amt, paid_date, overdue_days, source
         from lake_repayment where customer_id = $1
        order by due_date desc limit 24`, [id],
    );
    if (!rows.length) return { summary: '无还款记录', data: [] };
    const overdue = rows.filter((r) => Number(r.overdue_days) > 0);
    const oper = rows.filter((r) => r.source === '经营回款').length;
    return {
      summary: `${rows.length} 期还款，逾期 ${overdue.length} 期`
        + `；经营回款占比 ${((oper / rows.length) * 100).toFixed(0)}%`,
      data: rows,
    };
  },
};

export const DATA_TOOLS = Object.keys(TOOL_IMPL);

export const hasTool = (t) => Object.prototype.hasOwnProperty.call(TOOL_IMPL, t);

/** 跑一个取数工具。未实现的工具明确返回 unavailable，不假装取到了数。 */
export async function runDataTool(tool, customerId, ctx) {
  if (!hasTool(tool)) {
    return { unavailable: true, summary: `用数平台未提供「${tool}」`, data: null };
  }
  // policy_lookup 不依赖客户，别被「无客户上下文」挡掉
  if (!customerId && tool !== 'policy_lookup') return { summary: '无客户上下文，跳过', data: null };
  return TOOL_IMPL[tool](customerId, ctx);
}
