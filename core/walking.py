"""瑶湖校区路网。读取与网页相同的数据，使用标准库计算最短步行距离。"""
from __future__ import annotations

import bisect
import heapq
import json
import math
from functools import lru_cache
from pathlib import Path


@lru_cache(maxsize=1)
def yaohu():
    source = (Path(__file__).resolve().parents[1] / "data/yaohu.js").read_text(encoding="utf-8")
    # 只解码数据对象，不执行脚本。
    return json.JSONDecoder().raw_decode(source.split("var CampusBeeYaohu = ", 1)[1])[0]


def square(a, b):
    dx, dy = a[0]-b[0], a[1]-b[1]
    return dx*dx + dy*dy


class RoadNetwork:
    def __init__(self, info, campus):
        self.data = yaohu()
        if info.get("version") != self.data["version"] or info.get("distance") not in ("line", "walk"):
            raise ValueError("请使用版本匹配的瑶湖校区地图和有效距离模式")
        self.walk = info["distance"] == "walk"
        self.nodes = [tuple(p) for p in self.data["nodes"]]
        self.sites = [i for i in self.data["sites"] if campus.feasible(*self.nodes[i])]
        if not self.sites:
            raise ValueError("可选区内无可用校园道路节点")
        self.by_point = {self.nodes[i]: i for i in self.sites}
        self.x_index = sorted((self.nodes[i][0], i) for i in self.sites)
        self.edges = [[] for _ in self.nodes]
        for i, j, _ in self.data["edges"]:
            length = math.sqrt(square(self.nodes[i], self.nodes[j]))
            self.edges[i].append((j, length))
            self.edges[j].append((i, length))
        self.dist = []
        self.prev = []
        for demand in campus.demands:
            dist, prev = self.from_point((demand.x, demand.y))
            self.dist.append(dist)
            self.prev.append(prev)

    def from_point(self, p):
        n = len(self.nodes)
        prev = [-1]*n
        if not self.walk:
            return [math.sqrt(square(p, v)) for v in self.nodes], prev
        start = min(range(n), key=lambda i: square(p, self.nodes[i]))
        dist = [math.inf]*n
        dist[start] = math.sqrt(square(p, self.nodes[start]))
        queue = [(dist[start], start)]
        while queue:
            cost, u = heapq.heappop(queue)
            if cost != dist[u]:
                continue
            for v, weight in self.edges[u]:
                alt = cost+weight
                if alt < dist[v]:
                    dist[v], prev[v] = alt, u
                    heapq.heappush(queue, (alt, v))
        if any(not math.isfinite(dist[i]) for i in self.sites):
            raise ValueError("步行路网不连通")
        return dist, prev

    def path(self, demand, node):
        points = []
        while node >= 0:
            points.append(list(self.nodes[node]))
            node = self.prev[demand][node]
        return points[::-1]

    def nearest(self, point, used):
        # 从横坐标相邻的两列开始双向扫描。横向距离超过已有最优距离即可终止。
        idx = self.x_index
        right = bisect.bisect_left(idx, (point[0], -1))
        left = right - 1
        best, chosen = math.inf, None
        while left >= 0 or right < len(idx):
            if right >= len(idx) or (left >= 0 and point[0]-idx[left][0] < idx[right][0]-point[0]):
                x, node = idx[left]
                left -= 1
            else:
                x, node = idx[right]
                right += 1
            dx = point[0]-x
            if dx*dx > best:
                break
            d = square(point, self.nodes[node])
            if node not in used and (d < best or (d == best and node < chosen)):
                best, chosen = d, node
        if chosen is None:
            raise ValueError("可用道路节点不足")
        return chosen

    def snap(self, layout):
        used = set()
        for j in range(0, len(layout), 2):
            point = tuple(layout[j:j+2])
            node = self.by_point.get(point)
            if node is None or node in used:
                node = self.nearest(point, used)
            used.add(node)
            layout[j:j+2] = self.nodes[node]
        return layout
