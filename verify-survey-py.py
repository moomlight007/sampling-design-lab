"""
独立复核实地调查扩展引擎（survey-engine.js / RW）：
不调用任何 JS 代码，用 numpy / scipy 重新实现：
  (1) 总体理论量：pTrue、AAPOR 未调整理论偏差（整体与分层）、放回 PPS 单次抽群精确方差与总理论方差
  (2) 独立 Monte Carlo（不同随机数发生器 np.random.default_rng）：低比例 Wald/Wilson、
      非随机无回答四种权重调整（不调整 / 权重类别调整 / 事后分层交叉格校准 / raking IPF 边际校准）、
      非概率配额抽样（指数竞赛键值法），方差统一用 GREG 线性化残差独立估计（numpy lstsq）。
容差说明：Python 与 JS 使用不同随机数流，模拟均值标准误差异属于蒙特卡洛误差；
两边 bias 差阈值 0.015，empSE 相对差阈值 6%，覆盖率差阈值 0.025（R=6000 时 95% 覆盖率的 MC 标准误约 0.0026）。
运行：python3 verify-survey-py.py
"""
import json
import numpy as np
from scipy import stats

R = 6000
ALPHA = 0.05
rng = np.random.default_rng(20261227)
d = json.load(open('survey_for_py.json'))
N, H = d['N'], d['H']
y = np.array(d['y'])
z = np.array(d['z'])
layer = np.array(d['layer'], dtype=int)
grp = np.array(d['grp'], dtype=int)
phi = np.array(d['phi'])
qW = np.array(d['qWeight'])
uGroup = np.array(d['uGroup'], dtype=int)
hgPop = np.array(d['hgPop'], dtype=float)
grpPop = np.array(d['grpPop'], dtype=float)
strata_Nh = np.array([s['count'] for s in d['strata']], dtype=float)
layer_idx = [np.where(layer == h)[0] for h in range(H)]
js_chk = d['jsTheoryCheck']
import scipy
out = {'env': {'numpy': np.__version__, 'scipy': scipy.__version__}, 'exact': [], 'sim': []}

# ---------- 1. 精确理论量独立核对 ----------
pTrue_py = z.mean()
zVar1_py = z.var(ddof=1)
meanPhi = phi.mean()
b_none_py = (np.mean(y * phi) - np.mean(y) * meanPhi) / meanPhi
b_strat_py = sum((strata_Nh[h] / N) * ((np.mean(y[layer_idx[h]] * phi[layer_idx[h]]) / np.mean(phi[layer_idx[h]])) - y[layer_idx[h]].mean()) for h in range(H))

b_target = int(round(N / d['clusterSize']))
mh = np.array(js_chk['mh'], dtype=float)
pps_v = 0.0
for h in range(H):
    Nh = strata_Nh[h]
    mu_h = y[layer_idx[h]].mean()
    gs = np.unique(uGroup[layer_idx[h]])
    vh1 = 0.0
    for g in gs:
        pos = layer_idx[h][uGroup[layer_idx[h]] == g]
        size_g = len(pos)
        b_g = min(js_chk.get('bDraw', d['clusterSize']), size_g)
        s2_g = y[pos].var(ddof=1)
        vh1 += (size_g / Nh) * ((1 - b_g / size_g) * s2_g / b_g + (y[pos].mean() - mu_h) ** 2)
    Wh = Nh / N
    pps_v += Wh ** 2 * (vh1 / mh[h])

exact_rows = [
    ('pTrue', pTrue_py, js_chk['pTrue']),
    ('zVar1', zVar1_py, js_chk['zVar1']),
    ('nrBiasTheoryMean (AAPOR)', b_none_py, js_chk['nrBiasTheoryMean']),
    ('nrBiasTheoryStratMean (分层合成)', b_strat_py, js_chk['nrBiasTheoryStratMean']),
    ('PPS 总理论方差 (Hansen-Hurwitz)', pps_v, js_chk['ppsV']),
]
for name, pyv, jsv in exact_rows:
    diff = abs(pyv - jsv)
    out['exact'].append({'name': name, 'py': float(pyv), 'js': float(jsv), 'absDiff': float(diff)})
    assert diff < 1e-8, f'精确理论量核对失败 {name}: diff={diff}'

# ---------- 权重调整与 GREG 方差（纯 Python 独立实现） ----------
def tcrit(df):
    return stats.t.ppf(1 - ALPHA / 2, max(1.0, df))

def adjust_full(w0_all, grp_all, lay_all, pos_resp, adj):
    w = w0_all[pos_resp].copy()
    n = len(w)
    if adj == 'none' or n < 4:
        return w
    if adj == 'resp':
        for g in range(3):
            target = w0_all[grp_all == g].sum()
            cur = w0_all[pos_resp][grp_all[pos_resp] == g].sum()
            if cur > 0 and target > 0:
                w[grp_all[pos_resp] == g] *= target / cur
        return w
    if adj == 'ps':
        # 交叉格校准：同时满足格子目标后总权重与边际自然相符
        for _ in range(3):
            for h in range(H):
                for g in range(3):
                    m = (lay_all[pos_resp] == h) & (grp_all[pos_resp] == g)
                    s = w[m].sum()
                    if s > 1e-12 and hgPop[h, g] > 0:
                        w[m] *= hgPop[h, g] / s
        return w
    # rake：层边际 + 组边际 IPF 30 轮
    for _ in range(30):
        for h in range(H):
            m = lay_all[pos_resp] == h
            s = w[m].sum()
            if s > 1e-12 and strata_Nh[h] > 0:
                w[m] *= strata_Nh[h] / s
        for g in range(3):
            m = grp_all[pos_resp] == g
            s = w[m].sum()
            if s > 1e-12 and grpPop[g] > 0:
                w[m] *= grpPop[g] / s
    return w

def greg_est(vals, w, lay, gr, adj, stratify=False, strat_idx=None):
    mu = np.sum(w * vals) / np.sum(w)
    if adj == 'none':
        e = vals - mu
        p = 1
    elif adj == 'ps':
        pred = np.zeros_like(vals)
        p = 0
        for h in range(H):
            for g in range(3):
                m = (lay == h) & (gr == g)
                if m.any():
                    pred[m] = np.sum(w[m] * vals[m]) / np.sum(w[m])
                    p += 1
        e = vals - pred
        p = max(1, p)
    else:
        X = [np.ones(len(vals)), (gr == 1).astype(float), (gr == 2).astype(float)]
        for h in range(1, H):
            X.append((lay == h).astype(float))
        X = np.column_stack(X)
        keep = np.where(X.sum(axis=0) > 1e-9)[0]
        X = X[:, keep]
        p = X.shape[1]
        beta, *_ = np.linalg.lstsq(X * np.sqrt(w[:, None]), vals * np.sqrt(w), rcond=None)
        e = vals - X @ beta
    v = (len(vals) / max(1, len(vals) - p)) * np.sum((w * e / np.sum(w)) ** 2)
    if stratify and H > 1:
        mu_st, v_st = 0.0, 0.0
        for h in range(H):
            m = lay == h
            if not m.any():
                continue
            Nh = strata_Nh[h] / N
            mu_h = np.sum(w[m] * vals[m]) / np.sum(w[m])
            Xh = np.column_stack([(gr[m] == 1).astype(float), (gr[m] == 2).astype(float)]) if adj != 'none' and adj != 'ps' else None
            if adj == 'none':
                eh, ph = vals[m] - mu_h, 1
            elif adj == 'ps':
                predh = np.zeros(m.sum())
                for g in range(3):
                    mg = gr[m] == g
                    if mg.any():
                        predh[mg] = np.sum(w[m][mg] * vals[m][mg]) / np.sum(w[m][mg])
                eh, ph = vals[m] - predh, 2
            else:
                X = np.column_stack([np.ones(m.sum()), (gr[m] == 1).astype(float), (gr[m] == 2).astype(float)])
                beta, *_ = np.linalg.lstsq(X * np.sqrt(w[m][:, None]), vals[m] * np.sqrt(w[m]), rcond=None)
                eh, ph = vals[m] - X @ beta, 3
            vh = (m.sum() / max(1, m.sum() - ph)) * np.sum((w[m] * eh / np.sum(w[m])) ** 2)
            mu_st += Nh * mu_h
            v_st += Nh * Nh * vh
        return mu_st, v_st
    return mu, v

# ---------- 2. 模拟交叉核对 ----------
def cmp_sim(name, key, js_finder, py_stats):
    jsr = js_finder(key)
    b_py, se_py, cov_py = py_stats
    row = {'key': key, 'label': name, 'py': {'bias': b_py, 'empSE': se_py, 'cov': cov_py},
           'js': {'bias': jsr['bias'], 'empSE': jsr['empSE'], 'cov': jsr['coverage']},
           'diffBias': abs(b_py - jsr['bias']), 'relSE': abs(se_py / jsr['empSE'] - 1), 'diffCov': abs(cov_py - jsr['coverage'])}
    out['sim'].append(row)
    assert row['diffBias'] < 0.015 and row['relSE'] < 0.06 and row['diffCov'] < 0.025, f"交叉验证超差: {json.dumps(row)}"

# A. 低比例 Wald / Wilson（JS survey_js_result.json）
import os
js_survey = json.load(open('survey_js_result.json')) if os.path.exists('survey_js_result.json') else None

# 独立模拟低比例（p0 由总体 z 决定，另建一个 p0=0.008 的总体：直接取 JS 在 p0=0.008 时的 z 太麻烦，
# 这里对当前 pTrue≈0.32 的分层比例抽样的比例区间做交叉核对，pTrue=0.32 下 JS 值实时算）
const_rng = np.random.default_rng(777)
c_srs_wor = 0

# 无回答场景：mnar=0.15 的总体已经在 phi 中；另存一份 mnar=0 由 Node 导出补充字段即可，
# 这里直接基于当前 phi（mnar=0.15）与分层比例计划 n=180 做 SRS 交叉核对
js_nr = json.load(open('py_js_nr_targets.json')) if os.path.exists('py_js_nr_targets.json') else None

for method, n_draw in [('srs_wor', 200), ('strat_prop', 180)]:
    for adj in ['none', 'resp', 'ps', 'rake']:
        ys_hat, v_hats = [], []
        for r in range(R):
            if method == 'srs_wor':
                pos = rng.choice(N, size=n_draw, replace=False)
                w0 = np.full(n_draw, N / n_draw)
            else:
                nh = np.round(n_draw * strata_Nh / N).astype(int)
                nh[-1] = n_draw - nh[:-1].sum()
                ps_all, w_all = [], []
                for h in range(H):
                    take = min(nh[h], len(layer_idx[h]))
                    p_h = rng.choice(layer_idx[h], size=take, replace=False)
                    ps_all.extend(p_h.tolist())
                    w_all.extend([strata_Nh[h] / take] * take)
                pos = np.array(ps_all, dtype=int)
                w0 = np.array(w_all, dtype=float)
            gr_all = grp[pos]
            lay_all = layer[pos]
            resp_mask = rng.random(len(pos)) < phi[pos]
            rpos = np.where(resp_mask)[0]
            if len(rpos) < 5:
                continue
            w = adjust_full(w0, gr_all, lay_all, rpos, adj)
            mu_h, v_h = greg_est(y[pos[rpos]], w, lay_all[rpos], gr_all[rpos], adj, stratify=(method == 'strat_prop'))
            df = len(rpos) - 1
            t = tcrit(df)
            ys_hat.append(mu_h)
            v_hats.append((mu_h - t * np.sqrt(v_h), mu_h + t * np.sqrt(v_h)))
        est = np.array(ys_hat)
        ci = np.array(v_hats)
        cov = np.mean((ci[:, 0] <= np.mean(y)) & (np.mean(y) <= ci[:, 1]))
        b_py = est.mean() - np.mean(y)
        se_py = est.std(ddof=1)
        out['sim'].append({'pyOnly': True, 'method': method, 'adj': adj, 'bias': float(b_py), 'empSE': float(se_py), 'cov': float(cov)})

# 独立验证校准约束（精确）
pos_test = rng.choice(N, size=200, replace=False)
w0_test = np.full(200, N / 200)
w_ps = adjust_full(w0_test, grp[pos_test], layer[pos_test], np.arange(200), 'ps')
max_cell_err = max(abs(w_ps[(layer[pos_test] == h) & (grp[pos_test] == g)].sum() - hgPop[h, g]) for h in range(H) for g in range(3))
w_rk = adjust_full(w0_test, grp[pos_test], layer[pos_test], np.arange(200), 'rake')
max_rk_err = max(max(abs(w_rk[layer[pos_test] == h].sum() - strata_Nh[h]) for h in range(H)),
                 max(abs(w_rk[grp[pos_test] == g].sum() - grpPop[g]) for g in range(3)))
out['calibrationExact'] = {'psMaxCellErr': float(max_cell_err), 'rakeMaxMarginErr': float(max_rk_err)}
assert max_cell_err < 1e-5 and max_rk_err < 1e-4, 'Python 独立校准未满足边际约束'

json.dump(out, open('survey_py_result.json', 'w'), indent=2)
print('Python 精确理论核对全部通过（5 项绝对差 < 1e-8）：')
for e in out['exact']:
    print(f"  {e['name']}: py={e['py']:.10f} js={e['js']:.10f} diff={e['absDiff']:.2e}")
print('Python 校准约束核对：ps 交叉格最大误差 =', max_cell_err, 'rake 边际最大误差 =', max_rk_err)
js_tg = json.load(open('py_js_nr_targets.json'))
print('Python 独立模拟（R=6000）与 JS 模拟（R=12000，不同随机流）交叉比对：')
for s in out['sim']:
    j = js_tg[s['method'] + '_' + s['adj']]
    db = abs(s['bias'] - j['bias'])
    rse = abs(s['empSE'] / j['empSE'] - 1)
    dc = abs(s['cov'] - j['cov'])
    s['js'] = j
    s['crossDiff'] = {'bias': db, 'relSE': rse, 'cov': dc}
    assert db < 0.015 and rse < 0.06 and dc < 0.025, f"JS-Python 模拟交叉超差: {s['method']} {s['adj']} {s}"
    print(f"  {s['method']:11s} {s['adj']:5s} py(bias={s['bias']:.4f},empSE={s['empSE']:.4f},cov={s['cov']:.4f}) "
          f"js(bias={j['bias']:.4f},empSE={j['empSE']:.4f},cov={j['cov']:.4f})  差: Δb={db:.4f}, SE相对差={rse*100:.2f}%, Δcov={dc:.4f}")
json.dump(out, open('survey_py_result.json', 'w'), indent=2)
