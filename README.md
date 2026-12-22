# CampusBee · 校园快递驿站选址优化系统

**V2.0 开发版 · 第一阶段**　[课程版基线 eefcf15](https://github.com/CXY382/Campus-Parcel-Station-Site-Selection-and-Visualization-System-Based-on-Artificial-Bee-Colony-Algorit/tree/eefcf157460469ccd5c817c7398210b4070ca944) 保留在 `main` 的提交历史中。本分支 `software-copyright-dev` 提供新的规划模式，原有课程实验仍可在工作台切回「课程模式」复算。

## 先试一次站数推荐

1. 在项目根目录运行 `python -m http.server 5500 --bind 127.0.0.1`，访问 [选址工作台](http://127.0.0.1:5500/#workspace)。无需登录。也可双击 `index.html`，此时计算占用页面主线程，不支持在计算中途停止。
2. 在「优化设置」中把随机种子填成 `2026`，其他参数保持默认。点击 **推荐站数并运行**，查看 1 至 8 站的比较表。只想比较固定站数时，调节驿站数量后点 **运行 GABC 与三种对照**。
3. 查看地图下方的站点负载，展开分配明细。切换方案可分别查看 GABC、ABC、遗传算法和贪心增站的服务连线。完成后可导出数据和报告。

示例共有 8 个需求点，每天 769 件。单站容量设为每天 300 件，建设费按每站 20 万元估算。平均距离、最远距离、负载均衡、建设费用的相对权重依次为 50、20、10、20。以下是种子 `2026`、24 个蜜源、120 轮时的单次 GABC 结果。

| 站数 | 平均距离（米） | 最远距离（米） | 建设费（万元） | 比少建一站节省的平均距离（米） | 综合分 ↓ |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1–2 | 总容量不足 | — | — | — | — |
| 3 | 183.99 | 273.45 | 60 | — | 41.619 |
| 4 | 122.89 | 187.24 | 80 | 61.10 | 36.748 |
| **5** | **80.33** | **156.77** | **100** | **42.56** | **34.790** |
| 6 | 54.83 | 145.14 | 120 | 25.50 | 35.841 |
| 7 | 43.81 | 110.99 | 140 | 11.02 | 37.908 |
| 8 | 28.14 | 81.82 | 160 | 15.67 | 39.433 |

这组权重下，GABC 推荐 5 站。再建一站可以节省 25.50 米，但建设费增加 20 万元，综合分上升。固定 5 站后，四种方法中 GA 取得本次最低分 34.19。站数推荐与固定站数下的算法对比是两次不同的比较。所有输入均为可调示例，距离按直线估算，不代表真实校园规划结论。

## Python 课堂演示

网页继续使用 JavaScript。独立的 [demo.py](demo.py) 用 Python 计算 GABC、ABC、GA 和贪心增站，可直接在 VS Code 或 PyCharm 运行。演示无需登录或启动 API，推荐 Python 3.10 及以上版本。

在仓库根目录打开终端，首次使用绘图时安装 Matplotlib。

```shell
python -m pip install -r requirements-demo.txt
python demo.py
```

不加参数时使用课程模式，默认使用 8 个需求点、3 个驿站、种群规模 24、120 轮、侦察阈值 18、每坐标单位 50 米和种子 `2026`。终端每 10 轮显示历史最短距离、累计评估次数和侦察蜂重启次数，随后列出四种距离和全部驿站坐标。图中虚线标出 GABC 首次距离本次最终值不超过 0.10 米的轮次，这是一项运行结束后的观察指标。

| 演示内容 | 在项目根目录执行 |
| --- | --- |
| 指定 3 站，多目标规划 | `python demo.py --plan --stations 3 --no-plot` |
| 自动推荐站数 | `python demo.py --recommend --seed 2026 --no-plot` |
| 自定义容量、费用和四项权重 | `python demo.py --recommend --capacity 250 --unit-cost 15 --weights 40 30 20 10 --no-plot` |
| 仅用标准库输出数据 | `python demo.py --no-plot` |
| 每轮输出，改成四个站 | `python demo.py --stations 4 --every 1` |
| 保存图片且不弹窗 | `python demo.py --no-show` |
| 使用自定义需求 CSV | `python demo.py --input data/demand-points.csv` |
| 复算网页导出的 JSON | `python demo.py --input campusbee-result.json` |
| 查看完整参数 | `python demo.py --help` |

如要演示网页与 Python 使用同一组输入，先在工作台运行一次并导出 JSON，再将文件放在项目根目录，执行上表的复算命令。程序读取需求点、区域、参数和原始种子 `seedInput`，每次从头搜索。复算默认使用导出时的站数与规划配置，追加 `--recommend` 可重做完整扫描。命令行选项可以覆盖输入参数。规划模式收敛图使用综合分，虚线阈值为 0.10 分。

生成的 `demo_output/` 目录内有 `stations.csv`（每个站点一行）、`convergence.csv`（含第 0 轮）、`result.json`（输入与完整结果）和 `campusbee.png`（安装 Matplotlib 后生成）。同一目录再次运行将覆盖同名输出。使用 `--out run2` 可以保留另一份结果。

### 讲解代码的顺序

1. 在 [demo.py](demo.py) 顶部找到 `DEFAULTS`，说明站点数量、蜜源数量和种子的意义。
2. 在 [core/campus.py](core/campus.py) 的 `Campus.objective` 查看课程目标，在 `Campus.evaluate_plan` 查看容量分配和综合评分。默认边界和禁建区在 [data/areas.json](data/areas.json)。
3. 在 [core/optimizer.py](core/optimizer.py) 的 `BeeColony.neighbour` 查看 `guide` 引导项，在 `BeeColony.step` 查看三类蜂的更新逻辑。`compare` 依次运行四种方法。
4. 在 [core/charts.py](core/charts.py) 查看选址地图、距离比较和收敛图如何读取真实计算结果。

课程模式算例的一次复现实例为 GABC 158.49 米、ABC 161.29 米、GA 158.98 米、贪心增站 185.50 米。这些结果只对应上述输入和种子。

## 四种方案如何比较

- 在需求表中编辑地点、坐标和件量，或导入 CSV。地图支持添加教学楼、食堂、图书馆、体育场、宿舍区或自定义地点，也支持绘制、改名及删除禁建多边形。可建边界可在高级 JSON 中调整。
- 四种方法使用相同需求、站数、容量、区域与评分规则。地图默认叠加四组站点，虚线只显示 GABC 实际分配。单独选择方案时，负载与分配表同步更新。
- GABC 始终是主方案。规划模式按综合分、课程模式按加权平均距离比较，卡片按两位小数标注本次最佳，允许并列。收敛图从第 0 轮起显示历史最低目标值，贪心法仅比较最终 K 站结果。
- CSV 每站一行，JSON 保留种子、分配、收敛和推荐明细。报告可打印或另存为 PDF。另行启动下方 API 可按账户保存、读取和同步云端项目。

| 方案 | 地图标记 | 搜索方式 |
| --- | --- | --- |
| GABC（主方案） | 紫色 S | 在 ABC 差分扰动上增加历史最优引导项，系数均匀取自 [0, 1.5] |
| ABC | 绿色 A | 与 GABC 共用邻域、适应度和侦察机制，省去最优引导项 |
| GA | 蓝色空心 G | 实数编码、三元锦标赛、算术交叉、逐坐标变异、精英保留 |
| 贪心增站 | 红色空心 H | 在可行候选池内逐次选择使当前目标值最低的新站点 |

第 4 版云端快照保存规划设置和推荐记录。第 3 版项目按课程模式载入，旧结果无法核对时需重新运行。为保留课程项目，请先在列表中选「新建云端项目…」，再输入新名称并保存。只修改名称会更新当前选中的项目。

## 本地启动账户与云端项目 API

需要 Python 3.10 或更高版本。在项目根目录打开终端：

```powershell
py -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn backend.app:app --reload --host 127.0.0.1 --port 8000
```

再开一个终端，在项目根目录启动网页静态服务：

```powershell
py -m http.server 5500
```

浏览器访问 `http://127.0.0.1:5500`，即可注册账户并保存项目。SQLite 数据库默认写入 `backend/data/campusbee.sqlite3`；可通过环境变量 `CAMPUSBEE_DB_PATH` 指定其他数据库文件。API 默认地址是 `http://127.0.0.1:8000`。部署后端到服务器时，应在 `index.html` 引入 `app.js` 之前配置：

本地 API 和 SQLite 数据只保存在运行后端的这台电脑上。要让不同设备真正同步，需先把 API 和数据库部署到所有设备都能访问的服务器。

```html
<script>window.CAMPUSBEE_API_BASE = "https://你的-api-域名";</script>
<script src="core/abc.js?v=planning-1"></script>
<script src="core/abc-client.js?v=planning-1"></script>
<script src="app.js?v=planning-1"></script>
```

正式部署时设置 `CAMPUSBEE_ALLOWED_ORIGINS=https://你的网页域名`，将后端 CORS 限制到实际网页域名并使用 HTTPS；还需增加邮箱/手机验证与登录限流，并考虑将 SQLite 迁移到 PostgreSQL 等服务端数据库。当前注册不做邮箱/手机验证，也没有找回密码功能，适用于本地开发和课程演示，不能直接作为公开生产账户服务。

## 输入数据

CSV 文件需包含 `x,y,parcels` 列，可选 `name` 列。`parcels` 是需求量权重；坐标范围为 −10 至 10，至少两个需求点，日件量须大于 0，启用容量上限时须为整数。可从页面“下载 CSV 模板”取得示例。

区域约束在优化设置的 JSON 编辑框中维护，格式如下：

```json
{
  "allowed": [[-9, -9], [9, -9], [9, 9], [-9, 9]],
  "forbidden": [
    {"name": "建筑区", "polygon": [[-2, 0], [1, 0], [1, 3], [-2, 3]]}
  ]
}
```

所有多边形至少由三个 `[x, y]` 顶点构成。启用区域约束时，候选位置必须位于 allowed 多边形内，且不得位于任何 forbidden 多边形内。

## 数学模型

每个候选解包含 K 个站的坐标，共 2K 维。地图为 −10 至 10 的示意坐标平面，默认每单位 50 米，未考虑实际步行道路和绕行。

**课程模式**把每个地点的全部快件分给最近站，最小化以件量加权的平均距离（米）。

**多目标规划**允许一个地点按件分到多个站。设日总量为 T、每站容量为 C。C 大于 0 时，若 K × C 小于 T 则该站数不可行。系统优先安排改去次近站会增加更多距离的地点，依次使用由近到远的剩余容量。C 填 0 则按最近站分配。此规则是确定性启发式分配，未求解精确最小费用运输问题。

设 A 是按实际分配件量加权的平均距离，D 是有快件分配的最长服务距离，L 是各站负载，B 是总建设费（万元）。设 a、b、c、d 为四项相对权重。

```text
负载不均度 U = Σ |Lᵢ − T/K| / (2T)
综合分 = 100 × (a × A/500 + b × D/500 + c × U + d × B/100) / (a+b+c+d)
```

得分越低越好。500 米和 100 万元是固定换算基准，分数允许超过 100。至少一项非费用权重须大于 0。统一的单站建设费在相同 K 下为常数，通过跨站数比较影响推荐。当前模型不含运营成本和硬性预算上限。

**推荐过程**对 1 至 8 站中容量足够的每个 K 运行一次同种子的 GABC，按未舍入综合分最低者推荐，完全相同优先少建站。增站收益为上一个站数的平均距离减去当前平均距离，负值意味着此次搜索的平均距离增加。推荐受权重和随机种子影响，重要决策应更换种子复核。

## 文件结构

- `index.html`：工作台、地图、数据表、约束配置和报告入口。
- `style.css`：响应式界面样式。
- `app.js` 负责交互、结果对比、绘图、云端项目和文件导出。
- `data/demand-points.csv`：可导入的示例 CSV 数据。
- `docs/用户操作手册.md`：操作步骤与导出说明。
- `docs/软件设计说明.md`：功能模块、数据结构和算法流程说明。
- `backend/app.py`：FastAPI 账户、会话和云端项目接口。
- `requirements.txt`：Python 后端依赖。

## 版本

软件名称：CampusBee 校园快递驿站选址优化系统  
版本：V2.0-dev（软著开发分支第一阶段）  
运行环境：支持 HTML5 Canvas、File API、Blob、`structuredClone` 和 ES2022 的现代桌面/移动浏览器。


## 计算预算与复现

`core/abc.js` 的 `compare(config)` 负责四种方案。相同输入和种子可复现布局。种子留空时生成一个可复用的文本种子，页面和导出 JSON 的 `seedInput` 都会记录它。JSON 中的 `seed` 是内核哈希值，重新运行时请使用 `seedInput`。

- GABC、ABC、GA 从同一批初始布局出发。设种群规模为 N，迭代轮数为 T，每种方法的评估次数为 `N × (1 + 2T)`，包括初始种群。默认 N=24、T=120，三种方法各评估 5,784 次。对比时关闭额外的末端精修。推荐扫描额外评估其他可行站数，卡片中的评估次数只对应选中的站数。
- 两个蜂群算法均使用混合邻域和适度选择压力。每轮每个蜜源先搜索一次，停滞达到阈值的蜜源改为重新采样，再进行 N 次观察蜂搜索。每次评估后立即更新历史最优布局。
- GA 每轮产生 2N 个子代，交叉概率 0.9，每个坐标的变异概率为 `1/(2K)`。上一轮最优个体与子代共同竞争 N 个位置。
- 贪心增站从 `max(80,40K)` 个可行候选点中逐个选出 K 个站点，单独统计评估次数。
- 网页导出 JSON 的 `results` 中每个方案包含标识、坐标数组 `p`、目标值 `value`（课程模式为米，规划模式为分）、实际指标 `metrics`（含 `average`、`farthest`、`imbalance`、`cost`、`loads`、`routes`）、评估次数 `evals` 以及按轮次排列的 `history`。贪心增站的迭代历史为空。单次运行无法说明某一方法在所有场景下最优。

原有的 `run(config)` 仍默认单独运行 ABC，保留消融实验所需的末端精修等选项。
- `core/abc-client.js` 与 `core/abc-worker.js`：Worker 客户端、进度回传及取消。
- `test/core.test.cjs`：内核不变量测试。
- `bench/ablation.cjs`：算法改动消融对比。

运行内核测试：

```powershell
node test/core.test.cjs
node test/planning.test.cjs
python -m unittest discover -s test
```

运行消融实验：

```powershell
node bench/ablation.cjs
```

实验数据为模拟算例，适用于算法对比与复现，不代表实际校园测量结果。搜索仍使用平面直线距离，实际部署前应使用经核实的校园需求与步行路网。
