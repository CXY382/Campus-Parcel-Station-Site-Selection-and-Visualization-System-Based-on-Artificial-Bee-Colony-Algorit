"""CampusBee account and cloud-project API (SQLite development edition)."""
from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterator

from fastapi import Depends, FastAPI, Header, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

BASE_DIR = Path(__file__).resolve().parent
DB_PATH = Path(os.environ.get("CAMPUSBEE_DB_PATH", BASE_DIR / "data" / "campusbee.sqlite3"))
TOKEN_DAYS = 30
USERNAME_RE = re.compile(r"^[A-Za-z0-9_-]{3,32}$")

app = FastAPI(title="CampusBee Account API", version="1.0.0")
allowed_origins = [origin.strip() for origin in os.environ.get("CAMPUSBEE_ALLOWED_ORIGINS", "*").split(",") if origin.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,  # Set explicit HTTPS origins in deployment.
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
)


class Credentials(BaseModel):
    username: str = Field(min_length=3, max_length=32)
    password: str = Field(min_length=10, max_length=128)


class ProjectInput(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    data: dict[str, Any]


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def db_connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


@contextmanager
def database() -> Iterator[sqlite3.Connection]:
    conn = db_connect()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    with database() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                username TEXT NOT NULL COLLATE NOCASE UNIQUE,
                password_hash TEXT NOT NULL,
                password_salt TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                expires_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS projects (
                id TEXT PRIMARY KEY,
                owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                data_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS projects_owner_updated
                ON projects(owner_id, updated_at DESC);
            """
        )


def password_digest(password: str, salt: bytes) -> str:
    return hashlib.scrypt(password.encode("utf-8"), salt=salt, n=2**14, r=8, p=1, dklen=64).hex()


def issue_session(conn: sqlite3.Connection, user_id: str) -> str:
    token = secrets.token_urlsafe(36)
    conn.execute(
        "INSERT INTO sessions(token_hash, user_id, expires_at) VALUES (?, ?, ?)",
        (hashlib.sha256(token.encode()).hexdigest(), user_id, (utc_now() + timedelta(days=TOKEN_DAYS)).isoformat()),
    )
    return token


def current_user(authorization: str | None = Header(default=None)) -> dict[str, str]:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="请先登录")
    token = authorization[7:].strip()
    token_hash = hashlib.sha256(token.encode()).hexdigest()
    expired = False
    user: dict[str, str] | None = None
    with database() as conn:
        row = conn.execute(
            "SELECT users.id, users.username, sessions.expires_at FROM sessions "
            "JOIN users ON users.id = sessions.user_id WHERE sessions.token_hash = ?",
            (token_hash,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="登录已失效，请重新登录")
        if datetime.fromisoformat(row["expires_at"]) <= utc_now():
            conn.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash,))
            expired = True
        else:
            user = {"id": row["id"], "username": row["username"], "token_hash": token_hash}
    if expired:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="登录已过期，请重新登录")
    assert user is not None
    return user


def project_summary(row: sqlite3.Row) -> dict[str, str]:
    return {"id": row["id"], "name": row["name"], "createdAt": row["created_at"], "updatedAt": row["updated_at"]}


@app.on_event("startup")
def startup() -> None:
    init_db()


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "CampusBee Account API"}


@app.post("/api/auth/register", status_code=status.HTTP_201_CREATED)
def register(payload: Credentials) -> dict[str, Any]:
    if not USERNAME_RE.fullmatch(payload.username):
        raise HTTPException(status_code=422, detail="账号需为 3 至 32 位字母、数字、下划线或连字符")
    salt = secrets.token_bytes(16)
    user_id = uuid.uuid4().hex
    with database() as conn:
        try:
            conn.execute(
                "INSERT INTO users(id, username, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?, ?)",
                (user_id, payload.username, password_digest(payload.password, salt), salt.hex(), utc_now().isoformat()),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=409, detail="这个账号名已被使用")
        token = issue_session(conn, user_id)
    return {"token": token, "user": {"id": user_id, "username": payload.username}}


@app.post("/api/auth/login")
def login(payload: Credentials) -> dict[str, Any]:
    with database() as conn:
        row = conn.execute("SELECT * FROM users WHERE username = ?", (payload.username,)).fetchone()
        if not row:
            raise HTTPException(status_code=401, detail="账号或密码不正确")
        actual = password_digest(payload.password, bytes.fromhex(row["password_salt"]))
        if not secrets.compare_digest(actual, row["password_hash"]):
            raise HTTPException(status_code=401, detail="账号或密码不正确")
        token = issue_session(conn, row["id"])
    return {"token": token, "user": {"id": row["id"], "username": row["username"]}}


@app.get("/api/auth/me")
def me(user: dict[str, str] = Depends(current_user)) -> dict[str, str]:
    return {"id": user["id"], "username": user["username"]}


@app.post("/api/auth/logout")
def logout(user: dict[str, str] = Depends(current_user)) -> dict[str, bool]:
    with database() as conn:
        conn.execute("DELETE FROM sessions WHERE token_hash = ?", (user["token_hash"],))
    return {"ok": True}


@app.get("/api/projects")
def list_projects(user: dict[str, str] = Depends(current_user)) -> list[dict[str, str]]:
    with database() as conn:
        rows = conn.execute(
            "SELECT id, name, created_at, updated_at FROM projects WHERE owner_id = ? ORDER BY updated_at DESC",
            (user["id"],),
        ).fetchall()
    return [project_summary(row) for row in rows]


@app.post("/api/projects", status_code=status.HTTP_201_CREATED)
def create_project(payload: ProjectInput, user: dict[str, str] = Depends(current_user)) -> dict[str, str]:
    now = utc_now().isoformat()
    project_id = uuid.uuid4().hex
    data_json = json.dumps(payload.data, ensure_ascii=False, separators=(",", ":"))
    if len(data_json.encode("utf-8")) > 2_000_000:
        raise HTTPException(status_code=413, detail="项目数据超过 2 MB 限制")
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=422, detail="项目名称不能为空")
    with database() as conn:
        row = {"id": project_id, "name": name, "created_at": now, "updated_at": now}
        conn.execute(
            "INSERT INTO projects(id, owner_id, name, data_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
            (project_id, user["id"], name, data_json, now, now),
        )
    return project_summary(row) | {"data": payload.data}


@app.get("/api/projects/{project_id}")
def get_project(project_id: str, user: dict[str, str] = Depends(current_user)) -> dict[str, Any]:
    with database() as conn:
        row = conn.execute("SELECT * FROM projects WHERE id = ? AND owner_id = ?", (project_id, user["id"])).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="项目不存在")
    return project_summary(row) | {"data": json.loads(row["data_json"])}


@app.put("/api/projects/{project_id}")
def update_project(project_id: str, payload: ProjectInput, user: dict[str, str] = Depends(current_user)) -> dict[str, Any]:
    data_json = json.dumps(payload.data, ensure_ascii=False, separators=(",", ":"))
    if len(data_json.encode("utf-8")) > 2_000_000:
        raise HTTPException(status_code=413, detail="项目数据超过 2 MB 限制")
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=422, detail="项目名称不能为空")
    now = utc_now().isoformat()
    with database() as conn:
        cur = conn.execute(
            "UPDATE projects SET name = ?, data_json = ?, updated_at = ? WHERE id = ? AND owner_id = ?",
            (name, data_json, now, project_id, user["id"]),
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="项目不存在")
        row = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
    return project_summary(row) | {"data": json.loads(row["data_json"])}


@app.delete("/api/projects/{project_id}")
def delete_project(project_id: str, user: dict[str, str] = Depends(current_user)) -> dict[str, bool]:
    with database() as conn:
        cur = conn.execute("DELETE FROM projects WHERE id = ? AND owner_id = ?", (project_id, user["id"]))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="项目不存在")
    return {"ok": True}
