/* 模型登记表 —— 两个平台共用的一份声明
 *
 * 工小数按它跑打分，工小策按它解释「这条线索是哪个模型给的」。
 *
 * 权重与分箱是配置而不是代码——这是「模型可治理」的前提：
 * 改口径不用发版，改完重跑打分即可，且每个版本的指标可对比、可回滚，
 * 跟 Skill 治理是同一套思路，只是治理对象从提示词换成了权重。
 *
 * WOE 数组长度 = bins.length + 1（比第一个切点小的落 0 号箱）。
 * source 标出特征来自行内还是联邦——联邦特征只拿得到分箱，拿不到原值。
 */

export const SCORECARDS = {
  /* ---------- 贷后劣变评分卡（RK-07） ---------- */
  rk07_decay: {
    id: 'rk07_decay_scorecard',
    name: '贷后劣变评分卡',
    kind: 'scorecard',
    version: '1.2.0',
    scenes: ['RK-07'],
    label: 'label_bad',   // 风控卡看未来是否 M2+
    threshold: 62, // 分数越此线才出线索
    intercept: -2.4,
    items: [
      {
        key: 'overdue_days_max_90d',
        name: '近 90 天最长逾期天数',
        unit: '天',
        bins: [1, 30, 60, 90],
        woe: [-0.9, 0.1, 0.8, 1.6, 2.2],
        weight: 1.0,
      },
      {
        key: 'repay_src_operating_ratio_90d',
        name: '还款来源中经营回款占比',
        unit: '%',
        bins: [30, 50, 70, 85],
        woe: [1.5, 0.9, 0.2, -0.5, -1.0],
        weight: 0.9,
      },
      {
        key: 'repay_src_ratio_delta',
        name: '经营回款占比较上期变化',
        unit: 'pct',
        bins: [-30, -15, 0, 10],
        woe: [1.4, 0.7, 0.1, -0.3, -0.6],
        weight: 0.8,
      },
      {
        key: 'exposure_used_ratio',
        name: '用信占授信比例',
        unit: '%',
        bins: [60, 80, 92, 98],
        woe: [-0.6, -0.1, 0.4, 0.9, 1.3],
        weight: 0.6,
      },
      {
        key: 'filing_severity_sum_90d',
        name: '近 90 天司法 / 处罚严重度合计',
        bins: [1, 3, 6, 10],
        woe: [-0.5, 0.2, 0.7, 1.2, 1.8],
        weight: 0.7,
      },
      {
        key: 'peer_debt_level_bin',
        name: '他行共债水平（联邦）',
        unit: '档',
        bins: [2, 3, 4, 5],
        woe: [-0.7, -0.2, 0.4, 0.9, 1.4],
        weight: 0.75,
        source: 'federated',
      },
    ],
  },

  /* ---------- 对公商机评分卡（MK-06 / MK-01 / MK-02 / MK-09） ---------- */
  mk_opportunity: {
    id: 'mk_opportunity_scorecard',
    name: '对公商机评分卡',
    kind: 'scorecard',
    version: '1.0.3',
    // scenes[0] 决定线索挂到哪个场景：挂 MK-06，等向导把它建出来，线索立刻可跑
    scenes: ['MK-06', 'MK-01', 'MK-02', 'MK-09'],
    label: 'label_opp',   // 营销卡看未来是否转化——拿 label_bad 评它是范畴错误
    threshold: 58,
    intercept: -1.9,
    items: [
      {
        key: 'bal_mom_pct',
        name: '日均余额环比',
        unit: '%',
        bins: [0, 15, 40, 80],
        woe: [-1.1, -0.3, 0.5, 1.2, 1.9],
        weight: 1.0,
      },
      {
        key: 'net_flow_30d',
        name: '近 30 天净流入',
        unit: '万',
        bins: [0, 200, 800, 2000],
        woe: [-0.9, -0.2, 0.4, 1.0, 1.5],
        weight: 0.8,
      },
      {
        key: 'exposure_used_ratio',
        name: '用信占授信比例（越低越有空间）',
        unit: '%',
        bins: [30, 55, 75, 90],
        woe: [1.1, 0.6, 0.1, -0.4, -0.9],
        weight: 0.5,
      },
      {
        key: 'settle_stability_90d',
        name: '结算稳定度',
        bins: [0.3, 0.5, 0.7, 0.85],
        woe: [-0.8, -0.2, 0.3, 0.8, 1.2],
        weight: 0.6,
      },
      {
        key: 'tax_invoice_yoy_bin',
        name: '税务开票同比（联邦）',
        unit: '档',
        bins: [2, 3, 4, 5],
        woe: [-0.9, -0.3, 0.3, 0.9, 1.4],
        weight: 0.7,
        source: 'federated',
      },
    ],
  },
};

/* ---------- 异常检测：资金异动 ---------- */
export const ANOMALY_MODELS = {
  balance_step_up: {
    id: 'balance_step_up_detector',
    name: '日均沉淀上台阶检测',
    kind: 'anomaly',
    version: '1.1.0',
    scenes: ['MK-06'],
    field: 'balance_eod',
    direction: 'up',
    opts: { baselineDays: 90, recentDays: 30, z: 2.0, minPersistDays: 8 },
    // 排除放款到账造成的"假上台阶"——这一条正是单表看不出来、要多源对比的地方
    excludeBy: 'is_loan_in',
  },
  outflow_burst: {
    id: 'outflow_burst_detector',
    name: '大额资金流出检测',
    kind: 'anomaly',
    version: '1.0.0',
    scenes: ['MK-10'],
    field: 'outflow',
    direction: 'up',
    opts: { baselineDays: 90, recentDays: 14, z: 2.5, minPersistDays: 3 },
  },
};

/* ---------- 图传导：担保圈 ---------- */
export const GRAPH_MODELS = {
  guarantee_contagion: {
    id: 'guarantee_contagion',
    name: '担保圈风险传导',
    kind: 'graph',
    version: '2.0.0',
    scenes: ['RK-02'],
    edgeTypes: ['guarantee'],
    opts: { alpha: 0.35, iters: 50 },
    threshold: 0.25, // 传导后风险越此线才出线索
  },
};

export const ALL_MODELS = [
  ...Object.values(SCORECARDS),
  ...Object.values(ANOMALY_MODELS),
  ...Object.values(GRAPH_MODELS),
];

/* 一个模型的产出挂到 scenes[0]——pipeline.js 生成线索时就是这么取的。
   scenes 里的其余项是「这张卡还适用于哪些场景」的说明，拿不到线索。
   调度据此决定给哪些场景注册 cron：没有任何模型产线索的场景，
   注册了也只会每次领空、每次失败。 */
export const LEAD_SCENES = [...new Set(ALL_MODELS.map((m) => m.scenes[0]).filter(Boolean))];

export const MODEL_KIND_LABEL = {
  scorecard: '分箱评分卡',
  anomaly: '时序异常检测',
  graph: '图风险传导',
};

/** 这个场景有没有线索来源。两条路：模型产出，或场景自己配了事件规则。
    调度、队列、界面都要问这个问题，抽在一处——各处各写一份的话，
    加了事件规则之后总有地方漏改，表现为「配了规则但队列还是取不到」。 */
export const hasLeadSource = (scene) => !!scene
  && (LEAD_SCENES.includes(scene.code) || !!scene.leadRule);

/** 这个场景的来源说明，给界面用 */
export const leadSourcesOf = (scene) => {
  if (!scene) return [];
  const models = ALL_MODELS.filter((m) => m.scenes[0] === scene.code)
    .map((m) => ({ kind: 'model', label: `${m.name} v${m.version}`, sub: MODEL_KIND_LABEL[m.kind] || m.kind }));
  if (scene.leadRule) {
    models.push({ kind: 'rule', label: '事件规则', sub: `${scene.leadRule.table} · 入湖即判` });
  }
  return models;
};


