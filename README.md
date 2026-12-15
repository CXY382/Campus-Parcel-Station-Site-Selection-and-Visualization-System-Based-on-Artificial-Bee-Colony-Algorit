# CampusBee · 校园快递驿站选址优化系统

CampusBee 面向校园快递驿站选址。网页支持交互规划，Python 脚本支持课堂演示。另行启动账户 API 后，可保存和同步网页项目。

## Python 课堂演示

网页继续使用 JavaScript。独立的 [demo.py](demo.py) 用 Python 计算 GABC、ABC、GA 和贪心增站，可直接在 VS Code 或 PyCharm 运行。演示无需登录或启动 API，推荐 Python 3.10 及以上版本。

在仓库根目录打开终端，首次使用绘图时安装 Matplotlib。

```shell
python -m pip install -r requirements-demo.txt
python demo.py
```

默认使用 8 个需求点、3 个驿站、种群规模 24、120 轮、侦察阈值 18、每坐标单位 50 米和种子 `2026`。终端每 10 轮显示历史最短距离、累计评估次数和侦察蜂重启次数，随后列出四种距离和全部驿站坐标。图中虚线标出 GABC 首次距离本次最终值不超过 0.10 米的轮次，这是一项运行结束后的观察指标。

| 演示内容 | 在项目根目录执行 |
| --- | --- |
| 仅用标准库输出数据 | `python demo.py --no-plot` |
| 每轮输出，改成四个站 | `python demo.py --stations 4 --every 1` |
| 保存图片且不弹窗 | `python demo.py --no-show` |
| 使用自定义需求 CSV | `python demo.py --input data/demand-points.csv` |
| 复算网页导出的 JSON | `python demo.py --input campusbee-result.json` |
| 查看完整参数 | `python demo.py --help` |

如要演示网页与 Python 使用同一组输入，先在工作台运行一次并导出 JSON，再将文件放在项目根目录，执行上表的复算命令。程序读取需求点、区域、参数和原始种子 `seedInput`，每次从头搜索。命令行选项可以覆盖输入参数。

生成的 `demo_output/` 目录内有 `stations.csv`（每个站点一行）、`convergence.csv`（含第 0 轮）、`result.json`（输入与完整结果）和 `campusbee.png`（安装 Matplotlib 后生成）。同一目录再次运行将覆盖同名输出。使用 `--out run2` 可以保留另一份结果。

### 讲解代码的顺序

1. 在 [demo.py](demo.py) 顶部找到 `DEFAULTS`，说明站点数量、蜜源数量和种子的意义。
2. 在 [core/campus.py](core/campus.py) 的 `Campus.objective` 查看需求量加权平均距离的计算。默认边界和禁建区在 [data/areas.json](data/areas.json)。
3. 在 [core/optimizer.py](core/optimizer.py) 的 `BeeColony.neighbour` 查看 `guide` 引导项，在 `BeeColony.step` 查看三类蜂的更新逻辑。`compare` 依次运行四种方法。
4. 在 [core/charts.py](core/charts.py) 查看选址地图、距离比较和收敛图如何读取真实计算结果。

默认算例的一次复现实例为 GABC 158.49 米、ABC 161.29 米、GA 158.98 米、贪心增站 185.50 米。这些结果只对应上述输入和种子。

## 主要功能

1. **需求数据维护**：编辑、添加、删除需求点；选择教学楼、食堂、图书馆、体育场、宿舍区或自定义地点类型后在地图点选位置，并填写日快递量；也支持 CSV 导入或下载模板。
2. **区域约束**：在地图上逐点绘制自定义禁建多边形，可改名或删除；也可在高级 JSON 编辑器中同时调整允许区域和禁建区域。不可行位置不会作为蜜源或候选站点接受。
3. **可配置驿站数量**：可设置 1–8 个驿站；算法按设定数量联合搜索位置，每个需求点由最近的驿站服务。
4. **GABC 主方案**使用历史最优布局引导雇佣蜂和观察蜂搜索，保留侦察蜂重启。地图支持查看全部方案，也能单独切换。
5. **方案对比**同时展示 GABC、ABC、GA 遗传算法和贪心增站。四种方法使用相同的需求、驿站数、约束和距离模型。
6. **结果与导出**提供四种方案的平均距离、坐标、评估次数及相对 GABC 的距离差。可导出 CSV、JSON 或可打印报告。
7. **账户与项目同步**：账号密码注册/登录；按账户隔离云端项目；支持创建、读取、更新和删除选址项目。

## 仅体验网页

直接打开 `index.html` 即可在浏览器计算。建议在根目录执行 `python -m http.server 5500`，打开 `http://127.0.0.1:5500`，通过 Web Worker 在后台运行并支持停止。双击 HTML 文件时使用主线程，大数据集计算期间可能短暂占用页面。账户和云端项目需要另行启动下述 API。

## 四种方案如何比较

1. 设置驿站数量（1–8）、需求点及禁建区，点击 **运行 GABC 与三种对照**。
2. 在地图下方查看四张结果卡。主方案固定为 GABC，“本次最短”按本次加权平均距离标注，精度为 0.01 m。若对照方法更短，卡片会显示实际差距。
3. 在地图上方切换方案，查看每个需求点到最近站点的连线。全部方案叠加时，虚线指向 GABC 站点。站点接近时可单独查看。
4. 在收敛图中选择轮次，读取三种迭代算法从第 0 轮开始的历史最优距离。贪心法逐次改变站数，只比较最终 K 站的距离。

| 方案 | 地图标记 | 搜索方式 |
| --- | --- | --- |
| GABC（主方案） | 紫色 S | 在 ABC 差分扰动上增加历史最优引导项，系数均匀取自 [0, 1.5] |
| ABC | 绿色 A | 与 GABC 共用邻域、适应度和侦察机制，省去最优引导项 |
| GA | 蓝色空心 G | 实数编码、三元锦标赛、算术交叉、逐坐标变异、精英保留 |
| 贪心增站 | 红色空心 H | 在可行候选池内逐次选择使当前距离最短的新站点 |

旧版云端项目仍可载入需求、约束和参数。请重新运行以获得四种方案，保存后即可恢复本次对比结果。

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
<script src="core/abc.js?v=gabc-1"></script>
<script src="core/abc-client.js?v=gabc-1"></script>
<script src="app.js?v=gabc-1"></script>
```

正式部署时设置 `CAMPUSBEE_ALLOWED_ORIGINS=https://你的网页域名`，将后端 CORS 限制到实际网页域名并使用 HTTPS；还需增加邮箱/手机验证与登录限流，并考虑将 SQLite 迁移到 PostgreSQL 等服务端数据库。当前注册不做邮箱/手机验证，也没有找回密码功能，适用于本地开发和课程演示，不能直接作为公开生产账户服务。

## 输入数据

CSV 文件需包含 `x,y,parcels` 列，可选 `name` 列。`parcels` 是需求量权重；坐标范围为 −10 至 10，快递量必须大于 0。可从页面“下载 CSV 模板”取得示例。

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

令需求点为 \(d_i=(x_i,y_i)\)，快递量为 \(w_i\)，固定设置的驿站位置为 \(s_j=(x_j,y_j), j=1,\dots,K\)，坐标单位换算距离为 \(q\) 米，则每个需求点由最近驿站服务，目标函数为：

\[
F(s_1,\dots,s_K)=\frac{\sum_i w_i q\min_j\sqrt{(x_j-x_i)^2+(y_j-y_i)^2}}{\sum_i w_i}
\]

优化目标是在可行区域内最小化需求加权平均直线距离。驿站数量 \(K\) 由使用者设定，不在目标函数中自动决定；应在不同 K 下分别运行并结合预算、租金和运营能力比较。内置地图是 −10 至 10 的示意坐标平面，地图点击设置的是模型坐标而非 GPS 地址；示例数据为模拟数据。直线距离不能代替真实道路步行距离。实际部署时应导入经过核实的需求数据和校园可建设范围，并按校园底图建立坐标对应关系。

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
版本：V1.2  
运行环境：支持 HTML5 Canvas、File API、Blob、`structuredClone` 和 ES2022 的现代桌面/移动浏览器。


## 计算预算与复现

`core/abc.js` 的 `compare(config)` 负责四种方案。相同输入和种子可复现布局。种子留空时生成一个可复用的文本种子，页面和导出 JSON 的 `seedInput` 都会记录它。JSON 中的 `seed` 是内核哈希值，重新运行时请使用 `seedInput`。

- GABC、ABC、GA 从同一批初始布局出发。设种群规模为 N，迭代轮数为 T，每种方法的评估次数为 `N × (1 + 2T)`，包括初始种群。默认 N=24、T=120，三种方法各评估 5,784 次。对比时关闭额外的末端精修。
- 两个蜂群算法均使用混合邻域和适度选择压力。每轮每个蜜源先搜索一次，停滞达到阈值的蜜源改为重新采样，再进行 N 次观察蜂搜索。每次评估后立即更新历史最优布局。
- GA 每轮产生 2N 个子代，交叉概率 0.9，每个坐标的变异概率为 `1/(2K)`。上一轮最优个体与子代共同竞争 N 个位置。
- 贪心增站从 `max(80,40K)` 个可行候选点中逐个选出 K 个站点，单独统计评估次数。
- `results` 中每个方案包含标识、坐标数组 `p`、加权平均距离 `value`、评估次数 `evals` 以及按轮次排列的 `history`。贪心增站的迭代历史为空。单次运行无法说明某一方法在所有场景下最优。

原有的 `run(config)` 仍默认单独运行 ABC，保留消融实验所需的末端精修等选项。
- `core/abc-client.js` 与 `core/abc-worker.js`：Worker 客户端、进度回传及取消。
- `test/core.test.cjs`：内核不变量测试。
- `bench/ablation.cjs`：算法改动消融对比。

运行内核测试：

```powershell
node test/core.test.cjs
```

运行消融实验：

```powershell
node bench/ablation.cjs
```

实验数据为模拟算例，适用于算法对比与复现，不代表实际校园测量结果。搜索仍使用平面直线距离，实际部署前应使用经核实的校园需求与步行路网。
