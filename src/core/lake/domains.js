/* 数据来源域 —— 两个平台共用的声明
 *
 * 银行数据湖里的表不是一个来源。按行业实践分两类，处理链路完全不同：
 *
 *   行内自有   核心/信贷/押品等行内系统直接落库。权威、实时、主键就是行内客户号。
 *   外部引入   向数据服务商采购或与外部机构对接（司法、工商、涉税、舆情…）。
 *              农行的公开实践是「首次大批量引入司法、海关、网络舆情三大类外部
 *              数据到信贷管理系统群」——外购数据同样进湖，只是域不同。
 *
 * 区分它们不是分类癖，有三个实际后果：
 *   1. 主体匹配   外部数据带的是公司名与统一社会信用代码，不是行内客户号，
 *                 入湖前要跟 CIF 对齐；对不上的那部分谁也用不了
 *   2. 时效与权威 行内数据 T+0/T+1 且权威；外部数据看供应商推送频率，且可能有误
 *   3. 成本与合规 外部数据按调用量计费，且用途受采购合同与授权范围约束
 *
 * 造数时也照这个分：行内数据由确定性生成器产出（特征要在它们上面做窗口聚合，
 * 必须可复现）；外部数据是文本型事实，可以交给模型写得像真的。
 */

export const DOMAIN = {
  INTERNAL: 'internal',
  EXTERNAL: 'external',
  DERIVED: 'derived',
};

export const DOMAIN_LABEL = {
  internal: '行内自有',
  external: '外部引入',
  derived: '加工产出',
};

export const TABLE_DOMAIN = {
  /* ---------- 行内自有：核心 / 信贷 / 押品系统 ---------- */
  lake_customers: { domain: DOMAIN.INTERNAL, from: 'CIF 客户主数据', note: '含归属机构与客户经理' },
  lake_txn_daily: { domain: DOMAIN.INTERNAL, from: '核心系统 · 账务' },
  lake_repayment: { domain: DOMAIN.INTERNAL, from: '信贷系统 · 还款计划与实还' },
  lake_collateral: { domain: DOMAIN.INTERNAL, from: '押品系统 · 估值记录' },
  lake_relations: { domain: DOMAIN.INTERNAL, from: '信贷系统 · 担保关系', note: '股权与供应链部分依赖外部工商数据补全' },

  /* ---------- 外部引入：采购或对接 ---------- */
  lake_filings: { domain: DOMAIN.EXTERNAL, from: '工商 / 司法 / 行政处罚', note: '需与 CIF 做主体匹配' },
  lake_news: { domain: DOMAIN.EXTERNAL, from: '第三方舆情服务商', note: '按调用量计费，用途受采购合同约束' },

  /* ---------- 加工产出：本平台算出来的 ---------- */
  lake_features: { domain: DOMAIN.DERIVED, from: '特征工程作业' },
  lake_models: { domain: DOMAIN.DERIVED, from: '模型登记' },
  lake_signals: { domain: DOMAIN.DERIVED, from: '模型打分产出' },
};

export const domainOf = (table) => TABLE_DOMAIN[table]?.domain || null;
export const isExternal = (table) => domainOf(table) === DOMAIN.EXTERNAL;
