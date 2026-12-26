/* 预调查 → 正式调查 闭环检验
 * 做法：同一份总体，用 200 个不同种子各做一次预调查，得到 200 个\"推荐有效样本量\"；
 * 取分位数上的三个规模各做 3000 次正式调查，看覆盖率是否仍在 95% 附近。
 * 结果写入 pilot_result.json，由 gen-verify.py 排进 VERIFY.md 第六节。 */
var SL = require('./sampling-core.js');
var fs = require('fs');

function quantile(a, q) {
  var b = a.slice().sort(function (x, y) { return x - y; });
  var i = (b.length - 1) * q;
  var lo = Math.floor(i), hi = Math.ceil(i);
  return b[lo] + (b[hi] - b[lo]) * (i - lo);
}
function mean(a) {
  var s = 0;
  for (var i = 0; i < a.length; i++) s += a[i];
  return s / a.length;
}

var CFG = [
  { id: 'srs', label: '简单随机', method: 'srs_wor', pilot: 40, tol: 0.2, rr: 0.8,
    pop: { N: 5000, H: 3, d: 3, sv: 0.5, seed: 2024 } },
  { id: 'strat', label: '分层内曼', method: 'strat_neyman', pilot: 48, tol: 0.2, rr: 0.8,
    pop: { N: 5000, H: 6, d: 3, sv: 0.5, skew: 0.5, seed: 2024 } },
  { id: 'cluster', label: '整群', method: 'cluster', pilot: 8, tol: 0.2, rr: 0.8,
    pop: { N: 5000, H: 3, d: 3, sv: 0.5, seed: 2024 } }
];

var N_PILOT_REP = 200, R_SIM = 3000, clusterSize = 20, costRatio = 3;
var rows = [], extra = {};

CFG.forEach(function (c) {
  var pop = SL.buildPopulation(c.pop);
  var ns = [], deffs = [], issues = [];
  for (var i = 0; i < N_PILOT_REP; i++) {
    var pl = SL.pilotPlan(pop, c.method, c.pilot, clusterSize, costRatio);
    var tr = SL.pilotDraw(pop, pl, 1000 + i * 37);
    var est = SL.pilotEstimate(pop, tr);
    var rc = SL.recommendN(pop, c.method, est, c.tol, clusterSize, costRatio, c.rr);
    ns.push(rc.nEff);
    issues.push(rc.nIssue);
    deffs.push(est.deff);
  }

  var nP10 = Math.round(quantile(ns, 0.1)), nMed = Math.round(quantile(ns, 0.5)), nP90 = Math.round(quantile(ns, 0.9));
  var deffTrue = SL.theory(pop, SL.makePlan(pop, c.method, 120, clusterSize, costRatio)).deff;

  function runAt(n) {
    var pl = SL.makePlan(pop, c.method, n, clusterSize, costRatio);
    var s = SL.simulate(pop, pl, R_SIM, 4242);
    return { cov: s.coverage, half: s.meanWidth / 2, nEff: pl.nEff };
  }
  var a = runAt(nP10), b = runAt(nMed), d = runAt(nP90);

  rows.push({
    design: c.label, method: c.method, pilot: c.pilot, tol: c.tol,
    nP10: a.nEff, nMed: b.nEff, nP90: d.nEff,
    covP10: a.cov, covMed: b.cov, covP90: d.cov,
    halfP10: a.half, halfMed: b.half, halfP90: d.half,
    deffEst: mean(deffs), deffTrue: deffTrue,
    issueMed: Math.round(quantile(issues, 0.5))
  });
  extra[c.id] = {
    nMedian: nMed, nMin: Math.min.apply(null, ns), nMax: Math.max.apply(null, ns),
    ratioP90P10: nP90 / Math.max(1, nP10)
  };
});

/* 响应率放大的算术核对：发放量乘以响应率不能少于目标有效样本 */
var rr = 0.8, chk = [];
[37, 100, 313, 999].forEach(function (n) {
  var need = Math.ceil(n / rr);
  chk.push({ n: n, need: need, back: Math.round(need * rr), ok: Math.round(need * rr) >= n });
});
extra.respCheck = chk;
extra.rr = rr;

fs.writeFileSync('pilot_result.json', JSON.stringify({ rows: rows, extra: extra }, null, 2));
console.log('pilot_result.json 写入完成');
rows.forEach(function (r) {
  console.log(r.design, 'nP10/Med/P90=' + [r.nP10, r.nMed, r.nP90].join('/'),
    '覆盖=' + [r.covP10, r.covMed, r.covP90].map(function (x) { return x.toFixed(3); }).join('/'),
    'DEFF est/true=' + r.deffEst.toFixed(3) + '/' + r.deffTrue.toFixed(3));
});
