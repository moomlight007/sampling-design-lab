     预调查只抽一小批，用样本估出面标准差、设计效应和推荐样本量；
     正式调查按推荐样本量发放，可选把预调查样本并入估计。
     所有中间量都存在 pilot / rec / formal 三个对象里，渲染只读它们。 */
  var pilot = null, rec = null, formal = null, lastUnits = null;
  var pilotCtxKey = '', recCtx = '';

  function ctxKey() {
    return [state.N, state.H, state.d, state.sv, state.skew, state.order, state.seed,
      state.method, state.clusterSize, state.costRatio,
      isExt() ? ('X|' + state.target + '|' + state.interval + '|' + state.p0 + '|' + state.labRr + '|' +
        state.biasNr + '|' + state.mnar + '|' + state.adj + '|' + state.bCv + '|' + state.qBias) : ''].join('|');
  }

  /* 样本清单对应的设计条件：总体对象、方法、设定样本量、群大小、成本比、权重调整或回应参数任一改变，
     旧清单就不再代表当前方案，导出前必须重抽，不能拿旧位置索引去新总体里取值。 */
  function sampleCtxKey() {
    return [state.method, state.n, state.clusterSize, state.costRatio, state.target,
      state.labRr, state.adj, isExt() ? 'X' : 'B'].join('|');
  }

  /* 推荐样本量只依赖预调查的离散度估计 est 与目标半宽 tol / 发放回应率，不依赖 tol 重抽预调查。
     用户只拖 tol 或响应率滑块时，用同一份 pilot.est 原地重算 rec，避免界面写着新半宽却按旧样本量发放。 */
  function recCtxKey() {
    var rU = isExt() ? (pilot && pilot.useRr != null ? pilot.useRr : respRateForIssue()) : state.rr;
    return [isExt() ? 'X' : 'B', state.method, state.tol, Number(rU).toFixed(6)].join('|');
  }

  function computeRec() {
    if (!pilot || !pilot.est) return;
    if (isExt()) {
      var rU = respRateForIssue();
      pilot.useRr = rU;
      rec = RW.recommendN(spop, cfgRW(), pilot.est, state.tol, rU);
    } else {
      rec = SL.recommendN(pop, state.method, pilot.est, state.tol, state.clusterSize, state.costRatio, state.rr);
    }
    recCtx = recCtxKey();
  }

  function syncRec() {
    if (pilot && recCtx !== recCtxKey()) computeRec();
  }

  function runPilot() {
    if (isExt()) { runPilotExt(); return; }
    var planP = SL.pilotPlan(pop, state.method, state.pilotN, state.clusterSize, state.costRatio);
    var tr = SL.pilotDraw(pop, planP, (state.seed + 8001 + state.runSeq * 131) >>> 0);
    var est = SL.pilotEstimate(pop, tr);
    pilot = { tr: tr, plan: planP, est: est, ctx: ctxKey() };
    rec = SL.recommendN(pop, state.method, est, state.tol, state.clusterSize, state.costRatio, state.rr);
    recCtx = recCtxKey();
    formal = null;
    lastUnits = { tr: tr, plan: planP, tag: 'pilot', popRef: pop, ctx: sampleCtxKey() };
    pilotCtxKey = pilot.ctx;
    ledgerPush({
      stage: '预调查', method: state.method, n: tr.nEff, nIssue: rec.nIssue,
      ybar: tr.ybar, se: Math.sqrt(tr.v), deff: est.deff, cov: '', note: 'pilot ' + tr.nEff
    });
  }

  function runFormal() {
    if (isExt()) { runFormalExt(); return; }
    if (!pilot || pilot.ctx !== ctxKey()) runPilot();
    else syncRec();
    var fPlan = SL.makePlan(pop, state.method, rec.nEff, state.clusterSize, state.costRatio);
    var fSim = SL.simulate(pop, fPlan, state.R, (state.seed + 9109 + state.runSeq * 977) >>> 0);
    var fOne = SL.pilotDraw(pop, fPlan, (state.seed + 6067 + state.runSeq * 53) >>> 0);
    var merged = state.merge
      ? SL.combineTrial({ ybar: pilot.tr.ybar, v: pilot.tr.v, n: pilot.tr.nEff },
        { ybar: fOne.ybar, v: fOne.v, n: fOne.nEff })
      : null;
    formal = { plan: fPlan, sim: fSim, one: fOne, merged: merged };
    lastUnits = { tr: fOne, plan: fPlan, tag: 'formal', popRef: pop, ctx: sampleCtxKey() };
    ledgerPush({
      stage: '正式调查', method: state.method, n: fOne.nEff, nIssue: rec.nIssue,
      ybar: merged ? merged.ybar : fOne.ybar,
      se: Math.sqrt(merged ? merged.v : fOne.v),
      deff: rec.plan ? SL.theory(pop, fPlan).deff : '', cov: fSim.coverage,
      note: merged ? '并入预调查 ' + pilot.tr.nEff + ' 个' : '仅正式样本'
    });
  }

  /* ---- 扩展情境下的预调查 → 正式调查闭环 ---- */
  function respRateForIssue() {
    return state.labRr < 0.999999 ? Math.max(0.2, Math.min(1, spop.meanPhi)) : state.rr;
  }

  function runPilotExt() {
    ensureSpop();
    var seed = (state.seed + 8001 + state.runSeq * 131) >>> 0;
    var pd = RW.pilotDraw(spop, cfgRW(), state.pilotN, seed), tr = pd.tr, planP = pd.plan;
    var posD = tr.drawnPos, rFlag = tr.drawnResp, wF = tr.drawnW, i, h;
    var nhTaken = [], nhResp = [], sdArr = [], pArr = [], meanArr = [];
    for (h = 0; h < spop.H; h++) { nhTaken[h] = 0; nhResp[h] = 0; }
    for (i = 0; i < posD.length; i++) nhTaken[spop.layer[posD[i]]]++;
    for (h = 0; h < spop.H; h++) {
      var s0 = 0, sw = 0, sw2 = 0, sy = 0, nR = 0, idxH = spop.strata[h].idx;
      for (i = 0; i < posD.length; i++) {
        var p = posD[i];
        if (spop.layer[p] !== h) continue;
        if (!rFlag[i]) continue;
        nR++;
        var wv = Math.max(1e-9, wF[i]);
        sw += wv; sy += wv * (state.target === 'prop' ? spop.z[p] : spop.y[p]);
      }
      var mH = sw > 0 ? sy / sw : (state.target === 'prop' ? spop.zStrata[h].mean : spop.strata[h].mean);
      var ss = 0;
      for (i = 0; i < posD.length; i++) {
        var p2 = posD[i];
        if (spop.layer[p2] !== h || !rFlag[i]) continue;
        var dv = (state.target === 'prop' ? spop.z[p2] : spop.y[p2]) - mH;
        ss += Math.max(1e-9, wF[i]) * dv * dv;
      }
      nhResp[h] = nR;
      var varH = nR >= 2 && sw > 0 ? ss / sw : (state.target === 'prop' ? spop.zStrata[h].var1 : spop.strata[h].sd * spop.strata[h].sd);
      sdArr.push(Math.sqrt(Math.max(1e-8, varH)));
      pArr.push(state.target === 'prop' ? Math.max(0.005, Math.min(0.995, mH)) : 0);
      meanArr.push(mH);
    }
    var nRespAll = Math.max(1, tr.nEff);
    var pHatAll = 0, sAll = 0;
    for (h = 0; h < spop.H; h++) {
      var wh = spop.strata[h].count / spop.N;
      sAll += wh * sdArr[h] * sdArr[h];
      if (state.target === 'prop') pHatAll += wh * pArr[h];
    }
    sAll = Math.sqrt(sAll);
    var rUsed = respRateForIssue();
    var est = { s: sAll, sdArr: sdArr, pHat: state.target === 'prop' ? pHatAll : null, pArr: state.target === 'prop' ? pArr : null, deff: 1, nResp: tr.nEff };
    var srsSeRef = (state.target === 'prop' ? Math.max(0.001, pHatAll * (1 - pHatAll)) : pop.varPop1) / nRespAll * (state.target === 'total' ? spop.N * spop.N : 1);
    est.deff = tr.v / Math.max(1e-12, srsSeRef);
    pilot = { tr: tr, plan: planP, est: est, ctx: ctxKey(), nhTaken: nhTaken, nhResp: nhResp, useRr: rUsed };
    computeRec();
    formal = null;
    lastUnits = { tr: tr, plan: planP, tag: 'pilot', ext: true, popRef: pop, ctx: sampleCtxKey() };
    pilotCtxKey = pilot.ctx;
    ledgerPush({
      stage: '预调查(扩展)', method: state.method, n: tr.nEff, nIssue: rec.nIssue,
      ybar: tr.ybar, se: Math.sqrt(tr.v), deff: est.deff, cov: '', note: '有效回应 ' + tr.nEff + '，抽中 ' + posD.length
    });
  }

  function runFormalExt() {
    ensureSpop();
    if (!pilot || pilot.ctx !== ctxKey()) runPilotExt();
    else syncRec();
    var cBase = cfgRW();
    var fCfg = Object.assign({}, cBase, { n: rec.nEff });
    var fPlan = RW.makePlan(spop, fCfg);
    var seedSim = (state.seed + 9109 + state.runSeq * 977) >>> 0;
    var fSim = RW.simulate(spop, fPlan, fCfg, state.R, seedSim);
    var rngF = SL.mulberry32((state.seed + 6067 + state.runSeq * 53) >>> 0);
    var fOne = RW.oneTrial(spop, fPlan, fCfg, rngF, RW.makeBuf(spop), true);
    var merged = null;
    if (state.merge && pilot.tr.v > 0 && fOne.v > 0) {
      /* 独立两批样本按逆方差合并（适用于加权/校准估计量） */
      var wP = 1 / pilot.tr.v, wQ = 1 / fOne.v;
      merged = { ybar: (wP * pilot.tr.ybar + wQ * fOne.ybar) / (wP + wQ), v: 1 / (wP + wQ), n: (pilot.tr.nEff || 1) + (fOne.nEff || 1), nA: pilot.tr.nEff, nB: fOne.nEff };
    }
    formal = { plan: fPlan, sim: fSim, one: fOne, merged: merged };
    lastUnits = { tr: fOne, plan: fPlan, tag: 'formal', ext: true, popRef: pop, ctx: sampleCtxKey() };
    ledgerPush({
      stage: '正式调查(扩展)', method: state.method, n: fOne.nEff, nIssue: rec.nIssue,
      ybar: merged ? merged.ybar : fOne.ybar, se: Math.sqrt(merged ? merged.v : fOne.v),
      deff: '', cov: fSim.coverage, note: merged ? '逆方差并入预调查（回应 ' + fOne.nEff + '/' + fOne.drawnPos.length + '）' : '仅正式样本'
    });
  }

  function renderFlowExt() {
    var el = $('flow');
    if (state.stage === 'design') { el.innerHTML = ''; return; }
    /* 跨模式切换后 pilot/formal 可能仍是另一模式的结构（基础模式 tr 无 drawnPos），不能直接读扩展字段 */
    if (!pilot || !pilot.tr.drawnPos) {
      el.innerHTML = '<h3>还没有当前模式的预调查数据</h3><div class="kv">设计模式已切换，点左边的「抽一次预调查」，或直接点正式调查（会先自动抽一批）。</div>';
      return;
    }
    ensureSpop();
    syncRec();
    var tr = pilot.tr, est = pilot.est, stale = pilot.ctx !== ctxKey(), isP = state.target === 'prop';
    var tP = SL.tCrit975(Math.max(1, tr.df || Math.max(2, tr.nEff - 1)));
    var halfP = tP * Math.sqrt(tr.v), truthV = RW.truth(spop, cfgRW());
    var dec = state.target === 'prop' ? 4 : (Math.abs(truthV) > 1000 ? 1 : 3);
    var html = '';
    if (stale) html += '<div class="flag">下面显示的是上一次预调查的结果，参数改过之后已经不作数，请重新抽一次。</div>';
    html += '<h3>预调查<span>抽中 ' + tr.drawnPos.length + ' 个，有效回应 ' + tr.nEff + ' 个</span></h3>';
    html += '<div class="kv">' +
      '<div>样本估计' + tgtLabel() + ' <b>' + fmt(tr.ybar, dec) + '</b></div>' +
      '<div>目标尺度离散度 <b>' + fmt(est.s, dec) + '</b></div>' +
      '<div>标准误 <b>' + fmt(Math.sqrt(tr.v), dec) + '</b></div>' +
      '<div>自身半宽 <b>±' + fmt(halfP, dec) + '</b></div>' +
      '<div>估计 DEFF <b>' + fmt(est.deff, 3) + '</b></div></div>';
    if (pilot.nhTaken && pilot.nhTaken.length === spop.H && spop.H <= 12) {
      var rows = '';
      for (var h = 0; h < spop.H; h++) {
        rows += '<tr><td>' + (h + 1) + '</td><td>' + spop.strata[h].count + '</td><td>' + pilot.nhTaken[h] + '</td><td>' + pilot.nhResp[h] + '</td>' +
          (isP ? '<td>' + fmt(pilot.est.pArr[h], 3) + '</td><td>' + fmt(spop.zStrata[h].mean, 3) + '</td>'
               : '<td>' + fmt(pilot.est.sdArr[h], 3) + '</td><td>' + fmt(spop.strata[h].sd, 3) + '</td>') + '</tr>';
      }
      html += '<table class="tbl"><tr><th>层</th><th>容量 N_h</th><th>抽中数</th><th>回应数</th>' + (isP ? '<th>层比例估计</th><th>层比例真值</th>' : '<th>ŝ_h</th><th>真值 S_h</th>') + '</tr>' + rows + '</table>';
    }
    if (rec) {
      var batches = Math.max(1, Math.ceil(rec.nIssue / state.batch));
      html += '<h3 style="margin-top:14px">按预调查信息规划正式调查<span>目标半宽 ±' + fmtHalf(state.tol) + '（' + tgtLabel() + '尺度），发放放大按回应率 ' + (pilot.useRr * 100).toFixed(1) + '%</span></h3>' +
        '<div class="kv"><div>需要有效样本 <b>' + rec.nEff + '</b></div><div>需要发放 <b>' + rec.nIssue + '</b></div>' +
        '<div>按 ' + state.batch + ' 一批 <b>' + batches + ' 批</b></div><div>预计半宽 <b>±' + fmtHalf(rec.halfAtN) + '</b></div></div>';
      if (!rec.reachable) html += '<div class="flag">样本量上限 500 时仍达不到目标半宽，实际只能做到 ±' + fmtHalf(rec.halfAtN) + '，请放宽目标半宽。</div>';
    }
    if (formal && formal.one && formal.one.drawnPos) {
      var o = formal.one, m = formal.merged;
      var halfO = SL.tCrit975(Math.max(1, o.df || Math.max(2, o.nEff - 1))) * Math.sqrt(o.v);
      html += '<h3 style="margin-top:14px">正式调查<span>计划发放 ' + rec.nIssue + '，单次抽中 ' + o.drawnPos.length + '，有效回应 ' + o.nEff + '</span></h3>' +
        '<div class="kv"><div>正式估计' + tgtLabel() + ' <b>' + fmt(o.ybar, dec) + '</b></div>' +
        '<div>区间半宽 <b>±' + fmt(halfO, dec) + '</b></div>' +
        '<div>是否盖住真值 <b>' + (o.lo <= truthV && truthV <= o.hi ? '是' : '否') + '</b></div>' +
        '<div>重复 ' + state.R + ' 次覆盖率 <b>' + (formal.sim.coverage * 100).toFixed(1) + '%</b></div></div>';
      if (m) {
        var halfM = SL.tCrit975(Math.max(1, o.df || Math.max(2, o.nEff - 1))) * Math.sqrt(m.v);
        html += '<div class="kv"><div>并入预调查后估计 <b>' + fmt(m.ybar, dec) + '</b></div><div>合并半宽 <b>±' + fmt(halfM, dec) + '</b></div><div>合并方式 <b>逆方差加权</b></div></div>';
      }
      var cumN = 0, cumRow = '', k = 0, done = false, tCrit = SL.tCrit975(Math.max(1, tr.df || 30));
      /* 批次表用预调查估计的层内离散度推算，与上方 rec 推荐口径保持一致 */
      var spopP = Object.assign({}, spop, {
        varPop1: pilot.est.s * pilot.est.s,
        strata: spop.strata.map(function (s, idx) {
          var o2 = Object.assign({}, s, { sd: pilot.est.sdArr[idx] });
          return o2;
        })
      });
      if (isP) { spopP.zStrata = spop.zStrata.map(function (zs, idx) { return Object.assign({}, zs, { var1: pilot.est.pArr[idx] * (1 - pilot.est.pArr[idx]) }); }); }
      while (cumN < rec.nIssue && k < 40) {
        k += 1;
        var issue = Math.min(state.batch, rec.nIssue - cumN);
        cumN += issue;
        var effN = Math.round(cumN * pilot.useRr);
        if (effN < 2) continue;
        var cB = Object.assign({}, cfgRW(), { n: effN });
        var thB = RW.theory(spopP, RW.makePlan(spopP, cB), cB);
        var hB = tCrit * thB.se;
        if (hB <= state.tol && !done) done = true;
        cumRow += '<tr><td>' + k + '</td><td>' + cumN + '</td><td>' + effN + '</td><td>' + fmtHalf(hB) + '</td><td>' + (hB <= state.tol ? '达标' : '继续') + '</td></tr>';
      }
      html += '<table class="tbl" style="margin-top:10px"><tr><th>批次</th><th>累计发放</th><th>预计有效</th><th>预计半宽</th><th>状态</th></tr>' + cumRow + '</table>' +
        '<div class="sub2">批次表按预调查估计的层内离散度（名义方差）推算，与上方推荐样本量同一口径，不含非概率或 MNAR 残余偏差；扩展情境下合并预调查采用逆方差加权（1/v），权重和为零的异常样本会自动保护。可点上方「导出样本清单 CSV」查看本次正式调查每个抽中单元的回应与权重。</div>';
    }
    el.innerHTML = html;
  }

  /* ŝ 偏小 25% 时需要的样本量：预调查样本小，ŝ 系统性偏小的可能不为零，
     这一行是给推荐值留的余地，不是另一个"更准"的估计 */
  function sensitivityN(est) {
    var e2 = { s: est.s * 1.25 };
    if (est.sdArr) e2.sdArr = est.sdArr.map(function (v) { return v * 1.25; });
    if (est.se2 > 0) e2.se2 = est.se2 * 1.5625;   /* 方差按 1.25² 放大 */
    var pp = SL.planningPop(pop, e2);
    var sol = SL.solveN(pp, state.method, state.clusterSize, state.tol, state.costRatio);
    return sol.n;
  }

  function renderFlow() {
    if (isExt()) { renderFlowExt(); return; }
    var el = $('flow');
    if (state.stage === 'design') { el.innerHTML = ''; return; }
    if (!pilot || pilot.tr.drawnPos) {
      el.innerHTML = '<h3>还没有当前模式的预调查数据</h3><div class="kv">设计模式已切换，点左边的「抽一次预调查」，或直接点正式调查（会先自动抽一批）。</div>';
      return;
    }
    syncRec();

    var tr = pilot.tr, est = pilot.est, stale = pilot.ctx !== ctxKey();
    var halfP = SL.critValue(pop, pilot.plan).t * Math.sqrt(tr.v);
    var html = '';

    if (stale) {
      html += '<div class="flag">上面显示的是上一次预调查的结果，参数改过之后已经不作数，请重新抽一次。</div>';
    }

    html += '<h3>预调查<span>实际抽到 ' + tr.nEff + ' 个单元，单次抽样</span></h3>';
    html += '<div class="kv">' +
      '<div>样本均值 <b>' + fmt(tr.ybar, 3) + '</b></div>' +
      '<div>样本标准差 <b>' + fmt(est.s, 3) + '</b></div>' +
      '<div>标准误 <b>' + fmt(Math.sqrt(tr.v), 4) + '</b></div>' +
      '<div>自身半宽 <b>±' + fmt(halfP, 3) + '</b></div>' +
      '<div>估计 DEFF <b>' + (isFinite(est.deff) ? fmt(est.deff, 3) : '—') + '</b></div>' +
      '</div>';

    /* 逐层对照：真值列只在这里出现，实际调查中拿不到，用它看预调查估得准不准 */
    if (est.sdArr && tr.sh) {
      var rows = '', h;
      for (h = 0; h < pop.H; h++) {
        var st = pop.strata[h];
        rows += '<tr><td>' + (h + 1) + '</td><td>' + st.count + '</td><td>' + tr.nhTaken[h] + '</td>' +
          '<td>' + fmt(est.sdArr[h], 3) + '</td><td>' + fmt(st.sd, 3) + '</td>' +
          '<td>' + fmt((est.sdArr[h] / st.sd - 1) * 100, 1) + '%</td></tr>';
      }
      html += '<table class="tbl"><tr><th>层</th><th>容量 N_h</th><th>抽中 n_h</th><th>ŝ_h</th><th>真值 S_h</th><th>相对误差</th></tr>' + rows + '</table>';
      html += '<div class="sub2">真值列只为对照：实际调查里只能看到 ŝ_h，样本量就是按它算的。相对误差能直观看出预调查样本量够不够。</div>';
    }

    if (rec) {
      var batches = Math.max(1, Math.ceil(rec.nIssue / state.batch));
      html += '<h3 style="margin-top:14px">按预调查信息规划正式调查<span>目标半宽 ±' + state.tol.toFixed(2) + '，响应率 ' + (state.rr * 100).toFixed(0) + '%</span></h3>';
      html += '<div class="kv">' +
        '<div>有效样本量 <b>' + rec.nEff + '</b></div>' +
        '<div>需要发放 <b>' + rec.nIssue + '</b></div>' +
        '<div>按 ' + state.batch + ' 一批 <b>' + batches + ' 批</b></div>' +
        '<div>预计半宽 <b>±' + fmt(rec.halfAtN, 3) + '</b></div>' +
        '</div>';
      if (!rec.reachable) html += '<div class="flag">有效样本量上限 500 时仍达不到 ±' + state.tol.toFixed(2) + '，实际只能做到 ±' + fmt(rec.halfAtN, 3) + '。放宽目标或换更省的设计。</div>';
      else if (rec.capped) html += '<div class="sub2">样本量下限就已达标（层数少、总体小），推荐值取的是能估出方差的最小样本量。</div>';
      if (est.sdArr) {
        var minNh = Math.min.apply(null, pilot.tr.nhTaken);
        if (minNh < 4) html += '<div class="flag">每层最少的只有 ' + minNh + ' 个样本。用这么少的点估 ŝ_h，中位数只有真值的六成上下（见上表相对误差），DEFF 与推荐样本量都会跟着偏小，这批数只能当起点。</div>';
      }
      var nUp = sensitivityN(est);
      if (isFinite(nUp) && nUp > rec.nEff * 1.001) {
        html += '<div class="kv"><div>ŝ 若偏小 25%，要 <b>' + nUp + '</b> 个有效样本</div><div>（当前推荐 ' + rec.nEff + '）</div></div>';
      }
      html += '<div class="sub2">有效样本量按设计效应折算（复杂设计需要的样本是简单随机的 DEFF 倍），发放量再除以响应率。预调查只抽了几十个单元，DEFF 与 ŝ 本身带误差，正式调查跑完要看实测覆盖率是否还在 95% 附近，不够就加批次。</div>';
    }

    if (formal && formal.one && !formal.one.drawnPos) {
      var o = formal.one, m = formal.merged;
      var halfO = SL.critValue(pop, formal.plan).t * Math.sqrt(o.v);
      html += '<h3 style="margin-top:14px">正式调查<span>发放 ' + rec.nIssue + '，有效 ' + o.nEff + '，重复 ' + state.R + ' 次</span></h3>';
      html += '<div class="kv">' +
        '<div>正式样本均值 <b>' + fmt(o.ybar, 3) + '</b></div>' +
        '<div>区间 <b>±' + fmt(halfO, 3) + '</b></div>' +
        '<div>是否盖住真值 <b>' + (Math.abs(o.ybar - pop.muTrue) <= halfO ? '是' : '否') + '</b></div>' +
        '<div>重复 ' + state.R + ' 次覆盖率 <b>' + (formal.sim.coverage * 100).toFixed(1) + '%</b></div>' +
        '</div>';
      if (m) {
        var halfM = SL.critValue(pop, formal.plan).t * Math.sqrt(m.v);
        html += '<div class="kv"><div>并入预调查后均值 <b>' + fmt(m.ybar, 3) + '</b></div><div>合并区间 <b>±' + fmt(halfM, 3) + '</b></div>' +
          '<div>合并样本 <b>' + m.n + '</b>（' + m.nA + ' + ' + m.nB + '）</div>' +
          '</div>';
      }
      /* 批次追加：按累计有效样本算半宽，看第几批达标 */
      var cumN = 0, cumRow = '', k = 0, done = false;
      var tCrit = SL.critValue(pop, formal.plan).t;
      while (cumN < rec.nIssue && k < 40) {
        k += 1;
        var issue = Math.min(state.batch, rec.nIssue - cumN);
        cumN += issue;
        var effN = Math.round(cumN * state.rr);
        if (effN < 2) continue;
        var seB = Math.sqrt(SL.theory(pop, SL.makePlan(pop, state.method, Math.max(2, effN), state.clusterSize, state.costRatio)).v);
        var hB = tCrit * seB;
        if (hB <= state.tol && !done) done = true;
        cumRow += '<tr><td>' + k + '</td><td>' + cumN + '</td><td>' + effN + '</td><td>' + fmt(hB, 3) + '</td><td>' + (hB <= state.tol ? '达标' : '继续') + '</td></tr>';
      }
      html += '<table class="tbl" style="margin-top:10px"><tr><th>批次</th><th>累计发放</th><th>累计有效</th><th>预计半宽</th><th>状态</th></tr>' + cumRow + '</table>';
      html += '<div class="sub2">批次表按当前设计的理论方差估，实际执行时每批做完用真实响应率替换 ' + (state.rr * 100).toFixed(0) + '% 再算下一批，这就是事后追加样本的做法。</div>';
    }

    el.innerHTML = html;
  }

  /* ---- 运行记录（localStorage） ---- */
  var LEDGER_KEY = 'sldlab.ledger.v1';
  var ledgerMem = null;

  function ledgerRead() {
    if (ledgerMem) return ledgerMem;
    try {
      var s = localStorage.getItem(LEDGER_KEY);
      ledgerMem = s ? JSON.parse(s) : [];
    } catch (e) { ledgerMem = []; }
    return ledgerMem || [];
  }

  function ledgerSave(arr) {
    ledgerMem = arr;
    try { localStorage.setItem(LEDGER_KEY, JSON.stringify(arr)); } catch (e) { /* 无痕模式写不进去，留在内存里 */ }
    renderLedgerLabel();
  }

  function ledgerPush(r) {
    var a = ledgerRead().slice();
    a.push({
      t: new Date().toLocaleString('zh-CN', { hour12: false }),
      stage: r.stage, method: r.method, N: state.N, H: state.H, skew: state.skew,
      d: state.d, sv: state.sv, n: r.n, nIssue: r.nIssue, ybar: r.ybar, se: r.se,
      deff: r.deff, cov: r.cov, seed: state.seed, note: r.note || ''
    });
    if (a.length > 50) a = a.slice(a.length - 50);
    ledgerSave(a);
  }

  function renderLedgerLabel() {
    var n = ledgerRead().length;
    $('vLedger').textContent = n + ' 条';
  }

  /* ---- 下载工具 ---- */
  function download(name, text, mime, withBom) {
    var blob = new Blob([(withBom === false ? '' : '\ufeff') + text], { type: (mime || 'text/csv') + ';charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }

  function methodLabel(m) {
    var map = {
      srs_wor: '简单随机无放回', srs_wr: '简单随机有放回', strat_prop: '分层比例',
      strat_neyman: '分层内曼', strat_cost: '分层成本最优', cluster: '整群', sys: '系统',
      pps: '二阶段PPS', quota: '配额抽样'
    };
    return map[m] || m;
  }

  /* 样本清单：单元位置、所属层、群号、观测值、入样概率与权重。
     layer 在总体里是 0 起，导出时换成 1 起，与界面层号对齐；
     整群是抽群全查，单元入样概率等于群被抽中的比例 m/M，权重取 M/m，其余等概率设计用 N/n。 */
  function unitRows(u) {
    var tr = u.tr, planU = u.plan, rows = [], i;
    if (tr && tr.drawnPos) {
      for (i = 0; i < tr.drawnPos.length; i++) {
        var p = tr.drawnPos[i], h0 = pop.layer[p], gIdx = tr.drawnGrp ? tr.drawnGrp[i] : 0;
        /* 扩展总体在层内切群，真实群编号在 spop.uGroup；不能用全局 floor(p/clusterSize) 估算 */
        var gNo = (spop && spop.uGroup) ? (spop.uGroup[p] + 1) : (Math.floor(p / pop.clusterSize) + 1);
        rows.push([i + 1, p + 1, h0 + 1, gNo,
          (spop && spop.grpNames) ? spop.grpNames[gIdx] : ('组' + (gIdx + 1)),
          pop.y[p].toFixed(6), (spop ? spop.z[p] : 0),
          tr.drawnW0[i].toFixed(4), tr.drawnResp[i] ? 1 : 0, tr.drawnW[i].toFixed(4)].join(','));
      }
      return rows;
    }
    var nEff = Math.max(1, planU.nEff);
    var wDefault = pop.N / nEff;
    if (planU.method === 'cluster' && planU.m > 0 && planU.M > 0) wDefault = planU.M / planU.m;
    for (i = 0; i < tr.idx.length; i++) {
      var pos = tr.idx[i], h0 = pop.layer[pos];
      var w = wDefault;
      if (planU.nh) {
        w = pop.strata[h0].count / Math.max(1, planU.nh[h0]);
      }
      rows.push([i + 1, pos + 1, h0 + 1, Math.floor(pos / pop.clusterSize) + 1,
        pop.y[pos].toFixed(6), (1 / w).toFixed(8), w.toFixed(4)].join(','));
    }
    return rows;
  }

  /* ---- 状态约束与标签同步 ---- */

