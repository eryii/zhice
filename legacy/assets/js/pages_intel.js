/* 智策 · 页面：智能体编排画布 / Skill 治理 / 评测中心 / 合规检查中心 */
(function (ZC) {
  'use strict';
  const esc = ZC.esc, ui = ZC.ui;
  const AGENTS = ZC.SEED.AGENTS;
  const LOCKED = ['filter', 'review', 'dispatch']; // 合规硬要求：审查员不可关

  /* ================= 智能体编排画布 ================= */
  ZC.route('/canvas', function (main) {
    const implScenes = ZC.store.state.scenes.filter(s => s.impl);
    const sceneCode = ZC._canvasScene || 'RK-01';
    const scene = ZC.store.scene(sceneCode) || implScenes[0];
    const scripts = ZC.SEED.SCENARIO_SCRIPTS[scene.code] || {};
    const scenKeys = Object.keys(scripts);
    const scenario = scenKeys.includes(ZC._canvasScenario) ? ZC._canvasScenario : (scenKeys[0] || 'normal');
    const scenNames = { normal: '正常', highrisk: '高风险', guardrail: '触发合规检查', timeout: 'AI 超时降级' };
    const squad = scene.squad || [];
    const skill = ZC.store.skillByScene(scene.code);

    main.innerHTML = `
      <div class="page-head"><h2>🤖 智能体编排画布</h2>
        <span class="sub">场景差异靠 squad 声明，不写代码分支 · 审查员为合规硬要求不可关闭</span></div>
      <div class="card">
        <div class="filter-row">
          <label>场景</label>
          <select id="cv-scene">${implScenes.map(s => `<option value="${s.code}" ${s.code === scene.code ? 'selected' : ''}>${s.code} ${esc(s.name)}</option>`).join('')}</select>
          ${scenKeys.length > 1 ? `<label>剧本</label><select id="cv-scenario">${scenKeys.map(k => `<option value="${k}" ${k === scenario ? 'selected' : ''}>${scenNames[k] || k}</option>`).join('')}</select>` : ''}
          <span class="badge blue">Skill v${skill ? skill.active : '—'}</span>
          ${scene.intervention ? ui.badge('⏸ ' + Object.keys(scene.intervention).map(a => (AGENTS.find(x => x.id === a) || {}).name).join('、') + ' 后人工确认', 'yellow') : ''}
          <div class="spacer"></div>
          <button class="btn primary" id="cv-run">▶ 触发一次推送</button>
        </div>
        <div class="canvas-flow" id="cv-flow">
          ${AGENTS.map((a, i) => {
            const inSquad = squad.includes(a.id);
            const locked = LOCKED.includes(a.id);
            return `${i > 0 ? '<div class="agent-link">→</div>' : ''}
            <div class="agent-node ${inSquad ? '' : 'off'}" id="node-${a.id}">
              ${!locked ? `<input type="checkbox" class="agent-toggle" data-ag="${a.id}" ${inSquad ? 'checked' : ''} title="启停该智能体">` : ''}
              <div class="ico">${a.icon}</div><div class="nm">${a.name}</div>
              <div class="rl">${a.role}</div><div class="st" id="st-${a.id}">${inSquad ? '就绪' : '已跳过'}</div>
            </div>`;
          }).join('')}
        </div>
        <div id="cv-result"></div>
      </div>
      <div class="card">
        <h3>本场景 squad 声明 <span class="hint">改动即存，等价于改一行配置</span></h3>
        <pre class="code">squad: [${squad.map(a => `'${a}'`).join(', ')}]${scene.intervention ? `\nintervention: ${JSON.stringify(scene.intervention)}` : ''}${scene.silent ? `\nsilent: true   # 只触达不生成工单（渠道：${scene.channel || 'mail'}）` : ''}</pre>
        <p style="color:var(--ink-3);font-size:12.5px">为什么不用一个大提示词一次搞定？① 合规检查必须是独立强制环节；② 失败要能精确定位到哪一环；③ 不同场景要跳过不同环节（如 RK-09 跳过分析员/建议员），单次调用做不到。</p>
      </div>`;

    ZC.qs('#cv-scene', main).addEventListener('change', e => { ZC._canvasScene = e.target.value; ZC.renderRoute(); });
    const sSel = ZC.qs('#cv-scenario', main);
    if (sSel) sSel.addEventListener('change', e => { ZC._canvasScenario = e.target.value; });

    // 启停智能体（写回场景配置）
    ZC.qsa('.agent-toggle', main).forEach(cb => cb.addEventListener('change', () => {
      const ag = cb.dataset.ag;
      const order = AGENTS.map(a => a.id);
      let sq = new Set(scene.squad || []);
      cb.checked ? sq.add(ag) : sq.delete(ag);
      scene.squad = order.filter(a => sq.has(a));
      ZC.store.audit(ZC.store.role().name, '编排调整', `${scene.code} squad → [${scene.squad.join(',')}]`);
      ZC.store.save(); ZC.renderRoute();
    }));

    // 运行 + 点亮动画（页面级监听，路由切换自动注销）
    ZC.onPage('agent:start', d => {
      const n = ZC.qs('#node-' + d.agent); if (!n) return;
      n.classList.remove('done', 'waiting'); n.classList.add('running');
      const s = ZC.qs('#st-' + d.agent); if (s) s.textContent = '运行中…';
    });
    ZC.onPage('agent:done', d => {
      const n = ZC.qs('#node-' + d.agent); if (!n) return;
      n.classList.remove('running', 'waiting'); n.classList.add(d.status === 'degraded' ? 'error' : 'done');
      const s = ZC.qs('#st-' + d.agent); if (s) s.textContent = d.status === 'degraded' ? '⚠ 降级' : '✓ 完成';
    });
    ZC.onPage('agent:waiting', async d => {
      const n = ZC.qs('#node-' + d.agent); if (n) { n.classList.remove('running'); n.classList.add('waiting'); }
      const s = ZC.qs('#st-' + d.agent); if (s) s.textContent = '⏸ 等人确认';
      await ui.modal('⏸ 人工确认点 · 建议员', `
        <p>该场景配置了 <code>intervention: { advise: 'confirm' }</code>——AI 出方案，人拍板。</p>
        <div class="advice-card">${(d.advice.actions || []).map(x => `<div>☐ <b>${esc(x.title)}</b></div>`).join('')}
        ${d.advice.script ? `<div class="script-box">${esc(d.advice.script)}</div>` : ''}</div>`,
        [{ text: '✓ 确认，继续流转', value: true, primary: true }]);
      ZC.engine.confirmPending(d.runId); // 关闭弹窗（含点遮罩）即视为确认，保证链路不悬挂
    });

    ZC.qs('#cv-run', main).addEventListener('click', async () => {
      const btn = ZC.qs('#cv-run'); btn.disabled = true;
      ZC.qs('#cv-result').innerHTML = '';
      AGENTS.forEach(a => { const n = ZC.qs('#node-' + a.id); if (n) { n.classList.remove('done', 'running', 'error', 'waiting'); const s = ZC.qs('#st-' + a.id); if (s) s.textContent = (scene.squad || []).includes(a.id) ? '就绪' : '已跳过'; } });
      try {
        const res = await ZC.engine.run(scene.code, { scenario: sSel ? sSel.value : scenario, source: 'canvas' });
        const r = res.run;
        ZC.qs('#cv-result').innerHTML = `<div style="margin-top:12px;padding:12px;border:1px solid var(--line);border-radius:10px">
          <b>本次推送完成</b> · 耗时 ${ZC.fmtDur(r.durMs)} · 信号 ${r.counts.signals} / 工单 ${r.counts.orders} / 触达 ${r.counts.delivered}
          ${r.guardrails ? ` · 合规检查命中 <b>${r.guardrails}</b> 条` : ''}${r.degraded ? ' · ' + ui.badge('⚠ 降级', 'orange') : ''}
          <div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap">
            <a class="btn sm primary" href="#/trace/${r.id}">🔬 查看 Trace</a>
            ${res.order ? `<a class="btn sm" href="#/order/${res.order.id}">📋 查看工单 ${res.order.id}</a>` : ''}
            <a class="btn sm" href="#/inbox">📨 查看收件箱</a>
          </div></div>`;
        ZC.renderSidebar();
      } catch (e) { ui.toast('运行失败：' + e.message, 'err'); }
      btn.disabled = false;
    });
  });

  /* ================= Skill 治理中心 ================= */
  ZC.route('/skills', function (main) {
    const rows = ZC.store.state.skills.map(sk => {
      const active = sk.versions.find(v => v.version === sk.active) || {};
      const scene = ZC.store.scene(sk.scene) || {};
      const total = active.score ? Math.round(Object.values(active.score).reduce((a, b) => a + b, 0) / Math.max(Object.keys(active.score).length, 1)) : null;
      return {
        href: '/skill/' + sk.scene,
        cells: [`<b>${esc(sk.id)}</b><br><span style="color:var(--ink-3);font-size:11px">${esc(sk.scene)} ${esc(scene.name || '')}</span>`,
          `v${esc(sk.active)} ` + ui.skillStatusBadge('active'),
          sk.versions.length + ' 个版本',
          total != null ? `<b>${total}</b> / 100` : '—',
          esc(active.owner || '—'), esc(active.updated || '—')],
      };
    });
    main.innerHTML = `
      <div class="page-head"><h2>🧬 Skill 治理中心</h2><span class="sub">像管代码一样管 AI：版本 · 评测 · 灰度 · 回滚 · 审计</span></div>
      <div class="card">${ui.table(['Skill / 场景', '生效版本', '版本数', '质量分', '负责人', '更新'], rows)}</div>
      <div class="card"><h3>生命周期</h3>
        <pre class="code">草稿 Draft → 评测 Eval → 灰度 Canary(x%) → 生效 Active → 下线 Deprecated
                         ↑______ 迭代新版本 / 一键回滚（5 秒生效，不需要发版）______↓</pre>
        <p style="color:var(--ink-3);font-size:12.5px">业务价值：改判断口径从「提需求→排期→发版」（周级）变成「改 Skill→评测→灰度」（小时级）。</p>
      </div>`;
  });

  ZC.route('/skill/:scene', function (main, params) {
    const sk = ZC.store.skillByScene(params.scene);
    if (!sk) { main.innerHTML = '<div class="card"><div class="empty">Skill 不存在</div></div>'; return; }
    const scene = ZC.store.scene(sk.scene) || {};
    const selVer = ZC._skillVer && sk.versions.some(v => v.version === ZC._skillVer) ? ZC._skillVer : sk.active;
    const ver = sk.versions.find(v => v.version === selVer);

    main.innerHTML = `
      <div class="page-head"><h2>🧬 ${esc(sk.id)}</h2><span class="sub">${esc(sk.scene)} ${esc(scene.name || '')}</span>
        <div class="spacer"></div><a class="btn sm" href="#/skills">← 返回列表</a></div>
      <div class="card">
        <h3>版本列表</h3>
        ${ui.table(['版本', '状态', '负责人', '更新', '说明', '操作'], sk.versions.slice().reverse().map(v => ({
          cells: [`<b>v${esc(v.version)}</b>`,
            v.version === sk.active ? ui.skillStatusBadge('active') : ui.skillStatusBadge(v.status === 'active' ? 'deprecated' : v.status),
            esc(v.owner), esc(v.updated), esc(v.note || '—'),
            `<button class="btn sm" data-sel="${v.version}">查看</button> ` +
            (v.version !== sk.active ? `<button class="btn sm danger" data-roll="${v.version}">回滚到此版本</button>` : ''),
          ],
        })))}
      </div>
      <div class="card">
        <h3>Skill 编辑器 · v${esc(selVer)} ${selVer === sk.active ? ui.badge('当前生效', 'green') : ui.badge('历史版本', 'gray')}
          <span class="hint">改一句提示词 → 试运行 → 输出立刻不同（不落工单）</span></h3>
        <textarea class="code" id="sk-prompt">${esc(ver.prompt)}</textarea>
        <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">
          <button class="btn primary" id="sk-try">🧪 试运行（不落工单）</button>
          <button class="btn" id="sk-save">保存为提示词修改</button>
        </div>
        <div id="sk-preview" style="margin-top:12px"></div>
      </div>
      ${ver.score && Object.keys(ver.score).length ? `<div class="card"><h3>评测得分 · v${esc(selVer)}</h3>
        ${ZC.charts.hbars(Object.entries(ver.score).map(([k, v]) => ({ label: k, a: v })), {})}</div>` : ''}`;

    ZC.qsa('[data-sel]', main).forEach(b => b.addEventListener('click', () => { ZC._skillVer = b.dataset.sel; ZC.renderRoute(); }));
    ZC.qsa('[data-roll]', main).forEach(b => b.addEventListener('click', async () => {
      const target = b.dataset.roll;
      const ok = await ui.confirm('一键回滚', `<p>将 <b>${esc(sk.id)}</b> 的生效版本由 v${esc(sk.active)} 切回 <b>v${esc(target)}</b>？</p><p style="color:var(--ink-3);font-size:12px">切换 5 秒生效，不需要发版；此后新推送的 Trace 中版本号与输出会同步改变（v2.0.0 输出无依据引用，会触发「依据可溯」检查）。</p>`);
      if (!ok) return;
      const prev = sk.active;
      sk.active = target;
      ZC.store.audit(ZC.store.role().name, 'Skill 回滚', `${sk.id}：v${prev} → v${target}`);
      ZC.store.save();
      ui.toast(`已回滚：${sk.id} v${prev} → v${target}，去编排画布重跑一次看差异`, 'ok');
      ZC._skillVer = target; ZC.renderRoute();
    }));
    ZC.qs('#sk-try', main).addEventListener('click', () => {
      const promptText = ZC.qs('#sk-prompt').value;
      const a = ZC.engine.preview(sk.scene, selVer, sk.scene === 'RK-01' ? 'highrisk' : 'normal', promptText !== ver.prompt ? promptText : null);
      ZC.qs('#sk-preview').innerHTML = `<div style="border:1px dashed var(--line-2);border-radius:10px;padding:12px">
        <div class="badge blue" style="margin-bottom:8px">试运行输出（结构化）· v${esc(selVer)}</div>
        <p><b>结论：</b>${esc(a.conclusion)}</p>
        ${a.points.map(p => `<div class="analysis-point">${esc(p.text)}${p.evidence ? `<br><span class="ev">🔗 ${esc(p.evidence.field)}</span>` : '<br><span style="font-size:11px;color:var(--serious)">⚠ 缺少依据引用（旧版行为）</span>'}</div>`).join('')}
        <div style="font-size:12px;color:var(--ink-3)">置信度 ${(a.confidence * 100).toFixed(0)}%</div></div>`;
    });
    ZC.qs('#sk-save', main).addEventListener('click', () => {
      ver.prompt = ZC.qs('#sk-prompt').value;
      ver.note = (ver.note || '') + '（本地修改）';
      ZC.store.audit(ZC.store.role().name, 'Skill 提示词修改', sk.id + ' v' + selVer);
      ZC.store.save(); ui.toast('已保存提示词修改', 'ok');
    });
  });

  /* ================= 评测中心 ================= */
  ZC.route('/evals', function (main) {
    const evals = ZC.store.state.evals;
    const rk01 = ZC.store.skillByScene('RK-01');
    const v20 = rk01.versions.find(v => v.version === '2.0.0'), v21 = rk01.versions.find(v => v.version === '2.1.0');
    const dims = Object.keys(v21.score);
    main.innerHTML = `
      <div class="page-head"><h2>📏 评测中心</h2><span class="sub">人反馈 → 评测集 → 下一版本，自进化的回路</span></div>
      <div class="card">
        <h3>回归对比 · rk01（RK-01 舆情）<span class="hint">上线门禁：总分不低于当前 active 且合规维度零回退</span></h3>
        <div class="filter-row"><button class="btn primary sm" id="ev-run">▶ 跑回归对比 v2.0.0 vs v2.1.0</button></div>
        <div id="ev-result"></div>
      </div>
      <div class="card">
        <h3>评测用例集（${evals.length}）<span class="hint">工单里点「无用」会自动新增一条</span></h3>
        ${ui.table(['用例', '所属 Skill', '输入摘要', '期望要点', '来源'], evals.slice().reverse().map(e => ({
          cells: [esc(e.name), esc(e.skill), esc((e.input || '').slice(0, 30)) + '…', esc((e.expect || '').slice(0, 36)) + '…',
            e.from === '工单反馈' ? ui.badge('工单反馈', 'orange') : ui.badge(e.from, 'gray')],
        })), { empty: '暂无评测用例' })}
      </div>`;
    ZC.qs('#ev-run', main).addEventListener('click', () => {
      const el = ZC.qs('#ev-result');
      el.innerHTML = '<div class="empty">⏳ 正在回放 ' + evals.filter(e => e.skill === 'RK-01').length + ' 条用例…</div>';
      setTimeout(() => {
        const t20 = Math.round(Object.values(v20.score).reduce((a, b) => a + b) / dims.length);
        const t21 = Math.round(Object.values(v21.score).reduce((a, b) => a + b) / dims.length);
        el.innerHTML = `
          ${ZC.charts.hbars(dims.map(d => ({ label: d, a: v21.score[d], b: v20.score[d] })), { nameA: 'v2.1.0（active）', nameB: 'v2.0.0', colorA: 'var(--s1)', colorB: 'var(--s2)' })}
          <div style="margin-top:10px;font-size:13px">总分：v2.1.0 <b>${t21}</b> vs v2.0.0 <b>${t20}</b> ·
          「依据可溯」维度 ${v20.score['依据可溯']} → <b style="color:var(--good-text)">${v21.score['依据可溯']}</b>（+${v21.score['依据可溯'] - v20.score['依据可溯']}）
          · 合规维度零回退 ${ui.badge('✓ 满足上线门禁', 'green')}</div>`;
      }, 700);
    });
  });

  /* ================= 合规检查中心 ================= */
  ZC.route('/guardrails', function (main) {
    const hits = ZC.store.state.guardrailHits;
    const rules = ZC.SEED.GUARDRAIL_RULES;
    const byRule = {};
    hits.forEach(h => byRule[h.rule] = (byRule[h.rule] || 0) + 1);
    main.innerHTML = `
      <div class="page-head"><h2>⚖️ 合规检查中心</h2><span class="sub">提示词里写的只是建议，真正管用的是独立检查环节</span>
        <div class="spacer"></div><button class="btn sm" id="gr-export">导出审计报告(JSON)</button></div>
      <div class="grid cols-2">
        <div class="card"><h3>检查规则（声明式策略）</h3>
          ${ui.table(['规则', '说明', '命中后', '14d 命中'], rules.map(r => ({
            cells: [`<b>${esc(r.name)}</b>`, esc(r.desc), esc(r.action), `<b>${byRule[r.id] || 0}</b>`],
          })))}</div>
        <div class="card"><h3>命中分布</h3>
          ${ZC.charts.bars(rules.filter(r => byRule[r.id]).map(r => ({ label: r.name.slice(0, 4), value: byRule[r.id], color: 'var(--s2)', tip: r.name + '：' + byRule[r.id] + ' 次' })), { h: 190, showValue: true })}</div>
      </div>
      <div class="card" style="margin-top:14px">
        <h3>命中明细（${hits.length}）</h3>
        ${ui.table(['时间', '规则', '场景', '详情', '处理'], hits.slice(0, 30).map(h => ({
          cells: [ZC.fmtTime(h.time), ui.badge((rules.find(r => r.id === h.rule) || { name: h.rule }).name, 'orange'), esc(h.scene), esc(h.detail), esc(h.action)],
        })), { empty: '暂无命中记录，去演示控制台造一条「触发合规检查」的数据' })}
      </div>`;
    ZC.qs('#gr-export', main).addEventListener('click', () => {
      const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), rules, hits }, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'zhice-guardrail-audit.json'; a.click();
      ZC.store.audit(ZC.store.role().name, '导出合规审计报告', hits.length + ' 条命中');
      ui.toast('审计报告已导出', 'ok');
    });
  });
})(window.ZC);
