const state = {
  tasks: [],
  statusFilter: "",
  search: "",
  offlineQueue: loadJSON("vatm-offline-queue", []),
  theme: loadJSON("vatm-theme", "light"),
  editingTaskId: null,
  reminderTimers: {},
};

const els = {
  commandInput: document.getElementById("commandInput"),
  commandResult: document.getElementById("commandResult"),
  commandForm: document.getElementById("commandForm"),
  parseBtn: document.getElementById("parseBtn"),
  startVoiceBtn: document.getElementById("startVoiceBtn"),
  demoBtn: document.getElementById("demoBtn"),
  enableNotificationsBtn: document.getElementById("enableNotificationsBtn"),
  testNotificationBtn: document.getElementById("testNotificationBtn"),
  taskForm: document.getElementById("taskForm"),
  taskTitle: document.getElementById("taskTitle"),
  taskDeadline: document.getElementById("taskDeadline"),
  taskDescription: document.getElementById("taskDescription"),
  taskReminderEnabled: document.getElementById("taskReminderEnabled"),
  taskReminderMinutes: document.getElementById("taskReminderMinutes"),
  taskList: document.getElementById("taskList"),
  statusFilter: document.getElementById("statusFilter"),
  searchInput: document.getElementById("searchInput"),
  taskStats: document.getElementById("taskStats"),
  connectionBadge: document.getElementById("connectionBadge"),
  voiceBadge: document.getElementById("voiceBadge"),
  queueBadge: document.getElementById("queueBadge"),
  notificationBadge: document.getElementById("notificationBadge"),
  taskCardTemplate: document.getElementById("taskCardTemplate"),
  themeToggle: document.getElementById("themeToggle"),
  themeToggleIcon: document.getElementById("themeToggleIcon"),
  editModal: document.getElementById("editModal"),
  editModalBackdrop: document.getElementById("editModalBackdrop"),
  editTaskForm: document.getElementById("editTaskForm"),
  editTaskId: document.getElementById("editTaskId"),
  editTaskTitle: document.getElementById("editTaskTitle"),
  editTaskDeadline: document.getElementById("editTaskDeadline"),
  editTaskDescription: document.getElementById("editTaskDescription"),
  editTaskStatus: document.getElementById("editTaskStatus"),
  editTaskReminderEnabled: document.getElementById("editTaskReminderEnabled"),
  editTaskReminderMinutes: document.getElementById("editTaskReminderMinutes"),
  closeModalBtn: document.getElementById("closeModalBtn"),
  cancelModalBtn: document.getElementById("cancelModalBtn"),
  toast: document.getElementById("toast"),
  alertStack: document.getElementById("alertStack"),
};

let toastTimer = null;
let audioContext = null;

function loadJSON(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
}

function saveJSON(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function setTheme(theme) {
  state.theme = theme === "dark" ? "dark" : "light";
  document.body.dataset.theme = state.theme;
  saveJSON("vatm-theme", state.theme);
  els.themeToggleIcon.textContent = state.theme === "dark" ? "Light" : "Dark";
  els.themeToggle.setAttribute("aria-label", `Switch to ${state.theme === "dark" ? "light" : "dark"} theme`);
}

function updateBadges() {
  els.connectionBadge.textContent = navigator.onLine ? "Online" : "Offline";
  els.queueBadge.textContent = `${state.offlineQueue.length} action${state.offlineQueue.length === 1 ? "" : "s"}`;
  if (!("Notification" in window)) {
    els.notificationBadge.textContent = "In-app only";
    return;
  }
  els.notificationBadge.textContent = Notification.permission === "granted" ? "Browser + in-app" : "In-app only";
}

function humanDate(value) {
  if (!value) {
    return "No deadline";
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function describeReminder(task) {
  if (!task.reminder_enabled) {
    return "Reminder off";
  }
  const minutes = Number(task.reminder_minutes_before || 0);
  if (minutes === 0) {
    return "Reminder at task time";
  }
  if (minutes === 60) {
    return "Reminder 1 hour before";
  }
  return `Reminder ${minutes} min before`;
}

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.remove("hidden");
  els.toast.classList.add("visible");
  if (toastTimer) {
    window.clearTimeout(toastTimer);
  }
  toastTimer = window.setTimeout(() => {
    els.toast.classList.remove("visible");
    els.toast.classList.add("hidden");
  }, 4000);
}

function playReminderSound() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    return;
  }
  if (!audioContext) {
    audioContext = new AudioCtx();
  }
  const now = audioContext.currentTime;
  const frequencies = [880, 988, 880];
  frequencies.forEach((frequency, index) => {
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.type = "sine";
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, now + index * 0.18);
    gain.gain.exponentialRampToValueAtTime(0.14, now + index * 0.18 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + index * 0.18 + 0.16);
    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    oscillator.start(now + index * 0.18);
    oscillator.stop(now + index * 0.18 + 0.18);
  });
}

function showAlertCard(title, message) {
  const card = document.createElement("div");
  card.className = "alert-card reminder";
  card.innerHTML = `
    <div class="alert-icon">VX</div>
    <div class="alert-copy">
      <strong>${title}</strong>
      <p>${message}</p>
      <span class="alert-meta">${new Date().toLocaleTimeString()}</span>
    </div>
    <button class="ghost-btn alert-close" type="button" aria-label="Dismiss alert">Close</button>
  `;
  const closeButton = card.querySelector(".alert-close");
  const removeCard = () => {
    card.remove();
  };
  closeButton.addEventListener("click", removeCard);
  els.alertStack.appendChild(card);
  window.setTimeout(removeCard, 9000);
}

function cleanCommandText(command) {
  return command.trim().replace(/\s+/g, " ");
}

function parseDeadlineText(text) {
  if (!text) {
    return null;
  }
  const raw = text.trim().toLowerCase();
  const now = new Date();
  let target = new Date(now);
  let hour = 9;
  let minute = 0;
  const timeMatch = raw.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/);
  if (timeMatch) {
    hour = Number(timeMatch[1]);
    minute = Number(timeMatch[2] || 0);
    const meridiem = timeMatch[3];
    if (meridiem === "pm" && hour !== 12) hour += 12;
    if (meridiem === "am" && hour === 12) hour = 0;
  }
  target.setSeconds(0, 0);
  target.setHours(hour, minute, 0, 0);
  if (raw.includes("tomorrow")) {
    target.setDate(target.getDate() + 1);
  } else if (raw.includes("tonight") && hour < 12) {
    target.setHours(Math.min(hour + 12, 23), minute, 0, 0);
  } else {
    const isoMatch = raw.match(/(\d{4}-\d{2}-\d{2})/);
    if (isoMatch) {
      return new Date(`${isoMatch[1]}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00`).toISOString();
    }
  }
  return target.toISOString();
}

function parseOfflineCommand(command) {
  const text = cleanCommandText(command);
  const lowered = text.toLowerCase();
  if (!text) {
    return { action: "unknown", message: "Please say or type a command first." };
  }
  if (/^(view|show|list)/i.test(text)) {
    if (lowered.includes("completed")) return { action: "view", filters: { status: "completed" } };
    if (lowered.includes("pending")) return { action: "view", filters: { status: "pending" } };
    return { action: "view", filters: {} };
  }
  const addMatch = text.match(/^(add|create|make)\s+(a\s+)?(new\s+)?(task|todo|to-do)?\s*(.+)$/i);
  if (addMatch) {
    let body = addMatch[5].trim();
    let description = "";
    const descriptionMatch = body.match(/\b(description|details?|note|notes?)\b\s*[:\-]?\s*(.+)$/i);
    if (descriptionMatch) {
      description = descriptionMatch[2].trim();
      body = body.slice(0, descriptionMatch.index).trim();
    }
    let title = body;
    let deadline = null;
    const deadlineMatch = body.match(/\b(by|before|on|for)\b\s+(.+)$/i);
    if (deadlineMatch) {
      title = body.slice(0, deadlineMatch.index).trim();
      deadline = parseDeadlineText(deadlineMatch[2]);
    } else {
      const marker = body.match(/\b(today|tomorrow|tonight)\b.*$/i);
      if (marker) {
        title = body.slice(0, marker.index).trim();
        deadline = parseDeadlineText(marker[0]);
      }
    }
    return { action: "add", task: { title, description, deadline } };
  }
  const completeMatch = text.match(/^(complete|finish|mark\s+(task\s+)?(as\s+)?complete(d)?)\s+(task\s+)?(.+)$/i);
  if (completeMatch) {
    return { action: "complete", target: completeMatch[6].trim().toLowerCase() };
  }
  const deleteMatch = text.match(/^(delete|remove)\s+(task\s+)?(.+)$/i);
  if (deleteMatch) {
    return { action: "delete", target: deleteMatch[3].trim().toLowerCase() };
  }
  return { action: "unknown", message: "Offline mode supports add, view, complete, and delete commands." };
}

function findLocalTask(target) {
  return state.tasks.find((task) => String(task.id) === target || task.title.toLowerCase().includes(target.toLowerCase()));
}

function executeOfflineCommand(command) {
  const parsed = parseOfflineCommand(command);
  if (parsed.action === "unknown") {
    els.commandResult.textContent = parsed.message;
    return;
  }
  if (parsed.action === "view") {
    if (parsed.filters.status) {
      state.statusFilter = parsed.filters.status;
      els.statusFilter.value = parsed.filters.status;
    }
    renderTasks();
    els.commandResult.textContent = "Offline view updated from local data.";
    return;
  }
  if (parsed.action === "add") {
    const task = addLocalTask({
      title: parsed.task.title,
      description: parsed.task.description,
      deadline: parsed.task.deadline,
      source: "voice",
      reminder_enabled: false,
      reminder_minutes_before: 0,
      notification_sent_at: null,
    });
    queueAction({
      type: "create",
      clientId: task.id,
      payload: {
        title: task.title,
        description: task.description,
        deadline: task.deadline,
        source: task.source,
        reminder_enabled: task.reminder_enabled,
        reminder_minutes_before: task.reminder_minutes_before,
        notification_sent_at: null,
      },
    });
    els.commandResult.textContent = `Offline task created: ${task.title}`;
    return;
  }
  const task = findLocalTask(parsed.target);
  if (!task) {
    els.commandResult.textContent = `No local task matched '${parsed.target}'.`;
    return;
  }
  if (parsed.action === "complete") {
    updateLocalTask(task.id, (item) => ({
      ...item,
      status: "completed",
      notification_sent_at: null,
      updated_at: new Date().toISOString(),
    }));
    if (task.local_only) {
      updateQueuedCreate(task.id, (payload) => ({ ...payload, status: "completed", notification_sent_at: null }));
    } else {
      queueAction({ type: "update", id: task.id, payload: { status: "completed", notification_sent_at: null } });
    }
    els.commandResult.textContent = `Offline task completed: ${task.title}`;
    return;
  }
  if (parsed.action === "delete") {
    saveTasks(state.tasks.filter((item) => item.id !== task.id));
    if (task.local_only) {
      removeQueuedCreate(task.id);
    } else {
      queueAction({ type: "delete", id: task.id });
    }
    els.commandResult.textContent = `Offline task deleted: ${task.title}`;
  }
}

async function getNotificationRegistration() {
  if (!("serviceWorker" in navigator)) {
    return null;
  }
  try {
    return await navigator.serviceWorker.ready;
  } catch {
    return null;
  }
}

async function showDeviceNotification(title, body, tag) {
  if (!("Notification" in window) || Notification.permission !== "granted") {
    return false;
  }

  const registration = await getNotificationRegistration();
  if (registration && "showNotification" in registration) {
    await registration.showNotification(title, {
      body,
      tag,
      renotify: true,
    });
    return true;
  }

  const notification = new Notification(title, { body, tag });
  notification.onclick = () => window.focus();
  return true;
}

function syncLocalCache() {
  if (!state.tasks.length) {
    state.tasks = loadJSON("vatm-tasks", []);
  }
}

function clearReminderTimers() {
  Object.values(state.reminderTimers).forEach((timerId) => window.clearTimeout(timerId));
  state.reminderTimers = {};
}

function saveTasks(tasks) {
  state.tasks = tasks.filter(Boolean);
  saveJSON("vatm-tasks", state.tasks);
  renderTasks();
  scheduleTaskReminders();
  updateBadges();
}

async function apiFetch(url, options = {}) {
  const response = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.detail || body.message || "Request failed");
  }
  return response.status === 204 ? null : response.json();
}

function queueAction(action) {
  state.offlineQueue.push(action);
  saveJSON("vatm-offline-queue", state.offlineQueue);
  updateBadges();
}

function updateQueuedCreate(taskId, updater) {
  state.offlineQueue = state.offlineQueue.map((action) => {
    if (action.type === "create" && action.clientId === taskId) {
      return { ...action, payload: updater(action.payload) };
    }
    return action;
  });
  saveJSON("vatm-offline-queue", state.offlineQueue);
  updateBadges();
}

function removeQueuedCreate(taskId) {
  state.offlineQueue = state.offlineQueue.filter((action) => !(action.type === "create" && action.clientId === taskId));
  saveJSON("vatm-offline-queue", state.offlineQueue);
  updateBadges();
}

async function actionRunner(action) {
  if (action.type === "create") {
    await apiFetch("/api/tasks", { method: "POST", body: JSON.stringify(action.payload) });
    return;
  }
  if (action.type === "update") {
    await apiFetch(`/api/tasks/${action.id}`, { method: "PUT", body: JSON.stringify(action.payload) });
    return;
  }
  if (action.type === "delete") {
    await apiFetch(`/api/tasks/${action.id}`, { method: "DELETE" });
    return;
  }
  if (action.type === "command") {
    await apiFetch("/api/commands/execute", { method: "POST", body: JSON.stringify({ command: action.command }) });
  }
}

async function flushQueue() {
  if (!navigator.onLine || state.offlineQueue.length === 0) {
    return;
  }
  const pending = [...state.offlineQueue];
  state.offlineQueue = [];
  saveJSON("vatm-offline-queue", state.offlineQueue);
  for (const action of pending) {
    try {
      await actionRunner(action);
    } catch {
      queueAction(action);
    }
  }
  await fetchTasks();
}

function renderTasks() {
  const filtered = state.tasks.filter((task) => {
    const matchesStatus = !state.statusFilter || task.status === state.statusFilter;
    const matchesSearch = !state.search || task.title.toLowerCase().includes(state.search.toLowerCase());
    return matchesStatus && matchesSearch;
  });

  els.taskStats.innerHTML = [
    `<span class="stat-pill">Total: ${state.tasks.length}</span>`,
    `<span class="stat-pill">Pending: ${state.tasks.filter((task) => task.status === "pending").length}</span>`,
    `<span class="stat-pill">Completed: ${state.tasks.filter((task) => task.status === "completed").length}</span>`,
  ].join("");

  if (!filtered.length) {
    els.taskList.innerHTML = `<div class="empty-state">No tasks match the current view yet.</div>`;
    return;
  }

  els.taskList.innerHTML = "";
  for (const task of filtered) {
    const node = els.taskCardTemplate.content.firstElementChild.cloneNode(true);
    node.dataset.taskId = task.id;
    node.querySelector(".task-status").textContent = task.status;
    node.querySelector(".task-status").classList.add(task.status);
    node.querySelector(".task-source").textContent = task.source || "manual";
    node.querySelector(".task-id-badge").textContent = `ID ${task.id > 0 ? task.id : "LOCAL"}`;
    node.querySelector(".task-title").textContent = task.title;
    node.querySelector(".task-description").textContent = task.description || "No description added";
    node.querySelector(".task-meta").textContent = `Deadline: ${humanDate(task.deadline)} | ${describeReminder(task)} | Updated: ${humanDate(task.updated_at)}`;
    els.taskList.appendChild(node);
  }
}

async function fetchTasks() {
  syncLocalCache();
  if (!navigator.onLine) {
    renderTasks();
    scheduleTaskReminders();
    updateBadges();
    return;
  }
  try {
    const params = new URLSearchParams();
    if (state.statusFilter) params.set("status", state.statusFilter);
    if (state.search) params.set("query", state.search);
    const tasks = await apiFetch(`/api/tasks?${params.toString()}`);
    saveTasks(tasks);
  } catch (error) {
    els.commandResult.textContent = error.message;
    renderTasks();
    scheduleTaskReminders();
  }
}

function addLocalTask(payload) {
  const now = new Date().toISOString();
  const task = {
    id: -Date.now(),
    title: payload.title,
    description: payload.description || "",
    deadline: payload.deadline || null,
    status: payload.status || "pending",
    source: payload.source || "manual",
    reminder_enabled: Boolean(payload.reminder_enabled),
    reminder_minutes_before: Number(payload.reminder_minutes_before || 0),
    notification_sent_at: payload.notification_sent_at || null,
    local_only: true,
    created_at: now,
    updated_at: now,
  };
  saveTasks([task, ...state.tasks]);
  return task;
}

function updateLocalTask(id, updater) {
  saveTasks(state.tasks.map((task) => (task.id === id ? updater(task) : task)));
}

async function createTask(payload) {
  if (!payload.title) {
    els.commandResult.textContent = "Task title is required.";
    return;
  }
  if (!navigator.onLine) {
    const task = addLocalTask(payload);
    queueAction({ type: "create", clientId: task.id, payload: { ...payload, notification_sent_at: null } });
    return;
  }
  await actionRunner({ type: "create", payload });
  await fetchTasks();
}

async function executeCommand(command, previewOnly = false) {
  if (!command.trim()) {
    els.commandResult.textContent = "Type or speak a command to continue.";
    return;
  }
  if (!navigator.onLine && !previewOnly) {
    executeOfflineCommand(command);
    return;
  }
  try {
    const result = await apiFetch(previewOnly ? "/api/commands/parse" : "/api/commands/execute", {
      method: "POST",
      body: JSON.stringify({ command }),
    });
    els.commandResult.textContent = JSON.stringify(result, null, 2);
    if (!previewOnly) {
      await fetchTasks();
    }
  } catch (error) {
    els.commandResult.textContent = error.message;
  }
}

function installVoiceRecognition() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    els.voiceBadge.textContent = "Unavailable";
    els.startVoiceBtn.disabled = true;
    return;
  }
  const recognition = new SpeechRecognition();
  recognition.lang = "en-US";
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;
  recognition.onstart = () => {
    els.voiceBadge.textContent = "Listening";
  };
  recognition.onend = () => {
    els.voiceBadge.textContent = "Idle";
  };
  recognition.onresult = (event) => {
    const transcript = event.results[0][0].transcript;
    els.commandInput.value = transcript;
    executeCommand(transcript, false);
  };
  recognition.onerror = () => {
    els.voiceBadge.textContent = "Error";
    els.commandResult.textContent = "Voice recognition could not capture the command. You can still type commands manually.";
  };
  els.startVoiceBtn.addEventListener("click", () => recognition.start());
}

function installThemeToggle() {
  setTheme(state.theme);
  els.themeToggle.addEventListener("click", () => {
    setTheme(state.theme === "dark" ? "light" : "dark");
  });
}

async function requestNotificationPermission() {
  if (!("Notification" in window)) {
    els.commandResult.textContent = "Browser notifications are not supported on this device.";
    updateBadges();
    return;
  }
  const permission = await Notification.requestPermission();
  updateBadges();
  if (permission === "granted") {
    els.commandResult.textContent = "Reminders enabled. The browser will use the device's normal notification behavior when supported.";
    showToast("Reminders enabled successfully.");
    showAlertCard("Reminders enabled", "VoxTask will now show in-app reminder popups and also try browser notifications.");
    scheduleTaskReminders();
  } else {
    els.commandResult.textContent = "Notification permission was not granted.";
    showToast("Notification permission was not granted.");
  }
}

function installNotificationControls() {
  els.enableNotificationsBtn.addEventListener("click", () => {
    requestNotificationPermission().catch((error) => {
      els.commandResult.textContent = error.message;
    });
  });
  els.testNotificationBtn.addEventListener("click", async () => {
    showToast("Test reminder scheduled for 10 seconds.");
    window.setTimeout(() => {
      showDeviceNotification(
        "VoxTask Reminder Test",
        "This is a 10-second reminder test from VoxTask.",
        "task-reminder-test",
      )
        .then((shown) => {
          showToast(shown ? "Test reminder triggered." : "In-app reminder triggered.");
          playReminderSound();
          showAlertCard("VoxTask test reminder", shown ? "Reminder delivered in-app and sent to the browser notification system." : "Reminder delivered in-app. Browser notifications are optional and may be blocked.");
        })
        .catch(() => {
          showToast("In-app reminder triggered.");
          playReminderSound();
          showAlertCard("VoxTask test reminder", "Browser notifications were blocked, but the in-app reminder popup is working.");
        });
    }, 10000);
  });
}

async function persistReminderSent(taskId, sentAt) {
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task) {
    return;
  }
  updateLocalTask(taskId, (item) => ({ ...item, notification_sent_at: sentAt }));
  if (task.local_only) {
    updateQueuedCreate(taskId, (payload) => ({ ...payload, notification_sent_at: sentAt }));
    return;
  }
  const payload = { notification_sent_at: sentAt };
  if (!navigator.onLine) {
    queueAction({ type: "update", id: taskId, payload });
    return;
  }
  try {
    await actionRunner({ type: "update", id: taskId, payload });
  } catch {
    queueAction({ type: "update", id: taskId, payload });
  }
}

async function fireTaskReminder(task) {
  if (!task.reminder_enabled || task.status === "completed" || !task.deadline || task.notification_sent_at) {
    return;
  }
  const minutes = Number(task.reminder_minutes_before || 0);
  const dueText = minutes > 0 ? `in ${minutes} minutes` : "now";
  const browserShown = await showDeviceNotification(
    "VoxTask Reminder",
    `${task.title} is due ${dueText}.\nDeadline: ${humanDate(task.deadline)}`,
    `task-reminder-${task.id}`,
  );
  playReminderSound();
  showAlertCard("Task reminder", browserShown ? `${task.title} is due ${dueText}. Browser notification was also sent.` : `${task.title} is due ${dueText}. In-app reminder is active offline and online.`);
  showToast(`Reminder: ${task.title} is due ${dueText}.`);
  await persistReminderSent(task.id, new Date().toISOString());
}

function scheduleTaskReminders() {
  clearReminderTimers();
  for (const task of state.tasks) {
    if (!task.reminder_enabled || task.status === "completed" || !task.deadline || task.notification_sent_at) {
      continue;
    }
    const deadlineTime = new Date(task.deadline).getTime();
    if (Number.isNaN(deadlineTime)) {
      continue;
    }
    const reminderTime = deadlineTime - Number(task.reminder_minutes_before || 0) * 60 * 1000;
    const delay = reminderTime - Date.now();
    if (delay <= 0) {
      fireTaskReminder(task).catch(() => {});
      continue;
    }
    state.reminderTimers[task.id] = window.setTimeout(() => {
      fireTaskReminder(task).catch(() => {});
    }, delay);
  }
}

function openEditModal(task) {
  state.editingTaskId = task.id;
  els.editTaskId.value = String(task.id);
  els.editTaskTitle.value = task.title || "";
  els.editTaskDeadline.value = task.deadline || "";
  els.editTaskDescription.value = task.description || "";
  els.editTaskStatus.value = task.status || "pending";
  els.editTaskReminderEnabled.checked = Boolean(task.reminder_enabled);
  els.editTaskReminderMinutes.value = String(task.reminder_minutes_before || 0);
  els.editModal.classList.remove("hidden");
  els.editModal.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
  requestAnimationFrame(() => els.editTaskTitle.focus());
}

function closeEditModal() {
  state.editingTaskId = null;
  els.editTaskForm.reset();
  els.editTaskStatus.value = "pending";
  els.editTaskReminderEnabled.checked = false;
  els.editTaskReminderMinutes.value = "0";
  els.editModal.classList.add("hidden");
  els.editModal.setAttribute("aria-hidden", "true");
  document.body.style.overflow = "";
}

async function saveTaskEdits(event) {
  event.preventDefault();
  const taskId = Number(els.editTaskId.value);
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task) {
    closeEditModal();
    return;
  }

  const payload = {
    title: els.editTaskTitle.value.trim(),
    deadline: els.editTaskDeadline.value.trim(),
    description: els.editTaskDescription.value.trim(),
    status: els.editTaskStatus.value,
    reminder_enabled: els.editTaskReminderEnabled.checked,
    reminder_minutes_before: Number(els.editTaskReminderMinutes.value),
    notification_sent_at: null,
  };

  if (!payload.title) {
    els.commandResult.textContent = "Task title is required.";
    return;
  }

  updateLocalTask(taskId, (item) => ({
    ...item,
    title: payload.title,
    deadline: payload.deadline,
    description: payload.description,
    status: payload.status,
    reminder_enabled: payload.reminder_enabled,
    reminder_minutes_before: payload.reminder_minutes_before,
    notification_sent_at: null,
    updated_at: new Date().toISOString(),
  }));

  if (task.local_only) {
    updateQueuedCreate(taskId, (queuedPayload) => ({ ...queuedPayload, ...payload }));
    closeEditModal();
    return;
  }

  if (!navigator.onLine) {
    queueAction({ type: "update", id: taskId, payload });
    closeEditModal();
    return;
  }

  try {
    await actionRunner({ type: "update", id: taskId, payload });
    await fetchTasks();
    closeEditModal();
  } catch (error) {
    els.commandResult.textContent = error.message;
  }
}

function installEditModal() {
  els.editTaskForm.addEventListener("submit", (event) => {
    saveTaskEdits(event).catch((error) => {
      els.commandResult.textContent = error.message;
    });
  });
  els.closeModalBtn.addEventListener("click", closeEditModal);
  els.cancelModalBtn.addEventListener("click", closeEditModal);
  els.editModalBackdrop.addEventListener("click", closeEditModal);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !els.editModal.classList.contains("hidden")) {
      closeEditModal();
    }
  });
}

async function handleTaskAction(event) {
  const button = event.target.closest("button[data-action]");
  if (!button) {
    return;
  }
  const card = event.target.closest(".task-card");
  const taskId = Number(card.dataset.taskId);
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task) {
    return;
  }

  if (button.dataset.action === "toggle") {
    const nextStatus = task.status === "pending" ? "completed" : "pending";
    updateLocalTask(taskId, (item) => ({
      ...item,
      status: nextStatus,
      notification_sent_at: null,
      updated_at: new Date().toISOString(),
    }));
    if (task.local_only) {
      updateQueuedCreate(taskId, (payload) => ({ ...payload, status: nextStatus, notification_sent_at: null }));
      return;
    }
    if (!navigator.onLine) {
      queueAction({ type: "update", id: taskId, payload: { status: nextStatus, notification_sent_at: null } });
      return;
    }
    await actionRunner({ type: "update", id: taskId, payload: { status: nextStatus, notification_sent_at: null } });
    await fetchTasks();
    return;
  }

  if (button.dataset.action === "edit") {
    openEditModal(task);
    return;
  }

  if (button.dataset.action === "delete") {
    saveTasks(state.tasks.filter((item) => item.id !== taskId));
    if (task.local_only) {
      removeQueuedCreate(taskId);
      return;
    }
    if (!navigator.onLine) {
      queueAction({ type: "delete", id: taskId });
      return;
    }
    await actionRunner({ type: "delete", id: taskId });
    await fetchTasks();
  }
}

function registerServiceWorker() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/service-worker.js").catch(() => {});
  }
}

els.commandForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  await executeCommand(els.commandInput.value, false);
});

els.parseBtn.addEventListener("click", async () => {
  await executeCommand(els.commandInput.value, true);
});

els.demoBtn.addEventListener("click", async () => {
  els.commandInput.value = "Add task submit mini project tomorrow at 5 PM";
  await executeCommand(els.commandInput.value, true);
});

els.taskForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  await createTask({
    title: els.taskTitle.value.trim(),
    deadline: els.taskDeadline.value.trim(),
    description: els.taskDescription.value.trim(),
    source: "manual",
    reminder_enabled: els.taskReminderEnabled.checked,
    reminder_minutes_before: Number(els.taskReminderMinutes.value),
    notification_sent_at: null,
  });
  els.taskForm.reset();
  els.taskReminderMinutes.value = "0";
});

els.statusFilter.addEventListener("change", async (event) => {
  state.statusFilter = event.target.value;
  await fetchTasks();
});

els.searchInput.addEventListener("input", async (event) => {
  state.search = event.target.value;
  await fetchTasks();
});

els.taskList.addEventListener("click", (event) => {
  handleTaskAction(event).catch((error) => {
    els.commandResult.textContent = error.message;
  });
});

window.addEventListener("online", () => {
  updateBadges();
  flushQueue().catch(() => {});
  scheduleTaskReminders();
});

window.addEventListener("offline", () => {
  updateBadges();
  scheduleTaskReminders();
});

installThemeToggle();
installVoiceRecognition();
installEditModal();
installNotificationControls();
syncLocalCache();
updateBadges();
renderTasks();
scheduleTaskReminders();
fetchTasks().catch(() => {});
flushQueue().catch(() => {});
registerServiceWorker();
