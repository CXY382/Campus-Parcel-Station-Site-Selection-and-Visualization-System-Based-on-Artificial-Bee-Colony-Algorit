"""课堂演示图。所有标注都从本次运行结果生成。"""
from __future__ import annotations

import math
from pathlib import Path

import matplotlib as mpl
from matplotlib import font_manager
from matplotlib.lines import Line2D
from matplotlib.patches import Patch, Polygon
from matplotlib.ticker import MaxNLocator

from .campus import Campus, stations
from .optimizer import Result

INK, MUTED, GRID = "#192f33", "#4c6566", "#dce7e6"
PURPLE, GREEN, BLUE, RED = "#7145bd", "#13785e", "#2875bb", "#d55346"
ORANGE = "#e77d35"


def draw(campus: Campus, results: list[Result], output: Path, show: bool = True) -> None:
    if not show:
        mpl.use("Agg")
    from matplotlib import pyplot as plt

    # 优先使用操作系统已有中文字体，无可用字体时使用英文图例。
    available = {font.name for font in font_manager.fontManager.ttflist}
    choices = ["Microsoft YaHei", "SimHei", "PingFang SC", "Noto Sans CJK SC",
               "Source Han Sans SC", "WenQuanYi Zen Hei", "Arial Unicode MS"]
    font = next((name for name in choices if name in available), None)
    zh = font is not None
    style = {"font.family": font or "DejaVu Sans", "axes.unicode_minus": False,
             "axes.spines.top": False, "axes.spines.right": False, "axes.edgecolor": GRID,
             "font.size": 10, "xtick.color": MUTED, "ytick.color": MUTED,
             "axes.labelcolor": MUTED, "text.color": INK, "figure.facecolor": "white"}
    primary = results[0]
    with mpl.rc_context(style):
        fig = plt.figure(figsize=(14, 8.5), dpi=96)
        fig.text(.055, .941, "CampusBee", color=GREEN, weight="bold", size=21)
        fig.text(.202, .941, "校园快递驿站选址" if zh else "Campus parcel station planning",
                 weight="bold", size=20)
        seed = campus.seed if len(campus.seed) < 24 else campus.seed[:20] + "..."
        caption = (f"{len(campus.demands)} 个需求点    /    {campus.k} 个驿站    /    "
                   f"种群 {campus.n}    /    {campus.cycles} 轮    /    种子 {seed}" if zh else
                   f"{len(campus.demands)} demand points    /    {campus.k} stations    /    "
                   f"N = {campus.n}    /    {campus.cycles} iterations    /    seed {seed}")
        fig.text(.056, .897, caption, color=MUTED, size=11, parse_math=False)
        fig.text(.946, .94, f"GABC    {primary.distance:.2f} m", ha="right", size=20,
                 weight="bold", color=PURPLE)
        fig.text(.946, .897, "需求加权平均直线距离" if zh else "Demand-weighted mean distance",
                 color=MUTED, ha="right", size=11)
        fig.add_artist(Line2D([.055, .946], [.866, .866], transform=fig.transFigure, color=GRID))
        map_axes = fig.add_axes([.056, .164, .449, .616])
        bar_axes = fig.add_axes([.604, .568, .343, .207])
        curve_axes = fig.add_axes([.604, .147, .343, .28])
        draw_map(map_axes, campus, primary, zh)
        draw_distances(bar_axes, results, zh)
        draw_curves(curve_axes, results, zh)
        fig.text(.056, .03, (f"示意平面    /    1 单位 = {campus.scale:g} 米    /    虚线连接服务驿站"
                              if zh else f"Model coordinates    /    {campus.scale:g} m per unit    /    Assigned station links"),
                 size=9, color=MUTED)
        fig.text(.946, .03, ("第 0 轮为初始种群，贪心增站只比较最终布局。" if zh else
                              "Iteration 0 is the initial population. Greedy has no iteration curve."),
                 size=9, color=MUTED, ha="right")
        path = output / "campusbee.png"
        fig.savefig(path, dpi=200, facecolor="white")
        print(f"演示图已保存至 {path.resolve()}", flush=True)
        if show:
            plt.show()
        plt.close(fig)


def draw_map(ax, campus: Campus, main: Result, zh: bool):
    ax.set_title("GABC 推荐布局" if zh else "GABC layout", loc="left", size=14, pad=15,
                 weight="bold", color=INK)
    ax.set(xlim=(-10, 10), ylim=(-10, 10), aspect="equal")
    ax.set_xticks(range(-10, 11, 2))
    ax.set_yticks(range(-10, 11, 2))
    ax.grid(color=GRID, alpha=.65, linewidth=.6)
    ax.set_axisbelow(True)
    if campus.allowed:
        ax.add_patch(Polygon(campus.allowed, facecolor="#eaf5ef", edgecolor="#6cab8e", zorder=0))
    for zone in campus.forbidden:
        ax.add_patch(Polygon(zone, facecolor="#f8e1db", edgecolor="#d78271", hatch="//", lw=1))
    points = stations(main.layout)
    peak_demand = max(q.parcels for q in campus.demands)
    links = [[] for _ in campus.demands]
    if main.metrics:
        for route in main.metrics["routes"]:
            links[route["demand"]].append(points[route["station"]])
    for i, d in enumerate(campus.demands):
        for x, y in links[i] or [min(points, key=lambda p: math.hypot(d.x-p[0], d.y-p[1]))]:
            ax.plot([x, d.x], [y, d.y], color=GREEN, lw=1.1, linestyle=(0, (4, 4)), alpha=.65, zorder=2)
        area = 55 + 240 * d.parcels / peak_demand
        ax.scatter(d.x, d.y, s=area, c=ORANGE, edgecolors="white", lw=1.5, zorder=3)
        if len(campus.demands) <= 18:
            right = d.x < 4
            name = d.name if zh else f"D{i+1}"
            ax.annotate(f"{name}  {d.parcels:g}", (d.x, d.y), textcoords="offset points",
                        xytext=(12 if right else -12, 0), ha="left" if right else "right",
                        va="center", fontsize=9, zorder=5, parse_math=False)
    for i, (x, y) in enumerate(points, 1):
        ax.scatter(x, y, s=130, color=PURPLE, edgecolors="white", linewidth=1.6, zorder=6)
        ax.annotate(f"S{i}", (x, y), xytext=(0, 12 if y < 8.5 else -21), ha="center",
                    textcoords="offset points", weight="bold", color=PURPLE, size=10, zorder=7)
    legends = [
        Line2D([], [], marker="o", color=ORANGE, ls="", label="需求点及日件量" if zh else "Daily demand"),
        Line2D([], [], marker="o", color=PURPLE, ls="", label="推荐驿站" if zh else "Station"),
    ]
    if campus.forbidden:
        legends.append(Patch(facecolor="#f8e1db", edgecolor="#d78271", hatch="//",
                             label="禁建区" if zh else "Excluded"))
    ax.legend(handles=legends, loc="upper center", bbox_to_anchor=(.5, -.08), ncol=3,
              frameon=False, handletextpad=.5, columnspacing=1.4, fontsize=9)


def draw_distances(ax, results: list[Result], zh: bool):
    ax.set_title("四种方案的平均距离（米）" if zh else "Mean distance (m)", loc="left",
                 size=14, pad=17, weight="bold", color=INK)
    values = [row.distance for row in results]
    ax.barh(range(4), values, height=.48, color=[PURPLE, GREEN, BLUE, RED])
    ax.set_yticks(range(4), ["GABC", "ABC", "GA", "贪心增站" if zh else "Greedy"])
    ax.invert_yaxis()
    maximum = max(values) or 1
    ax.set_xlim(0, maximum * 1.28)
    ax.spines[["bottom", "left"]].set_visible(False)
    ax.set_xticks([])
    ax.tick_params(axis="y", length=0, pad=10)
    for i, value in enumerate(values):
        ax.text(value + maximum * .025, i, f"{value:.2f}", va="center", size=11, weight="bold")


def draw_curves(ax, results: list[Result], zh: bool):
    title = "各轮历史最短距离（米）" if zh else "Best distance so far (m)"
    if results[0].metrics:
        title = "各轮历史最低综合评分" if zh else "Best score so far"
    ax.set_title(title, loc="left",
                 size=14, pad=14, weight="bold", color=INK)
    ax.grid(axis="y", color=GRID, lw=.8)
    for row, color, line in zip(results[:3], [PURPLE, GREEN, BLUE], ["-", "--", ":"]):
        ax.plot(row.history, label=row.name, color=color, ls=line, lw=2.2)
    main = results[0]
    first = next(i for i,v in enumerate(main.history) if v <= main.history[-1] + .1)
    ax.axvline(first, color=MUTED, ls="--", lw=.9, alpha=.75)
    ax.scatter(first, main.history[first], s=45, color=PURPLE, edgecolors="white", zorder=4)
    ax.set_xlim(0, len(main.history)-1)
    ax.xaxis.set_major_locator(MaxNLocator(nbins=6, integer=True))
    ax.set_xlabel("迭代轮数" if zh else "Iteration", labelpad=5)
    ax.legend(frameon=False, ncol=3, loc="upper right", fontsize=9, columnspacing=1, handlelength=1.6)
    note = (f"第 {first} 轮起，GABC 与最终值的差距不超过 0.10 米" if zh else
            f"From iteration {first}, GABC stays within 0.10 m of its final value")
    if main.metrics:
        note = f"第 {first} 轮起，GABC 距最终值不超过 0.10 分" if zh else f"Within 0.10 points from iteration {first}"
    ax.text(.97, .63, note, transform=ax.transAxes, ha="right", color=PURPLE, fontsize=9,
            bbox=dict(boxstyle="round,pad=.48", facecolor="#f4f0fc", edgecolor="none", alpha=.96))
