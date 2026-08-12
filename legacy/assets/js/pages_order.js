/* 智策 · 页面：工单详情与处置 */
(function (ZC) {
  'use strict';
  const esc = ZC.esc, ui = ZC.ui;

  ZC.route('/order/:id', function (main, params) {
    const o = ZC.store.order(params.id);
    if (!o) { main.innerHTML = '<div class="card"><div class="empty">工单不存在</div></div>'; return; }
    const c = ZC.store.customer(o.customerId);
    const scene = ZC.store.scene(o.scene) || {};
    const sla = o.slaDue && ['NEW', 'WORKING', 'ESCALATED'].includes(o.status) ? ZC.fmtCountdown(o.slaDue) : null;
    const a = o.analysis;

    /* AI 分析区 */
    let analysisHtml;
    if (a) {
      analysisHtml = `
        ${a.degraded ? '<div class="badge orange" style="margin-bottom:8px">⚠️ 本次为降级输出（规则模板），原因见 Trace</div>' : ''}
        <p style="font-size:14px"><b>结论：</b>${esc(a.conclusion)}</p>
        <div style="margin:8px 0">
          风险等级 ${ui.levelBadge(a.riskLevel)} ·
          置信度 <span class="conf-bar"><i style="width:${(a.confidence * 100).toFixed(0)}%"></i></span> ${(a.confidence * 100).toFixed(0)}%
          ${a.confidence < 0.6 ? ui.badge('低置信 · 已转人工复核', 'orange') : ''} ·
          Skill <a href="#/skill/${o.scene}">v${esc(a.skillVersion)}</a>
        </div>
        ${a.points.map((p, i) => `<div class="analysis-point">${esc(p.text)}
          ${p.evidence ? `<br><span class="ev" data-ev="${i}">🔗 依据：${esc(p.evidence.field)}</span>` : '<br><span style="font-size:11.5px;color:var(--serious)">⚠ 缺少依据引用</span>'}
        </div>`).join('')}
        <div style="margin-top:10px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <span style="color:var(--ink-3);font-size:12.5px">这条分析对你有用吗？</span>
          <button class="btn sm" id="fb-useful">👍 有用</button>
          <button class="btn sm" id="fb-useless">👎 无用（存为评测用例）</button>
          ${o.feedback ? ui.badge('已反馈：' + o.feedback, o.feedback === '有用' ? 'green' : 'orange') : ''}
        </div>`;
    } else {
      analysisHtml = `<div class="empty">本工单为${o.scene === 'RK-02' ? '批量排查副单' : '通道型/批量'}工单，未生成独立 AI 分析。${o.runId ? `可查看 <a href="#/trace/${o.runId}">本次推送 Trace</a>` : ''}</div>`;
    }

    /* 行动建议区 */
    const adv = o.advice;
    let adviceHtml = '<div class="empty">无行动建议（通道型场景或批量副单）</div>';
    if (adv) {
      adviceHtml = `
        <div class="advice-card ${o.adopted ? 'adopted' : ''}">
          ${adv.actions.map(x => `<div style="display:flex;gap:8px;margin-bottom:4px"><span>☐</span><span><b>${esc(x.title)}</b> <span style="color:var(--ink-3);font-size:12px">· ${esc(x.owner)} · 优先级${esc(x.priority)}</span></span></div>`).join('')}
          ${adv.script ? `<div class="script-box">${esc(adv.script)}</div>` : ''}
          ${adv.successProb ? `<div style="margin-top:8px;font-size:12.5px;color:var(--ink-3)">预估成功率 ${(adv.successProb * 100).toFixed(0)}% · 预估价值 ${ZC.fmtMoney(adv.estValue)}</div>` : ''}
          <div style="margin-top:10px">
            ${o.adopted ? ui.badge('✓ 已采纳', 'green') : '<button class="btn primary sm" id="btn-adopt">一键采纳建议</button>'}
          </div>
        </div>`;
    }

    /* 处置动作 */
    const actions = [];
    const role = ZC.store.role();
    if (o.status === 'NEW') actions.push(['claim', '认领', 'primary']);
    if (['NEW', 'WORKING', 'ESCALATED'].includes(o.status)) {
      actions.push(['done', '办结', '']);
      if (o.engine === 'rk') actions.push(['escalate', '升级主管', '']);
    }
    if (o.status === 'FROZEN') actions.push(['unfreeze', '解冻（风险解除后）', '']);
    if (['wang'].includes(ZC.store.state.role) && ['NEW', 'WORKING', 'ESCALATED'].includes(o.status)) actions.push(['urge', '一键催办', 'danger']);

    main.innerHTML = `
      <div class="page-head">
        <h2>${esc(o.id)}</h2>
        ${ui.engineBadge(o.engine)} ${ui.levelBadge(o.level)} ${ui.statusBadge(o.status)}
        ${o.humanReview ? ui.badge('⚖️ 高风险 · 需人工复核', 'orange') : ''}
        <div class="spacer"></div>
        ${o.runId ? `<a class="btn sm" href="#/trace/${o.runId}">🔬 本次推送 Trace</a>` : ''}
      </div>

      <div class="card">
        <h3>① 概览</h3>
        <dl class="kv">
          <dt>标题</dt><dd>${esc(o.title)}</dd>
          <dt>场景</dt><dd>${esc(o.scene)} · ${esc(scene.name || '')}（${esc(scene.stage || '')}）</dd>
          <dt>客户</dt><dd>${c ? `<a href="#/customer/${c.id}">${esc(c.name)}</a> · ${esc(c.org)} · 客户经理 ${esc(c.manager)}` : '—'}</dd>
          <dt>SLA</dt><dd>${sla ? `<span class="sla-count ${sla.cls}">${sla.text}</span>（时限 ${scene.sla || 24}h）` : '—'}</dd>
          <dt>创建时间</dt><dd>${ZC.fmtTime(o.createdAt)}（${ZC.fmtAgo(o.createdAt)}）</dd>
          ${o.result ? `<dt>处置结果</dt><dd>${esc(o.result)}</dd>` : ''}
        </dl>
      </div>

      <div class="card"><h3>② AI 分析 <span class="hint">分析员 · 结构化输出，非散文</span></h3>${analysisHtml}</div>
      <div class="card"><h3>③ 行动建议 <span class="hint">建议员</span></h3>${adviceHtml}</div>

      <div class="card">
        <h3>④ 处置动作</h3>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${actions.map(([k, l, cls]) => `<button class="btn ${cls}" data-act="${k}">${l}</button>`).join('') || '<span class="empty" style="padding:0">已办结，无可用动作</span>'}
        </div>
      </div>

      <div class="card">
        <h3>⑤ 全链路时间轴</h3>
        <ul class="timeline">
          ${(o.timeline || []).slice().reverse().map(t => `<li><div class="t">${ZC.fmtTime(t.time)}</div><div>${esc(t.text)}</div></li>`).join('')}
        </ul>
      </div>`;

    /* 依据跳转 */
    ZC.qsa('[data-ev]', main).forEach(el => el.addEventListener('click', () => {
      const p = a.points[+el.dataset.ev];
      ui.modal('依据链 · ' + p.evidence.field, `
        <dl class="kv">
          <dt>源字段</dt><dd><code>${esc(p.evidence.field)}</code></dd>
          <dt>取值</dt><dd>${esc(p.evidence.value)}</dd>
          <dt>采集环节</dt><dd>取数员 · 工具调用（见 Trace 的 tool span）</dd>
          <dt>支撑要点</dt><dd>${esc(p.text)}</dd>
        </dl>
        <p style="color:var(--ink-3);font-size:12px">依据可溯是审查员的强制检查项：缺引用的要点会被标记低置信并转人工复核。</p>`);
    }));

    /* 反馈 */
    const fb = (kind) => {
      o.feedback = kind;
      if (kind === '无用') {
        ZC.store.state.evals.push({
          id: ZC.uid('ev'), skill: o.scene, name: '来自工单反馈 · ' + o.id,
          input: (o.aiSummary || '').slice(0, 60), expect: '（待运营补充期望要点：用户标记本条分析无用）', from: '工单反馈',
        });
        ZC.store.state.feedbackStats.useless++;
        ui.toast('已存为评测用例，将驱动下一版 Skill（评测中心可见）', 'ok');
      } else { ZC.store.state.feedbackStats.useful++; ui.toast('感谢反馈', 'ok'); }
      o.timeline.push({ time: ZC.clock.now(), text: `${role.name} 反馈 AI 分析「${kind}」${kind === '无用' ? '，已回流评测集' : ''}` });
      ZC.store.audit(role.name, 'AI 反馈', o.id + ' · ' + kind);
      ZC.renderRoute();
    };
    const be1 = ZC.qs('#fb-useful', main); if (be1) be1.addEventListener('click', () => fb('有用'));
    const be2 = ZC.qs('#fb-useless', main); if (be2) be2.addEventListener('click', () => fb('无用'));

    /* 采纳 */
    const ba = ZC.qs('#btn-adopt', main);
    if (ba) ba.addEventListener('click', () => {
      o.adopted = true;
      o.timeline.push({ time: ZC.clock.now(), text: role.name + ' 一键采纳 AI 行动建议' });
      ZC.store.audit(role.name, '采纳建议', o.id);
      ui.toast('已采纳，行动项进入待办', 'ok');
      ZC.renderRoute();
    });

    /* 处置动作 */
    ZC.qsa('[data-act]', main).forEach(b => b.addEventListener('click', async () => {
      const act = b.dataset.act;
      if (act === 'claim') { o.status = 'WORKING'; o.timeline.push({ time: ZC.clock.now(), text: role.name + ' 认领工单' }); }
      if (act === 'done') {
        const v = await ui.modal('办结反馈', `<textarea class="code" id="done-note" placeholder="填写处置结论（如：已完成现场核查，风险可控 / 客户已开户）"></textarea>`,
          [{ text: '取消', value: false }, { text: '确认办结', value: true, primary: true }]);
        if (!v) return;
        const note = (document.getElementById('done-note') || {}).value || '';
        o.status = 'DONE'; o.result = note || '已处置';
        o.timeline.push({ time: ZC.clock.now(), text: role.name + ' 办结：' + (note || '已处置') });
      }
      if (act === 'escalate') { o.status = 'ESCALATED'; o.escalated = (o.escalated || 0) + 1; o.timeline.push({ time: ZC.clock.now(), text: role.name + ' 升级至主管（第 ' + o.escalated + ' 级）' }); }
      if (act === 'unfreeze') { o.status = 'NEW'; o.timeline.push({ time: ZC.clock.now(), text: role.name + ' 解冻工单（风险解除）' }); }
      if (act === 'urge') { o.timeline.push({ time: ZC.clock.now(), text: '王涛 一键催办，已通知 ' + o.assignee }); ZC.store.state.inbox.unshift({ id: ZC.uid('msg'), to: o.assignee, channel: 'imsg', title: '【催办】' + o.id + ' 请尽快处置', body: o.title, orderId: o.id, time: ZC.clock.now(), receipt: 'sent' }); }
      ZC.store.audit(role.name, '工单动作·' + act, o.id);
      ZC.store.save(); ZC.renderRoute(); ZC.renderSidebar();
    }));
  });
})(window.ZC);
