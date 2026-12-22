"""CampusBee 四种算法的 Python 实现。

课堂阅读顺序：compare → PopulationSearch.run → BeeColony.step → neighbour。
GABC 和 ABC 仅在是否加入全局最优引导项上不同。
"""
from __future__ import annotations

from dataclasses import dataclass
from math import inf
from typing import Callable

from .campus import Campus, Layout, RandomStream


@dataclass
class Candidate:
    """一份完整的 K 站布局及其距离、连续失败次数。"""
    p: Layout
    value: float
    trial: int = 0


@dataclass
class Result:
    name: str
    layout: Layout
    distance: float
    evaluations: int
    history: list[float]  # 课程模式记录米，规划模式记录综合评分。
    metrics: dict | None = None

    @classmethod
    def from_layout(cls, campus, name, layout, objective, evaluations, history):
        metrics = campus.evaluate_plan(layout) if campus.planning is not None or campus.network else None
        distance = metrics["average"] if metrics else objective
        return cls(name, layout, distance, evaluations, history, metrics)


Progress = Callable[[str, int, float, int, int], None]


class PopulationSearch:
    """统一管理种群、评估次数与历史最优解。"""

    def __init__(self, campus: Campus, name: str):
        self.campus = campus
        self.name = name
        # 每种算法都从这个种子重新开始，前三种算法得到相同的初始种群。
        self.rng = RandomStream(campus.seed)
        self.evaluations = 0
        self.best = Candidate([], inf)
        self.population: list[Candidate] = []
        for _ in range(campus.n):
            p = campus.sample(self.rng)
            if p is None:
                raise ValueError("找不到可行的初始布局，请检查可选区与禁建区。")
            self.population.append(self.evaluate(p))

    def evaluate(self, layout: Layout) -> Candidate:
        """每次评价时立刻保存历史最优副本，防止侦察蜂重启时丢失最优解。"""
        self.evaluations += 1
        distance = self.campus.objective(layout)
        if distance < self.best.value:
            self.best = Candidate(layout.copy(), distance)
        return Candidate(layout, distance)

    def step(self) -> int:
        """执行一轮搜索，返回本轮侦察蜂重启次数。子类实现各自的更新规则。"""
        raise NotImplementedError

    def run(self, progress: Progress | None = None) -> Result:
        history = [self.best.value]
        if progress:
            progress(self.name, 0, self.best.value, self.evaluations, 0)
        for cycle in range(1, self.campus.cycles + 1):
            restarts = self.step()
            history.append(self.best.value)
            if progress:
                progress(self.name, cycle, self.best.value, self.evaluations, restarts)
        return Result.from_layout(self.campus, self.name, self.best.p, self.best.value, self.evaluations, history)


class BeeColony(PopulationSearch):
    """雇佣蜂做局部搜索，观察蜂按适应度分配机会，侦察蜂重启停滞蜜源。"""

    def __init__(self, campus: Campus, guided: bool = True):
        self.guided = guided
        super().__init__(campus, "GABC" if guided else "ABC")

    def neighbour(self, index: int) -> Layout:
        """产生邻域候选解。一次扰动一个坐标或一整个站点。"""
        other = index
        while other == index:
            other = self.rng.index(self.campus.n)

        base = self.population[index].p
        peer = self.population[other].p
        candidate = base.copy()
        first = 2 * self.rng.index(self.campus.k)
        phi_x = 2 * self.rng.random() - 1
        phi_y = 2 * self.rng.random() - 1
        if self.rng.random() < 0.5:
            axes = [(first, phi_x), (first + 1, phi_y)]
        else:
            axes = [(first + self.rng.index(2), phi_x)]

        for j, phi in axes:
            # GABC 核心公式：v_ij = x_ij + φ(x_ij - x_kj) + ψ(x*_j - x_ij)
            # φ 属于 [-1,1)，ψ 属于 [0,1.5)。令 ψ=0 即得到 ABC 对照。
            psi = 1.5 * self.rng.random() if self.guided else 0.0
            local = phi * (base[j] - peer[j])
            guide = psi * (self.best.p[j] - base[j])
            candidate[j] = base[j] + local + guide

        return (self.campus.repair(candidate, self.rng)
                or self.campus.sample(self.rng) or base.copy())

    def explore(self, index: int) -> None:
        """贪婪保留。只有距离严格缩短时才接受新布局，并清零失败次数。"""
        old = self.population[index]
        new = self.evaluate(self.neighbour(index))
        if new.value < old.value:
            self.population[index] = new
        else:
            old.trial += 1

    def fitness(self) -> list[float]:
        """把小距离映射为较大权重。适应度范围 [0.25,1]，等距时均匀选择。"""
        values = [source.value for source in self.population]
        worst, best = max(values), min(values)
        if worst - best < 1e-9:
            return [1.0] * len(values)
        return [0.25 + 0.75 * (worst - v) / (worst - best) for v in values]

    def roulette(self, weights: list[float]) -> int:
        """按 p_i = fitness_i / Σfitness 抽取一个蜜源。"""
        total = 0.0
        for weight in weights:
            total += weight
        target = self.rng.random() * total
        for i, weight in enumerate(weights):
            target -= weight
            if target <= 0:
                return i
        return len(weights) - 1

    def step(self) -> int:
        restarts = 0
        for i, source in enumerate(self.population):
            # 侦察蜂：达到阈值后重采样，使用本轮该蜜源的评估机会。
            # 这样重启也计入预算，三种迭代方法每轮都评估 2N 次。
            if source.trial >= self.campus.limit:
                fresh = self.campus.sample(self.rng)
                if fresh is not None:
                    self.population[i] = self.evaluate(fresh)
                    restarts += 1
                    continue
            # 雇佣蜂：对尚未停滞的每个蜜源各做一次邻域搜索。
            self.explore(i)

        # 观察蜂：固定本阶段的适应度，按轮盘赌做 N 次搜索。
        weights = self.fitness()
        for _ in range(self.campus.n):
            self.explore(self.roulette(weights))
        return restarts


class GeneticAlgorithm(PopulationSearch):
    """实数编码的遗传算法。每轮产生 2N 份子代，保留上一轮精英。"""

    def __init__(self, campus: Campus):
        super().__init__(campus, "GA")

    def tournament(self) -> Layout:
        # 随机抽取三份布局，距离最短的成为亲本。
        group = [self.population[self.rng.index(self.campus.n)] for _ in range(3)]
        return min(group, key=lambda item: item.value).p

    def step(self) -> int:
        candidates = [self.best]
        for _ in range(2 * self.campus.n):
            a, b = self.tournament(), self.tournament()
            child = a.copy()
            crossover = self.rng.random() < 0.9
            for j in range(len(child)):
                if crossover:
                    child[j] += self.rng.random() * (b[j] - a[j])
                # 变异概率 1/(2K)，平均每份子代改变一个坐标。
                if self.rng.random() < 1 / len(child):
                    axis = j % 2
                    low, high = self.campus.lower[axis], self.campus.upper[axis]
                    child[j] = low + self.rng.random() * (high - low)
            child = (self.campus.repair(child, self.rng)
                     or self.campus.sample(self.rng) or a.copy())
            candidates.append(self.evaluate(child))
        candidates.sort(key=lambda item: item.value)
        self.population = candidates[:self.campus.n]
        return 0


def greedy(campus: Campus) -> Result:
    """固定已选站点，逐次添加一个能使当前加权平均距离最短的可行站点。"""
    rng = RandomStream(campus.seed)
    pool = []
    ids = campus.network.sites.copy() if campus.network else None
    size = max(80, campus.k * 40)
    for _ in range(min(size, len(ids)) if ids is not None else size):
        point = (campus.network.nodes[ids.pop(rng.index(len(ids)))]
                 if ids is not None else campus.point(rng))
        if point is None:
            raise ValueError("贪心增站找不到可行候选点，请检查区域设置。")
        pool.append(point)

    layout, evaluations = [], 0
    for _ in range(campus.k):
        distance, choice = inf, 0
        for i, point in enumerate(pool):
            cost = campus.objective(layout + list(point))
            evaluations += 1
            if cost < distance:
                distance, choice = cost, i
        layout.extend(pool.pop(choice))
    return Result.from_layout(campus, "贪心增站", layout, distance, evaluations, [])


def compare(campus: Campus, progress: Progress | None = None) -> list[Result]:
    """主算法始终排在第一位，成绩按实际运行结果比较。"""
    return [
        BeeColony(campus, guided=True).run(progress),
        BeeColony(campus, guided=False).run(progress),
        GeneticAlgorithm(campus).run(progress),
        greedy(campus),
    ]
