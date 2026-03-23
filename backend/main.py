from __future__ import annotations

import re
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

BASE_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = BASE_DIR / "frontend"
DB_PATH = BASE_DIR / "task_manager.db"


def now_local() -> datetime:
    return datetime.now().astimezone()


def parse_human_datetime(text: str | None) -> str | None:
    if not text:
        return None
    raw = text.strip().lower().replace(".", ":")
    current = now_local().replace(second=0, microsecond=0)
    time_match = re.search(r"(\d{1,2})(?::(\d{2}))?\s*(am|pm)?", raw)
    hour = 9
    minute = 0
    if time_match:
        hour = int(time_match.group(1))
        minute = int(time_match.group(2) or 0)
        meridiem = time_match.group(3)
        if meridiem == "pm" and hour != 12:
            hour += 12
        if meridiem == "am" and hour == 12:
            hour = 0
    target = current.replace(hour=hour, minute=minute)

    weekday_names = {
        "monday": 0,
        "tuesday": 1,
        "wednesday": 2,
        "thursday": 3,
        "friday": 4,
        "saturday": 5,
        "sunday": 6,
    }

    if "tomorrow" in raw:
        target = target + timedelta(days=1)
    elif "today" in raw:
        pass
    elif "tonight" in raw:
        if hour < 12:
            target = target.replace(hour=min(hour + 12, 23))
    else:
        weekday_match = re.search(r"\b(next\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b", raw)
        if weekday_match:
            target_weekday = weekday_names[weekday_match.group(2)]
            days_ahead = (target_weekday - current.weekday()) % 7
            if days_ahead == 0 or weekday_match.group(1):
                days_ahead += 7
            target = target + timedelta(days=days_ahead)
        else:
            iso_match = re.search(r"(\d{4}-\d{2}-\d{2})", raw)
            if iso_match:
                target = datetime.fromisoformat(f"{iso_match.group(1)}T{hour:02d}:{minute:02d}").astimezone()
            else:
                date_match = re.search(r"(\d{1,2})[-/](\d{1,2})[-/](\d{4})", raw)
                if date_match:
                    day, month, year = map(int, date_match.groups())
                    target = datetime(year, month, day, hour, minute).astimezone()
    return target.isoformat(timespec="minutes")


def normalize_status(status: str | None) -> str:
    value = (status or "pending").strip().lower()
    return value if value in {"pending", "completed"} else "pending"


def clean_voice_text(command: str) -> str:
    text = " ".join(command.strip().split())
    filler_patterns = [
        r"^please\s+",
        r"^(?:please\s+)?(?:can you|could you|would you|kindly)\s+",
        r"^(?:hey|hello|hi)\s+",
        r"\s+(?:please|now)$",
    ]
    for pattern in filler_patterns:
        text = re.sub(pattern, "", text, flags=re.IGNORECASE)
    return text.strip(" .,!?\t")


def split_description(body: str) -> tuple[str, str]:
    match = re.search(r"\b(?:description|details?|note|notes?)\b\s*[:\-]?\s*(.+)$", body, flags=re.IGNORECASE)
    if not match:
        return body.strip(), ""
    description = match.group(1).strip()
    title_part = body[: match.start()].strip(" ,.-")
    return title_part, description


def split_deadline(body: str) -> tuple[str, str | None]:
    deadline_match = re.search(
        r"\b(?:by|before|on|for)\b\s+(.+)$",
        body,
        flags=re.IGNORECASE,
    )
    if deadline_match:
        return body[: deadline_match.start()].strip(" ,.-"), deadline_match.group(1).strip()

    marker = re.search(
        r"\b(today|tomorrow|tonight|next\s+\w+|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b.*$",
        body,
        flags=re.IGNORECASE,
    )
    if marker:
        return body[: marker.start()].strip(" ,.-"), marker.group(0).strip()
    return body.strip(), None


def extract_task_payload(body: str) -> dict[str, Any]:
    title_part, description = split_description(body)
    title, deadline_text = split_deadline(title_part)
    return {
        "title": title.strip(" ,.-"),
        "description": description,
        "deadline": parse_human_datetime(deadline_text),
    }


def parse_command(command: str) -> dict[str, Any]:
    text = clean_voice_text(command)
    lowered = text.lower()
    if not text:
        return {"action": "unknown", "message": "Please say or type a command first."}
    if lowered.startswith(("view", "show", "list")):
        if "completed" in lowered:
            return {"action": "view", "filters": {"status": "completed"}}
        if "pending" in lowered:
            return {"action": "view", "filters": {"status": "pending"}}
        return {"action": "view", "filters": {}}
    add_match = re.match(
        r"^(?:add|create|make)\s+(?:a\s+)?(?:new\s+)?(?:task|todo|to-do)?\s*(?P<body>.+)$",
        text,
        flags=re.IGNORECASE,
    )
    if add_match:
        body = add_match.group("body").strip()
        return {"action": "add", "task": extract_task_payload(body)}
    delete_match = re.match(r"^(?:delete|remove)\s+(?:task\s+)?(?P<target>.+)$", lowered, flags=re.IGNORECASE)
    if delete_match:
        return {"action": "delete", "target": delete_match.group("target").strip()}
    complete_match = re.match(
        r"^(?:complete|finish|mark\s+(?:task\s+)?(?:as\s+)?complete(?:d)?)\s+(?:task\s+)?(?P<target>.+)$",
        lowered,
        flags=re.IGNORECASE,
    )
    if complete_match:
        return {"action": "complete", "target": complete_match.group("target").strip()}
    update_match = re.match(
        r"^(?:update|edit|change)\s+(?:task\s+)?(?P<target>.+?)\s+(?:to|as)\s+(?P<body>.+)$",
        text,
        flags=re.IGNORECASE,
    )
    if update_match:
        return {
            "action": "update",
            "target": update_match.group("target").strip(),
            "task": extract_task_payload(update_match.group("body").strip()),
        }
    return {"action": "unknown", "message": "Supported commands: add, view, update, delete, complete."}


@contextmanager
def db_conn():
    connection = sqlite3.connect(DB_PATH)
    connection.row_factory = sqlite3.Row
    try:
        yield connection
        connection.commit()
    finally:
        connection.close()


def init_db() -> None:
    with db_conn() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS tasks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                description TEXT DEFAULT '',
                deadline TEXT,
                status TEXT NOT NULL DEFAULT 'pending',
                source TEXT NOT NULL DEFAULT 'manual',
                reminder_enabled INTEGER NOT NULL DEFAULT 0,
                reminder_minutes_before INTEGER NOT NULL DEFAULT 0,
                notification_sent_at TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        existing_columns = {row["name"] for row in conn.execute("PRAGMA table_info(tasks)").fetchall()}
        if "reminder_enabled" not in existing_columns:
            conn.execute("ALTER TABLE tasks ADD COLUMN reminder_enabled INTEGER NOT NULL DEFAULT 0")
        if "reminder_minutes_before" not in existing_columns:
            conn.execute("ALTER TABLE tasks ADD COLUMN reminder_minutes_before INTEGER NOT NULL DEFAULT 0")
        if "notification_sent_at" not in existing_columns:
            conn.execute("ALTER TABLE tasks ADD COLUMN notification_sent_at TEXT")


def row_to_task(row: sqlite3.Row) -> dict[str, Any]:
    task = {key: row[key] for key in row.keys()}
    task["reminder_enabled"] = bool(task.get("reminder_enabled", 0))
    return task


def find_task(conn: sqlite3.Connection, target: str) -> sqlite3.Row | None:
    if target.isdigit():
        row = conn.execute("SELECT * FROM tasks WHERE id = ?", (int(target),)).fetchone()
        if row:
            return row
    return conn.execute("SELECT * FROM tasks WHERE lower(title) LIKE ? ORDER BY id DESC LIMIT 1", (f"%{target.lower()}%",)).fetchone()


class TaskCreate(BaseModel):
    title: str = Field(min_length=1, max_length=140)
    description: str = ""
    deadline: str | None = None
    status: str = "pending"
    source: str = "manual"
    reminder_enabled: bool = False
    reminder_minutes_before: int = 0
    notification_sent_at: str | None = None


class TaskUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=140)
    description: str | None = None
    deadline: str | None = None
    status: str | None = None
    source: str | None = None
    reminder_enabled: bool | None = None
    reminder_minutes_before: int | None = None
    notification_sent_at: str | None = None


class CommandRequest(BaseModel):
    command: str


app = FastAPI(title="VoxTask", version="1.0.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_credentials=True, allow_methods=["*"], allow_headers=["*"])


@app.on_event("startup")
def startup() -> None:
    init_db()


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/tasks")
def list_tasks(status: str | None = Query(default=None), query: str | None = Query(default=None)) -> list[dict[str, Any]]:
    sql = "SELECT * FROM tasks WHERE 1=1"
    params: list[Any] = []
    if status in {"pending", "completed"}:
        sql += " AND status = ?"
        params.append(status)
    if query:
        sql += " AND lower(title) LIKE ?"
        params.append(f"%{query.lower()}%")
    sql += " ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, COALESCE(deadline, updated_at), id DESC"
    with db_conn() as conn:
        rows = conn.execute(sql, params).fetchall()
    return [row_to_task(row) for row in rows]


@app.post("/api/tasks", status_code=201)
def create_task(task: TaskCreate) -> dict[str, Any]:
    created_at = now_local().isoformat(timespec="seconds")
    deadline = parse_human_datetime(task.deadline) if task.deadline else None
    with db_conn() as conn:
        cursor = conn.execute(
            """
            INSERT INTO tasks (
                title, description, deadline, status, source, reminder_enabled,
                reminder_minutes_before, notification_sent_at, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                task.title.strip(),
                task.description.strip(),
                deadline,
                normalize_status(task.status),
                task.source,
                1 if task.reminder_enabled else 0,
                max(task.reminder_minutes_before, 0),
                task.notification_sent_at,
                created_at,
                created_at,
            ),
        )
        row = conn.execute("SELECT * FROM tasks WHERE id = ?", (cursor.lastrowid,)).fetchone()
    return row_to_task(row)


@app.put("/api/tasks/{task_id}")
def update_task(task_id: int, task: TaskUpdate) -> dict[str, Any]:
    with db_conn() as conn:
        existing = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Task not found")
        payload = row_to_task(existing)
        if task.title is not None:
            payload["title"] = task.title.strip()
        if task.description is not None:
            payload["description"] = task.description.strip()
        if task.deadline is not None:
            payload["deadline"] = parse_human_datetime(task.deadline) if task.deadline else None
        if task.status is not None:
            payload["status"] = normalize_status(task.status)
        if task.source is not None:
            payload["source"] = task.source
        if task.reminder_enabled is not None:
            payload["reminder_enabled"] = 1 if task.reminder_enabled else 0
        if task.reminder_minutes_before is not None:
            payload["reminder_minutes_before"] = max(task.reminder_minutes_before, 0)
        if task.notification_sent_at is not None:
            payload["notification_sent_at"] = task.notification_sent_at
        elif any(value is not None for value in (task.deadline, task.status, task.reminder_enabled, task.reminder_minutes_before)):
            payload["notification_sent_at"] = None
        payload["updated_at"] = now_local().isoformat(timespec="seconds")
        conn.execute(
            """
            UPDATE tasks
            SET title = ?, description = ?, deadline = ?, status = ?, source = ?, reminder_enabled = ?,
                reminder_minutes_before = ?, notification_sent_at = ?, updated_at = ?
            WHERE id = ?
            """,
            (
                payload["title"],
                payload["description"],
                payload["deadline"],
                payload["status"],
                payload["source"],
                payload["reminder_enabled"],
                payload["reminder_minutes_before"],
                payload["notification_sent_at"],
                payload["updated_at"],
                task_id,
            ),
        )
        row = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
    return row_to_task(row)


@app.delete("/api/tasks/{task_id}")
def delete_task(task_id: int) -> dict[str, str]:
    with db_conn() as conn:
        deleted = conn.execute("DELETE FROM tasks WHERE id = ?", (task_id,))
        if deleted.rowcount == 0:
            raise HTTPException(status_code=404, detail="Task not found")
    return {"message": "Task deleted"}


@app.post("/api/commands/parse")
def parse_voice_command(request: CommandRequest) -> dict[str, Any]:
    return parse_command(request.command)


@app.post("/api/commands/execute")
def execute_voice_command(request: CommandRequest) -> dict[str, Any]:
    parsed = parse_command(request.command)
    action = parsed.get("action")
    if action == "unknown":
        raise HTTPException(status_code=400, detail=parsed["message"])
    with db_conn() as conn:
        if action == "view":
            filters = parsed.get("filters", {})
            sql = "SELECT * FROM tasks WHERE 1=1"
            params: list[Any] = []
            if filters.get("status"):
                sql += " AND status = ?"
                params.append(filters["status"])
            sql += " ORDER BY id DESC"
            rows = conn.execute(sql, params).fetchall()
            return {"action": action, "tasks": [row_to_task(row) for row in rows], "message": "Tasks loaded"}
        if action == "add":
            task = parsed["task"]
            title = task["title"].strip()
            if not title:
                raise HTTPException(status_code=400, detail="Could not understand the task title")
            created_at = now_local().isoformat(timespec="seconds")
            cursor = conn.execute(
                """
                INSERT INTO tasks (
                    title, description, deadline, status, source, reminder_enabled,
                    reminder_minutes_before, notification_sent_at, created_at, updated_at
                ) VALUES (?, ?, ?, 'pending', 'voice', 0, 0, NULL, ?, ?)
                """,
                (title, task.get("description", ""), task.get("deadline"), created_at, created_at),
            )
            row = conn.execute("SELECT * FROM tasks WHERE id = ?", (cursor.lastrowid,)).fetchone()
            return {"action": action, "task": row_to_task(row), "message": "Task created"}
        row = find_task(conn, parsed.get("target", ""))
        if not row:
            raise HTTPException(status_code=404, detail=f"No task matched '{parsed.get('target')}'")
        if action == "delete":
            conn.execute("DELETE FROM tasks WHERE id = ?", (row["id"],))
            return {"action": action, "task": row_to_task(row), "message": "Task deleted"}
        if action == "complete":
            updated_at = now_local().isoformat(timespec="seconds")
            conn.execute("UPDATE tasks SET status = 'completed', updated_at = ? WHERE id = ?", (updated_at, row["id"]))
            done_row = conn.execute("SELECT * FROM tasks WHERE id = ?", (row["id"],)).fetchone()
            return {"action": action, "task": row_to_task(done_row), "message": "Task completed"}
        if action == "update":
            task = parsed["task"]
            updated_at = now_local().isoformat(timespec="seconds")
            title = task.get("title") or row["title"]
            deadline = task.get("deadline") if task.get("deadline") is not None else row["deadline"]
            description = task.get("description") if task.get("description") else row["description"]
            conn.execute(
                """
                UPDATE tasks
                SET title = ?, description = ?, deadline = ?, source = 'voice', notification_sent_at = NULL, updated_at = ?
                WHERE id = ?
                """,
                (title, description, deadline, updated_at, row["id"]),
            )
            updated_row = conn.execute("SELECT * FROM tasks WHERE id = ?", (row["id"],)).fetchone()
            return {"action": action, "task": row_to_task(updated_row), "message": "Task updated"}
    raise HTTPException(status_code=400, detail="Unsupported action")


app.mount("/assets", StaticFiles(directory=FRONTEND_DIR), name="assets")


@app.get("/")
def index() -> FileResponse:
    return FileResponse(FRONTEND_DIR / "index.html")


@app.get("/{full_path:path}")
def spa_fallback(full_path: str) -> FileResponse:
    requested = FRONTEND_DIR / full_path
    if requested.exists() and requested.is_file():
        return FileResponse(requested)
    return FileResponse(FRONTEND_DIR / "index.html")
