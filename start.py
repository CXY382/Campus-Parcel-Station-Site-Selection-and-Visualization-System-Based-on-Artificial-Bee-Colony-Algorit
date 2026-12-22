"""本机启动前端和账户服务，或为现有 SQLite 项目库创建独立备份。"""
from __future__ import annotations

import argparse
import sqlite3
from contextlib import closing
from datetime import datetime
from pathlib import Path


def backup(source: Path) -> Path:
    """备份期间允许其他连接访问原库，禁止覆盖已有备份。"""
    if not source.is_file():
        raise FileNotFoundError("尚未创建项目数据库，请先启动工作台")
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    dest = source.with_name(f"{source.stem}-backup-{stamp}.sqlite3")
    dest.touch(exist_ok=False, mode=0o600)
    try:
        with closing(sqlite3.connect(source.resolve().as_uri()+'?mode=ro', uri=True)) as src, \
                closing(sqlite3.connect(dest)) as target:
            src.backup(target)
            if target.execute("PRAGMA integrity_check").fetchone() != ("ok",):
                raise sqlite3.DatabaseError("备份校验失败")
    except Exception:
        dest.unlink(missing_ok=True)
        raise
    return dest


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="CampusBee 本机工作台")
    parser.add_argument("--port", type=int, default=8000, help="本机端口，默认 8000")
    parser.add_argument("--backup", action="store_true", help="备份已有账户项目数据库后退出")
    args = parser.parse_args()
    try:
        import uvicorn
        from backend.app import DB_PATH
    except ImportError:
        parser.error("请先在项目根目录运行 python -m pip install -r requirements.txt")
    if args.backup:
        try:
            print("数据库备份已通过校验，保存在", backup(DB_PATH))
        except (OSError, sqlite3.Error) as exc:
            parser.error(str(exc))
    else:
        if not 1 <= args.port <= 65535:
            parser.error("端口应在 1 至 65535 之间")
        print(f"请在浏览器打开 http://127.0.0.1:{args.port}/  （按 Ctrl+C 退出）", flush=True)
        uvicorn.run("backend.app:app", host="127.0.0.1", port=args.port)
