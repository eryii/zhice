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
import { RULE_SOURCES, OPS, validateRule } from '../src/core/lake/leadRules.js';

/* 湖表里的金额单位就是万元（schema 里每一列都标了「（万元）」），直接带单位输出。
   早先这里除了一次 1e4——按「元」理解的，于是 4000 万的授信显示成「0 万」，
   而占用率照样算对，读起来自相矛盾。模型拿到的也是这个错数。 */
const money = (n) => (n == null ? '—' : `${Number(n).toLocaleString('zh-CN')} 万`);

/* 抵押率存的是百分数（59.5 表示 59.5%），不是比率 */
const pct = (n) => (n == null ? '—' : `${Number(n).toFixed(1)}%`);

/* 模型给的参数一律夹到声明的值域里再用——schema 里写了 enum 与 maximum，
   但那是**约定**不是保证：模型可以吐出 enum 之外的值，端点也不会替我们挡。
   越界就回落到默认值，不报错——取数不该因为一个参数写歪就整轮失败。 */
const pick = (args, key, allowed, def) => {
  const v = Number((args || {})[key]);
  return allowed.includes(v) ? v : def;
};
const cap = (args, key, def, max) => {
  const v = Number((args || {})[key]);
  return Number.isFinite(v) && v > 0 ? Math.min(Math.floor(v), max) : def;
};
const WINDOWS = [30, 90, 180, 365];

/* 每个工具都在 summary 里写明自己用的窗口。工单上曾经同时出现
   「经营回款占比 0%」（模型证据，近 90 天）和「50%」（取数摘要，全期），
   同一份还款记录两个数——根因是取数没有窗口概念，摘要也没说自己算的是什么。 */
const win = (d) => `近 ${d} 天`;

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

  async collateral(id, ctx) {
    const days = pick(ctx?.args, 'window_days', WINDOWS, 365);
    const lim = cap(ctx?.args, 'limit', 20, 60);
    const rows = await query(
      `select collateral_id, name, valuation_date, value, ltv, status
         from lake_collateral
        where customer_id = $1 and valuation_date >= current_date - ($2 || ' days')::interval
        order by valuation_date desc limit $3`, [id, String(days), lim],
    );
    if (!rows.length) return { summary: `${win(days)}无押品估值记录`, data: [] };
    const latest = rows[0];
    const seized = rows.filter((r) => r.status && r.status !== '正常');
    // 首末对比：只报一个「最新抵押率」看不出是在恶化还是在改善
    const oldest = rows[rows.length - 1];
    const delta = Number(oldest.value) > 0
      ? ((Number(latest.value) - Number(oldest.value)) / Number(oldest.value)) * 100
      : null;
    return {
      summary: `${win(days)} ${rows.length} 条估值，最新抵押率 ${pct(latest.ltv)}`
        + (delta != null && rows.length > 1 ? `，评估价较窗口首次 ${delta >= 0 ? '+' : ''}${delta.toFixed(1)}%` : '')
        + (seized.length ? `；${seized.length} 项状态异常（${seized[0].status}）` : ''),
      data: rows,
    };
  },

  async news_search(id, ctx) {
    const days = pick(ctx?.args, 'window_days', WINDOWS, 30);
    const lim = cap(ctx?.args, 'limit', 20, 50);
    const negOnly = (ctx?.args || {}).negative_only === true;
    const rows = await query(
      `select published_at, source, title, sentiment, relevance
         from lake_news
        where customer_id = $1
          and published_at >= now() - ($2 || ' days')::interval
          and ($3::boolean is false or sentiment < 0)
        order by published_at desc limit $4`, [id, String(days), negOnly, lim],
    );
    if (!rows.length) {
      return { summary: `${win(days)}无${negOnly ? '负面' : '相关'}舆情`, data: [] };
    }
    const neg = rows.filter((r) => Number(r.sentiment) < 0);
    const worst = neg.slice().sort((a, b) => Number(a.sentiment) - Number(b.sentiment))[0];
    return {
      summary: `${win(days)} ${rows.length} 条舆情${negOnly ? '（仅负面）' : `，其中负面 ${neg.length} 条`}`
        + (worst ? `；最负面：${worst.title}（${Number(worst.sentiment).toFixed(2)}）` : ''),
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

  async repayment(id, ctx) {
    const days = pick(ctx?.args, 'window_days', WINDOWS, 90);
    const lim = cap(ctx?.args, 'limit', 24, 60);
    const rows = await query(
      `select due_date, due_amt, paid_amt, paid_date, overdue_days, source
         from lake_repayment
        where customer_id = $1 and due_date >= current_date - ($2 || ' days')::interval
        order by due_date desc limit $3`, [id, String(days), lim],
    );
    if (!rows.length) return { summary: `${win(days)}无还款记录`, data: [] };
    const overdue = rows.filter((r) => Number(r.overdue_days) > 0);
    const oper = rows.filter((r) => r.source === '经营回款').length;
    const maxOd = Math.max(...rows.map((r) => Number(r.overdue_days) || 0));
    return {
      summary: `${win(days)} ${rows.length} 期还款，逾期 ${overdue.length} 期、最长 ${maxOd} 天`
        + `；经营回款占比 ${((oper / rows.length) * 100).toFixed(0)}%`,
      data: rows,
    };
  },
};

/* 事件查询：按条件返回命中的事件行。
 *
 * 与上面八个取数工具同性质——只读、走白名单、由用数平台执行。加它是为了补一个
 * 缺口：事件规则的判定在工小策，但执行时直连了 lake_news 这类 raw 表，
 * 绕过了「只有用数平台读 raw 表」这条约束。
 *
 * 为什么事件不能像别的判定那样改读特征：特征是聚合，而工单要引**那一条**
 * 舆情的原文标题。聚合会把「哪一条」丢掉。所以它需要的是一个事件查询接口，
 * 不是一个特征列。
 *
 * 每户只返回最新的一条——同一客户命中多行时出多条线索是没意义的，
 * 消费方拿去也只会并成一张单。
 */
export async function queryEvents(rule) {
  const check = validateRule(rule);
  if (!check.ok) throw new Error(`规则不合法：${check.errors.join('；')}`);
  const src = RULE_SOURCES[rule.table];
  const params = [String(rule.windowDays)];
  const conds = rule.where.map((c) => {
    params.push(c.value);
    return `x.${c.field} ${OPS[c.op]} $${params.length}`;
  });
  if (rule.requireExposure) conds.push('c.used > 0');
  return query(
    `select distinct on (x.customer_id)
            x.id as row_id, x.customer_id, c.name as customer_name,
            x.${src.titleField} as title, x.${src.dateField} as occurred_at,
            ${rule.where.map((c) => `x.${c.field}`).join(', ')}
       from ${rule.table} x
       join lake_customers c on c.id = x.customer_id
      where x.${src.dateField} >= now() - ($1 || ' days')::interval
        and ${conds.join(' and ')}
      order by x.customer_id, x.${src.dateField} desc, x.id desc`,
    params,
  );
}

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
