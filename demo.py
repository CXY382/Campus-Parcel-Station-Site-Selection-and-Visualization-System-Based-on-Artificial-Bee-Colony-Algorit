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
from core.optimizer import Result, compare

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
    parser.add_argument("--input", type=Path, help="需求点 CSV 或网页导出的结果 JSON")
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
    if path.suffix.lower() == ".json":
        data = json.loads(path.read_text(encoding="utf-8-sig"))
        if not isinstance(data, dict) or "demands" not in data or "seedInput" not in data:
            raise ValueError("请选择工作台“导出 JSON”生成的文件。")
        for key in ("stationCount", "foodCount", "cycles", "limit", "scale",
                    "demands", "areas", "constraintsEnabled"):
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
    return config


def print_results(results: list[Result]) -> None:
    print("\n第二步  比较四种方案（加权平均直线距离越短越好）")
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
    with (folder / "stations.csv").open("w", newline="", encoding="utf-8-sig") as f:
        writer = csv.writer(f)
        writer.writerow(["算法", "站点", "X", "Y", "加权平均距离(m)", "评估次数"])
        for r, prefix in zip(results, "SAGH"):
            for i, (x, y) in enumerate(stations(r.layout), 1):
                writer.writerow([r.name, f"{prefix}{i}", x, y, r.distance, r.evaluations])
    with (folder / "convergence.csv").open("w", newline="", encoding="utf-8-sig") as f:
        writer = csv.writer(f)
        writer.writerow(["轮次", "GABC(m)", "ABC(m)", "GA(m)"])
        for i, values in enumerate(zip(*(r.history for r in results if r.history))):
            writer.writerow([i, *values])
    report = {**config, "seedInput": campus.seed, "seed": campus.seed,
              "demands": [asdict(d) for d in campus.demands],
              "results": [asdict(r) for r in results]}
    (folder / "result.json").write_text(json.dumps(report, ensure_ascii=False, indent=2),
                                        encoding="utf-8")


def main() -> None:
    args = arguments()
    config = load_config(args)
    campus = Campus(config)
    print("CampusBee  |  校园快递驿站选址  |  Python 演示")
    print(f"{len(campus.demands)} 个需求点，日均 {campus.total:g} 件，规划 {campus.k} 个驿站")
    print(f"种群 {campus.n}，迭代 {campus.cycles} 轮，侦察阈值 {campus.limit}，"
          f"每单位 {campus.scale:g} 米，随机种子 {campus.seed}")
    print("\n第一步  运行三种迭代算法，再用贪心法逐站加入候选点")
    print("算法     轮次     历史最短距离      已评估次数    累计侦察重启")
    scouts = 0

    def progress(name: str, cycle: int, distance: float, evaluations: int, restarts: int):
        nonlocal scouts
        if cycle == 0:
            scouts = 0
        scouts += restarts
        if cycle % args.every == 0 or cycle == campus.cycles:
            count = str(scouts) if name != "GA" else "-"
            print(f"{name:<5}  {cycle:>4}       {distance:8.3f} m       "
                  f"{evaluations:>7,}         {count:>5}", flush=True)

    # 在下一行设置断点，使用“单步进入”查看算法更新。
    results = compare(campus, progress)
    print_results(results)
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
