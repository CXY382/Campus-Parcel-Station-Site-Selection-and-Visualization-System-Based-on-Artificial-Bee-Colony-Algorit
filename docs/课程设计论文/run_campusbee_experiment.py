from __future__ import annotations

import csv
import html
import json
import math
import statistics
import subprocess
from pathlib import Path


ROOT = Path(__file__).resolve().parent
PROJECT = ROOT / "outputs" / "campus-parcel-site-selection"
OUT = ROOT / "CampusBee实验结果"
OUT.mkdir(exist_ok=True)
REPEATS = 30
STATIONS = [1, 3, 5]
CHROME = Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe")


def main() -> None:
    app = (PROJECT / "app.js").read_text(encoding="utf-8")
    index = (PROJECT / "index.html").read_text(encoding="utf-8")

    before_baselines = "  const candidates=[{name:`贪心增站基线（${stationCount} 站）`"
    if app.count(before_baselines) != 1 or app.count("init();") != 1:
        raise RuntimeError("当前 app.js 结构与实验探针预期不一致，停止运行以避免测错代码。")
    probe = "  window.__campusbeePreBaseline={abcEvals:evals,history:structuredClone(history)};\n" + before_baselines
    experiment_app = app.replace(before_baselines, probe).replace(
        "init();",
        "window.__campusbeeSnapshot=()=>({results:structuredClone(results),best:best?structuredClone(best):null,evals,preBaseline:window.__campusbeePreBaseline});\ninit();",
    )
    (OUT / "experiment_app.js").write_text(experiment_app, encoding="utf-8")

    experiment_index = index.replace('<script src="app.js"></script>', '<script src="experiment_app.js"></script>')
    batch_script = r"""
<script>
(() => {
  const all=[];
  function seeded(seed){let s=seed>>>0;return()=>{s+=0x6D2B79F5;let t=s;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return((t^(t>>>14))>>>0)/4294967296}}
  try {
    for(const k of [1,3,5]){
      const input=document.querySelector('#stationCount');input.value=String(k);input.dispatchEvent(new Event('input',{bubbles:true}));
      for(let run=1;run<=30;run++){
        Math.random=seeded(2026120900+run);
        const start=performance.now();document.querySelector('#runBtn').click();const elapsed=performance.now()-start;
        const snap=window.__campusbeeSnapshot();
        all.push({k,run,seed:2026120900+run,elapsed_ms:elapsed,abc_evals:snap.preBaseline.abcEvals,total_evals:snap.evals,best:snap.best.value,history:snap.preBaseline.history,results:snap.results.map(r=>({name:r.name,value:r.value}))});
      }
    }
    document.body.innerHTML='<pre id="experiment-data">'+encodeURIComponent(JSON.stringify(all))+'</pre>';
  } catch(e) { document.body.innerHTML='<pre id="experiment-error">'+String(e.stack||e)+'</pre>'; }
})();
</script>
"""
    experiment_index = experiment_index.replace("</body>", batch_script + "\n</body>")
    runner = OUT / "experiment_runner.html"
    runner.write_text(experiment_index, encoding="utf-8")

    chrome_args = [
        str(CHROME), "--headless=new", "--disable-gpu", "--no-sandbox", "--disable-breakpad",
        "--disable-crash-reporter", "--disable-features=Crashpad", "--no-first-run",
        "--no-default-browser-check", f"--user-data-dir={OUT / 'chrome-profile'}", "--dump-dom",
        runner.as_uri(),
    ]
    completed = subprocess.run(chrome_args, capture_output=True, text=True, timeout=600, check=False)
    (OUT / "chrome_stderr.log").write_text(completed.stderr, encoding="utf-8")
    if completed.returncode != 0:
        raise RuntimeError(f"Chrome 实验运行失败，返回码 {completed.returncode}。详见 chrome_stderr.log")
    marker = '<pre id="experiment-data">'
    start = completed.stdout.find(marker)
    if start < 0:
        error_start = completed.stdout.find('<pre id="experiment-error">')
        if error_start >= 0:
            raise RuntimeError(html.unescape(completed.stdout[error_start:completed.stdout.find("</pre>", error_start)]))
        raise RuntimeError("未从浏览器输出中找到实验数据。")
    start += len(marker)
    end = completed.stdout.find("</pre>", start)
    rows = json.loads(__import__("urllib.parse").parse.unquote(html.unescape(completed.stdout[start:end])))
    if len(rows) != REPEATS * len(STATIONS):
        raise RuntimeError(f"实验运行数量不符合预期：{len(rows)}")

    (OUT / "CampusBee实验原始结果.json").write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding="utf-8")
    summary = summarize(rows)
    with (OUT / "CampusBee实验汇总.csv").open("w", newline="", encoding="utf-8-sig") as f:
        writer = csv.DictWriter(f, fieldnames=list(summary[0]))
        writer.writeheader()
        writer.writerows(summary)
    print(json.dumps(summary, ensure_ascii=False, indent=2))


def convergence_generation(history: list[dict], window: int = 10, threshold: float = 0.001) -> int | None:
    for start in range(max(0, len(history) - window)):
        first = history[start]["value"]
        last = history[start + window]["value"]
        relative_improvement = (first - last) / max(abs(first), 1e-12)
        if relative_improvement < threshold:
            return int(history[start]["cycle"])
    return None


def summarize(rows: list[dict]) -> list[dict]:
    output: list[dict] = []
    for k in STATIONS:
        subset = [r for r in rows if r["k"] == k]
        methods = [
            ("ABC 蜂群选址", "ABC 蜂群选址"),
            ("贪心增站基线", "贪心增站基线"),
            ("随机布局", "随机布局"),
        ]
        for label, prefix in methods:
            values = [
                r["best"] if label == "ABC 蜂群选址" else next(x["value"] for x in r["results"] if x["name"].startswith(prefix))
                for r in subset
            ]
            avg = statistics.mean(values)
            output.append({
                "驿站数K": k,
                "方案": label,
                "重复次数": len(values),
                "平均加权距离_m": round(avg, 4),
                "标准差_m": round(statistics.stdev(values), 4),
                "中位数_m": round(statistics.median(values), 4),
                "最佳值_m": round(min(values), 4),
                "最差值_m": round(max(values), 4),
                "ABC相对基线改进率_%": "" if label == "ABC 蜂群选址" else round((avg - statistics.mean([r["best"] for r in subset])) / avg * 100, 4),
                "ABC函数评估均值": round(statistics.mean(r["abc_evals"] for r in subset), 2) if label == "ABC 蜂群选址" else "",
                "整轮运行时间均值_ms": round(statistics.mean(r["elapsed_ms"] for r in subset), 3) if label == "ABC 蜂群选址" else "",
                "收敛代数中位数": statistics.median([g for r in subset if (g := convergence_generation(r["history"])) is not None]) if label == "ABC 蜂群选址" and any(convergence_generation(r["history"]) is not None for r in subset) else "",
            })
    return output


if __name__ == "__main__":
    main()
