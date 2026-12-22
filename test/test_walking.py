"""复核校区路网、四个算法的可行性和网页端基准结果。"""
import math
import unittest

from core.campus import Campus, stations
from core.optimizer import compare
from core.walking import yaohu
from demo import DEFAULTS


class WalkingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        data = yaohu()
        cls.cfg = dict(DEFAULTS, stationCount=4, scale=data["scale"], seed="2026",
                       demands=data["demands"], areas=dict(allowed=data["allowed"], forbidden=[]),
                       map=dict(kind="yaohu", version=data["version"], distance="walk"),
                       planning=dict(capacity=300, unitCost=20,
                                     weights=dict(average=50, farthest=20, balance=10, cost=20)))
        cls.campus = Campus(cls.cfg)
        cls.rows = compare(cls.campus)

    def test_stations(self):
        self.assertAlmostEqual(self.rows[0].distance, 327.2438867777898)
        for row in self.rows:
            pts = stations(row.layout)
            self.assertEqual(len(set(map(tuple, pts))), 4)
            self.assertTrue(all(tuple(p) in self.campus.network.by_point for p in pts))
            self.assertEqual(sum(row.metrics["loads"]), 921)
            self.assertLessEqual(max(row.metrics["loads"]), 300)

    def test_route_length(self):
        for row in self.rows:
            for route in row.metrics["routes"]:
                d = self.campus.demands[route["demand"]]
                path = [(d.x, d.y), *route["path"]]
                self.assertEqual(tuple(path[-1]), tuple(stations(row.layout)[route["station"]]))
                length = sum(math.dist(a,b) for a,b in zip(path, path[1:]))
                self.assertAlmostEqual(route["distance"], length*self.campus.scale)

    def test_map_options(self):
        line = Campus({**self.cfg, "map":{**self.cfg["map"], "distance":"line"}})
        layout = self.rows[0].layout
        self.assertTrue(all(len(r["path"]) == 1 for r in line.evaluate_plan(layout)["routes"]))
        doubled = Campus({**self.cfg, "scale":160})
        self.assertAlmostEqual(doubled.evaluate_plan(layout)["average"], self.rows[0].distance*2)
        for info in ({"kind":"grid", "distance":"walk"}, {**self.cfg["map"], "version":"old"}):
            with self.assertRaises(ValueError):
                Campus({**self.cfg, "map":info})
