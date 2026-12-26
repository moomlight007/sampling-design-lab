/* 导出总体与方案，供 Python 独立复核（同一份数据，避免两边总体不同） */
const SL = require('./sampling-core.js');
const fs = require('fs');

/* b 取 30 使 N 不能被群大小整除（5000/30 → 167 群、末群 20），专门检验比率估计 */
const N = 5000, H = 3, d = 2.0, sv = 0.5, b = 30, n = 120;
const pop = SL.buildPopulation({ N, H, d, sv, sigma: 1, mu: 100, order: 'random', seed: 42, clusterSize: b });

const plans = {};
for (const m of ['srs_wor', 'srs_wr', 'strat_prop', 'strat_neyman', 'strat_cost', 'cluster', 'sys']) {
  const plan = SL.makePlan(pop, m, n, b, 9);
  plans[m] = {
    method: m, n: plan.n, nEff: plan.nEff,
    nh: plan.nh ? Array.from(plan.nh) : null,
    m: plan.m || null, b: plan.b || null, M: plan.M || null,
    cost: plan.cost ? Array.from(plan.cost) : null,
    step: plan.step || null
  };
}

fs.writeFileSync('pop_for_py.json', JSON.stringify({
  N: pop.N, H: pop.H, clusterSize: pop.clusterSize, M: pop.M,
  muTrue: pop.muTrue, varPop0: pop.varPop0, varPop1: pop.varPop1,
  y: Array.from(pop.y, v => Number(v.toFixed(10))),
  layer: Array.from(pop.layer),
  strata: pop.strata.map(s => ({ h: s.h, count: s.count, mean: s.mean, sd: s.sd })),
  plan: plans
}));
console.log('已导出 pop_for_py.json，样本量 n =', n);
for (const k in plans) console.log(k, JSON.stringify(plans[k]));
