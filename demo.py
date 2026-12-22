"""CampusBee 课堂演示。用 PyCharm 或 VS Code 直接运行这个文件即可。

python demo.py                              # 默认三站，输出表格和图
python demo.py --stations 4 --every 1        # 改为四站，显示每轮进度
python demo.py --input campusbee-result.json # 复算网页导出的参数与需求
python demo.py --no-plot                    # 无需安装第三方包
"""
from __future__ import annotations

import argparse
import csv
import json
from dataclasses import asdict
from pathlib import Path

from core.campus import Campus, stations
from core.optimizer import BeeColony, Result, compare

ROOT = Path(__file__).resolve().parent
# 也可以直接在此修改参数，再点击 IDE 的运行按钮。
DEFAULTS = {
    "stationCount": 3,   # K：驿站数
    "foodCount": 24,    # N：蜜源数量，同时也是 GA 的种群规模
    "cycles": 120,      # 搜索轮数
    "limit": 18,        # 连续失败多少次后派出侦察蜂
    "scale": 50,        # 每个坐标单位代表多少米
    "seed": "2026",     # 固定种子，方便和网页逐项核对
}


def arguments() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="校园快递驿站选址 · GABC 与三种对照")
    parser.add_argument("--yaohu", action="store_true", help="使用江西师大瑶湖校区路网与多目标示例")
    parser.add_argument("--distance", choices=("walk", "line"), help="沿路步行或直线距离")
    parser.add_argument("--input", type=Path, help="需求点 CSV 或网页导出的结果 JSON")
    parser.add_argument("--plan", action="store_true", help="按综合评分选址")
    parser.add_argument("--recommend", action="store_true", help="比较 1 至 8 站，采用最低分的站数")
    parser.add_argument("--capacity", type=int, help="单站日容量，0 不限")
    parser.add_argument("--unit-cost", type=float, help="每站建设费用（万元）")
    parser.add_argument("--weights", type=float, nargs=4, metavar=("AVG","MAX","BALANCE","COST"), help="平均距离、最远距离、负载均衡、建设费用的相对权重")
    parser.add_argument("--stations", type=int, help="驿站个数，1 至 8")
    parser.add_argument("--population", type=int, help="蜜源数与种群规模")
    parser.add_argument("--cycles", type=int, help="迭代轮数")
    parser.add_argument("--limit", type=int, help="侦察蜂阈值")
    parser.add_argument("--scale", type=float, help="每个坐标单位对应的米数")
    parser.add_argument("--seed", help="文本或数字种子")
    parser.add_argument("--every", type=int, default=10, help="每隔几轮打印，默认 10")
    parser.add_argument("--out", type=Path, default=ROOT / "demo_output", help="输出目录")
    parser.add_argument("--no-show", action="store_true", help="仅保存图，不弹出窗口")
    parser.add_argument("--no-plot", action="store_true", help="只打印结果和保存数据，跳过绘图")
    args = parser.parse_args()
    if args.every < 1:
        parser.error("--every 至少为 1")
    return args


def load_config(args: argparse.Namespace) -> dict:
    """只读取输入和参数，忽略 JSON 中已有的结果，保证现场真正重新计算。"""
    path = args.input or ROOT / "data" / "demand-points.csv"
    config = dict(DEFAULTS)
    if args.yaohu:
        if args.input:
            raise ValueError("请在 --yaohu 与 --input 之间选择一种输入")
        from core.walking import yaohu
        data = yaohu()
        config.update(demands=data["demands"], scale=data["scale"], stationCount=4,
                      areas=dict(allowed=data["allowed"], forbidden=[]), constraintsEnabled=True,
                      map=dict(kind="yaohu", version=data["version"], distance="walk"))
    elif path.suffix.lower() == ".json":
        data = json.loads(path.read_text(encoding="utf-8-sig"))
        if not isinstance(data, dict) or "demands" not in data or "seedInput" not in data:
            raise ValueError("请选择工作台“导出 JSON”生成的文件。")
        for key in ("stationCount", "foodCount", "cycles", "limit", "scale",
                    "demands", "areas", "constraintsEnabled", "planning", "map"):
            if key in data:
                config[key] = data[key]
        # 网页的 seed 是哈希值；真正的原始种子在 seedInput。
        config["seed"] = data["seedInput"]
    elif path.suffix.lower() == ".csv":
        with path.open(encoding="utf-8-sig", newline="") as stream:
            config["demands"] = list(csv.DictReader(stream))
        config["areas"] = json.loads((ROOT / "data" / "areas.json").read_text(encoding="utf-8"))
        config["constraintsEnabled"] = True
    else:
        raise ValueError("输入文件应为 .csv 或 .json")
    for key, value in (("stationCount", args.stations), ("foodCount", args.population),
                       ("cycles", args.cycles), ("limit", args.limit),
                       ("scale", args.scale), ("seed", args.seed)):
        if value is not None:
            config[key] = value
    if args.recommend and args.stations is not None:
        raise ValueError("推荐站数和指定站数请二选一")
    if args.distance:
        if (config.get("map") or {}).get("kind") != "yaohu":
            raise ValueError("切换步行和直线距离需要 --yaohu 或校园项目 JSON")
        config["map"]["distance"] = args.distance
    if args.yaohu or args.plan or args.recommend or args.capacity is not None or args.unit_cost is not None or args.weights:
        plan = config.get("planning") or {
            "capacity": 300, "unitCost": 20,
            "weights": {"average": 50, "farthest": 20, "balance": 10, "cost": 20}}
        if args.capacity is not None:
            plan["capacity"] = args.capacity
        if args.unit_cost is not None:
            plan["unitCost"] = args.unit_cost
        if args.weights:
            plan["weights"] = dict(zip(("average", "farthest", "balance", "cost"), args.weights))
        config["planning"] = plan
    return config


def recommend(config: dict) -> dict:
    """逐个站数采用相同种子，比较未舍入的 GABC 综合分，平分时少建站。"""
    check = Campus({**config, "stationCount": 8}, scan=True)
    config["seed"] = check.seed
    options = []
    previous = None
    for k in range(1, 9):
        if check.capacity and k*check.capacity < check.total:
            print(f"{k} 站  容量不足，缺 {check.total-k*check.capacity:g} 件/日")
            options.append(dict(k=k, feasible=False, shortage=check.total-k*check.capacity))
            continue
        if check.network and len(check.network.sites) < k:
            options.append(dict(k=k, feasible=False, sites=len(check.network.sites)))
            continue
        campus = Campus({**config, "stationCount": k})
        result = BeeColony(campus).run()
        row = {key: value for key, value in result.metrics.items() if key != "routes"}
        row.update(k=k, feasible=True, stations=stations(result.layout),
                   saved=previous-result.distance if previous is not None else None)
        options.append(row)
        previous = result.distance
        print(f"{k} 站  平均 {row['average']:.2f} m  最远 {row['farthest']:.2f} m  "
              f"费用 {row['cost']:g} 万元  综合分 {row['score']:.3f}")
    if not any(r["feasible"] for r in options):
        raise ValueError("可用道路节点不足，请放宽约束或提高单站容量")
    winner = min((r for r in options if r["feasible"]), key=lambda r: r["score"])
    print(f"建议建 {winner['k']} 站。下方按相同设置运行四种方法。")
    return dict(selected=winner["k"], options=options)


def print_results(results: list[Result], planning=False) -> None:
    if planning:
        print("\n第二步  比较综合评分（越低越好）")
        for r in results:
            m = r.metrics
            print(f"{r.name}  {m['score']:.3f} 分  平均 {r.distance:.2f} m  最远 {m['farthest']:.2f} m"
                  f"  不均度 {m['imbalance']:.1%}  建设费 {m['cost']:g} 万元  负载 {m['loads']}")
        print("\n第三步  查看站点坐标")
        for r, prefix in zip(results, "SAGH"):
            print(r.name, "  ".join(f"{prefix}{i} ({x:.4f}, {y:.4f})"
                  for i, (x, y) in enumerate(stations(r.layout), 1)))
        return
    print("\n第二步  比较四种方案（加权平均距离越短越好）")
    print("-" * 66)
    print("算法          平均距离       相对 GABC 的差值       评估次数")
    primary = results[0]
    for r in results:
        name = "贪心增站" if r.name == "贪心增站" else f"{r.name:<8}"
        print(f"{name}   {r.distance:9.2f} m        {r.distance-primary.distance:+9.2f} m"
              f"         {r.evaluations:>7,}")
    print("-" * 66)
    shortest = min(r.distance for r in results)
    winners = [r.name for r in results if f"{r.distance:.2f}" == f"{shortest:.2f}"]
    print(f"本次最短（精确到 0.01 米）  {'、'.join(winners)}  {shortest:.2f} m")
    initial = primary.history[0]
    reduction = (initial - primary.distance) / initial if initial > 0 else 0.0
    print(f"GABC 从 {initial:.2f} m 降至 {primary.distance:.2f} m，缩短 {reduction:.2%}。")
    # 这是事后描述曲线的指标，不将后续微小改善解释成已证明全局收敛。
    first = next(i for i, v in enumerate(primary.history) if v <= primary.distance + 0.1)
    print(f"第 {first} 轮起，GABC 与最终值的差距不超过 0.10 米。")
    print("\n第三步  查看各方案的驿站坐标")
    for r, prefix in zip(results, "SAGH"):
        print(f"\n{r.name}")
        for i, (x, y) in enumerate(stations(r.layout), 1):
            print(f"  {prefix}{i}   ({x:8.4f}, {y:8.4f})")


def save_data(folder: Path, config: dict, campus: Campus, results: list[Result]) -> None:
    """表格便于课堂展示，JSON 保留完整浮点值与重现实验的输入。"""
    folder.mkdir(parents=True, exist_ok=True)
    credit = campus.network.data["credit"] + " · https://www.openstreetmap.org/copyright" if campus.network else ""
    with (folder / "stations.csv").open("w", newline="", encoding="utf-8-sig") as f:
        writer = csv.writer(f)
        extra = ["综合分","最远距离(m)","负载不均度","建设费(万元)","本站件量"] if campus.planning else []
        if credit:
            extra.extend(["距离方式", "地图数据来源"])
        writer.writerow(["算法", "站点", "X", "Y", "加权平均距离(m)", "评估次数", *extra])
        for r, prefix in zip(results, "SAGH"):
            for i, (x, y) in enumerate(stations(r.layout), 1):
                m = r.metrics
                info = [m["score"],m["farthest"],m["imbalance"],m["cost"],m["loads"][i-1]] if campus.planning else []
                if credit:
                    info.extend(["沿路步行" if campus.network.walk else "直线距离", credit])
                writer.writerow([r.name, f"{prefix}{i}", x, y, r.distance, r.evaluations, *info])
    with (folder / "convergence.csv").open("w", newline="", encoding="utf-8-sig") as f:
        writer = csv.writer(f)
        unit = "分" if campus.planning else "m"
        writer.writerow(["轮次", *[f"{name}({unit})" for name in ("GABC", "ABC", "GA")]])
        for i, values in enumerate(zip(*(r.history for r in results if r.history))):
            writer.writerow([i, *values])
    report = {**config, "seedInput": campus.seed, "seed": campus.seed,
              "demands": [asdict(d) for d in campus.demands],
              "results": [asdict(r) for r in results]}
    if credit:
        report["mapAttribution"] = credit
    (folder / "result.json").write_text(json.dumps(report, ensure_ascii=False, indent=2),
                                        encoding="utf-8")


def main() -> None:
    args = arguments()
    config = load_config(args)
    if args.recommend:
        config["recommendation"] = recommend(config)
        config["stationCount"] = config["recommendation"]["selected"]
    campus = Campus(config)
    print("CampusBee  |  校园快递驿站选址  |  Python 演示")
    if campus.network:
        print("江西师范大学 · 瑶湖校区  |  " + ("沿路步行估算" if campus.network.walk else "直线距离"))
    print(f"{len(campus.demands)} 个需求点，日均 {campus.total:g} 件，规划 {campus.k} 个驿站")
    print(f"种群 {campus.n}，迭代 {campus.cycles} 轮，侦察阈值 {campus.limit}，"
          f"每单位 {campus.scale:g} 米，随机种子 {campus.seed}")
    print("\n第一步  运行三种迭代算法，再用贪心法逐站加入候选点")
    unit = "分" if campus.planning else "m"
    print("算法     轮次     历史最低目标值    已评估次数    累计侦察重启")
    scouts = 0

    def progress(name: str, cycle: int, distance: float, evaluations: int, restarts: int):
        nonlocal scouts
        if cycle == 0:
            scouts = 0
        scouts += restarts
        if cycle % args.every == 0 or cycle == campus.cycles:
            count = str(scouts) if name != "GA" else "-"
            print(f"{name:<5}  {cycle:>4}       {distance:8.3f} {unit}       "
                  f"{evaluations:>7,}         {count:>5}", flush=True)

    # 在下一行设置断点，使用“单步进入”查看算法更新。
    results = compare(campus, progress)
    print_results(results, bool(campus.planning))
    save_data(args.out, config, campus, results)
    print(f"\n数据已保存至 {args.out.resolve()}")
    if not args.no_plot:
        try:
            from core.charts import draw
        except ModuleNotFoundError as exc:
            if exc.name != "matplotlib":
                raise
            print("需要图形时请执行 python -m pip install matplotlib")
            return
        draw(campus, results, args.out, show=not args.no_show)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError, TypeError, OverflowError) as exc:
        raise SystemExit(f"无法完成演示，请检查输入文件或参数。{exc}") from exc
