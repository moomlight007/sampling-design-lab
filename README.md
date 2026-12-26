# 抽样设计实验室

一个单文件网页：调总体结构和抽样方案，实时看同一份数据在不同设计下的标准误、设计效应和置信区间覆盖率。所有计算在浏览器本地完成，不上传数据、不联网。

它解决的是抽样课上一个不太直观的问题——教材给出七八个方差公式，学生背得出，却说不清"分层到底比简单随机省多少""整群的代价为什么约等于群大小""系统抽样在排序总体上为什么会让区间宽得离谱"。这里把一个固定的总体摆出来，让每种设计在同一个总体、同一个样本量上各抽若干次，把公式给出的理论值和真刀真枪抽出来的经验值并排放在一屏里。

## 在线演示

https://jcns5ylp5fxw.doubao.link/app/app_17mqpr6yx8e

也可以把源码 clone 下来，跑一遍 `python3 build.py` 得到 `index.html`，双击用浏览器打开，无需服务器。仓库不提交构建产物，避免源码与产物两份内容各改各的。

## 七种设计

| 方法 | 估计量 | 方差 | 自由度 |
| --- | --- | --- | --- |
| 简单随机·无放回 | 样本均值 | (1−n/N)·s²/n | n−1 |
| 简单随机·有放回 | 样本均值 | s²/n | n−1 |
| 分层·比例分配 | ΣW_h·ȳ_h | ΣW_h²(1−n_h/N_h)·s_h²/n_h | n−H |
| 分层·内曼最优 | 同上，n_h ∝ N_h·S_h | 同上 | n−H |
| 分层·成本最优 | 同上，n_h ∝ N_h·S_h/√c_h | 同上 | n−H |
| 整群·抽群全查 | 比率估计 Σt_i/ΣM_i | (1−m/M)·s_e²/(m·M̄²) | m−1 |
| 系统·等距抽取 | 样本均值 | (1−n/N)·s²/n（SRSWOR 近似） | n−1 |

成本最优里各层的单位成本 c_h 按层序从 1 线性铺到设定的成本比，成本比等于 1 时退化为内曼分配。这套分配与 R 包 PracTools 的 `strAlloc` 属同一族，区别只是把逐层填表的成本简化成一个可拖的比例。

整群走比率估计，原因是总体规模 N 不一定被群大小 b 整除：分群用 ⌈N/b⌉ 个群，末群短一截，抽样框覆盖全部 N 个单元。等群规模时 s_e²=M̄²s_b²，公式退化为常见的 (1−m/M)s_b²/m。

## 界面上有什么

左侧是总体结构（层数、层间跨度 d、层内离散差异 s、总体规模、排列顺序、随机种子）和抽样设计（方法、样本量、群大小、层成本比、目标区间半宽）。右侧从指标卡开始：

- **八张指标卡**：实际样本量、有效样本量 n/DEFF、经验标准误与理论标准误、DEFF、95% 覆盖率、平均区间宽度、估计偏差。整群时 DEFF 卡额外给出反解出的组内相关系数 ρ̂=(DEFF−1)/(b̄−1)。
- **总体分布**：各层用不同深浅叠画，竖线是总体真值 μ。
- **估计值的抽样分布**：R 次重复的估计值直方图，灰曲线是以经验标准误为尺度的正态近似。
- **95% 置信区间**：每次抽样一条竖线，绿色盖住真值、红色没盖住；底部条带是全程 R 次的累积覆盖率，横轴与上方主图不同，它在看"覆盖率这个长期频率如何收敛"。
- **标准误随样本量的变化**：从很小到 N/2 逐点计算当前设计与简单随机的理论标准误，标出当前 n 和反推得到的最小 n。
- **反推样本量**：给定目标半宽，倒算当前设计需要多大 n。半宽 t₀.₉₇₅,df(n)·√v(n) 随 n 单调下降，先二分定位再逐个试，取满足要求的最小整数 n；简单随机无放回与闭式解 n=n₀/(1+n₀/N) 一致。
- **六个预设**：默认、层间分明、整群·有序、系统·有序、成本最优、反推练习。

种子决定一切：同一组参数配同一个种子，刷新后结果逐位相同。随机数用 mulberry32，正态用 Box–Muller。

## 验证

`VERIFY.md` 是自动生成的验证记录，表里每个数字都能在脚本输出里找到，没有手工录入值。做法是同一份总体交给两套互不相干的实现：浏览器/Node 里的 `sampling-core.js`，以及 `verify-py.py` 里用 numpy 重写的一遍抽样与估计量。

| 检查项 | 结果 |
| --- | --- |
| JS 与 Python 理论标准误绝对差 | ≤ 4.7e-13 |
| R=20000 次下经验标准误与理论值相对偏差 | 七种设计均在 1.2% 以内 |
| 平均方差估计 / 理论方差 | 0.999–1.008 |
| 95% 区间实际覆盖率 | 0.945–0.967 |
| 边界情形（六层小样本、极少群、n 超 N 钳连等） | 逐项跑过，见 VERIFY.md 第三节 |

几条顺带被数值确认的关系：层间跨度 d 从 0 增到 3，分层比例分配的 DEFF 从 1.000 降到 0.441；按值排序的总体上整群 DEFF 几乎等于群大小本身（b=5/10/20/40 → 5.00/10.01/20.06/40.23）；成本比设到 9 时，内曼的样本量 20/40/60 重排成 41/37/42，DEFF 从 0.383 升到 0.447。

表里那些 1% 上下的相对差要先扣掉经验标准误自身的蒙特卡洛误差：R 次重复下这个误差约为 1/√(2R)，R=20000 时是 0.5%，所以两套实现互相印证到 1e-13 的理论值上，剩下的差别属于模拟噪声，不是公式分歧。

## 本地运行与复现

直接打开 `index.html` 即可用。验证链需要 Node 与 Python：

```bash
node dump-js.js             # 七种设计的理论值与蒙特卡洛结果 → js_result.json
node verify-edge.js         # 边界参数、分配检查、DEFF 关系 → edge_result.json
node export-for-python.js    # 导出同一份总体 → pop_for_py.json
python3 verify-py.py        # Python 独立重算 → py_result.json
python3 gen-verify.py       # 汇总成 VERIFY.md
python3 build.py            # template.html + sampling-core.js + ui.js → index.html
```

页面与验证脚本共用同一个 `sampling-core.js`，浏览器里看到的数与验证记录里的数是同一套代码算出来的。依赖只有 Python 的 numpy/scipy 与标准库，Node 侧无第三方包。

`sampling-core.js` 的对外接口：`buildPopulation`、`makePlan`、`oneTrial`、`simulate`、`theory`、`critValue`、`solveN`、`strataCost`、`seCurve`、`tInv`、`tCDF`、`mulberry32`、`gauss`。`makePlan(pop, method, n, clusterSize, costRatio)`，方法名为 `srs_wor / srs_wr / strat_prop / strat_neyman / strat_cost / cluster / sys`。

## 已知近似与边界

以下取舍写在代码里，也写在页面说明区，不是待修的 bug：

- 分层方差用 n−H 作自由度，Satterthwaite 近似会更准；层数多、单层样本少时覆盖率会轻微偏离。
- 系统抽样的理论方差标为 SRSWOR 近似。按值排序后真实方差可能只有它的十分之一，此时界面显示的覆盖率会接近 100%，应以经验标准误为准。
- 整群只抽到少数几个群时，方差估计的分布偏斜，t(m−1) 分位数能缓解但补不平；惯例要求至少 30 个 PSU。
- 样本量上限 min(500, N/2)，避免抽样比逼近 1 时方差退化为 0、覆盖率失去意义。
- 分层时某层样本不足 2 个则无法估计层内方差，界面按每层至少 2 个处理，并在提示里说明实际样本量与设定值的出入。
- 成本只用一个线性比例概括各层差异，真实调查中各层成本由访员路程、访问难度等决定，需要逐层填。

## 参考

- Cochran, W. G. (1977). *Sampling Techniques*, 3rd ed. Wiley.（各设计的方差公式与整群比率估计）
- Kish, L. (1965). *Survey Sampling*. Wiley.（设计效应与 DEFF = 1+(b−1)ρ）
- United Nations (2005). *Household Sample Surveys in Developing and Transition Countries*, Ch. 6.（设计效应与有效样本量的实务口径）https://unstats.un.org/unsd/hhsurveys/pdf/chapter_6.pdf
- Valliant, R., Dever, J. A., Kreuter, F. PracTools: Tools for Designing and Weighting Survey Samples.（`nEdge`、`strAlloc`）https://cran.r-project.org/web/packages/PracTools/
- Rossman/Chance Applet Collection.（抽样分布交互演示的界面参照）http://www.rossmanchance.com/applets/

## 许可

MIT，见 `LICENSE`。
