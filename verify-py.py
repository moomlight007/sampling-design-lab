"""
独立复核：同一份总体数据，用 Python 重写七种抽样与估计量，
检验 (1) 理论方差公式与 JS 是否一致 (2) 模拟方差是否贴近理论
(3) 方差估计 E[v] 是否近似无偏 (4) 95% 区间实际覆盖率
运行：python3 verify-py.py
"""
import json
import numpy as np
from scipy import stats

R = 20000
ALPHA = 0.05
rng = np.random.default_rng(20261226)

pop = json.load(open('pop_for_py.json'))
y = np.array(pop['y'], dtype=float)
layer = np.array(pop['layer'], dtype=int)
N, H, b, M = pop['N'], pop['H'], pop['clusterSize'], pop['M']
bbar = N / M          # 平均群规模，末群不足 b 时与 b 不同
mu = pop['muTrue']
var_pop0, var_pop1 = pop['varPop0'], pop['varPop1']
strata = pop['strata']
plans = pop['plan']

# 层内元素索引
layer_idx = [np.where(layer == h)[0] for h in range(H)]


def tcrit(df):
    return stats.t.ppf(1 - ALPHA / 2, df)


def floyd(n_pick, n_pool, gen):
    """无放回抽 n_pick 个 [0, n_pool) 上的下标，Floyd 算法"""
    s = set()
    for j in range(n_pool - n_pick, n_pool):
        t = int(gen.integers(0, j + 1))
        s.add(j if t in s else t)
    return np.fromiter(s, dtype=np.int64)


def draw(method):
    """返回 (ybar, v, neff, df)；df 按设计给，分层逐次算 Satterthwaite"""
    p = plans[method]
    n = p['n']

    if method == 'srs_wor':
        idx = floyd(n, N, rng)
        ys = y[idx]
        ybar = ys.mean()
        v = (1 - n / N) * ys.var(ddof=1) / n
        return ybar, v, n, n - 1

    if method == 'srs_wr':
        idx = rng.integers(0, N, n)
        ys = y[idx]
        ybar = ys.mean()
        v = ys.var(ddof=1) / n
        return ybar, v, n, n - 1

    if method in ('strat_prop', 'strat_neyman', 'strat_cost'):
        nh = p['nh']
        total = 0.0
        v = 0.0
        df_num = 0.0
        df_den = 0.0
        for h in range(H):
            cnt = strata[h]['count']
            if nh[h] < 1:
                continue
            ids = layer_idx[h][floyd(nh[h], cnt, rng)]
            ys = y[ids]
            lbar = ys.mean()
            # 只有 1 个样本时退回总体层方差，与 JS 端一致
            sh2 = ys.var(ddof=1) if nh[h] >= 2 else strata[h]['sd'] ** 2
            a = (cnt / N) ** 2 * (1 - nh[h] / cnt) * sh2 / nh[h]
            v += a
            df_num += a
            if nh[h] >= 2:
                df_den += a * a / (nh[h] - 1)
            total += cnt * lbar
        df = df_num * df_num / df_den if df_den > 0 else (sum(nh) - H)
        return total / N, v, int(sum(nh)), max(1.0, df)

    if method == 'cluster':
        # 末群可能不足 b 个，用比率估计 ybar_r = sum(t_i)/sum(M_i)
        m = p['m']
        cs = floyd(m, M, rng)
        tot = np.array([y[c * b:min((c + 1) * b, N)].sum() for c in cs])
        sz = np.array([min(b, N - c * b) for c in cs])
        ybar = tot.sum() / sz.sum()
        e = tot - ybar * sz
        v = (1 - m / M) * e.var(ddof=1) / (m * bbar ** 2)
        return ybar, v, int(sz.sum()), m - 1

    if method == 'sys':
        step = p['step']
        r0 = rng.random() * step
        idx = np.floor(r0 + np.arange(n) * step).astype(int)
        idx = np.minimum(idx, N - 1)
        ys = y[idx]
        ybar = ys.mean()
        v = (1 - n / N) * ys.var(ddof=1) / n
        return ybar, v, n, n - 1

    raise ValueError(method)


def theory(method):
    """独立重写的理论方差"""
    p = plans[method]
    ne = p['nEff']
    v_srs = (1 - ne / N) * var_pop1 / ne

    if method == 'srs_wor':
        return v_srs
    if method == 'srs_wr':
        return var_pop0 / p['n']
    if method == 'sys':
        return v_srs
    if method in ('strat_prop', 'strat_neyman', 'strat_cost'):
        v = 0.0
        for h in range(H):
            hn, nh = strata[h]['count'], p['nh'][h]
            v += (hn / N) ** 2 * (1 - nh / hn) * strata[h]['sd'] ** 2 / nh
        return v
    if method == 'cluster':
        tot = np.array([y[c * b:min((c + 1) * b, N)].sum() for c in range(M)])
        sz = np.array([min(b, N - c * b) for c in range(M)])
        e = tot - mu * sz
        return (1 - p['m'] / M) * e.var(ddof=1) / (p['m'] * bbar ** 2)
    raise ValueError(method)


print(f"总体：N={N}, H={H}, mu={mu:.4f}, S={np.sqrt(var_pop1):.4f}, 群数 M={M}, 群大小 b={b}")
print(f"重复次数 R={R}，置信水平 95%，随机种子 20261226\n")
print(f"{'方法':<14}{'nEff':>5}{'理论SE':>9}{'经验SE':>9}{'相对差':>8}"
      f"{'E[v]':>9}{'理论v':>9}{'v相对差':>9}{'覆盖率':>8}{'DEFF':>7}")

rows = []
for m in ['srs_wor', 'srs_wr', 'strat_prop', 'strat_neyman', 'strat_cost', 'cluster', 'sys']:
    vals = np.empty((R, 2))
    cov = np.empty(R, dtype=bool)
    df_sum = 0.0
    for r in range(R):
        ybar, v, ne, df = draw(m)
        vals[r] = (ybar, v)
        se = np.sqrt(v)
        t = tcrit(df)
        df_sum += df
        cov[r] = (ybar - t * se) <= mu <= (ybar + t * se)
    emp_se = vals[:, 0].std(ddof=1)
    mean_v = vals[:, 1].mean()
    th = theory(m)
    th_se = np.sqrt(th)
    deff = th / ((1 - plans[m]['nEff'] / N) * var_pop1 / plans[m]['nEff'])
    rows.append(dict(method=m, neff=plans[m]['nEff'], th_se=th_se, emp_se=emp_se,
                     mean_v=mean_v, th_v=th, cov=cov.mean(), deff=deff,
                     df=df_sum / R))
    print(f"{m:<14}{plans[m]['nEff']:>5}{th_se:>9.4f}{emp_se:>9.4f}"
          f"{(emp_se-th_se)/th_se*100:>7.2f}%{mean_v:>9.4f}{th:>9.4f}"
          f"{(mean_v-th)/th*100:>8.2f}%{cov.mean():>8.3f}{deff:>7.3f}")
    print(f"{'':<14}平均自由度 {df_sum / R:.1f}")

json.dump(rows, open('py_result.json', 'w'), ensure_ascii=False, indent=1)
print("\n已写出 py_result.json")
