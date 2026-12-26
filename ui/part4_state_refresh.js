  function clampState() {
    state.N = Math.max(200, Math.min(20000, Math.round(state.N / 100) * 100));
    /* 层数上限随 N 走：每层至少 40 个单元，最多 24 层 */
    var hMax = SL.maxLayers(state.N);
    if (state.H > hMax) state.H = hMax;
    if (state.H < 1) state.H = 1;
    var nMax = Math.min(500, Math.floor(state.N * 0.5));
    /* 每层至少 2 个样本，否则层内方差无法估计；下限随层数抬高 */
    var nMin = Math.min(nMax, Math.max(8, 2 * state.H));
    if (state.n > nMax) state.n = nMax;
    if (state.n < nMin) state.n = nMin;
    if (['mean', 'prop', 'total'].indexOf(state.target) < 0) state.target = 'mean';
    if (['wald', 'wilson'].indexOf(state.interval) < 0) state.interval = 'wald';
    if (['none', 'resp', 'ps', 'rake'].indexOf(state.adj) < 0) state.adj = 'none';
    state.p0 = Math.max(0.004, Math.min(0.5, Number(state.p0) || 0.32));
    state.labRr = Math.max(0, Math.min(1, isNaN(Number(state.labRr)) ? 1 : Number(state.labRr)));
    state.biasNr = Math.max(0, Math.min(1, Number(state.biasNr) || 0));
    state.mnar = Math.max(0, Math.min(1, Number(state.mnar) || 0));
    state.bCv = Math.max(0, Math.min(0.8, Number(state.bCv) || 0));
    state.qBias = Math.max(-1, Math.min(1, isNaN(Number(state.qBias)) ? 0.45 : Number(state.qBias)));
    if (!(state.tol > 0)) state.tol = state.target === 'prop' ? 0.04 : (state.target === 'total' ? 1200 : 0.2);
    state.tol = state.target === 'prop' ? Math.max(0.004, Math.min(0.3, state.tol))
      : (state.target === 'total' ? Math.max(20, Math.min(50000, state.tol)) : Math.max(0.01, Math.min(2, state.tol)));
    state.skew = Math.max(0, Math.min(1, Number(state.skew) || 0));
    state.costRatio = Math.max(1, Math.min(9, Number(state.costRatio) || 1));
    var bMax = Math.min(100, Math.floor(state.N / 8));
    if (state.clusterSize > bMax) state.clusterSize = Math.max(2, bMax);
    if (state.clusterSize < 2) state.clusterSize = 2;
    /* 预调查样本量的可调范围随设计与层数走：整群按群数（3–40），分层至少每层 2 个 */
    var isCl = state.method === 'cluster';
    var pMin = isCl ? 3 : Math.max(10, 2 * state.H);
    var pMax = isCl ? Math.min(40, Math.ceil(state.N / state.clusterSize)) : Math.min(200, Math.floor(state.N * 0.5));
    state.pilotN = Math.round(Number(state.pilotN) || 40);
    if (state.pilotN < pMin) state.pilotN = pMin;
    if (state.pilotN > pMax) state.pilotN = pMax;
    /* 没手动调过预调查规模时，跟着层数走：每层 4 个是 ŝ_h 勉强能用的下限 */
    if (state.pilotAuto && state.stage !== 'design' && state.method !== 'cluster') {
      var need4 = Math.min(4 * state.H, pMax);
      if (state.pilotN < need4) state.pilotN = need4;
    }
    state.rr = Math.max(0.4, Math.min(1, Number(state.rr) || 0.8));
    state.batch = Math.max(20, Math.min(300, Math.round(state.batch / 10) * 10));
    state.merge = !!state.merge;
  }

  function syncLabels() {
    var hMax = SL.maxLayers(state.N);
    $('fH').max = String(hMax);
    $('vH').textContent = state.H + (hMax < 24 ? ' / ' + hMax : '');
    $('vD').textContent = state.d.toFixed(1) + ' σ';
    $('vS').textContent = state.sv.toFixed(2);
    $('vSkew').textContent = state.skew === 0 ? '等容量' : state.skew.toFixed(2);
    $('vN').textContent = String(state.N);
    $('vn').textContent = String(state.n);
    $('vb').textContent = String(state.clusterSize);
    $('vTol').textContent = fmtHalf(state.tol);

    $('hintN').textContent = '抽样比 n/N = ' + (state.n / state.N * 100).toFixed(1) + '%' +
      (state.method === 'pps' && plan && plan.nEff !== state.n ? '；PPS 含层抽次下限，实际计划抽中约 ' + plan.nEff + ' 单元' : '');
    var M = Math.ceil(state.N / state.clusterSize);
    var lastSize = state.N - (M - 1) * state.clusterSize;
    $('hintB').textContent = lastSize === state.clusterSize
      ? '共 ' + M + ' 个群，每群 ' + state.clusterSize + ' 个'
      : '共 ' + M + ' 个群，末群 ' + lastSize + ' 个';

    $('fld_d').className = 'field' + (state.H === 1 ? ' disabled' : '');
    $('fld_sv').className = 'field' + (state.H === 1 ? ' disabled' : '');
    $('fld_skew').className = 'field' + (state.H === 1 ? ' disabled' : '');
    $('hintSkew').textContent = state.H === 1
      ? '只有一层时层容量分布没有意义'
      : '各层容量是否相等，0 等容量；越大越偏斜，首层可占掉一半以上';
    $('fld_b').style.display = (state.method === 'cluster' || state.method === 'pps') ? '' : 'none';
    $('fld_cost').style.display = state.method === 'strat_cost' ? '' : 'none';
    $('vc').textContent = state.costRatio.toFixed(1);

    var fn = $('fn');
    fn.max = String(Math.min(500, Math.floor(state.N * 0.5)));
    fn.min = String(Math.min(Number(fn.max), Math.max(8, 2 * state.H)));
    if (Number(fn.value) !== state.n) fn.value = String(state.n);
    var fb = $('fb');
    fb.max = String(Math.min(100, Math.floor(state.N / 8)));
    if (Number(fb.value) !== state.clusterSize) fb.value = String(state.clusterSize);
    var fc = $('fc');
    if (Number(fc.value) !== state.costRatio) fc.value = String(state.costRatio);

    $('fH').value = String(state.H);
    $('fd').value = String(state.d);
    $('fsv').value = String(state.sv);
    $('fSkew').value = String(state.skew);
    $('fN').value = String(state.N);

    /* 调查阶段相关的控件 */
    $('vPilotN').textContent = String(state.pilotN);
    $('vRr').textContent = (state.rr * 100).toFixed(0) + '%';
    $('vTol2').textContent = state.tol.toFixed(2);
    $('vBatch').textContent = String(state.batch);
    $('fPilotN').value = String(state.pilotN);
    $('fPilotN').min = String(state.method === 'cluster' ? 3 : Math.max(10, 2 * state.H));
    $('fPilotN').max = String(state.method === 'cluster'
      ? Math.min(40, Math.ceil(state.N / state.clusterSize))
      : Math.min(200, Math.floor(state.N * 0.5)));
    $('fRr').value = String(Math.round(state.rr * 100));
    $('fTol2').value = String(state.tol);
    $('fBatch').value = String(state.batch);
    /* 扩展控件数值与显隐 */
    $('fP0').value = String(state.p0); $('vP0').textContent = state.p0.toFixed(3);
    $('fBCv').value = String(state.bCv); $('vBCv').textContent = state.bCv.toFixed(2);
    $('fQBias').value = String(state.qBias); $('vQBias').textContent = state.qBias.toFixed(2);
    $('fLabRr').value = String(Math.round(state.labRr * 100)); $('vLabRr').textContent = Math.round(state.labRr * 100) + '%';
    $('fBiasNr').value = String(state.biasNr); $('vBiasNr').textContent = state.biasNr.toFixed(2);
    $('fMnar').value = String(state.mnar); $('vMnar').textContent = state.mnar.toFixed(2);
    var show = function (id, on) { $(id).style.display = on ? '' : 'none'; };
    show('fld_p0', state.target === 'prop');
    show('fld_interval', state.target === 'prop');
    show('fld_bcv', state.method === 'cluster' || state.method === 'pps');
    show('fld_qbias', state.method === 'quota');
    show('fld_biasnr', state.labRr < 0.999999);
    show('fld_mnar', state.labRr < 0.999999);
    show('fld_adj', true);
    setSeg('segTarget', state.target);
    setSeg('segInterval', state.interval);
    setSeg('segAdj', state.adj);
    setSeg('methods', state.method);
    if (state.method === 'pps') {
      $('hintB').textContent = '每次抽中群后在群内抽 ' + state.clusterSize + ' 个单元；样本量 n 折算为抽群抽次';
    }
    var tMn = state.target === 'prop' ? 0.01 : (state.target === 'total' ? 100 : 0.01);
    var tMx = state.target === 'prop' ? 0.15 : (state.target === 'total' ? 8000 : 1);
    var tSt = state.target === 'prop' ? 0.005 : (state.target === 'total' ? 100 : 0.01);
    var tMn2 = state.target === 'prop' ? 0.01 : (state.target === 'total' ? 100 : 0.02);
    if (state.tol < tMn || state.tol > tMx) {
      state.tol = state.target === 'prop' ? 0.04 : (state.target === 'total' ? 1200 : 0.2);
    }
    var fT1 = $('fTol'), fT2 = $('fTol2');
    fT1.min = tMn; fT1.max = tMx; fT1.step = tSt; fT1.value = String(Math.max(tMn, Math.min(tMx, state.tol)));
    fT2.min = tMn2; fT2.max = tMx; fT2.step = tSt; fT2.value = String(Math.max(tMn2, Math.min(tMx, state.tol)));
    $('vTol').textContent = fmtHalf(state.tol); $('vTol2').textContent = fmtHalf(state.tol);
    $('fMerge').checked = state.merge;
    $('pilotBox').style.display = state.stage === 'design' ? 'none' : '';
    $('formalBox').style.display = state.stage === 'formal' ? '' : 'none';
    $('labPilotN').textContent = state.method === 'cluster' ? '预调查群数' : (state.method === 'pps' ? '预调查目标样本量' : '预调查样本量');
    $('hintPilotN').textContent = state.method === 'cluster'
      ? '按群数计，每群 ' + state.clusterSize + ' 个；少于 5 群时群间方差估不准'
      : (state.method === 'pps' ? '按目标抽中单元数计；受每层抽次方差下限保护，实际抽中数见结果区' : '至少覆盖每层 2 个，否则层内方差估不出来');
    $('hintStage').textContent = state.stage === 'design'
      ? '设计阶段只调参数、看重复抽样的分布；预调查抽一小批估离散程度与设计效应；正式调查按推荐样本量发放，并可与预调查样本合并。'
      : (state.stage === 'pilot'
        ? '预调查阶段：抽一小批估 ŝ_h 与设计效应，据此反解正式调查要多少有效样本、要发放多少份。'
        : '正式调查阶段：按推荐样本量发放，可把预调查样本并入估计，并给出分批追加的计划。');
  }

  /* ---- 主刷新 ---- */
  /* 总体只在参数变化时重建；预调查、正式调查按钮在 rAF 之前触发，也要先保证 pop 是新参数对应的那一份 */
  function ensurePop() {
    var key = [state.N, state.H, state.d, state.sv, state.skew, state.order, state.seed, state.clusterSize].join('|');
    if (key !== popKey) {
      pop = SL.buildPopulation({
        N: state.N, H: state.H, d: state.d, sv: state.sv, skew: state.skew, sigma: 1, mu: 100,
        order: state.order, seed: state.seed, clusterSize: state.clusterSize
      });
      popKey = key;
      seCache = { key: '', data: null };
    }
  }

  function refresh() {
    clampState();
    ensurePop();

    ensureSpop();
    if (isExt()) {
      plan = RW.makePlan(spop, cfgRW());
      th = RW.theory(spop, plan, cfgRW());
      sim = RW.simulate(spop, plan, cfgRW(), state.R, (state.seed + 1000 + state.runSeq * 7777) >>> 0);
    } else {
      plan = SL.makePlan(pop, state.method, state.n, state.clusterSize, state.costRatio);
      th = SL.theory(pop, plan);
      sim = SL.simulate(pop, plan, state.R, (state.seed + 1000 + state.runSeq * 7777) >>> 0);
    }

    syncLabels();
    renderStats();
    renderTol();
    renderNotes();
    renderFlow();
    drawPop();
    drawDist();
    drawCI();
    drawSE();
    renderAdjBox();
  }

  var pending = false;
  function schedule() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(function () {
      pending = false;
      refresh();
    });
  }

  /* ---- 事件绑定 ---- */

