"""CampusBee account and cloud-project API (SQLite development edition)."""
from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import sqlite3
import uuid
from contextlib import asynccontextmanager, contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterator

from fastapi import Depends, FastAPI, Header, HTTPException, Request, status
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

BASE_DIR = Path(__file__).resolve().parent
DB_PATH = Path(os.environ.get("CAMPUSBEE_DB_PATH", BASE_DIR / "data" / "campusbee.sqlite3"))
TOKEN_DAYS = 30
USERNAME_RE = re.compile(r"^[A-Za-z0-9_-]{3,32}$")

HISTORY_LIMIT = 10  # 当前项目之外保留的旧版本数量
WEB_ROOT = BASE_DIR.parent


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    yield


app = FastAPI(title="CampusBee Account API", version="2.2.0", lifespan=lifespan)
# 一体化启动为同源。只为旧版的本机静态服务保留跨域兼容。
origins = os.environ.get("CAMPUSBEE_ALLOWED_ORIGINS", "http://127.0.0.1:5500,http://localhost:5500")
allowed_origins = [origin.strip() for origin in origins.split(",") if origin.strip()]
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


class PasswordChange(BaseModel):
    currentPassword: str = Field(min_length=10, max_length=128)
    newPassword: str = Field(min_length=10, max_length=128)


class ProjectInput(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    data: dict[str, Any]
    revision: int | None = Field(default=None, ge=1, strict=True)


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
            CREATE TABLE IF NOT EXISTS project_versions (
                project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                revision INTEGER NOT NULL,
                name TEXT NOT NULL,
                data_json TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY(project_id, revision)
            );
            CREATE TABLE IF NOT EXISTS login_failures (
                client TEXT NOT NULL,
                username TEXT NOT NULL,
                failed_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS login_failure_time ON login_failures(failed_at);
            """
        )
        # 升级原表，已有项目从版本 1 开始，保留原 id、归属与快照。
        conn.execute("BEGIN IMMEDIATE")
        columns = {row["name"] for row in conn.execute("PRAGMA table_info(projects)")}
        if "revision" not in columns:
            conn.execute("ALTER TABLE projects ADD COLUMN revision INTEGER NOT NULL DEFAULT 1")
        if "deleted_at" not in columns:
            conn.execute("ALTER TABLE projects ADD COLUMN deleted_at TEXT")
        conn.execute("DELETE FROM sessions WHERE expires_at <= ?", (utc_now().isoformat(),))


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


# 仅提供前端使用的文件，不把仓库根目录、账户数据库或备份映射为静态目录。
WEB_FILES = {
    "app.js", "style.css", "projects.css", "data/yaohu.js", "core/walking.js",
    "core/campus-map.js", "core/abc.js", "core/abc-client.js", "core/abc-worker.js",
    "core/projects.js", "core/snapshot.js",
}


@app.get("/", include_in_schema=False)
@app.get("/index.html", include_in_schema=False)
def index():
    page = (WEB_ROOT / "index.html").read_text(encoding="utf-8")
    return HTMLResponse(page.replace('data-api="auto"', 'data-api="same-origin"', 1),
                        headers={"Cache-Control": "no-cache"})


def asset_handler(path: str):
    def serve():
        return FileResponse(WEB_ROOT / path, headers={"Cache-Control": "no-cache"})
    return serve


for asset in WEB_FILES:
    app.add_api_route("/" + asset, asset_handler(asset), methods=["GET"], include_in_schema=False)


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
def login(payload: Credentials, request: Request) -> dict[str, Any]:
    client = request.client.host if request.client else ""
    username = payload.username.lower()
    with database() as conn:
        cutoff = (utc_now() - timedelta(minutes=5)).isoformat()
        conn.execute("DELETE FROM login_failures WHERE failed_at <= ?", (cutoff,))
        count = conn.execute("SELECT count(*) FROM login_failures WHERE client=? AND username=?",
                             (client, username)).fetchone()[0]
        if count >= 8:
            raise HTTPException(status_code=429, detail="登录尝试过于频繁，请 5 分钟后再试")
        row = conn.execute("SELECT * FROM users WHERE username = ?", (payload.username,)).fetchone()
        if row and secrets.compare_digest(password_digest(payload.password, bytes.fromhex(row["password_salt"])),
                                          row["password_hash"]):
            conn.execute("DELETE FROM login_failures WHERE client=? AND username=?", (client, username))
            token = issue_session(conn, row["id"])
            return {"token": token, "user": {"id": row["id"], "username": row["username"]}}
        conn.execute("INSERT INTO login_failures VALUES (?,?,?)", (client, username, utc_now().isoformat()))
    # 在提交失败记录后再返回错误。
    raise HTTPException(status_code=401, detail="账号或密码不正确")


@app.get("/api/auth/me")
def me(user: dict[str, str] = Depends(current_user)) -> dict[str, str]:
    return {"id": user["id"], "username": user["username"]}


@app.post("/api/auth/logout")
def logout(user: dict[str, str] = Depends(current_user)) -> dict[str, bool]:
    with database() as conn:
        conn.execute("DELETE FROM sessions WHERE token_hash = ?", (user["token_hash"],))
    return {"ok": True}


@app.post("/api/auth/logout-others")
def logout_others(user: dict = Depends(current_user)):
    with database() as conn:
        count = conn.execute("DELETE FROM sessions WHERE user_id=? AND token_hash<>?",
                             (user["id"], user["token_hash"])).rowcount
    return {"revoked": count}


@app.post("/api/auth/password")
def change_password(payload: PasswordChange, user: dict = Depends(current_user)):
    if payload.currentPassword == payload.newPassword:
        raise HTTPException(status_code=422, detail="新密码不能与原密码相同")
    with database() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT * FROM users WHERE id=?", (user["id"],)).fetchone()
        actual = password_digest(payload.currentPassword, bytes.fromhex(row["password_salt"]))
        if not secrets.compare_digest(actual, row["password_hash"]):
            raise HTTPException(status_code=403, detail="当前密码不正确")
        salt = secrets.token_bytes(16)
        conn.execute("UPDATE users SET password_hash=?, password_salt=? WHERE id=?",
                     (password_digest(payload.newPassword, salt), salt.hex(), user["id"]))
        conn.execute("DELETE FROM sessions WHERE user_id=?", (user["id"],))
        conn.execute("DELETE FROM login_failures WHERE username=?", (user["username"].lower(),))
        return {"token": issue_session(conn, user["id"])}


def summary(row: sqlite3.Row) -> dict:
    return {"id": row["id"], "name": row["name"], "createdAt": row["created_at"],
            "updatedAt": row["updated_at"], "revision": row["revision"], "deletedAt": row["deleted_at"]}


def encode_project(payload: ProjectInput) -> tuple[str, str]:
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=422, detail="项目名称不能为空")
    try:
        data = json.dumps(payload.data, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        size = len(data.encode("utf-8"))
    except (ValueError, RecursionError):
        raise HTTPException(status_code=422, detail="项目数据格式错误")
    if size > 2_000_000:
        raise HTTPException(status_code=413, detail="项目数据超过 2 MB，请精简需求或区域数据")
    return name, data


def owned(conn, user, project_id, *, trash=False):
    row = conn.execute("SELECT * FROM projects WHERE owner_id=? AND id=?",
                       (user["id"], project_id)).fetchone()
    if not row or bool(row["deleted_at"]) != trash:
        raise HTTPException(status_code=404, detail="项目不存在或已移入回收站")
    return row


def check_revision(row, revision):
    if revision is None:
        raise HTTPException(status_code=428, detail="请用新版工作台打开项目后再保存")
    if revision != row["revision"]:
        raise HTTPException(status_code=409, detail="云端项目已有更新。请先另存为新项目，或刷新后打开云端版本。")


@app.get("/api/projects")
def list_projects(trash: bool = False, user: dict = Depends(current_user)):
    with database() as conn:
        rows = conn.execute(
            "SELECT id,name,created_at,updated_at,revision,deleted_at FROM projects "
            "WHERE owner_id=? AND (deleted_at IS NOT NULL)=? ORDER BY updated_at DESC, id",
            (user["id"], trash)).fetchall()
    return [summary(row) for row in rows]


@app.post("/api/projects", status_code=status.HTTP_201_CREATED)
def create_project(payload: ProjectInput, user: dict = Depends(current_user)):
    name, data = encode_project(payload)
    now, project_id = utc_now().isoformat(), uuid.uuid4().hex
    with database() as conn:
        conn.execute("INSERT INTO projects(id,owner_id,name,data_json,created_at,updated_at) VALUES(?,?,?,?,?,?)",
                     (project_id, user["id"], name, data, now, now))
        return summary(owned(conn, user, project_id)) | {"data": payload.data}


@app.get("/api/projects/{project_id}")
def get_project(project_id: str, user: dict = Depends(current_user)):
    with database() as conn:
        row = owned(conn, user, project_id)
    return summary(row) | {"data": json.loads(row["data_json"])}


@app.put("/api/projects/{project_id}")
def update_project(project_id: str, payload: ProjectInput, user: dict = Depends(current_user)):
    name, data = encode_project(payload)
    with database() as conn:
        # 取写锁后再核对版本，避免另一个设备在核对和写入之间更新项目。
        conn.execute("BEGIN IMMEDIATE")
        row = owned(conn, user, project_id)
        check_revision(row, payload.revision)
        if (name, data) != (row["name"], row["data_json"]):
            conn.execute("INSERT INTO project_versions VALUES (?,?,?,?,?)",
                         (project_id, row["revision"], row["name"], row["data_json"], row["updated_at"]))
            conn.execute("UPDATE projects SET name=?, data_json=?, updated_at=?, revision=revision+1 "
                         "WHERE owner_id=? AND id=?", (name, data, utc_now().isoformat(), user["id"], project_id))
            conn.execute("DELETE FROM project_versions WHERE project_id=? AND revision NOT IN "
                         "(SELECT revision FROM project_versions WHERE project_id=? ORDER BY revision DESC LIMIT ?)",
                         (project_id, project_id, HISTORY_LIMIT))
        return summary(owned(conn, user, project_id)) | {"data": payload.data}


@app.get("/api/projects/{project_id}/versions")
def versions(project_id: str, user: dict = Depends(current_user)):
    with database() as conn:
        owned(conn, user, project_id)
        rows = conn.execute("SELECT revision,name,updated_at FROM project_versions "
                            "WHERE project_id=? ORDER BY revision DESC", (project_id,)).fetchall()
        return [{"revision": r["revision"], "name": r["name"], "updatedAt": r["updated_at"]} for r in rows]


@app.get("/api/projects/{project_id}/versions/{revision}")
def read_version(project_id: str, revision: int, user: dict = Depends(current_user)):
    with database() as conn:
        owned(conn, user, project_id)
        row = conn.execute("SELECT * FROM project_versions WHERE project_id=? AND revision=?",
                           (project_id, revision)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="历史版本不存在或已过期")
        return {"revision": revision, "name": row["name"], "data": json.loads(row["data_json"])}


def move_project(user, project_id, revision, *, restore):
    with database() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = owned(conn, user, project_id, trash=restore)
        check_revision(row, revision)
        now = utc_now().isoformat()
        conn.execute("UPDATE projects SET deleted_at=?, updated_at=?, revision=revision+1 WHERE owner_id=? AND id=?",
                     (None if restore else now, now, user["id"], project_id))
        return {"ok": True, "revision": row["revision"]+1}


@app.delete("/api/projects/{project_id}")
def delete_project(project_id: str, revision: int | None = None, user: dict = Depends(current_user)):
    return move_project(user, project_id, revision, restore=False)


@app.post("/api/projects/{project_id}/restore")
def restore_project(project_id: str, revision: int | None = None, user: dict = Depends(current_user)):
    return move_project(user, project_id, revision, restore=True)
