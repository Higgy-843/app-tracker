'use strict';

const OWNER = 'Higgy-843';
const GIST_FILENAME = 'app-tracker-todos.json';
const REFRESH_MS = 5 * 60 * 1000;
const API = 'https://api.github.com';

// ── Storage ────────────────────────────────────────────────────────────────

const getToken     = ()  => localStorage.getItem('gh_pat');
const saveToken    = t   => localStorage.setItem('gh_pat', t);
const getGistId    = ()  => localStorage.getItem('todo_gist_id');
const saveGistId   = id  => localStorage.setItem('todo_gist_id', id);

// ── State ──────────────────────────────────────────────────────────────────

let todoData     = {};   // { repoName: [{id, text, priority, done}, ...] }
let repoCache    = {};   // { repoName: {repo, commit, ciRun, branches} }
let refreshTimer = null;

// ── API helpers ────────────────────────────────────────────────────────────

async function apiFetch(path, opts = {}) {
  const res = await fetch(`${API}${path}`, {
    ...opts,
    headers: {
      'Authorization': `token ${getToken()}`,
      'Accept': 'application/vnd.github.v3+json',
      ...(opts.headers || {}),
    },
  });

  // Surface rate-limit info
  const remaining = parseInt(res.headers.get('X-RateLimit-Remaining') ?? '999');
  const resetTs   = parseInt(res.headers.get('X-RateLimit-Reset') ?? '0') * 1000;
  if (remaining < 10) showRateBanner(new Date(resetTs));
  else hideRateBanner();

  if (res.status === 401) { showTokenModal('Token rejected — please enter a valid PAT.'); throw new Error('Unauthorized'); }
  if (res.status === 403) { showRateBanner(new Date(resetTs)); throw new Error('Forbidden/RateLimit'); }
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub API ${res.status} on ${path}`);
  return res.json();
}

// ── Gist (todo persistence) ────────────────────────────────────────────────

async function findOrCreateTodoGist() {
  const cached = getGistId();
  if (cached) {
    // Verify it still exists
    const g = await apiFetch(`/gists/${cached}`).catch(() => null);
    if (g) return cached;
    localStorage.removeItem('todo_gist_id');
  }

  // Search existing gists (up to first 100)
  const gists = await apiFetch('/gists?per_page=100') || [];
  const found = gists.find(g => g.files && g.files[GIST_FILENAME]);
  if (found) { saveGistId(found.id); return found.id; }

  // Create a new private gist
  const created = await apiFetch('/gists', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      description: 'App Tracker — todo lists',
      public: false,
      files: { [GIST_FILENAME]: { content: '{}' } },
    }),
  });
  saveGistId(created.id);
  return created.id;
}

async function loadTodos() {
  const id   = await findOrCreateTodoGist();
  const gist = await apiFetch(`/gists/${id}`);
  try { return JSON.parse(gist.files[GIST_FILENAME].content); }
  catch { return {}; }
}

async function saveTodos() {
  const id = getGistId();
  if (!id) return;
  await apiFetch(`/gists/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      files: { [GIST_FILENAME]: { content: JSON.stringify(todoData, null, 2) } },
    }),
  });
}

// ── Repo data fetching ─────────────────────────────────────────────────────

async function fetchRepoDetails(repo) {
  const [commitRes, ciRes, branchRes] = await Promise.allSettled([
    apiFetch(`/repos/${OWNER}/${repo.name}/commits?per_page=1`),
    apiFetch(`/repos/${OWNER}/${repo.name}/actions/runs?per_page=1`),
    apiFetch(`/repos/${OWNER}/${repo.name}/branches`),
  ]);
  return {
    repo,
    commit:   commitRes.status === 'fulfilled'  ? (commitRes.value  || [])[0]               : null,
    ciRun:    ciRes.status === 'fulfilled'      ? (ciRes.value?.workflow_runs || [])[0]      : null,
    branches: branchRes.status === 'fulfilled'  ? (branchRes.value  || [])                  : [],
  };
}

// ── Dashboard load ─────────────────────────────────────────────────────────

async function loadDashboard() {
  if (!getToken()) { showTokenModal(); return; }
  setStatus('Refreshing...');
  clearRefreshTimer();

  try {
    document.getElementById('header-owner').textContent = `— ${OWNER}`;

    const [repos, todos] = await Promise.all([
      apiFetch(`/user/repos?sort=pushed&per_page=100&affiliation=owner`),
      loadTodos(),
    ]);

    todoData = todos || {};

    const details = await Promise.all((repos || []).map(fetchRepoDetails));

    // Update cache
    repoCache = {};
    details.forEach(d => { repoCache[d.repo.name] = d; });

    renderGrid(details);
    setStatus(`Last updated: just now`);
  } catch (e) {
    if (e.message !== 'Unauthorized') setStatus('Failed to load — will retry');
  } finally {
    refreshTimer = setTimeout(loadDashboard, REFRESH_MS);
  }
}

function clearRefreshTimer() {
  if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = null; }
}

// ── Rendering ──────────────────────────────────────────────────────────────

function renderGrid(items) {
  const grid = document.getElementById('grid');
  if (!items || items.length === 0) {
    grid.innerHTML = '<div class="loading-msg">No repositories found for this account.</div>';
    return;
  }
  grid.innerHTML = items.map(d => renderCard(d)).join('');
}

function rerenderCard(repoName) {
  const d = repoCache[repoName];
  if (!d) return;
  const el = document.querySelector(`.card[data-repo="${CSS.escape(repoName)}"]`);
  if (!el) return;
  el.outerHTML = renderCard(d);
}

function renderCard({ repo, commit, ciRun, branches }) {
  const ci      = getCiStatus(ciRun);
  const todos   = todoData[repo.name] || [];
  const active  = todos.filter(t => !t.done).sort(sortByPriority);
  const done    = todos.filter(t => t.done);
  const msg     = commit ? esc(commit.commit.message.split('\n')[0]) : '<em>No commits yet</em>';
  const meta    = commit ? `${esc(commit.commit.author.name)} · ${timeAgo(commit.commit.author.date)}` : '';
  const bNames  = branches.length ? esc(branches.map(b => b.name).join(', ')) : '—';

  return `
<div class="card" data-repo="${esc(repo.name)}">
  <div class="card-header">
    <span class="repo-name" title="${esc(repo.name)}">${esc(repo.name)}</span>
    <span class="ci-badge ci-${ci.cls}">${ci.icon} ${ci.label}</span>
  </div>
  <div class="commit-block">
    <span class="commit-msg" title="${commit ? esc(commit.commit.message) : ''}">${msg}</span>
    <span class="commit-meta">${meta}</span>
  </div>
  <div class="branch-block" title="${bNames}">⎇ ${bNames}</div>
  <div class="todo-section">
    <div class="todo-header">
      <span>Todo</span>
      <div class="todo-header-actions">
        <button class="btn-import" id="import-btn-${esc(repo.name)}"
          onclick="importTodosFromCode('${esc(repo.name)}')" title="Scan source code for TODO comments">⬇ code</button>
        <button class="btn-add" onclick="startAddTodo('${esc(repo.name)}')" title="Add todo">+</button>
      </div>
    </div>
    <div class="add-todo-form" id="add-form-${esc(repo.name)}" style="display:none">
      <select id="add-pri-${esc(repo.name)}">
        <option value="critical">🔴 Critical</option>
        <option value="high">🟡 High</option>
        <option value="normal" selected>🟢 Normal</option>
      </select>
      <input id="add-input-${esc(repo.name)}" type="text" placeholder="New todo…"
        onkeydown="handleAddKey(event,'${esc(repo.name)}')">
      <button onclick="submitAddTodo('${esc(repo.name)}')">Add</button>
      <button onclick="cancelAdd('${esc(repo.name)}')">✕</button>
    </div>
    <ul class="todo-list">
      ${active.map((t, i) => renderTodoItem(t, repo.name, i, active.length)).join('')}
    </ul>
    ${done.length ? `
    <div class="done-divider">Done (${done.length})</div>
    <ul class="todo-list">
      ${done.map(t => renderDoneItem(t, repo.name)).join('')}
    </ul>` : ''}
  </div>
</div>`.trim();
}

function renderTodoItem(t, repoName, idx, total) {
  const dot = priDot(t.priority);
  const r   = esc(repoName);
  const id  = esc(t.id);
  const upBtn   = idx > 0         ? `<button onclick="moveItem('${r}','${id}',-1)" title="Move up">▲</button>`   : '<span class="btn-spacer"></span>';
  const downBtn = idx < total - 1 ? `<button onclick="moveItem('${r}','${id}',1)"  title="Move down">▼</button>` : '<span class="btn-spacer"></span>';
  return `
<li class="todo-item" data-id="${id}">
  <button class="pri-btn" onclick="cyclePriority('${r}','${id}')" title="Click to change priority">${dot}</button>
  <span class="todo-text">${esc(t.text)}</span>
  <div class="todo-actions">
    ${upBtn}${downBtn}
    <button onclick="toggleDone('${r}','${id}')" title="Mark done">✓</button>
    <button class="btn-delete" onclick="deleteTodo('${r}','${id}')" title="Delete">✕</button>
  </div>
</li>`.trim();
}

function renderDoneItem(t, repoName) {
  const r  = esc(repoName);
  const id = esc(t.id);
  return `
<li class="todo-item done-item" data-id="${id}">
  <button onclick="toggleDone('${r}','${id}')" title="Restore">↩</button>
  <span class="todo-text">${esc(t.text)}</span>
  <div class="todo-actions">
    <button class="btn-delete" onclick="deleteTodo('${r}','${id}')" title="Delete">✕</button>
  </div>
</li>`.trim();
}

// ── Todo add form ──────────────────────────────────────────────────────────

function startAddTodo(repoName) {
  const form = document.getElementById(`add-form-${repoName}`);
  if (!form) return;
  form.style.display = 'flex';
  document.getElementById(`add-input-${repoName}`)?.focus();
}

function cancelAdd(repoName) {
  const form = document.getElementById(`add-form-${repoName}`);
  if (form) form.style.display = 'none';
  const input = document.getElementById(`add-input-${repoName}`);
  if (input) input.value = '';
}

function handleAddKey(event, repoName) {
  if (event.key === 'Enter') submitAddTodo(repoName);
  if (event.key === 'Escape') cancelAdd(repoName);
}

async function submitAddTodo(repoName) {
  const input = document.getElementById(`add-input-${repoName}`);
  const pri   = document.getElementById(`add-pri-${repoName}`);
  const text  = input?.value.trim();
  if (!text) return;

  if (!todoData[repoName]) todoData[repoName] = [];
  todoData[repoName].push({
    id:       crypto.randomUUID(),
    text,
    priority: pri?.value || 'normal',
    done:     false,
  });
  cancelAdd(repoName);
  await saveTodos();
  rerenderCard(repoName);
}

// ── Todo mutations ─────────────────────────────────────────────────────────

async function toggleDone(repoName, id) {
  const item = (todoData[repoName] || []).find(t => t.id === id);
  if (!item) return;
  item.done = !item.done;
  await saveTodos();
  rerenderCard(repoName);
}

async function deleteTodo(repoName, id) {
  if (!todoData[repoName]) return;
  todoData[repoName] = todoData[repoName].filter(t => t.id !== id);
  await saveTodos();
  rerenderCard(repoName);
}

async function cyclePriority(repoName, id) {
  const item = (todoData[repoName] || []).find(t => t.id === id);
  if (!item) return;
  const cycle = { critical: 'high', high: 'normal', normal: 'critical' };
  item.priority = cycle[item.priority] || 'normal';
  await saveTodos();
  rerenderCard(repoName);
}

async function moveItem(repoName, id, direction) {
  const todos   = todoData[repoName] || [];
  const active  = todos.filter(t => !t.done).sort(sortByPriority);
  const idx     = active.findIndex(t => t.id === id);
  if (idx === -1) return;
  const neighbor = active[idx + direction];
  if (!neighbor || neighbor.priority !== active[idx].priority) return;

  // Swap the two items in the raw array
  const rawA = todos.findIndex(t => t.id === id);
  const rawB = todos.findIndex(t => t.id === neighbor.id);
  [todos[rawA], todos[rawB]] = [todos[rawB], todos[rawA]];

  await saveTodos();
  rerenderCard(repoName);
}

// ── Helpers ────────────────────────────────────────────────────────────────

function sortByPriority(a, b) {
  const w = { critical: 0, high: 1, normal: 2 };
  return (w[a.priority] ?? 2) - (w[b.priority] ?? 2);
}

function priDot(p) {
  return p === 'critical' ? '🔴' : p === 'high' ? '🟡' : '🟢';
}

function getCiStatus(run) {
  if (!run) return { cls: 'none', icon: '—', label: 'No CI' };
  if (run.status === 'in_progress' || run.status === 'queued')
    return { cls: 'run', icon: '◌', label: 'Running' };
  if (run.conclusion === 'success')
    return { cls: 'pass', icon: '✓', label: 'Passing' };
  if (run.conclusion === 'failure')
    return { cls: 'fail', icon: '✗', label: 'Failing' };
  return { cls: 'none', icon: '○', label: run.conclusion || 'Unknown' };
}

function timeAgo(dateStr) {
  const diff = Date.now() - new Date(dateStr).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1)   return 'just now';
  if (m < 60)  return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24)  return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30)  return `${d}d ago`;
  const mo = Math.floor(d / 30);
  return `${mo}mo ago`;
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function setStatus(msg) {
  const el = document.getElementById('status-text');
  if (el) el.textContent = msg;
}

function showRateBanner(resetDate) {
  document.getElementById('rate-banner')?.classList.remove('hidden');
  const span = document.getElementById('rate-reset');
  if (span && resetDate) span.textContent = resetDate.toLocaleTimeString();
}

function hideRateBanner() {
  document.getElementById('rate-banner')?.classList.add('hidden');
}

// ── Token modal ────────────────────────────────────────────────────────────

function showTokenModal(errorMsg) {
  const overlay = document.getElementById('modal-overlay');
  const errEl   = document.getElementById('modal-error');
  overlay?.classList.remove('hidden');
  if (errorMsg && errEl) {
    errEl.textContent = errorMsg;
    errEl.classList.remove('hidden');
  } else if (errEl) {
    errEl.classList.add('hidden');
  }
  document.getElementById('token-input')?.focus();
}

function saveTokenFromModal() {
  const input = document.getElementById('token-input');
  const token = input?.value.trim();
  if (!token) {
    document.getElementById('modal-error')?.classList.remove('hidden');
    document.getElementById('modal-error').textContent = 'Please enter a token.';
    return;
  }
  saveToken(token);
  document.getElementById('modal-overlay')?.classList.add('hidden');
  if (input) input.value = '';
  loadDashboard();
}

// ── Import TODOs from source code ──────────────────────────────────────────

async function importTodosFromCode(repoName) {
  const btn = document.getElementById(`import-btn-${repoName}`);
  if (btn) { btn.textContent = '…'; btn.disabled = true; }

  try {
    // GitHub code search with text-match snippets
    const results = await apiFetch(
      `/search/code?q=TODO+repo:${OWNER}/${encodeURIComponent(repoName)}&per_page=30`,
      { headers: { 'Accept': 'application/vnd.github.v3.text-match+json' } }
    );

    const existing = new Set(
      (todoData[repoName] || []).map(t => t.text.toLowerCase().trim())
    );
    const added = [];

    for (const item of results?.items || []) {
      for (const match of item.text_matches || []) {
        for (const line of match.fragment.split('\n')) {
          if (!line.toUpperCase().includes('TODO')) continue;
          // Strip comment chars and extract the text after TODO:
          const stripped = line.replace(/^\s*(?:\/\/|#|\/\*|\*+\/?\s*)/g, '').trim();
          const m = stripped.match(/TODO\s*[:\-]?\s*(.+)/i);
          const text = (m ? m[1] : stripped).trim().replace(/\*\/\s*$/, '').trim();
          if (!text || text.length < 3) continue;
          const key = text.toLowerCase();
          if (existing.has(key)) continue;
          existing.add(key);
          added.push(text);
        }
      }
    }

    if (added.length === 0) {
      if (btn) { btn.textContent = '✓ none new'; btn.disabled = false; }
      setTimeout(() => { if (btn) btn.textContent = '⬇ code'; }, 2000);
      return;
    }

    if (!todoData[repoName]) todoData[repoName] = [];
    for (const text of added) {
      todoData[repoName].push({
        id:       crypto.randomUUID(),
        text,
        priority: 'normal',
        done:     false,
        source:   'code',
      });
    }

    await saveTodos();
    rerenderCard(repoName);

    // Brief success flash on the re-rendered button
    const newBtn = document.getElementById(`import-btn-${repoName}`);
    if (newBtn) {
      newBtn.textContent = `✓ +${added.length}`;
      setTimeout(() => { newBtn.textContent = '⬇ code'; }, 2500);
    }
  } catch (e) {
    if (btn) { btn.textContent = '⬇ code'; btn.disabled = false; }
  }
}

// ── Tile size ──────────────────────────────────────────────────────────────

const TILE_SIZES = { s: '260px', m: '380px', l: '520px' };

function setTileSize(size) {
  localStorage.setItem('tile_size', size);
  const grid = document.getElementById('grid');
  if (grid) grid.style.gridTemplateColumns = `repeat(auto-fill, minmax(${TILE_SIZES[size]}, 1fr))`;
  document.querySelectorAll('.size-btn').forEach(b =>
    b.classList.toggle('active', b.dataset.size === size)
  );
}

function initTileSize() {
  const saved = localStorage.getItem('tile_size') || 'm';
  setTileSize(saved);
}

// ── Bootstrap ──────────────────────────────────────────────────────────────

initTileSize();

if (!getToken()) {
  showTokenModal();
} else {
  loadDashboard();
}
