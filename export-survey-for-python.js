/* 导出扩展总体与方案，供 Python（numpy/scipy）独立重写抽样、权重调整与方差估计进行交叉复核 */
const SL = require('./sampling-core.js');
const RW = require('./survey-engine.js');
const fs = require('fs');

const N = 5000, H = 3, b = 10;
const pop = SL.buildPopulation({ N, H, d: 3, sv: 0.5, sigma: 1, mu: 100, order: 'random', seed: 42, clusterSize: b });
const sp = RW.enrich(pop, { seed: 42, p0: 0.32, rr: 0.7, biasNr: 0.8, mnar: 0.15, qBias: 0.3, bCv: 0 });

const ppsPlan = RW.makePlan(sp, RW.normCfg({ method: 'pps', n: 240, clusterSize: b }));
const ppsTh = RW.theory(sp, ppsPlan, RW.normCfg({ method: 'pps', n: 240, clusterSize: b }));

fs.writeFileSync('survey_for_py.json', JSON.stringify({
  N: sp.N, H: sp.H, clusterSize: b,
  muTrue: sp.muTrue, pTrue: sp.pTrue,
  y: Array.from(sp.y, v => Number(v.toFixed(12))),
  z: Array.from(sp.z),
  layer: Array.from(sp.layer),
  grp: Array.from(sp.grp),
  grpPop: sp.grpPop,
  hgPop: sp.hgPop,
  phi: Array.from(sp.phi, v => Number(v.toFixed(12))),
  qWeight: Array.from(sp.qWeight, v => Number(v.toFixed(12))),
  uGroup: Array.from(sp.uGroup),
  nGroupsH: sp.hGroups.map(g => g.length),
  strata: sp.strata.map(s => ({ count: s.count, mean: s.mean, sd: s.sd })),
  jsTheoryCheck: {
    pTrue: sp.pTrue, zVar1: sp.zVar1, nrBiasTheoryMean: sp.nrBiasTheoryMean,
    nrBiasTheoryStratMean: sp.nrBiasTheoryStratMean, ppsV: ppsTh.v, ppsSE: ppsTh.se,
    mh: Array.from(ppsPlan.mh), bDraw: ppsPlan.b
  }
}, null, 0));
console.log('已导出 survey_for_py.json，N=' + N + '，PPS mh=' + Array.from(ppsPlan.mh).join(','));


/* 同时生成 Python 独立模拟对比用的 JS 目标（n=200 SRS / n=180 分层比例，R=12000，种子 909）
   这样 fresh clone 后只需 node export-survey-for-python.js 再 python3 verify-survey-py.py */
const jsTargets = {};
for (const m of ['srs_wor', 'strat_prop']) {
  for (const adj of ['none', 'resp', 'ps', 'rake']) {
    const nDraw = m === 'srs_wor' ? 200 : 180;
    const cR = RW.normCfg({
      method: m, n: nDraw, target: 'mean', rr: 0.7, biasNr: 0.8, adj: adj,
      qBias: 0.3, bCv: 0, clusterSize: 10, costRatio: 3
    });
    const pR = RW.makePlan(sp, cR);
    const sR = RW.simulate(sp, pR, cR, 12000, 909);
    jsTargets[m + '_' + adj] = { bias: sR.bias, empSE: sR.empSE, cov: sR.coverage };
  }
}
fs.writeFileSync('py_js_nr_targets.json', JSON.stringify(jsTargets, null, 2));
console.log('已导出 py_js_nr_targets.json（8 组 JS 模拟目标）');
