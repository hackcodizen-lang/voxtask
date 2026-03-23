from __future__ import annotations

import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from backend.main import DB_PATH, app, init_db, parse_command


class TaskManagerTests(unittest.TestCase):
    def setUp(self) -> None:
        if Path(DB_PATH).exists():
            Path(DB_PATH).unlink()
        init_db()
        self.client = TestClient(app)

    def test_parse_add_command(self) -> None:
        parsed = parse_command("Add task submit mini project tomorrow at 5 PM")
        self.assertEqual(parsed["action"], "add")
        self.assertIn("submit mini project", parsed["task"]["title"].lower())
        self.assertIsNotNone(parsed["task"]["deadline"])

    def test_parse_natural_voice_command_with_description(self) -> None:
        parsed = parse_command("Can you add a new task submit project review tomorrow at 5 pm note finalize slides")
        self.assertEqual(parsed["action"], "add")
        self.assertEqual(parsed["task"]["title"].lower(), "submit project review")
        self.assertEqual(parsed["task"]["description"].lower(), "finalize slides")
        self.assertIsNotNone(parsed["task"]["deadline"])

    def test_task_crud_and_command_flow(self) -> None:
        created = self.client.post("/api/tasks", json={"title": "Prepare review", "deadline": "tomorrow at 4 pm"})
        self.assertEqual(created.status_code, 201)
        task_id = created.json()["id"]
        updated = self.client.put(f"/api/tasks/{task_id}", json={"status": "completed"})
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.json()["status"], "completed")
        voice_created = self.client.post("/api/commands/execute", json={"command": "add task finish ppt tonight at 8 pm"})
        self.assertEqual(voice_created.status_code, 200)
        task_title = voice_created.json()["task"]["title"]
        voice_done = self.client.post("/api/commands/execute", json={"command": f"complete {task_title}"})
        self.assertEqual(voice_done.status_code, 200)
        self.assertEqual(voice_done.json()["task"]["status"], "completed")
        listing = self.client.get("/api/tasks")
        self.assertGreaterEqual(len(listing.json()), 2)

    def test_voice_add_and_update_persist_description(self) -> None:
        created = self.client.post(
            "/api/commands/execute",
            json={"command": "please add task prepare viva tomorrow at 10 am description print abstract"},
        )
        self.assertEqual(created.status_code, 200)
        task = created.json()["task"]
        self.assertEqual(task["description"], "print abstract")

        updated = self.client.post(
            "/api/commands/execute",
            json={"command": "update task prepare viva to prepare final viva tomorrow at 11 am note print abstract and id card"},
        )
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.json()["task"]["description"], "print abstract and id card")
        self.assertEqual(updated.json()["task"]["title"], "prepare final viva")

    def test_reminder_fields_are_saved(self) -> None:
        created = self.client.post(
            "/api/tasks",
            json={
                "title": "Reminder task",
                "deadline": "tomorrow at 6 pm",
                "reminder_enabled": True,
                "reminder_minutes_before": 15,
            },
        )
        self.assertEqual(created.status_code, 201)
        task = created.json()
        self.assertTrue(task["reminder_enabled"])
        self.assertEqual(task["reminder_minutes_before"], 15)

        updated = self.client.put(
            f"/api/tasks/{task['id']}",
            json={"notification_sent_at": "2026-03-23T18:00:00+05:30"},
        )
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.json()["notification_sent_at"], "2026-03-23T18:00:00+05:30")


if __name__ == "__main__":
    unittest.main()
