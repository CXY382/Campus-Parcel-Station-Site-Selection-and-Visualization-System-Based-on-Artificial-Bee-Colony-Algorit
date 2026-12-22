"""问题建模：需求量、可行区域、距离和可复现的随机采样。仅使用标准库。"""
from __future__ import annotations

import math
import time
from .walking import RoadNetwork
from dataclasses import dataclass

Point = tuple[float, float]
Layout = list[float]  # [x1, y1, x2, y2, ...]，一份解同时描述全部驿站。


class RandomStream:
    """复用网页的 FNV-1a 文本种子和 Mulberry32，方便同一组数据跨语言演示。"""

    def __init__(self, seed: str):
        mask = 0xffffffff
        h = 2166136261
        # JavaScript 的 charCodeAt 按 UTF-16 码元读取，中文种子也能复现。
        units = seed.encode("utf-16-le")
        for i in range(0, len(units), 2):
            h = ((h ^ int.from_bytes(units[i:i+2], "little")) * 16777619) & mask
        self.seed = self.state = h

    def random(self) -> float:
        """返回 [0, 1) 的随机数，按 32 位无符号整数截断中间结果。"""
        mask = 0xffffffff
        self.state = (self.state + 0x6d2b79f5) & mask
        t = self.state
        t = ((t ^ (t >> 15)) * (t | 1)) & mask
        t ^= (t + ((t ^ (t >> 7)) * (t | 61))) & mask
        return (t ^ (t >> 14)) / 4294967296

    def index(self, size: int) -> int:
        return int(self.random() * size)


def stations(layout: Layout) -> list[Point]:
    return list(zip(layout[::2], layout[1::2]))


def coordinate(value) -> float:
    value = float(value)
    if not -10 <= value <= 10:
        raise ValueError("坐标必须在 -10 到 10 之间")
    return value


def polygon(points) -> list[Point]:
    if not isinstance(points, list) or not 3 <= len(points) <= 1000:
        raise ValueError("区域多边形需要 3 到 1000 个顶点")
    return [(coordinate(x), coordinate(y)) for x, y in points]


def inside(x: float, y: float, vertices: list[Point]) -> bool:
    """射线法。水平向右的射线穿过奇数条边时，点在多边形内。"""
    hit = False
    xj, yj = vertices[-1]
    for xi, yi in vertices:
        if (yi > y) != (yj > y) and x < (xj-xi) * (y-yi) / (yj-yi) + xi:
            hit = not hit
        xj, yj = xi, yi
    return hit


@dataclass(frozen=True)
class Demand:
    name: str
    x: float
    y: float
    parcels: float


class Campus:
    """四种算法共享同一目标函数、边界、需求点和参数。"""

    def __init__(self, config: dict, *, scan=False):
        def integer(key: str, default: int, low: int, high: int) -> int:
            value = float(config.get(key, default))
            if not value.is_integer() or not low <= value <= high:
                raise ValueError(f"{key} 需要 {low} 到 {high} 之间的整数")
            return int(value)

        self.k = integer("stationCount", 3, 1, 8)
        self.n = integer("foodCount", 24, 2, 60)
        self.cycles = integer("cycles", 120, 1, 400)
        self.limit = integer("limit", 18, 1, 60)
        self.scale = float(config.get("scale", 50))
        if not 0 < self.scale <= 10000:
            raise ValueError("每坐标单位米数应在 (0, 10000] 内")
        seed = config.get("seed")
        self.seed = str(seed).strip() if seed is not None else ""
        self.seed = self.seed or str(time.time_ns() // 1_000_000)

        rows = config["demands"]
        if not isinstance(rows, list) or len(rows) < 2:
            raise ValueError("至少需要两个需求点")
        self.demands: list[Demand] = []
        self.total = 0.0
        for i, row in enumerate(rows, 1):
            weight = float(row["parcels"])
            if not 0 < weight <= 1e12:
                raise ValueError(f"需求点 {i} 的快递量无效")
            name = str(row.get("name") or f"需求点{i}")
            self.demands.append(Demand(name, coordinate(row["x"]), coordinate(row["y"]), weight))
            self.total += weight

        self.capacity = self.unit_cost = 0
        self.planning = config.get("planning")
        if self.planning is not None:
            plan = self.planning
            if not isinstance(plan, dict) or not isinstance(plan.get("weights"), dict):
                raise ValueError("规划参数格式错误")
            self.weights = [float(plan["weights"][key]) for key in
                            ("average", "farthest", "balance", "cost")]
            if not all(0 <= w <= 100 for w in self.weights) or not any(self.weights[:3]):
                raise ValueError("权重应在 0 至 100 之间，至少一个位置指标应大于零")
            self.unit_cost = float(plan["unitCost"])
            capacity = float(plan["capacity"])
            if not 0 <= self.unit_cost <= 1e6 or not capacity.is_integer() or not 0 <= capacity <= 1e12:
                raise ValueError("请检查单站费用与容量")
            self.capacity = int(capacity)
            if self.capacity:
                if any(not d.parcels.is_integer() for d in self.demands) or self.total > 2**53-1:
                    raise ValueError("启用容量限制时请输入整数件量")
                if self.k*self.capacity < self.total:
                    raise ValueError(f"总容量不足，至少需要 {math.ceil(self.total/self.capacity)} 座站")

        areas = config.get("areas", {}) if config.get("constraintsEnabled", True) else {}
        self.allowed = polygon(areas["allowed"]) if "allowed" in areas else []
        self.forbidden = [polygon(z["polygon"]) for z in areas.get("forbidden", [])]
        if self.allowed:
            xs, ys = zip(*self.allowed)
            self.lower = (min(xs), min(ys))
            self.upper = (max(xs), max(ys))
            self.center = (sum(xs) / len(xs), sum(ys) / len(ys))
        else:
            self.lower, self.upper, self.center = (-10., -10.), (10., 10.), (0., 0.)

        info = config.get("map") or {}
        self.network = None
        if info.get("kind") == "yaohu":
            self.network = RoadNetwork(info, self)
            if not scan and len(self.network.sites) < self.k:
                raise ValueError("可用道路节点不足，请减少站数或放宽约束")
        elif info.get("distance") == "walk":
            raise ValueError("步行计算需要瑶湖校区路网")

    def objective(self, layout: Layout) -> float:
        """课程模式返回加权平均距离（米），规划模式返回综合评分。

        候选布局先通过可行性处理。贪心法在逐站构造时也使用此函数。
        """
        if self.planning is not None or self.network:
            return self.evaluate_plan(layout, details=False)
        points = stations(layout)
        weighted = 0.0
        for demand in self.demands:
            nearest = math.inf
            for x, y in points:
                dx, dy = demand.x - x, demand.y - y
                distance = math.sqrt(dx * dx + dy * dy)
                if distance < nearest:
                    nearest = distance
            weighted += demand.parcels * nearest
        return weighted * self.scale / self.total

    def evaluate_plan(self, layout: Layout, details: bool = True) -> dict | float:
        """与网页共用分配规则。按转站增加的距离排序，满站后按件分流。"""
        points = stations(layout)
        k = len(points)
        # 只对贪心增站尚未建齐且临时容量不足的前缀放宽限额。
        cap = 0 if k < self.k and k*self.capacity < self.total else self.capacity
        loads = [0.0] * k
        tasks, routes = [], []
        ids = [self.network.by_point[p] for p in points] if self.network else None
        for i, d in enumerate(self.demands):
            if ids is not None:
                distances = [self.network.dist[i][j] for j in ids]
            else:
                distances = []
                for x, y in points:
                    dx, dy = d.x-x, d.y-y
                    distances.append(math.sqrt(dx*dx+dy*dy))
            order = sorted(range(k), key=distances.__getitem__)
            gap = distances[order[1]] - distances[order[0]] if k > 1 else 0
            tasks.append((gap, i, order, distances))
        if cap:
            tasks.sort(key=lambda task: -task[0])
        weighted = farthest = 0.0
        for _, i, order, distances in tasks:
            remaining = self.demands[i].parcels
            for j in order:
                qty = min(remaining, cap-loads[j]) if cap else remaining
                if qty <= 0:
                    continue
                loads[j] += qty
                weighted += qty*distances[j]
                farthest = max(farthest, distances[j])
                if details:
                    routes.append(dict(demand=i, station=j, parcels=qty, distance=distances[j]*self.scale))
                    if ids is not None:
                        routes[-1]["path"] = self.network.path(i, ids[j])
                remaining -= qty
                if not remaining:
                    break
            if remaining:
                raise ValueError("站点容量不足")
        average = weighted*self.scale/self.total
        farthest *= self.scale
        # 按站号逐项累加，与浏览器的浮点加法顺序一致。
        deviation = 0.0
        for load in loads:
            deviation += abs(load - self.total/k)
        imbalance = deviation/(2*self.total)
        cost = k*self.unit_cost
        score = average
        if self.planning is not None:
            a, b, c, e = self.weights
            score = 100*(a*average/500+b*farthest/500+c*imbalance+e*cost/100)/(a+b+c+e)
        if not details:
            return score
        return dict(score=score, average=average, farthest=farthest, imbalance=imbalance,
                    cost=cost, loads=loads, routes=routes)

    def feasible(self, x: float, y: float) -> bool:
        if not (-10 <= x <= 10 and -10 <= y <= 10):
            return False
        if self.allowed and not inside(x, y, self.allowed):
            return False
        return not any(inside(x, y, zone) for zone in self.forbidden)

    def point(self, rng: RandomStream, attempts: int = 12000) -> Point | None:
        """拒绝采样有次数上限，避免区域被完全封锁时陷入死循环。"""
        if self.network:
            return self.network.nodes[self.network.sites[rng.index(len(self.network.sites))]]
        for _ in range(attempts):
            x = self.lower[0] + rng.random() * (self.upper[0] - self.lower[0])
            y = self.lower[1] + rng.random() * (self.upper[1] - self.lower[1])
            if self.feasible(x, y):
                return x, y
        return None

    def sample(self, rng: RandomStream) -> Layout | None:
        layout = []
        for _ in range(self.k):
            point = self.point(rng)
            if point is None:
                return None
            layout.extend(point)
        return self.network.snap(layout) if self.network else layout

    def repair(self, layout: Layout, rng: RandomStream) -> Layout | None:
        """越界时先截断。若站点不可行，就沿指向多边形顶点均值的线段寻找可行点。"""
        if self.network:
            return self.network.snap(layout)
        for j in range(0, len(layout), 2):
            x = min(self.upper[0], max(self.lower[0], layout[j]))
            y = min(self.upper[1], max(self.lower[1], layout[j+1]))
            if not self.feasible(x, y):
                lo, hi, fixed = 0.0, 1.0, None
                for _ in range(22):
                    t = (lo + hi) / 2
                    px = x + (self.center[0] - x) * t
                    py = y + (self.center[1] - y) * t
                    if self.feasible(px, py):
                        fixed = (px, py)
                        hi = t
                    else:
                        lo = t
                # 凹多边形或中心落入禁建区时，沿线可能找不到可行点。
                fixed = fixed or self.point(rng, 800)
                if fixed is None:
                    return None
                x, y = fixed
            layout[j], layout[j+1] = x, y
        return layout
