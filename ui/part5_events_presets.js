  function bindRange(id, key) {
    $(id).addEventListener('input', function () {
      state[key] = Number(this.value);
      schedule();
    });
  }
  bindRange('fH', 'H');
  bindRange('fd', 'd');
  bindRange('fsv', 'sv');
  bindRange('fSkew', 'skew');
  bindRange('fN', 'N');
  bindRange('fn', 'n');
  bindRange('fb', 'clusterSize');
  bindRange('fTol', 'tol');
  bindRange('fc', 'costRatio');

  $('fSeed').addEventListener('change', function () {
    var v = Math.floor(Number(this.value));
    if (isFinite(v) && v > 0) { state.seed = v; schedule(); }
  });

  $('btnSeed').addEventListener('click', function () {
    state.seed = Math.floor(Math.random() * 999990) + 1;
    $('fSeed').value = String(state.seed);
    schedule();
  });

  /* 重抽也算一次运行，跟预调查、正式调查一样记进台账，界面写的「每次重抽都记一条」才对得上。
     先同步刷新再记，写进台账的才是这一次的结果，而不是上一次的。 */
  $('btnRun').addEventListener('click', function () {
    state.runSeq += 1;
    refresh();
    var dEmp = sim.empVar / th.vSrs;
    var dUsed = Math.abs(dEmp - th.deff) / Math.max(0.01, th.deff) > 0.25 ? dEmp : th.deff;
    ledgerPush({
      stage: '重复抽样', method: state.method, n: plan.nEff, nIssue: '',
      ybar: sim.meanOfMeans, se: sim.empSE, deff: dUsed, cov: sim.coverage, note: 'R=' + sim.R
    });
  });

  $('segOrder').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    state.order = b.dataset.v;
    Array.prototype.forEach.call(this.children, function (c) { c.classList.toggle('on', c === b); });
    schedule();
  });

  $('segR').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    state.R = Number(b.dataset.v);
    Array.prototype.forEach.call(this.children, function (c) { c.classList.toggle('on', c === b); });
    schedule();
  });

  $('methods').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    state.method = b.dataset.v;
    Array.prototype.forEach.call(this.children, function (c) { c.classList.toggle('on', c === b); });
    /* 换设计时预调查规模跟着变：整群按群数，分层保证每层 4 个 */
    if (state.method === 'cluster') {
      if (state.pilotN > 12) state.pilotN = 8;
      state.pilotAuto = true;
    } else if (state.pilotAuto && state.pilotN < 4 * state.H) {
      state.pilotN = Math.min(200, Math.max(10, 4 * state.H));
    }
    schedule();
  });

  /* ---- 调查阶段：交互 ---- */
  $('segStage').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    state.stage = b.dataset.v;
    setSeg('segStage', state.stage);
    /* 进预调查阶段时，若每层还摊不到 4 个样本，先把它抬到 4H：
       层内样本太少时 ŝ_h 会有 ±50% 上下的波动，推荐样本量失去参考价值 */
    if (state.stage !== 'design' && state.method !== 'cluster' && state.pilotAuto) {
      var need = Math.min(4 * state.H, Math.min(200, Math.floor(state.N * 0.5)));
      if (state.pilotN < need) state.pilotN = Math.max(10, need);
    }
    schedule();
  });

  bindRange('fPilotN', 'pilotN');
  $('fPilotN').addEventListener('input', function () { state.pilotAuto = false; });
  bindRange('fTol2', 'tol');
  bindRange('fBatch', 'batch');
  $('fRr').addEventListener('input', function () {
    state.rr = Number(this.value) / 100;
    schedule();
  });
  $('fMerge').addEventListener('change', function () {
    state.merge = this.checked;
    schedule();
  });

  bindRange('fP0', 'p0');
  bindRange('fBCv', 'bCv');
  bindRange('fQBias', 'qBias');
  bindRange('fBiasNr', 'biasNr');
  bindRange('fMnar', 'mnar');
  $('fLabRr').addEventListener('input', function () {
    state.labRr = Math.round(Number(this.value)) / 100;
    schedule();
  });
  $('segTarget').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    state.target = b.dataset.v;
    state.tol = state.target === 'prop' ? 0.04 : (state.target === 'total' ? 1200 : 0.2);
    schedule();
  });
  $('segInterval').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    state.interval = b.dataset.v; schedule();
  });
  $('segAdj').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    state.adj = b.dataset.v; schedule();
  });

  $('btnPilot').addEventListener('click', function () {
    clampState();
    ensurePop();
    state.runSeq += 1;
    runPilot();
    refresh();
    revealFlow();
  });

  $('btnFormal').addEventListener('click', function () {
    clampState();
    ensurePop();
    state.runSeq += 1;
    runFormal();
    refresh();
    revealFlow();
  });

  /* 结果卡在指标卡下方，窄屏或左栏滚得较深时点完看不到，主动送到视野里 */
  function revealFlow() {
    var el = $('flow');
    if (!el || !el.innerHTML) return;
    var r = el.getBoundingClientRect();
    if (r.top < 0 || r.top > window.innerHeight - 80) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  /* ---- 样本清单 / 方案 / 运行记录 ---- */
  $('btnSample').addEventListener('click', function () {
    /* 未抽过、跨基础/扩展模式、总体已重建（改了 N/H/seed 等）、或设计参数已改时，
       一律按当前参数即时抽一次再导出，杜绝拿旧位置索引到新总体取值导致观测值错位。 */
    if (!lastUnits || lastUnits.popRef !== pop || lastUnits.ctx !== sampleCtxKey() || !!lastUnits.ext !== isExt()) {
      clampState(); ensurePop(); ensureSpop();
      state.runSeq += 1;
      var seedNow = (state.seed + 6067 + state.runSeq * 53) >>> 0;
      if (isExt()) {
        var pdN = RW.pilotDraw(spop, cfgRW(), state.n, seedNow);
        lastUnits = { tr: pdN.tr, plan: pdN.plan, tag: 'now', ext: true, popRef: pop, ctx: sampleCtxKey() };
      } else {
        var plN = SL.makePlan(pop, state.method, state.n, state.clusterSize, state.costRatio);
        lastUnits = { tr: SL.pilotDraw(pop, plN, seedNow), plan: plN, tag: 'now', popRef: pop, ctx: sampleCtxKey() };
      }
      ledgerPush({ stage: '即时抽样导出', method: state.method, n: lastUnits.plan.nEff, nIssue: '',
        ybar: lastUnits.tr.ybar, se: Math.sqrt(lastUnits.tr.v || 0), deff: '', cov: '', note: '参数变更后或首次导出，为导出清单即时抽样' });
    }
    var tr = lastUnits.tr, pl = lastUnits.plan;
    if (tr && tr.drawnPos) {
      var adjTxt = { none: '不调整', resp: '权重类别调整', ps: '事后分层交叉格校准', rake: 'Raking 边际校准' }[state.adj];
      var headX = [
        '# 抽样设计实验室 · 样本清单（含无回答与权重调整）',
        '# 生成时间,' + new Date().toLocaleString('zh-CN', { hour12: false }),
        '# 来源,' + (lastUnits.tag === 'pilot' ? '预调查' : (lastUnits.tag === 'formal' ? '正式调查' : '当前参数即时抽样')),
        '# 总体,N=' + pop.N + '; H=' + pop.H + '; 真实比例p=' + (spop ? spop.pTrue.toFixed(4) : '—') + '; 种子=' + state.seed,
        '# 设计,' + methodLabel(state.method) + '; 目标指标=' + tgtLabel() + '; 原样本量=' + pl.nEff + '; 抽中记录数=' + tr.drawnPos.length,
        '# 无回答与调整,模拟回应率=' + state.labRr + '; 平均回应率=' + (spop ? (spop.meanPhi * 100).toFixed(2) + '%' : '100%') + '; 调整方式=' + (state.adj === 'none' ? '不调整' : adjTxt),
        '# 口径说明,未回应行调整后权重为 0；分层基础权重 N_h/n_h，PPS 抽次权重 N_h/(m_h·b_g)；最终权重只作用于回应者',
        '序号,单元位置,所属层,所在群,辅助规模组,连续指标y,二项指标z,原设计权重,是否回应,调整后最终权重'
      ];
      download('样本清单_' + state.method + '_抽中' + tr.drawnPos.length + '_seed' + state.seed + '.csv',
        headX.concat(unitRows(lastUnits)).join('\r\n'));
      return;
    }
    var head = [
      '# 抽样设计实验室 · 样本清单',
      '# 生成时间,' + new Date().toLocaleString('zh-CN', { hour12: false }),
      '# 阶段,' + (lastUnits.tag === 'pilot' ? '预调查' : (lastUnits.tag === 'now' ? '即时抽样' : '正式调查')),
      '# 总体,N=' + pop.N + '; H=' + pop.H + '; d=' + state.d + '; s=' + state.sv + '; 层容量偏斜=' + state.skew + '; 排列=' + (state.order === 'sorted' ? '按值升序' : '随机打乱') + '; 种子=' + state.seed,
      '# 设计,' + methodLabel(state.method) + '; 设定样本量=' + pl.n + '; 实际入样=' + pl.nEff + '; 群大小=' + pop.clusterSize,
      '# 说明,入样概率按等概率设计取 n/N；分层按 N_h/n_h；整群按 m/M；设计权重为入样概率的倒数',
      '序号,单元位置,所属层,所在群,观测值,入样概率,设计权重'
    ];
    var tagCn = lastUnits.tag === 'pilot' ? '预调查' : (lastUnits.tag === 'now' ? '即时抽样' : '正式调查');
    download('样本清单_' + tagCn + '_' + state.method + '_n' + pl.nEff + '.csv',
      head.concat(unitRows(lastUnits)).join('\r\n'));
  });

  $('btnPlan').addEventListener('click', function () {
    var obj = {
      app: '抽样设计实验室',
      generatedAt: new Date().toISOString(),
      state: {
        N: state.N, H: state.H, d: state.d, sv: state.sv, skew: state.skew, order: state.order,
        seed: state.seed, method: state.method, n: state.n, clusterSize: state.clusterSize,
        costRatio: state.costRatio, tol: state.tol, R: state.R,
        stage: state.stage, pilotN: state.pilotN, respRate: state.rr, batchSize: state.batch, mergePilot: state.merge,
        target: state.target, interval: state.interval, p0: state.p0,
        simulatedResponseRate: state.labRr, nonResponseTilt: state.biasNr, mnarWithinGroup: state.mnar,
        weightAdjustment: state.adj, groupSizeCv: state.bCv, quotaSelectionTilt: state.qBias
      },
      population: {
        N: pop.N, H: pop.H, muTrue: pop.muTrue, varPop1: pop.varPop1, clusterSize: pop.clusterSize, M: pop.M,
        strata: pop.strata.map(function (s) { return { count: s.count, mean: s.mean, sd: s.sd }; }),
        targetTruth: curTruth(), targetLabel: tgtLabel()
      },
      plan: {
        method: state.method, n: plan.n, nEff: plan.nEff,
        nh: plan.nh ? Array.from(plan.nh) : null,
        m: plan.m || null, b: plan.b || null, M: plan.M || null, warn: plan.warn || '',
        mh: plan.mh ? Array.from(plan.mh) : null
      },
      theory: { se: th.se, v: th.v, vSrs: th.vSrs, deff: th.deff, note: th.note },
      simulation: { R: sim.R, coverage: sim.coverage, empSE: sim.empSE, bias: sim.bias, meanWidth: sim.meanWidth },
      pilot: pilot ? {
        n: pilot.tr.nEff, ybar: pilot.tr.ybar, s: pilot.est.s, deff: pilot.est.deff,
        sdArr: pilot.est.sdArr || null, nhTaken: pilot.tr.nhTaken || null, m: pilot.plan.m || null
      } : null,
      recommend: rec ? {
        nEff: rec.nEff, nIssue: rec.nIssue, respRate: rec.respRate,
        halfAtN: rec.halfAtN, reachable: rec.reachable, capped: rec.capped
      } : null
    };
    download('抽样方案_' + state.method + '_n' + plan.nEff + '_seed' + state.seed + '.json',
      JSON.stringify(obj, null, 2), 'application/json', false);
  });

  $('btnLedger').addEventListener('click', function () {
    var a = ledgerRead();
    if (!a.length) {
      $('flow').innerHTML = '<h3>运行记录还是空的</h3><div class="kv">每次重抽、预调查、正式调查都会自动记一条。</div>';
      return;
    }
    var head = ['时间,阶段,设计,总体N,层数H,容量偏斜,层间跨度d,层内差异s,样本量,发放量,估计均值,标准误,DEFF,覆盖率,种子,备注'];
    var rows = a.map(function (r) {
      return [r.t, r.stage, methodLabel(r.method), r.N, r.H, r.skew, r.d, r.sv, r.n, r.nIssue,
        isFinite(r.ybar) ? Number(r.ybar).toFixed(4) : '',
        isFinite(r.se) ? Number(r.se).toFixed(4) : '',
        isFinite(r.deff) && r.deff !== '' ? Number(r.deff).toFixed(3) : '',
        isFinite(r.cov) && r.cov !== '' ? Number(r.cov).toFixed(3) : '',
        r.seed, r.note].join(',');
    });
    download('运行记录_' + new Date().toISOString().slice(0, 10) + '.csv', head.concat(rows).join('\r\n'));
  });

  $('btnLedgerClear').addEventListener('click', function () {
    if (!ledgerRead().length) return;
    if (!window.confirm('清空本机保存的 ' + ledgerRead().length + ' 条运行记录？导出过的 CSV 不受影响。')) return;
    ledgerSave([]);
  });

  /* ---- 导出 CSV ---- */
  $('btnCsv').addEventListener('click', function () {
    var meta = [
      '# 抽样设计实验室 · 单次运行导出',
      '# 生成时间,' + new Date().toLocaleString('zh-CN'),
      '# 总体, N=' + pop.N + '; H=' + pop.H + '; d=' + state.d + '; s=' + state.sv + '; 层容量偏斜=' + state.skew + '; 排列=' + (state.order === 'sorted' ? '按值升序' : '随机打乱') + '; 种子=' + state.seed,
      '# 层容量, ' + pop.strata.map(function (s) { return s.count; }).join('/'),
      '# 设计, ' + state.method + '; 设定样本量=' + state.n + '; 实际样本量=' + plan.nEff + '; 群大小=' + state.clusterSize + '; 层成本比=' + state.costRatio,
      '# 重复次数, ' + sim.R + '; 运行批次=' + state.runSeq,
      '# 目标指标真值,' + tgtLabel() + ' = ' + curTruth().toFixed(6) + (state.labRr < 0.999999 ? ('; 模拟回应率=' + state.labRr + '; 权重调整=' + state.adj) : ''),
      '重复序号,估计值(' + tgtLabel() + '),标准误,区间下限,区间上限,是否覆盖真值'
    ];
    for (var i = 0; i < sim.R; i++) {
      meta.push([
        i + 1,
        sim.means[i].toFixed(6),
        Math.sqrt(sim.vars[i]).toFixed(6),
        sim.lo[i].toFixed(6),
        sim.hi[i].toFixed(6),
        sim.cov[i] ? '是' : '否'
      ].join(','));
    }
    var blob = new Blob(['\ufeff' + meta.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '抽样结果_' + state.method + '_n' + plan.nEff + '_seed' + state.seed + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  });

  /* ---- 预设对比 ---- */
  /* ---- 四种权重调整横向对比面板 ---- */
  function adjCompareKey() {
    if (!spop || !plan) return '';
    return [state.N, state.H, state.d, state.sv, state.skew, state.order, state.seed, state.method, state.n,
      state.clusterSize, state.costRatio, state.target, state.p0, state.labRr, state.biasNr, state.mnar,
      state.bCv, state.qBias, state.interval].join('|');
  }
  function runAdjCompare(Rcmp) {
    if (!spop || !plan) return;
    if (state.labRr >= 0.999999 && state.method !== 'quota') {
      adjCache = { key: '', html: '' }; renderAdjBox(); return;
    }
    var key = adjCompareKey(), nC = Rcmp || 1000;
    adjRunning = true;
    $('adjBox').innerHTML = '<h3>四种权重调整横向对比</h3><div class="kv">正在用同一批随机数跑 4 × ' + nC + ' 次模拟…</div>';
    setTimeout(function () {
      try {
        var res = RW.compareAdjustments(spop, plan, cfgRW(), nC, (state.seed + 3301) >>> 0);
        var rows = '', names = { none: '不调整（原设计权重）', resp: '权重类别调整（组内加权）', ps: '事后分层（交叉格校准）', rake: 'Raking（边际迭代拟合）' };
        for (var i = 0; i < res.length; i++) {
          var r = res[i], isCur = r.adj === state.adj;
          rows += '<tr' + (isCur ? ' style="font-weight:600;background:#f4f1ea"' : '') + '><td style="text-align:left">' + names[r.adj] + (isCur ? '（当前）' : '') + '</td><td>' +
            (r.bias >= 0 ? '+' : '') + fmt(r.bias, 4) + '</td><td>' + (r.coverage * 100).toFixed(1) + '%</td><td>' +
            fmtHalf(r.meanWidth / 2) + '</td><td>' + fmt(r.nEffWMean, 1) + '</td><td>' + fmt(r.nEffMean, 1) + '</td></tr>';
        }
        var noneR = res[0];
        var bestB = res.reduce(function (a, b) { return Math.abs(b.bias) < Math.abs(a.bias) ? b : a; }, res[0]);
        var bestC = res.reduce(function (a, b) { return Math.abs(b.coverage - 0.95) < Math.abs(a.coverage - 0.95) ? b : a; }, res[0]);
        var interp = [];
        if (state.method === 'quota') {
          interp.push('非概率配额下，不校准偏差约 ' + fmt(noneR.bias, 3) + '（覆盖率 ' + (noneR.coverage * 100).toFixed(1) + '%）。事后分层和 raking 借外部已知边际把偏差压到 ' + fmt(res[2].bias, 3) + ' / ' + fmt(res[3].bias, 3) + '，但不能完全消除——这正是非概率样本与概率抽样的本质差别。');
          interp.push('为什么「权重类别调整」对配额偏差几乎无效？它只把权重在样本自身的三个组之间挪动（对齐样本自身的组构成），而配额偏差来自组内不同倾向的人被抽中概率不同；只有对齐外部人口边际或交叉格的事后分层与 raking 才能纠正一部分。');
        } else {
          interp.push('权重调整把偏差从 ' + fmt(noneR.bias, 4) + '（覆盖率 ' + (noneR.coverage * 100).toFixed(1) + '%）降到「' +
            names[bestB.adj].split('（')[0] + '」的 ' + fmt(bestB.bias, 4) + '；覆盖率最接近 95% 的是「' + names[bestC.adj].split('（')[0] + '」（' + (bestC.coverage * 100).toFixed(1) + '%）。');
        }
        interp.push('校正会拉大权重差异：权重有效样本量 (Σw)²/Σw² 从不调整的 ' + fmt(noneR.nEffWMean, 1) + ' 变为 raking 的 ' + fmt(res[3].nEffWMean, 1) + '（平均回应人数 ' + fmt(res[3].nEffMean, 1) + '），这部分精度代价换来了偏差下降。');
        if (state.labRr < 0.999999 && res[1].coverage < res[2].coverage - 0.04) interp.push('「权重类别调整」的点估计偏差已明显缩小，但覆盖率偏低：它的校准目标取自本次样本自身的组权重和（是随机量），而单次区间用的线性化方差没有计入这部分目标波动（实测其经验标准误明显大于名义 SE）。这也是调查实务中更推荐事后分层与 raking 的原因之一。');
        if (state.mnar > 0.4) interp.push('当前组内 MNAR 残余为 ' + state.mnar.toFixed(2) + '，辅助变量解释不了那部分偏差，覆盖率即使经过校准也回不到 95% 附近。把 MNAR 滑块拉回 0（严格 MAR）对比。');
        var html = '<h3>四种权重调整横向对比<span>共同随机数，每种 ' + nC + ' 次 · ' + methodLabel(state.method) + ' · 目标' + tgtLabel() + '</span></h3>' +
          '<div style="overflow-x:auto"><table class="tbl" style="margin-top:4px"><tr><th style="text-align:left">权重调整方式</th><th>模拟偏差</th><th>区间覆盖率</th><th>平均半宽</th><th>权重有效样本量</th><th>平均回应数</th></tr>' +
          rows + '</table></div>' +
          '<div class="sub2" style="margin-top:6px">' + interp.map(function (t) { return '<div style="margin-top:3px">' + t + '</div>'; }).join('') + '</div>' +
          '<div style="margin-top:8px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
          '<button class="btn ghost" id="btnAdjRerun" style="padding:4px 10px;font-size:12px">立即重算对比</button>' +
          '<span class="sub2">参数停下后会自动刷新本表，也可直接点击左侧「无回答权重调整」切换查看。</span></div>';
        adjCache = { key: key, html: html };
        renderAdjBox();
      } catch (e) {
        $('adjBox').innerHTML = '<h3>四种权重调整横向对比</h3><div class="flag">对比计算出错：' + e.message + '</div>';
      } finally {
        adjRunning = false;
      }
    }, 30);
  }
  function scheduleAdjCompare(ms) {
    if (state.labRr >= 0.999999 && state.method !== 'quota') { renderAdjBox(); return; }
    if (adjTimer) clearTimeout(adjTimer);
    adjTimer = setTimeout(function () {
      adjTimer = null;
      if (!adjRunning && adjCache.key !== adjCompareKey()) runAdjCompare(1000);
    }, ms == null ? 650 : ms);
  }
  function renderAdjBox() {
    var box = $('adjBox');
    if (!box) return;
    var need = state.labRr < 0.999999 || state.method === 'quota';
    if (!need) { if (box.innerHTML) box.innerHTML = ''; return; }
    if (adjCache.html && adjCache.key === adjCompareKey()) box.innerHTML = adjCache.html;
    else if (!adjRunning) {
      if (adjCache.html) {
        box.innerHTML = adjCache.html.replace('<h3>四种权重调整横向对比', '<h3>四种权重调整横向对比（参数已改，刷新中）');
      } else {
        box.innerHTML = '<h3>四种权重调整横向对比</h3><div class="kv">参数已就绪，即将自动计算（4 × 1000 次模拟），也可点下方按钮立即开始。</div>' +
          '<div style="margin-top:6px"><button class="btn ghost" id="btnAdjRerun" style="padding:4px 10px;font-size:12px">立即运行四种调整对比</button></div>';
      }
      scheduleAdjCompare(650);
    }
  }
  $('adjBox').addEventListener('click', function (e) {
    if (e.target && e.target.id === 'btnAdjRerun') runAdjCompare(1500);
  });

  var PRESETS = [
    { H: 3, d: 3, sv: 0.5, skew: 0, order: 'random', method: 'strat_prop', n: 120, clusterSize: 20, tol: 0.2 },
    { H: 3, d: 3, sv: 0.5, skew: 0, order: 'sorted', method: 'cluster', n: 120, clusterSize: 20, tol: 0.2 },
    { H: 3, d: 3, sv: 0.8, skew: 0, order: 'random', method: 'strat_neyman', n: 120, clusterSize: 20, tol: 0.2 },
    { H: 3, d: 3, sv: 0.5, skew: 0, order: 'sorted', method: 'sys', n: 120, clusterSize: 20, tol: 0.2 },
    { H: 3, d: 3, sv: 0.5, skew: 0, order: 'random', method: 'strat_cost', n: 120, clusterSize: 20, costRatio: 9, tol: 0.2 },
    { H: 3, d: 3, sv: 0.5, skew: 0, order: 'random', method: 'srs_wor', n: 120, clusterSize: 20, tol: 0.15 },
    { H: 12, d: 5, sv: 0.5, skew: 0, order: 'random', method: 'strat_neyman', n: 120, clusterSize: 20, N: 5000, tol: 0.2 },
    { H: 6, d: 3, sv: 0.5, skew: 1, order: 'random', method: 'strat_prop', n: 120, clusterSize: 20, N: 5000, tol: 0.2 }
  ];

  function setSeg(id, val) {
    Array.prototype.forEach.call($(id).children, function (c) {
      c.classList.toggle('on', c.dataset.v === String(val));
    });
  }

  var EXT_DEFAULTS = { target: 'mean', interval: 'wald', p0: 0.32, labRr: 1, biasNr: 0.5, mnar: 0.15, adj: 'none', bCv: 0, qBias: 0.45 };
  PRESETS.forEach(function (p) {
    for (var k in EXT_DEFAULTS) if (!(k in p)) p[k] = EXT_DEFAULTS[k];
  });
  PRESETS.push(
    { name: '低比例事件：Wald 区间失效', target: 'prop', interval: 'wald', p0: 0.008, method: 'srs_wor', n: 200,
      H: 3, d: 3, sv: 0.5, skew: 0, order: 'random', labRr: 1, adj: 'none', tol: 0.015, stage: 'design', R: 2000 },
    { name: '住户调查：规模不等与二阶段 PPS', method: 'pps', bCv: 0.5, clusterSize: 10, n: 240, target: 'mean',
      H: 3, d: 3, sv: 0.5, skew: 0, order: 'random', labRr: 1, adj: 'none', tol: 0.25, stage: 'design', R: 2000 },
    { name: '电话调查：无回答与 raking 校准', method: 'strat_prop', labRr: 0.65, biasNr: 0.6, mnar: 0.15, adj: 'rake',
      target: 'mean', n: 180, H: 3, d: 3, sv: 0.5, skew: 0, order: 'random', bCv: 0, tol: 0.3, stage: 'design', R: 2000 },
    { name: 'MNAR：校准治不好的残余偏差', method: 'strat_prop', labRr: 0.65, biasNr: 0.7, mnar: 0.85, adj: 'rake',
      target: 'mean', n: 180, H: 3, d: 3, sv: 0.5, skew: 0, order: 'random', bCv: 0, tol: 0.3, stage: 'design', R: 2000 },
    { name: '商场拦截：非概率配额偏差', method: 'quota', qBias: 0.45, adj: 'none', target: 'mean', n: 150,
      H: 3, d: 3, sv: 0.5, skew: 0, order: 'random', labRr: 1, bCv: 0, tol: 0.25, stage: 'design', R: 2000 },
    { name: '流失随访：预调查到正式调查全流程', method: 'strat_prop', labRr: 0.6, biasNr: 0.5, mnar: 0.15, adj: 'rake',
      target: 'mean', n: 160, H: 3, d: 3, sv: 0.5, skew: 0, order: 'random', bCv: 0, tol: 0.3, stage: 'formal', pilotN: 50, rr: 0.6, _autoPilot: true }
  );

  function applyState(patch) {
    var autoP = !!(patch && patch._autoPilot);
    for (var k in patch) {
      if (Object.prototype.hasOwnProperty.call(patch, k) && k.charAt(0) !== '_') state[k] = patch[k];
    }
    $('fH').value = String(state.H);
    $('fd').value = String(state.d);
    $('fsv').value = String(state.sv);
    $('fSkew').value = String(state.skew);
    $('fN').value = String(state.N);
    $('fn').value = String(state.n);
    $('fb').value = String(state.clusterSize);
    $('fc').value = String(state.costRatio);
    $('fTol').value = String(state.tol);
    setSeg('segOrder', state.order);
    setSeg('segR', state.R);
    setSeg('methods', state.method);
    setSeg('segStage', state.stage);
    refresh();
    if (autoP) { runPilotExt(); refresh(); }
    if (state.labRr < 0.999999 || state.method === 'quota') scheduleAdjCompare(60);
  }

  $('tryGrid').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-preset]');
    if (!b) return;
    applyState(PRESETS[Number(b.dataset.preset)]);
  });

  /* ---- 尺寸变化 ---- */
  var rzTimer = null;
  window.addEventListener('resize', function () {
    clearTimeout(rzTimer);
    rzTimer = setTimeout(function () {
      drawPop(); drawDist(); drawCI(); drawSE();
    }, 160);
  });

  refresh();
})();
