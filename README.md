# VoxTask

Voice-based task manager built from the `Project 3rd review.pptx` requirements.

## Features

- Voice and typed command support for add, view, update, delete, and complete
- FastAPI backend with SQLite persistence
- Offline-first frontend with local cache and queued sync
- Responsive polished UI for desktop and mobile
- Light and dark theme toggle with saved preference

## Run locally

```bash
python -m uvicorn backend.main:app --reload
```

Open `http://127.0.0.1:8000`

## How to use

- Use `Start listening` to speak a command if your browser supports Web Speech API.
- Use the command console for commands like `add task submit report tomorrow at 5 pm`.
- Use `Quick Add Task` for manual task creation.
- Use the task board to filter, search, edit, toggle status, or delete tasks.
- If the app goes offline, actions are saved locally and synced when the connection returns.

## Test

```bash
python -m unittest backend.test_app -v
```
