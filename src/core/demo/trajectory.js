/* 演示用 · 智能体真实调用轨迹回放
 *
 * 由 demo/capture-agent.mjs 用真实模型跑一次 RK-01 捕获而来，
 * mock 端口重放这份轨迹：轮次、工具调用、取数理由、参数与返回全部
 * 来自这次真实调用，断网录制也放得出真实的决策过程。
 * 想换一条更精彩的轨迹：node demo/capture-agent.mjs 重抓一次。
 */
export const TRAJECTORY = {
  "RK-01": {
  "meta": {
    "model": "deepseek/deepseek-v4-flash",
    "skillVer": "2.1.0",
    "capturedAt": "2026-08-27T09:53:42.314Z",
    "rounds": 3,
    "tools": 8,
    "tokIn": 10453,
    "tokOut": 2381
  },
  "signal": {
    "title": "润泽磐有限公司 · 授信客户负面舆情",
    "level": "橙",
    "customer": "C0186",
    "customerName": "润泽磐有限公司"
  },
  "rounds": [
    {
      "n": 1,
      "tools": [
        {
          "tool": "customer_profile",
          "from": "CIF 主数据",
          "why": "获取润泽磐有限公司的基本信息：名称、类型、行业、内部评级、归属机构与客户经理、注册年份、标签，判断客户基本面",
          "args": null,
          "ret": "润泽磐有限公司｜建筑业｜评级 BBB+｜城东支行"
        },
        {
          "tool": "credit_exposure",
          "from": "信贷系统",
          "why": "获取润泽磐有限公司的授信总额、已用信、对外担保、AUM及用信占比，判断我行敞口风险",
          "args": null,
          "ret": "授信 16,600 万／已用 10,000 万（60.2%）｜对外担保 0 万"
        },
        {
          "tool": "news_search",
          "from": "第三方舆情服务商",
          "why": "检索润泽磐有限公司近90天负面舆情，确认项目停工事件是否有更多细节和印证",
          "args": "{\"negative_only\":true,\"window_days\":90,\"limit\":20}",
          "ret": "近 90 天 1 条舆情（仅负面）；最负面：润泽磐有限公司被曝项目停工（-0.71）"
        },
        {
          "tool": "repayment",
          "from": "信贷系统",
          "why": "查看润泽磐有限公司近90天还款记录，确认是否有逾期或还款来源变化",
          "args": "{\"window_days\":90,\"limit\":24}",
          "ret": "近 90 天 2 期还款，逾期 0 期、最长 0 天；经营回款占比 100%"
        },
        {
          "tool": "collateral",
          "from": "押品系统",
          "why": "查看润泽磐有限公司押品估值趋势及权属状态，确认抵押物是否足值、有无查封",
          "args": "{\"window_days\":365,\"limit\":20}",
          "ret": "近 365 天 4 条估值，最新抵押率 65.0%，评估价较窗口首次 -2.5%"
        }
      ]
    },
    {
      "n": 2,
      "tools": [
        {
          "tool": "collateral",
          "from": "押品系统",
          "why": "需要查看押品的权属状态（正常/查封）字段，上次输出未显示status",
          "args": "{\"limit\":10,\"window_days\":365}",
          "ret": "近 365 天 4 条估值，最新抵押率 65.0%，评估价较窗口首次 -2.5%"
        },
        {
          "tool": "graph_query",
          "from": "图库 · Neo4j",
          "why": "查询润泽磐有限公司的担保/股权关联关系，排查是否有关联方风险传导",
          "args": null,
          "ret": "3 个关联主体"
        }
      ]
    },
    {
      "n": 3,
      "tools": [
        {
          "tool": "graph_query",
          "from": "图库 · Neo4j",
          "why": "获取3个关联主体的具体名称、关系类型及路径，判断是否存在风险传导",
          "args": null,
          "ret": "3 个关联主体"
        }
      ]
    }
  ],
  "final": {
    "conclusion": "润泽磐有限公司被曝项目停工（情感分-0.71，相关度0.76），属强负面信号；当前还款正常、押品充足，风险尚未传导至信用层面，但敞口1.66亿较大，需立即核实停工原因并密切跟踪后续还款表现，建议上调为橙色预警。",
    "riskLevel": "橙",
    "confidence": 0.85,
    "points": [
      {
        "text": "项目停工负面舆情强度高：情感分-0.71（低于-0.6阈值），相关度0.76（高于0.6阈值），近90天唯一负面舆情，对建筑业客户经营现金流构成实质性威胁",
        "evidence": {
          "field": "news_search.sentiment",
          "value": "-0.71（情感分），0.76（相关度）"
        }
      },
      {
        "text": "当前还款表现正常：近90天2期还款均按时，逾期0天，还款来源100%为经营回款，尚未出现信用劣变信号",
        "evidence": {
          "field": "repayment.overdue_days",
          "value": "0天逾期，经营回款占比100%"
        }
      },
      {
        "text": "押品相对充足：最新抵押率65.0%，评估价较年初仅微降2.5%，权属状态正常，押品对敞口覆盖较好",
        "evidence": {
          "field": "collateral.ltv",
          "value": "65.0%（抵押率），评估价变化-2.5%"
        }
      },
      {
        "text": "我行授信敞口较大：授信总额16,600万元，已用信10,000万元（用信占比60.2%），一旦停工导致资金链断裂，风险敞口可观",
        "evidence": {
          "field": "credit_exposure.total_credit",
          "value": "授信16,600万／已用10,000万（60.2%）"
        }
      }
    ],
    "advice": {
      "actions": [
        {
          "title": "立即联系企业核实停工原因、复工时间表及资金安排，评估对在建项目回款的影响",
          "owner": "客户经理",
          "priority": "紧急"
        },
        {
          "title": "密切监控后续还款来源变化，若经营回款占比下降或出现逾期，立即升级预警并启动贷后现场检查",
          "owner": "风控专员",
          "priority": "高"
        },
        {
          "title": "评估是否需要压缩授信额度、追加抵押物或要求股东提供流动性支持",
          "owner": "信贷审查",
          "priority": "中"
        }
      ],
      "products": [],
      "script": null
    }
  }
  },
};
