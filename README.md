# App Tracker

A GitHub Pages dashboard that tracks all your repositories in one place — live commit info, CI status, branch overview, and per-repo todo lists with priority management.

## One-time setup

### 1. Create a GitHub Personal Access Token

Go to **GitHub → Settings → Developer settings → Personal access tokens → Tokens (classic)** and generate a new token with these scopes:

| Scope | Why |
|---|---|
| `repo` | Read commits, branches |
| `workflow` | Read GitHub Actions CI status |
| `gist` | Store your todo lists as a private Gist |

### 2. Create the GitHub repo and enable Pages

1. Create a new repo called `app-tracker` under your GitHub account
2. Push these files to `main`
3. Go to **repo Settings → Pages → Source → Deploy from branch → `main` / `/ (root)`**
4. Save — your dashboard URL will be `https://Higgy-843.github.io/app-tracker/`

### 3. Open the dashboard

Visit the Pages URL (or open `index.html` locally). You'll see a prompt asking for your PAT. Enter it once — it's saved to your browser's `localStorage` and never leaves your machine.

---

## Features

- **All repos, auto-discovered** — sorted by last push, new repos appear automatically
- **CI status badge** — Passing / Failing / Running / No CI
- **Last commit** — message, author, and relative time
- **Branch overview** — all branches listed per repo
- **Per-repo todo lists** — persisted to a private GitHub Gist so they sync across devices
- **Priority levels** — 🔴 Critical · 🟡 High · 🟢 Normal (click the dot to cycle)
- **Reorder within priority** — ▲ / ▼ buttons move items up/down within the same priority group
- **Mark done** — moves to a collapsible Done section with strikethrough
- **Auto-refresh** — every 5 minutes, or click ↺ Refresh at any time

---

## Todo storage

Todos are stored in a single private GitHub Gist named `app-tracker-todos.json` on your account. The Gist ID is cached in `localStorage` after first use. Opening the dashboard on a different browser with the same PAT will load the same todos.

---

## Updating your token

Click the ⚙ button in the top-right corner at any time to update your PAT.
