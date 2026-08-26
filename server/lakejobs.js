/* 工小数 · 用数平台的日更作业
 *
 * 造数原来只有「生成并写入数据湖」那一个按钮：点一次灌一批历史，然后湖就不动了。
 * 真实数仓不是这样——每天落一批新的 raw，特征跟着重算，模型重新打分，
 * 线索池持续有新的进来。这个作业把那件事补上。
 *
 * 一个批次里其实是两条链路，来源域不同（见 core/lake/domains.js）：
 *
 *   行内自有   核心/信贷/押品系统 T+1 落库：逐日流水、还款、押品估值。
 *              必须确定性生成——特征全是在它们上面做窗口聚合，随机化会让
 *              模型分值失去可比性。
 *   外部引入   向服务商采购或对接：工商司法、舆情。它们是文本型事实，
 *              不进特征窗口，所以可以交给模型写得像真的。
 *              真实世界里这一步还有主体匹配（外部数据带的是公司名与统一社会
 *              信用代码，不是行内客户号）——这里数据是自造的，跳过了那一环。
 *
 * 与按钮的分工：
 *   按钮   全量重建（清空 + 生成 N 个月历史），换一套参数或重置时用
 *   本作业 增量：只生成「今天」这一天的 raw，追加进事实表，
 *          然后重跑特征与打分，把新线索写进 lake_signals
 *
 * 为什么特征要整户重算而不是增量：特征全是时间窗聚合（近 30 天日均余额、
 * 近 90 天经营回款占比…），加一天就得重算整个窗口。300 户几百毫秒，不值得优化。
 *
 * 已消费的线索不动——那是工小策领走的凭据；只追加新的。
 */
import { generateFacts } from '../src/platform/lake/facts.js';
import { buildFeatures } from '../src/core/lake/features.js';
import { runScoring } from '../src/platform/lake/pipeline.js';
import { query } from './db/pg.js';
import { writeRows } from './db/write.js';
import { chat, extractJSON, isLLMReady } from '../src/core/llm.js';

/* 文本型事实交给模型，数值型的不动。
 * 舆情标题原来是几个模板轮着套——「X被曝涉诉」「X中标新项目」「X获政府补贴」，
 * 300 户翻来覆去就这几句，一眼假。但流水、还款、押品估值必须保持确定性：
 * 特征全是在它们上面做窗口聚合，随机化会让模型分值失去可比性。
 *
 * 没配模型就原样返回模板结果——日更不能因为没有 key 就跑不动。
 */
async function enrichNews(news, custById, log) {
  if (!news.length || !isLLMReady()) return news;

  /* 只改写负面舆情：它们是驱动风险信号的那部分，也是模板痕迹最刺眼的地方
     （「X被曝涉诉」翻来覆去）。正面的多数是「中标新项目」这类，改不改无所谓。
     一天两百多条里负面通常几十条，取分数最低的 15 条——一次调用够用，
     token 花费可控。 */
  const idx = news
    .map((n, k) => ({ n, k }))
    .filter((x) => Number(x.n.sentiment) < 0)
    .sort((a, b) => Number(a.n.sentiment) - Number(b.n.sentiment))
    .slice(0, 15);
  if (!idx.length) return news;

  const items = idx.map((x, i) => {
    const c = custById.get(x.n.customer_id) || {};
    return `${i}. ${c.name || x.n.customer_id}（${c.industry || '行业未知'}，评级 ${c.rating || '—'}）`
      + `｜情感分 ${x.n.sentiment}｜原标题：${x.n.title}`;
  }).join('\n');

  const user = [
    '下面每行是一条待改写的负面舆情。为每条写一个更像真实财经新闻的标题：',
    '· 贴合该公司所在行业的真实风险事件',
    '· 情感分越低写得越严重',
    '· 不超过 30 字，写具体事件，不要用「被曝」「疑似」这类含糊措辞',
    '',
    items,
    '',
    '输出 {"titles": ["...", ...]}，顺序与输入一致，条数相同。',
  ].join('\n');

  try {
    const r = await chat({
      system: '你在为银行风控演示环境生成合成舆情标题。只输出 JSON，不要解释。',
      user,
      json: true,
    });
    const titles = extractJSON(r.text).titles;
    if (!Array.isArray(titles)) return news;
    const out = news.slice();
    idx.forEach((x, i) => {
      const t = titles[i];
      if (typeof t === 'string' && t.trim()) out[x.k] = { ...x.n, title: t.trim().slice(0, 60) };
    });
    log.info?.(`[lake] 舆情改写 ${titles.filter(Boolean).length}/${idx.length} 条`
      + `（in ${r.usage.input} / out ${r.usage.output} tokens）`);
    return out;
  } catch (e) {
    log.warn?.(`[lake] 舆情改写失败，沿用模板：${e.message}`);
    return news;
  }
}

/** 湖里现有的客户与关系——增量作业不造新客户，只给存量客户添新事实 */
async function loadLake() {
  const [customers, relations] = await Promise.all([
    query('select * from lake_customers'),
    query('select a, b, type, label, mutual, amount from lake_relations'),
  ]);
  return { customers, relations };
}

/* 生成器算特征时要读全量历史，所以先把已有事实读回来，再把新一天拼上去。
   逐日流水 5 万行，一次全读没问题（几 MB）。 */
async function loadFacts() {
  const [txn, repayment, collateral, filings, news] = await Promise.all([
    query('select * from lake_txn_daily'),
    query('select * from lake_repayment'),
    query('select * from lake_collateral'),
    query('select * from lake_filings'),
    query('select * from lake_news'),
  ]);
  return { txn, repayment, collateral, filings, news };
}

const dayKey = (d) => new Date(d).toISOString().slice(0, 10);

/**
 * 跑一次日更。
 * @param now 视为「今天」的时间戳，测试时可注入
 * @returns 各表新增行数与新线索数
 */
export async function runDailyLake({ now = Date.now(), log = console } = {}) {
  const { customers, relations } = await loadLake();
  if (!customers.length) {
    log.warn?.('[lake] 湖里没有客户，日更跳过——先到工小数「造数与库表」生成一次');
    return { skipped: true };
  }

  /* ---- 1. 生成一个批次日的 raw ----
     落的是 T-1 而不是今天——数仓的日更批次本来就是 T+1 出数，
     早上 06:30 跑的是昨天那一天。generateFacts(days: 1) 产出的正是它。
     种子按批次日取，同一天重跑结果一致（作业可重入），换一天才有新数据。 */
  const batch = dayKey(now - 86400e3);
  const seed = Number(batch.replace(/-/g, ''));
  const fresh = generateFacts(customers, { days: 1, seed, now });

  // 逐日流水主键是 (customer_id, dt)，同批次重跑覆盖而不是堆两份
  const txn = fresh.txn.filter((t) => dayKey(t.dt) === batch);
  const news = fresh.news.filter((n) => dayKey(n.published_at) === batch)
    .map(({ customer_id, published_at, source, title, sentiment, relevance }) =>
      ({ customer_id, published_at, source, title, sentiment, relevance }));
  const filings = fresh.filings.filter((f) => dayKey(f.filing_date) === batch)
    .map(({ customer_id, filing_date, type, title, amount, severity }) =>
      ({ customer_id, filing_date, type, title, amount, severity }));

  const custById = new Map(customers.map((c) => [c.id, c]));
  const richNews = await enrichNews(news, custById, log);

  /* 行内：系统落库。逐日流水主键是 (customer_id, dt)，重跑直接覆盖 */
  if (txn.length) await writeRows('lake_txn_daily', txn, 'upsert');

  /* 外部：供应商推送。这两张表是自增主键、没有业务唯一键，insert 不幂等——
     cron 重试或服务重启重跑一次，当天的舆情与工商就翻一倍。
     所以先按批次日清掉再写：作业按批次可重入，重跑等于重新拉一次当天的推送。 */
  await query('delete from lake_news where published_at::date = $1::date', [batch]);
  await query('delete from lake_filings where filing_date::date = $1::date', [batch]);
  if (richNews.length) await writeRows('lake_news', richNews, 'insert');
  if (filings.length) await writeRows('lake_filings', filings, 'insert');

  /* ---- 2. 特征重算 + 模型打分 ---- */
  const facts = await loadFacts();
  const featureRows = buildFeatures(customers, facts, { now, labels: {} });
  await writeRows('lake_features', featureRows.map((f) => ({
    customer_id: f.customer_id, as_of: f.as_of,
    features: f.features, sources: f.sources, label_bad: f.label_bad,
  })), 'upsert');

  const { leads, modelRuns } = runScoring({ customers, featureRows, facts, relations, now });
  await writeRows('lake_models', modelRuns, 'upsert');

  /* ---- 3. 只追加新线索 ---- */
  // 已消费的是工小策领走的凭据，不能被覆盖；未消费的同 id 直接更新分值
  const existing = new Set((await query('select id from lake_signals where consumed = true'))
    .map((r) => r.id));
  const toWrite = leads.filter((l) => !existing.has(l.id));
  if (toWrite.length) await writeRows('lake_signals', toWrite, 'upsert');

  const out = {
    txn: txn.length, news: richNews.length, filings: filings.length,
    features: featureRows.length, models: modelRuns.length, signals: toWrite.length,
  };
  log.info?.(`[lake] 日更批次 ${batch}｜行内：流水 ${out.txn}`
    + `｜外部：舆情 ${out.news}${isLLMReady() ? '（模型改写）' : ''} · 工商 ${out.filings}`
    + `｜加工：特征 ${out.features} 户 · 线索 ${out.signals} 条`);
  return out;
}
