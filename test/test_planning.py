"""在项目根目录运行 python -m unittest discover -s test。"""
import contextlib
import csv
import io
import json
from pathlib import Path
import unittest

from core.campus import Campus
from core.optimizer import compare
from demo import DEFAULTS, recommend


ROOT = Path(__file__).resolve().parents[1]
POLICY = dict(capacity=300, unitCost=20,
              weights=dict(average=50, farthest=20, balance=10, cost=20))


class PlanningTests(unittest.TestCase):
    def setUp(self):
        with (ROOT / "data/demand-points.csv").open(encoding="utf-8-sig") as f:
            demands = list(csv.DictReader(f))
        self.config = dict(DEFAULTS, demands=demands, planning=POLICY,
                           areas=json.loads((ROOT / "data/areas.json").read_text(encoding="utf-8")))

    def test_course(self):
        campus = Campus({**self.config, "planning": None})
        rows = compare(campus)
        self.assertEqual([round(r.distance, 2) for r in rows], [158.49, 161.29, 158.98, 185.50])
        self.assertIsNone(rows[0].metrics)

    def test_split_and_score(self):
        demands = [dict(x=0, y=0, parcels=360), dict(x=2, y=0, parcels=140)]
        campus = Campus(dict(demands=demands, stationCount=2, planning=POLICY))
        metrics = campus.evaluate_plan([0, 0, 2, 0])
        self.assertEqual(metrics["loads"], [300, 200])
        self.assertEqual(metrics["farthest"], 100)
        self.assertEqual(metrics["average"], 12)
        self.assertAlmostEqual(metrics["score"], 14.2)
        free = Campus(dict(demands=demands, stationCount=2, planning=dict(POLICY, capacity=0)))
        self.assertEqual(free.evaluate_plan([0, 0, 2, 0])["loads"], [360, 140])

    def test_four_methods(self):
        rows = compare(Campus(self.config))
        self.assertEqual(rows[0].metrics["loads"], [248, 243, 278])
        for row in rows:
            self.assertEqual(len(row.layout), 6)
            self.assertEqual(sum(row.metrics["loads"]), 769)
            self.assertLessEqual(max(row.metrics["loads"]), 300)
            self.assertEqual(row.distance, row.metrics["average"])
            if row.history:
                self.assertEqual(len(row.history), 121)
                self.assertEqual(row.history[-1], row.metrics["score"])
                self.assertEqual(row.evaluations, 5784)

    def test_recommendation(self):
        with contextlib.redirect_stdout(io.StringIO()):
            result = recommend(self.config)
        self.assertEqual(result["selected"], 5)
        options = result["options"]
        self.assertEqual(len(options), 8)
        self.assertEqual([r["shortage"] for r in options[:2]], [469, 169])
        self.assertAlmostEqual(options[4]["score"], 34.789777281851855)
        self.assertEqual(options[4]["saved"], options[3]["average"] - options[4]["average"])

    def test_invalid_input(self):
        with self.assertRaisesRegex(ValueError, "至少需要 3"):
            Campus(dict(self.config, stationCount=2))
        with self.assertRaisesRegex(ValueError, "至少需要 16"):
            recommend(dict(self.config, planning=dict(POLICY, capacity=50)))
        with self.assertRaisesRegex(ValueError, "整数件量"):
            self.config["demands"][0]["parcels"] = 1.5
            Campus(self.config)
        with self.assertRaisesRegex(ValueError, "权重"):
            weights = dict(average=0, farthest=0, balance=0, cost=100)
            Campus(dict(self.config, planning=dict(POLICY, weights=weights)))


if __name__ == "__main__":
    unittest.main()
