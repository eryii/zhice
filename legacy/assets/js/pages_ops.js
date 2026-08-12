/* 智策 · 页面：场景中心 / 调度中心 / 运行台账 / Trace / 审计 / 演示控制台 */
(function (ZC) {
  'use strict';
  const esc = ZC.esc, ui = ZC.ui;

  /* ================= 场景中心 ================= */
  ZC.route('/scenes', function (main) {
    const scenes = ZC.store.state.scenes;
    const groups = [
      ['mk', '🟢 营销引擎 · 客户经营线', ['获客', '激活', '提升', '留存', '挽回']],
      ['rk', '🔴 风控引擎 · 风险管理线', ['贷前', '贷中', '贷后', '合规', '通道']],
    ];
    const implCount = scenes.filter(s => s.impl).length;
    main.innerHTML = `
      <div class="page-head"><h2>🗂️ 场景中心</h2>
        <span class="sub">已实现 ${implCount} / 可扩展 ${scenes.length - implCount} · 按客户旅程与信贷周期组织</span>
        <div class="spacer"></div><button class="btn primary" id="sc-wizard">＋ 新增场景（4 步向导）</button></div>
      ${groups.map(([eng, title, stages]) => `
        <div class="card"><h3>${title}</h3>
          ${stages.map(stg => {
            const items = scenes.filter(s => s.engine === eng && s.stage === stg);
            if (!items.length) return '';
            return `<div style="margin-bottom:10px"><div style="font-size:12px;color:var(--ink-3);margin-bottom:4px">${stg}</div>
              ${ui.table(['编码', '场景', '触发信号', '输出动作', '状态'], items.map(s => ({
                cells: [`<b>${s.code}</b>`, esc(s.name), esc(s.signal), esc(s.action),
                  s.impl ? ui.badge('✓ 已实现', 'green') + (s.silent ? ' ' + ui.badge('通道型', 'gray') : '') : ui.badge('可扩展', 'gray')],
              })))}</div>`;
          }).join('')}
        </div>`).join('')}`;
    ZC.qs('#sc-wizard', main).addEventListener('click', () => openWizard());
  });

  /* ---- 新增场景向导（现场 3 分钟演示零代码扩展） ---- */
  async function openWizard() {
    const mk06 = ZC.store.scene('MK-06');
    const preset = mk06 && !mk06.impl;
    let step = 1;
    const data = {
      code: preset ? 'MK-06' : 'MK-12', name: preset ? '结算资金沉淀挖潜' : '自定义场景',
      signal: preset ? '对公账户日均沉淀上台阶' : '', action: preset ? '现金管理 / 对公理财' : '',
      squad: ['filter', 'collect', 'analyze', 'advise', 'review', 'dispatch'], sla: 72, channel: 'todo',
    };
    const render = () => {
      const dots = [1, 2, 3, 4].map(i => `<div class="d ${i <= step ? 'on' : ''}">${i}</div>`).join('<div class="l"></div>');
      let body = '';
      if (step === 1) body = `<p><b>① 基本信息</b>（预填了演示脚本中的 MK-06，可直接下一步）</p>
        <dl class="kv"><dt>编码</dt><dd><input id="w-code" value="${esc(data.code)}"></dd>
        <dt>名称</dt><dd><input id="w-name" value="${esc(data.name)}" style="width:90%"></dd>
        <dt>触发信号</dt><dd><input id="w-signal" value="${esc(data.signal)}" style="width:90%"></dd>
        <dt>输出动作</dt><dd><input id="w-action" value="${esc(data.action)}" style="width:90%"></dd></dl>`;
      if (step === 2) body = `<p><b>② 声明智能体小组</b>（审查员/筛选员/分发员为必选）</p>
        <div class="chip-row">${ZC.SEED.AGENTS.map(a => {
          const locked = ['filter', 'review', 'dispatch'].includes(a.id);
          const on = data.squad.includes(a.id);
          return `<span class="chip ${on ? 'on' : ''}" data-w-ag="${a.id}" ${locked ? 'style="opacity:.7;pointer-events:none"' : ''}>${a.icon} ${a.name}${locked ? ' 🔒' : ''}</span>`;
        }).join('')}</div>
        <pre class="code" style="margin-top:10px">squad: [${data.squad.map(x => `'${x}'`).join(', ')}]</pre>`;
      if (step === 3) body = `<p><b>③ 收件人 · 渠道 · SLA</b></p>
        <dl class="kv"><dt>收件规则</dt><dd>客户归属客户经理（图谱解析）</dd>
        <dt>触达渠道</dt><dd><select id="w-ch"><option value="todo" selected>待办 + 工单</option><option value="mail">邮件</option><option value="imsg">信息号</option></select></dd>
        <dt>SLA 时限</dt><dd><input id="w-sla" type="number" value="${data.sla}" style="width:80px"> 小时</dd></dl>`;
      if (step === 4) body = `<p><b>④ 确认创建</b>——以下即本场景的全部声明，无一行新代码：</p>
        <pre class="code">${esc(JSON.stringify({ code: data.code, name: data.name, engine: 'mk', signal: data.signal, action: data.action, squad: data.squad, sla: data.sla, channel: data.channel, skill: data.code.toLowerCase().replace('-', '') + '@1.0.0' }, null, 2))}</pre>`;
      return `<div class="step-dots">${dots}</div>${body}`;
    };
    const root = document.getElementById('modal-root');
    const mask = ZC.h(`<div class="modal-mask"><div class="modal"><h3>新增场景向导</h3><div class="modal-body">${render()}</div>
      <div class="modal-foot"><button class="btn" id="w-prev">上一步</button><button class="btn primary" id="w-next">下一步</button></div></div></div>`);
    root.appendChild(mask);
    const refresh = () => {
      ZC.qs('.modal-body', mask).innerHTML = render();
      ZC.qs('#w-prev', mask).style.visibility = step === 1 ? 'hidden' : 'visible';
      ZC.qs('#w-next', mask).textContent = step === 4 ? '✓ 创建并生效' : '下一步';
      ZC.qsa('[data-w-ag]', mask).forEach(ch => ch.addEventListener('click', () => {
        const id = ch.dataset.wAg;
        data.squad = data.squad.includes(id) ? data.squad.filter(x => x !== id) : ZC.SEED.AGENTS.map(a => a.id).filter(a => data.squad.concat(id).includes(a));
        refresh();
      }));
    };
    refresh();
    ZC.qs('#w-prev', mask).addEventListener('click', () => { if (step > 1) { step--; refresh(); } });
    ZC.qs('#w-next', mask).addEventListener('click', () => {
      if (step === 1) {
        data.code = ZC.qs('#w-code', mask).value.trim() || data.code;
        data.name = ZC.qs('#w-name', mask).value.trim() || data.name;
        data.signal = ZC.qs('#w-signal', mask).value.trim() || data.signal;
        data.action = ZC.qs('#w-action', mask).value.trim() || data.action;
      }
      if (step === 3) { data.channel = ZC.qs('#w-ch', mask).value; data.sla = +ZC.qs('#w-sla', mask).value || 72; }
      if (step < 4) { step++; refresh(); return; }
      // 创建
      let scene = ZC.store.scene(data.code);
      if (!scene) { scene = { code: data.code, engine: 'mk', stage: '提升' }; ZC.store.state.scenes.push(scene); }
      Object.assign(scene, { name: data.name, signal: data.signal, action: data.action, impl: true, squad: data.squad, sla: data.sla, cron: '0 10 * * 1-5', channel: data.channel === 'todo' ? undefined : data.channel, silent: data.channel !== 'todo' });
      scene.wizardScript = { customer: 'C020', level: '绿', title: '中核装备对公账户日均沉淀升至 8,000 万（环比 +65%）', detail: '近 30 日日均沉淀 8,000 万，上一台阶 4,850 万；来源为工程回款集中入账，预计留存 3 个月以上。' };
      if (!ZC.store.skillByScene(data.code)) {
        ZC.store.state.skills.push({
          id: data.code.toLowerCase().replace('-', ''), scene: data.code, active: '1.0.0',
          versions: [{ version: '1.0.0', status: 'active', owner: ZC.store.role().name, updated: new Date(ZC.clock.now()).toISOString().slice(0, 10), prompt: `你是${data.name}场景顾问。根据信号「${data.signal}」判断客户需求，匹配「${data.action}」类产品，生成跟进建议与话术。禁止承诺收益。`, note: '向导创建', score: {} }],
          evals: [],
        });
      }
      ZC.store.audit(ZC.store.role().name, '新增场景', data.code + ' ' + data.name + '（向导创建，零代码）');
      ZC.store.save();
      mask.remove();
      ui.modal('🎉 场景已创建并生效', `<p><b>${data.code} ${esc(data.name)}</b> 已注册：Skill v1.0.0 生效、调度已挂载（工作日 10:00）。</p><p>现在就触发一次？</p>`,
        [{ text: '▶ 立即执行一次', value: 'run', primary: true }, { text: '稍后', value: null }]).then(async v => {
          if (v === 'run') {
            ui.toast('正在执行 ' + data.code + ' …');
            const res = await ZC.engine.run(data.code, { source: 'manual' });
            ui.modal('执行完成', `<p>生成工单 ${res.run.counts.orders} 条、触达 ${res.run.counts.delivered} 人次。</p>`,
              [{ text: '查看工单', value: 'o', primary: true }, { text: '查看 Trace', value: 't' }]).then(x => {
                if (x === 'o' && res.order) ZC.nav('/order/' + res.order.id);
                if (x === 't') ZC.nav('/trace/' + res.run.id);
              });
            ZC.renderSidebar();
          }
          ZC.renderRoute();
        });
    });
  }

  /* ================= 调度中心 ================= */
  function nextRuns(cron, n) {
    // 极简 cron 预览：支持 "m h * * dow" 与 "0 */k * * *"
    if (!cron) return [];
    const parts = cron.split(' ');
    const out = []; let t = new Date(ZC.clock.now());
    const stepHours = /^\*\/(\d+)$/.exec(parts[1]);
    for (let i = 0; i < 96 && out.length < n; i++) {
      t = new Date(t.getTime() + 3600e3);
      const h = t.getHours(), dow = t.getDay();
      if (stepHours) { if (h % (+stepHours[1]) === 0) out.push(new Date(t).setMinutes(0, 0, 0)); continue; }
      const wantH = +parts[1];
      const dowOk = parts[4] === '*' || (parts[4] === '1-5' ? dow >= 1 && dow <= 5 : true);
      if (h === wantH && dowOk) out.push(new Date(t).setMinutes(+parts[0] || 0, 0, 0));
    }
    return out;
  }
  ZC.route('/scheduler', function (main) {
    const scenes = ZC.store.state.scenes.filter(s => s.impl);
    main.innerHTML = `
      <div class="page-head"><h2>⏰ 调度中心</h2><span class="sub">每场景一条 cron · 虚拟时钟当前 ${ZC.fmtClock(ZC.clock.now())}（${ZC.clock.speed()}×）</span></div>
      <div class="card">
        <h3>虚拟时钟 <span class="hint">所有 SLA 倒计时、超时升级都走这个时钟——这是「时钟可注入」的演示</span></h3>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${[1, 60, 3600].map(x => `<button class="btn sm ${ZC.clock.speed() === x ? 'primary' : ''}" data-spd="${x}">${x === 1 ? '实时 1×' : '加速 ' + x + '×'}</button>`).join('')}
          <button class="btn sm" data-jump="4">⏭ 拨快 4 小时</button>
          <button class="btn sm" data-jump="24">⏭ 拨快 1 天</button>
          <button class="btn sm danger" id="clk-reset">复位时钟</button>
        </div>
        <p style="color:var(--ink-3);font-size:12px;margin-top:8px">拨快 4 小时后回到风控工作台：海川置地等工单会因 SLA 超时被自动升级。</p>
      </div>
      <div class="card">
        <h3>场景调度</h3>
        ${ui.table(['场景', 'cron', '下 3 次执行', '操作'], scenes.map(s => ({
          cells: [`<b>${s.code}</b> ${esc(s.name)}`,
            `<code>${esc(s.cron || '—')}</code>`,
            nextRuns(s.cron, 3).map(t => ZC.fmtTime(t)).join('<br>') || '—',
            `<button class="btn sm primary" data-runsc="${s.code}">立即执行</button>`],
        })))}
      </div>`;
    ZC.qsa('[data-spd]', main).forEach(b => b.addEventListener('click', () => { ZC.clock.setSpeed(+b.dataset.spd); ui.toast('时钟已设为 ' + b.dataset.spd + '×'); ZC.renderRoute(); }));
    ZC.qsa('[data-jump]', main).forEach(b => b.addEventListener('click', () => { ZC.clock.jump(+b.dataset.jump * 3600e3); ui.toast('已拨快 ' + b.dataset.jump + ' 小时，SLA 状态即将重算'); ZC.checkEscalation(); ZC.renderRoute(); }));
    ZC.qs('#clk-reset', main).addEventListener('click', () => { ZC.clock.reset(); ZC.renderRoute(); });
    ZC.qsa('[data-runsc]', main).forEach(b => b.addEventListener('click', async () => {
      b.disabled = true; b.textContent = '执行中…';
      const res = await ZC.engine.run(b.dataset.runsc, { source: 'scheduler', fast: true, autoConfirm: true });
      ui.toast(`${b.dataset.runsc} 执行完成：工单 ${res.run.counts.orders} / 触达 ${res.run.counts.delivered}`, 'ok');
      ZC.renderSidebar(); ZC.renderRoute();
    }));
  });

  /* ================= 运行台账 ================= */
  ZC.route('/runs', function (main) {
    const runs = ZC.store.state.runs.slice(0, 60);
    main.innerHTML = `
      <div class="page-head"><h2>📜 推送运行台账</h2><span class="sub">一次推送一行 · 点行进入 Trace</span></div>
      <div class="card">${ui.table(['时间', '场景', '来源', '状态', '耗时', '信号/工单/触达', 'Skill 版本', '合规命中'],
        runs.map(r => ({
          href: '/trace/' + r.id,
          cells: [ZC.fmtTime(r.time), `<b>${r.scene}</b>`, esc(r.source),
            r.status === 'degraded' ? ui.badge('⚠ 降级', 'orange') : r.status === 'running' ? ui.badge('运行中', 'yellow') : ui.badge('成功', 'green'),
            ZC.fmtDur(r.durMs), `${r.counts.signals} / ${r.counts.orders} / ${r.counts.delivered}`,
            'v' + esc(r.skillVersion), r.guardrails ? `<b style="color:var(--serious)">${r.guardrails}</b>` : '0'],
        })))}</div>`;
  });

  /* ================= 端到端 Trace ================= */
  const KIND_COLOR = { squad: 'var(--line-2)', agent: 'var(--s1)', tool: 'var(--s3)', model: 'var(--s5)', delivery: 'var(--s4)', guardrail: 'var(--s2)', graph: 'var(--s3)' };
  ZC.route('/trace/:id', function (main, params) {
    const r = ZC.store.run(params.id);
    if (!r) { main.innerHTML = '<div class="card"><div class="empty">Run 不存在</div></div>'; return; }
    const tab = ZC._traceTab || 'all';
    const spans = r.spans || [];
    const total = Math.max(...spans.map(s => s.end || s.start + 50), 100);
    const tabs = [['all', '全部节点'], ['agent', '智能体'], ['model', '模型调用'], ['tool', '工具调用'], ['guardrail', '合规检查'], ['out', '产出与回执']];
    const orders = ZC.store.state.orders.filter(o => o.runId === r.id);
    const hits = ZC.store.state.guardrailHits.filter(h => Math.abs(h.time - r.time) < 60e3 && h.scene === r.scene);

    let body = '';
    if (!spans.length) {
      body = '<div class="empty">历史台账数据未保留 span 明细。触发一次新推送即可看到完整 Trace。</div>';
    } else if (tab === 'guardrail') {
      body = hits.length ? ui.table(['规则', '详情', '处理'], hits.map(h => ({ cells: [ui.badge(h.rule, 'orange'), esc(h.detail), esc(h.action)] })))
        : '<div class="empty">本次推送无合规检查命中</div>';
    } else if (tab === 'out') {
      body = `${orders.length ? ui.table(['工单', '客户', '状态'], orders.map(o => ({ href: '/order/' + o.id, cells: [o.id, esc((ZC.store.customer(o.customerId) || {}).name || '—'), ui.statusBadge(o.status)] }))) : '<div class="empty">本次推送未生成工单（通道型场景）</div>'}
        <p style="font-size:12.5px;color:var(--ink-3);margin-top:8px">触达 ${r.counts.delivered} 人次 · 回执见 <a href="#/inbox">收件箱</a></p>`;
    } else {
      const list = spans.filter(s => tab === 'all' || s.kind === tab);
      body = list.map(s => {
        const left = (s.start / total * 100).toFixed(1), width = (Math.max((s.end || s.start + 30) - s.start, 20) / total * 100).toFixed(1);
        const attrs = Object.entries(s.attrs || {}).map(([k, v]) => `${k}=${v}`).join(' · ');
        const evs = (s.events || []).map(e => `<div style="font-size:11px;color:var(--serious)">⚡ ${esc(e.name)}：${esc(String(e.payload || ''))}</div>`).join('');
        return `<div class="gantt-row"><div class="gantt-label" data-tip="${esc(s.name)}">${s.parentSpanId ? '└ ' : ''}${esc(s.name)}</div>
          <div class="gantt-track"><div class="gantt-bar" style="left:${left}%;width:${width}%;background:${KIND_COLOR[s.kind] || 'var(--s1)'}"
            data-tip="${esc(s.name)} · ${(s.end || 0) - s.start}ms · ${esc(attrs)}"></div></div>
          <div class="gantt-ms">${(s.end || 0) - s.start}ms ${s.status !== 'ok' ? '⚠' : ''}</div></div>
          ${attrs && tab !== 'all' ? `<div style="margin:-2px 0 8px 178px;font-size:11.5px;color:var(--ink-3)">${esc(attrs)}</div>${evs ? `<div style="margin:0 0 8px 178px">${evs}</div>` : ''}` : ''}`;
      }).join('');
    }
    main.innerHTML = `
      <div class="page-head"><h2>🔬 Trace · ${esc(r.id)}</h2>
        ${ui.engineBadge(r.engine)} <span class="badge gray">${r.scene}</span>
        <span class="badge blue">Skill v${esc(r.skillVersion)}</span>
        ${r.degraded ? ui.badge('⚠ 含降级', 'orange') : ''}
        <div class="spacer"></div><a class="btn sm" href="#/runs">← 运行台账</a></div>
      <div class="card">
        <dl class="kv"><dt>时间</dt><dd>${ZC.fmtTime(r.time)}</dd><dt>来源</dt><dd>${esc(r.source)} ${r.scenario ? '· 剧本 ' + esc(r.scenario) : ''}</dd>
        <dt>耗时</dt><dd>${ZC.fmtDur(r.durMs)}</dd><dt>产出</dt><dd>信号 ${r.counts.signals} · 工单 ${r.counts.orders} · 触达 ${r.counts.delivered} · 合规命中 ${r.guardrails}</dd></dl>
      </div>
      <div class="card">
        <div class="tabs">${tabs.map(([k, l]) => `<button class="tab ${tab === k ? 'active' : ''}" data-t="${k}">${l}</button>`).join('')}</div>
        ${body}
        <div class="graph-legend" style="margin-top:10px">${Object.entries({ agent: '智能体', tool: '工具', model: '模型', delivery: '触达', graph: '图谱' }).map(([k, n]) => `<span><span class="sw" style="background:${KIND_COLOR[k]}"></span>${n}</span>`).join('')}</div>
      </div>`;
    ZC.qsa('[data-t]', main).forEach(t => t.addEventListener('click', () => { ZC._traceTab = t.dataset.t; ZC.renderRoute(); }));
  });

  /* ================= 审计流水 ================= */
  ZC.route('/audit', function (main) {
    main.innerHTML = `
      <div class="page-head"><h2>🔏 审计流水</h2><span class="sub">全量操作留痕：人工动作 / Skill 变更 / 联动 / 越权尝试</span></div>
      <div class="card">${ui.table(['时间', '操作人', '动作', '明细'], ZC.store.state.audit.slice(0, 80).map(a => ({
        cells: [ZC.fmtTime(a.time), esc(a.who), ui.badge(a.action, a.action.includes('回滚') || a.action.includes('联动') ? 'orange' : 'gray'), esc(a.detail)],
      })))}</div>`;
  });

  /* ================= 演示控制台 ================= */
  ZC.route('/console', function (main) {
    const beats = [
      { key: 'rk01-high', label: '🔴 RK-01 舆情 · 高风险（宏远建设）', scene: 'RK-01', scenario: 'highrisk', note: '走完整 6 智能体；红色风险将自动冻结该客户在途营销工单（双擎联动）' },
      { key: 'rk01-guard', label: '⚖️ RK-01 · 触发合规检查（禁用话术+脱敏）', scene: 'RK-01', scenario: 'guardrail', note: '初稿含「必然违约」与明文手机号/证件号，看审查员打回重写与脱敏' },
      { key: 'rk01-timeout', label: '🕳️ RK-01 · AI 超时降级', scene: 'RK-01', scenario: 'timeout', note: '模型端口责任链降级为规则模板，degraded 标记进 Trace' },
      { key: 'rk02', label: '🟠 RK-02 担保圈传导排查', scene: 'RK-02', scenario: 'normal', note: '也可去宏远建设的客户 360 图谱上点「查一圈」' },
      { key: 'rk07', label: '🔴 RK-07 逾期劣变（天顺纺织）', scene: 'RK-07', scenario: 'normal' },
      { key: 'rk09', label: '✉️ RK-09 到期提醒（跳过 AI，直发邮件）', scene: 'RK-09', scenario: 'normal', note: 'squad=[筛选员,分发员]，编排画布上分析员/建议员不点亮' },
      { key: 'rk11', label: '📢 RK-11 行业资讯直达（不生成工单）', scene: 'RK-11', scenario: 'normal' },
      { key: 'mk01', label: '🟢 MK-01 新注册企业拓展（批量 2 户）', scene: 'MK-01', scenario: 'normal' },
      { key: 'mk07', label: '🟢 MK-07 集团融资商机（含人工确认点+风险预检）', scene: 'MK-07', scenario: 'normal', note: '建议员后暂停等人确认；分析含 RK-03 集团授信预检结论' },
    ];
    main.innerHTML = `
      <div class="page-head"><h2>🎬 演示控制台</h2><span class="sub">剧本化造数 · 时间旅行 · 一键回放 · 一键重置</span></div>
      <div class="card"><h3>剧本触发 <span class="hint">每个按钮 = 造数 + 触发一次完整推送</span></h3>
        ${beats.map(b => `<div style="display:flex;gap:10px;align-items:flex-start;padding:8px 0;border-bottom:1px dashed var(--line)">
          <button class="btn" data-beat="${b.key}" style="flex:0 0 auto">${b.label}</button>
          <span style="font-size:12px;color:var(--ink-3);padding-top:6px">${esc(b.note || '')}</span></div>`).join('')}
        <div id="beat-result" style="margin-top:10px"></div>
      </div>
      <div class="grid cols-2" style="margin-top:14px">
        <div class="card"><h3>一键回放（演示主线速通）</h3>
          <p style="font-size:12.5px;color:var(--ink-3)">依次执行：高风险舆情 → 担保圈排查 → 到期提醒 → 新企业拓展，全程约 15 秒。</p>
          <button class="btn primary" id="btn-replay">▶ 开始回放</button>
          <div id="replay-log" class="event-stream" style="margin-top:10px"></div></div>
        <div class="card"><h3>时间与重置</h3>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px">
            <button class="btn sm" id="c-jump4">⏭ 拨快 4 小时（看 SLA 升级）</button>
            <button class="btn sm" id="c-speed">⏩ 时钟 3600×</button>
          </div>
          <button class="btn danger" id="btn-reset">🗑 一键重置演示数据（10 秒重来）</button>
          <p style="font-size:12px;color:var(--ink-3);margin-top:8px">数据全部在浏览器 localStorage，断网可演示；重置即回到初始剧本。</p></div>
      </div>`;

    const beatMap = {}; beats.forEach(b => beatMap[b.key] = b);
    ZC.qsa('[data-beat]', main).forEach(btn => btn.addEventListener('click', async () => {
      const b = beatMap[btn.dataset.beat];
      btn.disabled = true;
      const res = await ZC.engine.run(b.scene, { scenario: b.scenario, source: 'console', autoConfirm: true });
      btn.disabled = false;
      const r = res.run;
      ZC.qs('#beat-result').innerHTML = `<div style="padding:10px;border:1px solid var(--good);border-radius:10px">
        ✓ <b>${b.scene}</b> 完成 · 工单 ${r.counts.orders} / 触达 ${r.counts.delivered}${r.guardrails ? ' · 合规命中 ' + r.guardrails : ''}${r.degraded ? ' · ⚠ 降级' : ''}
        <a class="btn sm" style="margin-left:8px" href="#/trace/${r.id}">Trace</a>
        ${res.order ? `<a class="btn sm" href="#/order/${res.order.id}">工单</a>` : ''}
        <a class="btn sm" href="#/canvas">去画布看动画</a></div>`;
      ZC.renderSidebar();
    }));
    ZC.qs('#btn-replay', main).addEventListener('click', async () => {
      const log = ZC.qs('#replay-log');
      const say = t => { log.insertAdjacentHTML('afterbegin', `<div class="ev-line"><span class="ev-time">${ZC.fmtClock(Date.now())}</span><span>${t}</span></div>`); };
      const seq = [['RK-01', 'highrisk'], ['RK-02', 'normal'], ['RK-09', 'normal'], ['MK-01', 'normal']];
      for (const [sc, scen] of seq) {
        say('▶ 触发 ' + sc + ' …');
        const res = await ZC.engine.run(sc, { scenario: scen, source: 'replay', fast: true, autoConfirm: true });
        say(`✓ ${sc} 完成：工单 ${res.run.counts.orders}，触达 ${res.run.counts.delivered}（<a href="#/trace/${res.run.id}">Trace</a>）`);
      }
      say('🎉 回放完成——驾驶舱、工作台、收件箱、台账均已更新');
      ZC.renderSidebar();
      ui.toast('回放完成', 'ok');
    });
    ZC.qs('#c-jump4', main).addEventListener('click', () => { ZC.clock.jump(4 * 3600e3); ZC.checkEscalation(); ui.toast('已拨快 4 小时', 'ok'); });
    ZC.qs('#c-speed', main).addEventListener('click', () => { ZC.clock.setSpeed(3600); ui.toast('时钟 3600×，SLA 将快速走表', 'ok'); });
    ZC.qs('#btn-reset', main).addEventListener('click', async () => {
      const ok = await ui.confirm('一键重置', '清空浏览器内全部演示数据并回到初始剧本？');
      if (ok) { ZC.store.reset(); ui.toast('已重置', 'ok'); ZC.nav('/dashboard'); location.reload(); }
    });
  });

  // MK-07 在控制台触发但 autoConfirm=false 时兜底：若无人处理 3 秒后自动放行
  ZC.on('agent:waiting', d => {
    setTimeout(() => {
      if (ZC.engine.confirmPending(d.runId)) ui.toast('（演示兜底）人工确认点已自动放行', 'ok');
    }, 60000);
  });
})(window.ZC);
