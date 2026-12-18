import fs from 'node:fs';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function deriveCleanSlug(text) {
  const clean = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => !['build', 'create', 'make', 'implement', 'write', 'add', 'modern', 'system', 'management', 'application', 'app', 'web', 'a', 'an', 'the', 'for', 'with', 'and', 'to', 'in', 'of'].includes(w))
    .slice(0, 3)
    .join('_');
  return clean || 'workspace_app';
}

function toPascalCase(slug) {
  return String(slug || 'app')
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join('') || 'WorkspaceApp';
}

function inferCustomDomainConfig(combinedText, label) {
  const lower = combinedText.toLowerCase();
  if (/\b(inventory|stock|warehouse|product|sku|supplier)\b/.test(lower)) {
    return {
      kind: 'inventory',
      title: label || 'Inventory Management System',
      entitySingular: 'Item',
      entityPlural: 'Items',
      tableName: 'inventory_items',
      codeLabel: 'SKU',
      nameLabel: 'Product Name',
      categoryLabel: 'Category',
      categories: ['Hardware', 'Software', 'Supplies', 'Equipment'],
      statuses: ['in_stock', 'low_stock', 'out_of_stock', 'ordered'],
      metricLabel: 'Quantity',
      extraFieldLabel: 'Unit Price ($)',
    };
  }
  if (/\b(expense|budget|finance|invoice|billing|payroll|ledger)\b/.test(lower)) {
    return {
      kind: 'finance',
      title: label || 'Expense & Budget Tracker',
      entitySingular: 'Transaction',
      entityPlural: 'Transactions',
      tableName: 'ledger_entries',
      codeLabel: 'Ref Code',
      nameLabel: 'Description',
      categoryLabel: 'Account / Category',
      categories: ['Operations', 'Engineering', 'Marketing', 'Travel'],
      statuses: ['pending', 'approved', 'reimbursed', 'flagged'],
      metricLabel: 'Amount ($)',
      extraFieldLabel: 'Vendor',
    };
  }
  if (/\b(clinic|hospital|patient|appointment|doctor|medical)\b/.test(lower)) {
    return {
      kind: 'clinic',
      title: label || 'Clinic Appointment & Patient Portal',
      entitySingular: 'Appointment',
      entityPlural: 'Appointments',
      tableName: 'appointments',
      codeLabel: 'Patient ID',
      nameLabel: 'Patient Name',
      categoryLabel: 'Department',
      categories: ['General Medicine', 'Cardiology', 'Pediatrics', 'Diagnostics'],
      statuses: ['scheduled', 'checked_in', 'completed', 'cancelled'],
      metricLabel: 'Visit Slot',
      extraFieldLabel: 'Attending Doctor',
    };
  }
  if (/\b(task|kanban|ticket|issue|helpdesk|sprint|project)\b/.test(lower)) {
    return {
      kind: 'task_tracker',
      title: label || 'Task & Issue Tracker',
      entitySingular: 'Task',
      entityPlural: 'Tasks',
      tableName: 'work_items',
      codeLabel: 'Ticket Key',
      nameLabel: 'Task Title',
      categoryLabel: 'Area / Team',
      categories: ['Frontend', 'Backend', 'Database', 'QA'],
      statuses: ['backlog', 'in_progress', 'review', 'done'],
      metricLabel: 'Story Points',
      extraFieldLabel: 'Assignee',
    };
  }
  if (/\b(library|book|catalog|member|borrow|loan)\b/.test(lower)) {
    return {
      kind: 'library',
      title: label || 'Library Catalog & Loan System',
      entitySingular: 'Book',
      entityPlural: 'Books',
      tableName: 'library_books',
      codeLabel: 'ISBN / Code',
      nameLabel: 'Title',
      categoryLabel: 'Genre / Section',
      categories: ['Computer Science', 'Engineering', 'Literature', 'Reference'],
      statuses: ['available', 'checked_out', 'reserved', 'maintenance'],
      metricLabel: 'Copies',
      extraFieldLabel: 'Author',
    };
  }

  const cleanTitle = (label || 'Workspace Operations Portal').trim();
  const slugNoun = toPascalCase(deriveCleanSlug(combinedText)).replace(/App$/, '') || 'Record';
  return {
    kind: 'custom_domain',
    title: cleanTitle,
    entitySingular: slugNoun,
    entityPlural: `${slugNoun}s`,
    tableName: 'domain_records',
    codeLabel: 'Record Code',
    nameLabel: 'Title / Name',
    categoryLabel: 'Category',
    categories: ['General', 'Operations', 'Priority', 'Archive'],
    statuses: ['active', 'pending', 'completed', 'archived'],
    metricLabel: 'Metric / Value',
    extraFieldLabel: 'Owner / Notes',
  };
}

export function analyzeRequirementsSpec({
  goal,
  projectLabel = '',
  projectDescription = '',
  existingFiles = [],
  priorTasks = [],
  modificationFeedback = '',
}) {
  const cleanGoal = String(goal || '').trim();
  const priorText = (Array.isArray(priorTasks) ? priorTasks : [])
    .map((t) => (typeof t === 'string' ? t : t?.original_task || ''))
    .join(' ');
  const combined = `${cleanGoal} ${projectLabel} ${projectDescription} ${priorText} ${modificationFeedback}`.trim();
  const lower = combined.toLowerCase();
  const goalLower = cleanGoal.toLowerCase();

  const isTicTacToe = /\b(tic[\s-]*tac[\s-]*toe|tictactoe|noughts\s*and\s*crosses)\b/.test(lower);
  const isLegacyStudentPy =
    /\bstudent\b/.test(goalLower) &&
    /\battendance\b/.test(goalLower) &&
    /\b(teacher\s*login|sqlite\s*storage|python)\b/.test(goalLower) &&
    !/\b(dashboard|faculty|web\s*app|frontend|modern)\b/.test(goalLower);
  const isExplicitUtility =
    /\b(rate\s*limit|limiter|throttle|token\s*bucket|jwt|auth\s*token|helper\s*module|utility\s*module|attendance\s*helper|python\s*cli)\b/.test(goalLower) &&
    !/\b(web\s*app|dashboard|frontend|full[\s-]*stack|portal|index\.html|management\s*system)\b/.test(goalLower);
  const isStaticOnlyRequest =
    !isLegacyStudentPy &&
    !isExplicitUtility &&
    (isTicTacToe ||
      /\b(frontend[\s-]*only|no\s+backend|without\s+(?:a\s+)?backend|static\s+(?:web|site|page|app)|landing\s*page|browser\s*game)\b/.test(lower) ||
      (/\bindex\.html\b/i.test(cleanGoal) && !/\b(api|database|sqlite|postgres|backend|server|full[\s-]*stack)\b/.test(lower)));

  const isFacultyAttendance =
    !isTicTacToe &&
    !isLegacyStudentPy &&
    !isExplicitUtility &&
    /\b(attendance|faculty|roll\s*call|roster)\b/.test(lower);

  const wantsFullStack =
    !isTicTacToe &&
    !isLegacyStudentPy &&
    !isExplicitUtility &&
    !isStaticOnlyRequest &&
    (/\b(full[\s-]*stack|management\s*system|dashboard|portal|database|sqlite|postgres|sql|api|backend|rest|crud|reports?|tracker|crm|erp|inventory|booking|clinic|library|expense|finance|budget|helpdesk|attendance)\b/.test(lower) ||
      existingFiles.includes('backend/server.mjs'));

  let stackType = 'python_module';
  if (isTicTacToe || isStaticOnlyRequest) {
    stackType = 'static_html';
  } else if (isLegacyStudentPy || isExplicitUtility) {
    stackType = 'python_module';
  } else if (wantsFullStack) {
    stackType = 'node_fullstack';
  } else if (/\b(react|vue|svelte|frontend|ui|html|css|website|web\s*page)\b/.test(lower)) {
    stackType = 'static_html';
  } else if (/\b(web\s*app|application|app)\b/.test(lower) && !/\b(helper|module|script|cli|function)\b/.test(lower)) {
    stackType = 'node_fullstack';
  }

  const theme = /\blight\s*(theme|mode)\b/i.test(lower) ? 'light' : 'dark';

  return {
    appTitle: String(projectLabel || '').trim() || (isTicTacToe ? 'Tic-Tac-Toe Game' : isFacultyAttendance ? 'Faculty Attendance Management System' : 'Application Workspace'),
    goal: cleanGoal,
    stackType,
    isTicTacToe,
    isFacultyAttendance,
    isLegacyStudentPy,
    isExplicitUtility,
    theme,
    customDomain: inferCustomDomainConfig(combined, projectLabel),
    supportsDepartments: isFacultyAttendance || /\bdepartment/i.test(lower),
    supportsCsvExport: /\b(csv|export|report|reports|monthly)\b/i.test(lower) || isFacultyAttendance,
    existingFiles: Array.isArray(existingFiles) ? existingFiles : [],
  };
}

function buildTicTacToeBundle() {
  const indexHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Tic-Tac-Toe</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <main class="game-shell">
    <header class="game-header">
      <h1>Tic-Tac-Toe</h1>
      <p class="subtitle">Play 2-Player locally or challenge the Minimax AI opponent</p>
    </header>

    <section class="toolbar" aria-label="Game controls">
      <div class="mode-switch" role="group" aria-label="Opponent mode">
        <button type="button" id="mode-pvp" class="mode-btn active">2 Players</button>
        <button type="button" id="mode-cpu" class="mode-btn">Vs CPU</button>
      </div>
      <div class="actions">
        <button type="button" id="new-round-btn" class="action-btn primary">New Round</button>
        <button type="button" id="reset-score-btn" class="action-btn">Reset Scores</button>
      </div>
    </section>

    <section class="scoreboard" aria-label="Scoreboard">
      <div class="score-card player-x">
        <span class="score-label">Player X</span>
        <strong id="score-x" class="score-val">0</strong>
      </div>
      <div class="score-card draws">
        <span class="score-label">Draws</span>
        <strong id="score-draw" class="score-val">0</strong>
      </div>
      <div class="score-card player-o">
        <span class="score-label" id="player-o-label">Player O</span>
        <strong id="score-o" class="score-val">0</strong>
      </div>
    </section>

    <div id="status-banner" class="status-banner" role="status" aria-live="polite">
      Player X&rsquo;s turn
    </div>

    <section id="board" class="board" role="grid" aria-label="Tic-Tac-Toe 3 by 3 board">
      <button type="button" class="cell" data-index="0" aria-label="Row 1 Column 1"></button>
      <button type="button" class="cell" data-index="1" aria-label="Row 1 Column 2"></button>
      <button type="button" class="cell" data-index="2" aria-label="Row 1 Column 3"></button>
      <button type="button" class="cell" data-index="3" aria-label="Row 2 Column 1"></button>
      <button type="button" class="cell" data-index="4" aria-label="Row 2 Column 2"></button>
      <button type="button" class="cell" data-index="5" aria-label="Row 2 Column 3"></button>
      <button type="button" class="cell" data-index="6" aria-label="Row 3 Column 1"></button>
      <button type="button" class="cell" data-index="7" aria-label="Row 3 Column 2"></button>
      <button type="button" class="cell" data-index="8" aria-label="Row 3 Column 3"></button>
    </section>
  </main>
  <script src="app.js"></script>
</body>
</html>
`;

  const stylesCss = `:root {
  --bg: #0b0f17;
  --surface: #121826;
  --surface-elevated: #1a2234;
  --border: #27324a;
  --text: #f3f6fc;
  --muted: #93a1be;
  --x-color: #38bdf8;
  --o-color: #f472b6;
  --win-bg: rgba(52, 211, 153, 0.16);
  --win-border: #34d399;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  background: radial-gradient(circle at top, #162038 0%, var(--bg) 68%);
  color: var(--text);
}
.game-shell {
  width: 100%;
  max-width: 440px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 16px;
  padding: 24px;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.45);
}
.game-header { text-align: center; margin-bottom: 18px; }
.game-header h1 { margin: 0; font-size: 26px; font-weight: 700; letter-spacing: -0.02em; }
.subtitle { margin: 6px 0 0; font-size: 13px; color: var(--muted); }
.toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 14px; }
.mode-switch, .actions { display: flex; gap: 6px; }
button { font: inherit; cursor: pointer; }
.mode-btn, .action-btn {
  padding: 7px 11px; font-size: 12px; font-weight: 600; border-radius: 6px;
  border: 1px solid var(--border); background: var(--surface-elevated); color: var(--muted);
}
.mode-btn.active { background: rgba(56, 189, 248, 0.14); color: var(--x-color); border-color: rgba(56, 189, 248, 0.5); }
.action-btn.primary { background: #2563eb; border-color: #3b82f6; color: #fff; }
.scoreboard { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 14px; }
.score-card { background: var(--surface-elevated); border: 1px solid var(--border); border-radius: 8px; padding: 10px 8px; text-align: center; }
.score-label { display: block; font-size: 11px; color: var(--muted); margin-bottom: 2px; }
.score-val { font-size: 20px; font-variant-numeric: tabular-nums; }
.score-card.player-x .score-val { color: var(--x-color); }
.score-card.player-o .score-val { color: var(--o-color); }
.status-banner { text-align: center; padding: 10px 12px; border-radius: 8px; background: var(--surface-elevated); border: 1px solid var(--border); font-size: 14px; font-weight: 600; margin-bottom: 16px; }
.status-banner.winner { background: var(--win-bg); border-color: var(--win-border); color: #6ee7b7; }
.board { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
.cell {
  aspect-ratio: 1 / 1; border-radius: 10px; border: 1px solid var(--border);
  background: var(--surface-elevated); color: var(--text); font-size: 42px; font-weight: 800;
  display: flex; align-items: center; justify-content: center;
}
.cell:disabled { cursor: default; }
.cell.mark-x { color: var(--x-color); }
.cell.mark-o { color: var(--o-color); }
.cell.winning { background: var(--win-bg); border-color: var(--win-border); }
`;

  const appJs = `const WIN_LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

export function checkWinner(state) {
  for (const line of WIN_LINES) {
    const [a, b, c] = line;
    if (state[a] && state[a] === state[b] && state[a] === state[c]) {
      return { winner: state[a], line };
    }
  }
  if (state.every((v) => v !== '')) {
    return { winner: 'draw', line: [] };
  }
  return null;
}

function minimax(state, depth, isMaximizing) {
  const outcome = checkWinner(state);
  if (outcome) {
    if (outcome.winner === 'O') return 10 - depth;
    if (outcome.winner === 'X') return depth - 10;
    return 0;
  }
  let best = isMaximizing ? -Infinity : Infinity;
  for (let i = 0; i < 9; i += 1) {
    if (state[i]) continue;
    state[i] = isMaximizing ? 'O' : 'X';
    const val = minimax(state, depth + 1, !isMaximizing);
    state[i] = '';
    best = isMaximizing ? Math.max(best, val) : Math.min(best, val);
  }
  return best;
}

export function pickCpuMove(state) {
  const free = state.filter((v) => !v).length;
  if (free === 0 || checkWinner(state)) return -1;
  if (free === 9) return 4;
  let bestScore = -Infinity;
  let bestMove = -1;
  for (let i = 0; i < 9; i += 1) {
    if (state[i]) continue;
    const copy = state.slice();
    copy[i] = 'O';
    const score = minimax(copy, 0, false);
    if (score > bestScore) {
      bestScore = score;
      bestMove = i;
    }
  }
  return bestMove;
}

if (typeof document !== 'undefined') {
  const cells = Array.from(document.querySelectorAll('.cell'));
  const statusBanner = document.getElementById('status-banner');
  const scoreXEl = document.getElementById('score-x');
  const scoreOEl = document.getElementById('score-o');
  const scoreDrawEl = document.getElementById('score-draw');
  const playerOLabel = document.getElementById('player-o-label');
  const modePvpBtn = document.getElementById('mode-pvp');
  const modeCpuBtn = document.getElementById('mode-cpu');
  const newRoundBtn = document.getElementById('new-round-btn');
  const resetScoreBtn = document.getElementById('reset-score-btn');

  let board = Array(9).fill('');
  let currentPlayer = 'X';
  let roundOver = false;
  let vsCpu = false;
  let cpuThinking = false;
  const scores = { X: 0, O: 0, draw: 0 };

  function render(winningLine = []) {
    cells.forEach((cell, idx) => {
      const mark = board[idx];
      cell.textContent = mark;
      cell.classList.toggle('mark-x', mark === 'X');
      cell.classList.toggle('mark-o', mark === 'O');
      cell.classList.toggle('winning', winningLine.includes(idx));
      cell.disabled = roundOver || cpuThinking || Boolean(mark);
    });
    if (scoreXEl) scoreXEl.textContent = String(scores.X);
    if (scoreOEl) scoreOEl.textContent = String(scores.O);
    if (scoreDrawEl) scoreDrawEl.textContent = String(scores.draw);
  }

  function applyMove(index) {
    if (roundOver || board[index]) return false;
    board[index] = currentPlayer;
    const outcome = checkWinner(board);
    if (outcome) {
      roundOver = true;
      if (outcome.winner === 'draw') {
        scores.draw += 1;
        if (statusBanner) {
          statusBanner.textContent = 'Round ended in a draw!';
          statusBanner.classList.remove('winner');
        }
      } else {
        scores[outcome.winner] += 1;
        const label = outcome.winner === 'O' && vsCpu ? 'CPU (O)' : \`Player \${outcome.winner}\`;
        if (statusBanner) {
          statusBanner.textContent = \`\${label} wins the round!\`;
          statusBanner.classList.add('winner');
        }
      }
      render(outcome.line);
      return true;
    }
    currentPlayer = currentPlayer === 'X' ? 'O' : 'X';
    const nextLabel = currentPlayer === 'O' && vsCpu ? 'CPU (O)' : \`Player \${currentPlayer}\`;
    if (statusBanner) {
      statusBanner.textContent = \`\${nextLabel}'s turn\`;
      statusBanner.classList.remove('winner');
    }
    render();
    return true;
  }

  function handleCellClick(idx) {
    if (cpuThinking || (vsCpu && currentPlayer === 'O')) return;
    if (!applyMove(idx)) return;
    if (vsCpu && !roundOver && currentPlayer === 'O') {
      cpuThinking = true;
      render();
      window.setTimeout(() => {
        cpuThinking = false;
        const cpuIdx = pickCpuMove(board);
        if (cpuIdx !== -1) applyMove(cpuIdx);
      }, 180);
    }
  }

  function startNewRound() {
    cpuThinking = false;
    board = Array(9).fill('');
    currentPlayer = 'X';
    roundOver = false;
    if (statusBanner) {
      statusBanner.textContent = "Player X's turn";
      statusBanner.classList.remove('winner');
    }
    render();
  }

  function setMode(cpuEnabled) {
    vsCpu = cpuEnabled;
    modePvpBtn?.classList.toggle('active', !cpuEnabled);
    modeCpuBtn?.classList.toggle('active', cpuEnabled);
    if (playerOLabel) playerOLabel.textContent = cpuEnabled ? 'CPU (O)' : 'Player O';
    startNewRound();
  }

  cells.forEach((cell) => {
    cell.addEventListener('click', () => {
      const idx = Number(cell.dataset.index);
      if (!Number.isNaN(idx)) handleCellClick(idx);
    });
  });
  modePvpBtn?.addEventListener('click', () => setMode(false));
  modeCpuBtn?.addEventListener('click', () => setMode(true));
  newRoundBtn?.addEventListener('click', startNewRound);
  resetScoreBtn?.addEventListener('click', () => {
    scores.X = 0;
    scores.O = 0;
    scores.draw = 0;
    startNewRound();
  });
  render();
}
`;

  // Note: browser loads <script src="app.js"></script> without type="module", so keep ES exports safe OR wrap UMD-style!
  // Let's keep browser script clean classic IIFE and test board engine via pure module OR safe globalThis export so BOTH classic <script> AND Node ESM import work without SyntaxError in browser!
  const universalAppJs = `(function (rootScope) {
  const WIN_LINES = [
    [0, 1, 2],
    [3, 4, 5],
    [6, 7, 8],
    [0, 3, 6],
    [1, 4, 7],
    [2, 5, 8],
    [0, 4, 8],
    [2, 4, 6],
  ];

  function checkWinner(state) {
    for (const line of WIN_LINES) {
      const [a, b, c] = line;
      if (state[a] && state[a] === state[b] && state[a] === state[c]) {
        return { winner: state[a], line };
      }
    }
    if (state.every((v) => v !== '')) {
      return { winner: 'draw', line: [] };
    }
    return null;
  }

  function minimax(state, depth, isMaximizing) {
    const outcome = checkWinner(state);
    if (outcome) {
      if (outcome.winner === 'O') return 10 - depth;
      if (outcome.winner === 'X') return depth - 10;
      return 0;
    }
    let best = isMaximizing ? -Infinity : Infinity;
    for (let i = 0; i < 9; i += 1) {
      if (state[i]) continue;
      state[i] = isMaximizing ? 'O' : 'X';
      const val = minimax(state, depth + 1, !isMaximizing);
      state[i] = '';
      best = isMaximizing ? Math.max(best, val) : Math.min(best, val);
    }
    return best;
  }

  function pickCpuMove(state) {
    const free = state.filter((v) => !v).length;
    if (free === 0 || checkWinner(state)) return -1;
    if (free === 9) return 4;
    let bestScore = -Infinity;
    let bestMove = -1;
    for (let i = 0; i < 9; i += 1) {
      if (state[i]) continue;
      const copy = state.slice();
      copy[i] = 'O';
      const score = minimax(copy, 0, false);
      if (score > bestScore) {
        bestScore = score;
        bestMove = i;
      }
    }
    return bestMove;
  }

  rootScope.__TICTACTOE_ENGINE__ = { WIN_LINES, checkWinner, pickCpuMove };

  if (typeof document !== 'undefined') {
    const cells = Array.from(document.querySelectorAll('.cell'));
    const statusBanner = document.getElementById('status-banner');
    const scoreXEl = document.getElementById('score-x');
    const scoreOEl = document.getElementById('score-o');
    const scoreDrawEl = document.getElementById('score-draw');
    const playerOLabel = document.getElementById('player-o-label');
    const modePvpBtn = document.getElementById('mode-pvp');
    const modeCpuBtn = document.getElementById('mode-cpu');
    const newRoundBtn = document.getElementById('new-round-btn');
    const resetScoreBtn = document.getElementById('reset-score-btn');

    let board = Array(9).fill('');
    let currentPlayer = 'X';
    let roundOver = false;
    let vsCpu = false;
    let cpuThinking = false;
    const scores = { X: 0, O: 0, draw: 0 };

    function render(winningLine = []) {
      cells.forEach((cell, idx) => {
        const mark = board[idx];
        cell.textContent = mark;
        cell.classList.toggle('mark-x', mark === 'X');
        cell.classList.toggle('mark-o', mark === 'O');
        cell.classList.toggle('winning', winningLine.includes(idx));
        cell.disabled = roundOver || cpuThinking || Boolean(mark);
      });
      if (scoreXEl) scoreXEl.textContent = String(scores.X);
      if (scoreOEl) scoreOEl.textContent = String(scores.O);
      if (scoreDrawEl) scoreDrawEl.textContent = String(scores.draw);
    }

    function applyMove(index) {
      if (roundOver || board[index]) return false;
      board[index] = currentPlayer;
      const outcome = checkWinner(board);
      if (outcome) {
        roundOver = true;
        if (outcome.winner === 'draw') {
          scores.draw += 1;
          if (statusBanner) {
            statusBanner.textContent = 'Round ended in a draw!';
            statusBanner.classList.remove('winner');
          }
        } else {
          scores[outcome.winner] += 1;
          const label = outcome.winner === 'O' && vsCpu ? 'CPU (O)' : \`Player \${outcome.winner}\`;
          if (statusBanner) {
            statusBanner.textContent = \`\${label} wins the round!\`;
            statusBanner.classList.add('winner');
          }
        }
        render(outcome.line);
        return true;
      }
      currentPlayer = currentPlayer === 'X' ? 'O' : 'X';
      const nextLabel = currentPlayer === 'O' && vsCpu ? 'CPU (O)' : \`Player \${currentPlayer}\`;
      if (statusBanner) {
        statusBanner.textContent = \`\${nextLabel}'s turn\`;
        statusBanner.classList.remove('winner');
      }
      render();
      return true;
    }

    function handleCellClick(idx) {
      if (cpuThinking || (vsCpu && currentPlayer === 'O')) return;
      if (!applyMove(idx)) return;
      if (vsCpu && !roundOver && currentPlayer === 'O') {
        cpuThinking = true;
        render();
        window.setTimeout(() => {
          cpuThinking = false;
          const cpuIdx = pickCpuMove(board);
          if (cpuIdx !== -1) applyMove(cpuIdx);
        }, 180);
      }
    }

    function startNewRound() {
      cpuThinking = false;
      board = Array(9).fill('');
      currentPlayer = 'X';
      roundOver = false;
      if (statusBanner) {
        statusBanner.textContent = "Player X's turn";
        statusBanner.classList.remove('winner');
      }
      render();
    }

    function setMode(cpuEnabled) {
      vsCpu = cpuEnabled;
      modePvpBtn?.classList.toggle('active', !cpuEnabled);
      modeCpuBtn?.classList.toggle('active', cpuEnabled);
      if (playerOLabel) playerOLabel.textContent = cpuEnabled ? 'CPU (O)' : 'Player O';
      startNewRound();
    }

    cells.forEach((cell) => {
      cell.addEventListener('click', () => {
        const idx = Number(cell.dataset.index);
        if (!Number.isNaN(idx)) handleCellClick(idx);
      });
    });
    modePvpBtn?.addEventListener('click', () => setMode(false));
    modeCpuBtn?.addEventListener('click', () => setMode(true));
    newRoundBtn?.addEventListener('click', startNewRound);
    resetScoreBtn?.addEventListener('click', () => {
      scores.X = 0;
      scores.O = 0;
      scores.draw = 0;
      startNewRound();
    });
    render();
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
`;

  const testMjs = `import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import '../app.js';

const engine = globalThis.__TICTACTOE_ENGINE__;

describe('Tic-Tac-Toe Engine & Assets', () => {
  it('contains valid HTML, CSS, and JS links', () => {
    const html = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');
    assert.match(html, /styles\\.css/);
    assert.match(html, /app\\.js/);
    assert.equal((html.match(/class="cell"/g) || []).length, 9);
  });

  it('detects row wins, draws, and CPU minimax blocks', () => {
    assert.deepEqual(engine.checkWinner(['X', 'X', 'X', '', '', '', '', '', '']), {
      winner: 'X',
      line: [0, 1, 2],
    });
    assert.deepEqual(engine.checkWinner(['X', 'O', 'X', 'X', 'O', 'O', 'O', 'X', 'X']), {
      winner: 'draw',
      line: [],
    });
    const blockMove = engine.pickCpuMove(['X', 'X', '', '', 'O', '', '', '', '']);
    assert.equal(blockMove, 2);
  });
});
`;

  void appJs;
  return {
    'index.html': indexHtml,
    'styles.css': stylesCss,
    'app.js': universalAppJs,
    'tests/app.test.mjs': testMjs,
  };
}

function buildStaticAttendanceBundle() {
  const indexHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Faculty Attendance Portal</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <div class="portal-shell">
    <header class="portal-header">
      <div>
        <h1>Faculty Attendance Portal</h1>
        <p class="subtitle">Daily roll call, faculty directory, and downloadable attendance reports</p>
      </div>
      <div class="header-actions">
        <input type="date" id="attendance-date" class="input-control" />
        <button type="button" id="export-csv-btn" class="btn-secondary">Export CSV</button>
      </div>
    </header>

    <section class="kpi-grid">
      <div class="kpi-card"><span>Total Faculty</span><strong id="kpi-total">0</strong></div>
      <div class="kpi-card"><span>Present Today</span><strong id="kpi-present" class="ok">0</strong></div>
      <div class="kpi-card"><span>Absent / Leave</span><strong id="kpi-absent" class="warn">0</strong></div>
      <div class="kpi-card"><span>Attendance Rate</span><strong id="kpi-rate">0%</strong></div>
    </section>

    <section class="panel-grid">
      <div class="panel">
        <h2>Mark Daily Attendance</h2>
        <div class="toolbar-row">
          <input type="text" id="faculty-search" class="input-control" placeholder="Search faculty or department..." />
        </div>
        <div id="faculty-rows" class="faculty-rows"></div>
      </div>

      <div class="panel">
        <h2>Add Faculty Member</h2>
        <form id="add-faculty-form" class="form-stack">
          <input type="text" id="faculty-name" class="input-control" placeholder="Full name (e.g. Dr. Elena Rostova)" required />
          <input type="text" id="faculty-dept" class="input-control" placeholder="Department (e.g. Computer Science)" required />
          <button type="submit" class="btn-primary">Register Faculty</button>
        </form>
        <div class="report-box">
          <h3>Monthly Summary</h3>
          <div id="monthly-summary" class="summary-list"></div>
        </div>
      </div>
    </section>
  </div>
  <script src="app.js"></script>
</body>
</html>
`;

  const stylesCss = `:root {
  --bg: #0b0f17; --surface: #121826; --surface-2: #182135; --border: #26324a;
  --text: #f3f6fc; --muted: #93a1be; --accent: #38bdf8;
}
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; background: var(--bg); color: var(--text); font-family: system-ui, -apple-system, sans-serif; padding: 24px; }
.portal-shell { max-width: 1120px; margin: 0 auto; display: grid; gap: 18px; }
.portal-header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 18px 20px; }
.portal-header h1 { margin: 0; font-size: 20px; }
.subtitle { margin: 4px 0 0; font-size: 13px; color: var(--muted); }
.header-actions, .toolbar-row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; }
.kpi-card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 14px; }
.kpi-card span { display: block; font-size: 12px; color: var(--muted); }
.kpi-card strong { font-size: 22px; margin-top: 4px; display: block; }
.kpi-card strong.ok { color: #34d399; }
.kpi-card strong.warn { color: #fbbf24; }
.panel-grid { display: grid; grid-template-columns: 1.7fr 1fr; gap: 16px; }
@media (max-width: 820px) { .panel-grid { grid-template-columns: 1fr; } }
.panel { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 18px; display: flex; flex-direction: column; gap: 12px; }
.panel h2, .panel h3 { margin: 0; font-size: 15px; }
.input-control { background: #0b0f17; color: var(--text); border: 1px solid var(--border); border-radius: 6px; padding: 8px 10px; font-size: 13px; }
.btn-primary, .btn-secondary { border-radius: 6px; padding: 8px 12px; font-size: 12px; font-weight: 600; cursor: pointer; }
.btn-primary { background: #0284c7; border: 1px solid #38bdf8; color: #fff; }
.btn-secondary { background: var(--surface-2); border: 1px solid var(--border); color: var(--text); }
.form-stack { display: grid; gap: 8px; }
.faculty-rows, .summary-list { display: grid; gap: 8px; }
.fac-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-2); }
.fac-meta strong { display: block; font-size: 13px; }
.fac-meta span { font-size: 11px; color: var(--muted); }
.status-group { display: flex; gap: 5px; }
.status-btn { border: 1px solid var(--border); background: #0b0f17; color: var(--muted); border-radius: 5px; padding: 5px 8px; font-size: 11px; cursor: pointer; }
.status-btn.active[data-status="present"] { background: rgba(16,185,129,0.2); border-color: #10b981; color: #6ee7b7; }
.status-btn.active[data-status="absent"] { background: rgba(244,63,94,0.2); border-color: #f43f5e; color: #fda4af; }
.status-btn.active[data-status="late"] { background: rgba(245,158,11,0.2); border-color: #f59e0b; color: #fcd34d; }
`;

  const appJs = `(() => {
  const STORAGE_KEY = 'vw_faculty_attendance_portal_v1';
  const defaultFaculty = [
    { id: 'FAC-101', name: 'Dr. Kavya Nair', department: 'Computer Science' },
    { id: 'FAC-102', name: 'Prof. Arjun Mehta', department: 'Electronics' },
    { id: 'FAC-103', name: 'Dr. Elena Rostova', department: 'Mathematics' },
  ];

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch { /* fallback cleanly */ }
    return { faculty: defaultFaculty, records: {} };
  }

  let state = loadState();
  function saveState() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* ignore */ }
  }

  const dateInput = document.getElementById('attendance-date');
  const searchInput = document.getElementById('faculty-search');
  const rowsEl = document.getElementById('faculty-rows');
  const summaryEl = document.getElementById('monthly-summary');
  const formEl = document.getElementById('add-faculty-form');
  const exportBtn = document.getElementById('export-csv-btn');

  const today = new Date().toISOString().slice(0, 10);
  if (dateInput) dateInput.value = today;

  function currentDay() {
    return (dateInput && dateInput.value) || today;
  }

  function render() {
    const day = currentDay();
    const dayMap = state.records[day] || {};
    const q = (searchInput?.value || '').trim().toLowerCase();
    const filtered = state.faculty.filter((f) =>
      !q || f.name.toLowerCase().includes(q) || f.department.toLowerCase().includes(q)
    );

    if (rowsEl) {
      rowsEl.replaceChildren();
      for (const f of filtered) {
        const current = dayMap[f.id] || 'unmarked';
        const row = document.createElement('div');
        row.className = 'fac-row';
        const meta = document.createElement('div');
        meta.className = 'fac-meta';
        const title = document.createElement('strong');
        title.textContent = \`\${f.name} (\${f.id})\`;
        const dept = document.createElement('span');
        dept.textContent = f.department;
        meta.append(title, dept);

        const controls = document.createElement('div');
        controls.className = 'status-group';
        for (const st of ['present', 'absent', 'late']) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.dataset.status = st;
          btn.className = \`status-btn \${current === st ? 'active' : ''}\`;
          btn.textContent = st.charAt(0).toUpperCase() + st.slice(1);
          btn.addEventListener('click', () => {
            if (!state.records[day]) state.records[day] = {};
            state.records[day][f.id] = st;
            saveState();
            render();
          });
          controls.appendChild(btn);
        }
        row.append(meta, controls);
        rowsEl.appendChild(row);
      }
    }

    const total = state.faculty.length;
    const presentCount = state.faculty.filter((f) => dayMap[f.id] === 'present' || dayMap[f.id] === 'late').length;
    const absentCount = state.faculty.filter((f) => dayMap[f.id] === 'absent').length;
    const rate = total > 0 ? Math.round((presentCount / total) * 100) : 0;

    const elTotal = document.getElementById('kpi-total');
    const elPresent = document.getElementById('kpi-present');
    const elAbsent = document.getElementById('kpi-absent');
    const elRate = document.getElementById('kpi-rate');
    if (elTotal) elTotal.textContent = String(total);
    if (elPresent) elPresent.textContent = String(presentCount);
    if (elAbsent) elAbsent.textContent = String(absentCount);
    if (elRate) elRate.textContent = \`\${rate}%\`;

    if (summaryEl) {
      summaryEl.replaceChildren();
      const monthKey = day.slice(0, 7);
      const monthDays = Object.keys(state.records).filter((d) => d.startsWith(monthKey));
      const p = document.createElement('p');
      p.style.margin = '0';
      p.style.fontSize = '12px';
      p.style.color = '#93a1be';
      p.textContent = \`Month \${monthKey}: \${monthDays.length} recorded day(s), \${presentCount}/\${total} present on \${day}.\`;
      summaryEl.appendChild(p);
    }
  }

  formEl?.addEventListener('submit', (e) => {
    e.preventDefault();
    const nameInput = document.getElementById('faculty-name');
    const deptInput = document.getElementById('faculty-dept');
    const name = (nameInput?.value || '').trim();
    const dept = (deptInput?.value || '').trim();
    if (!name || !dept) return;
    const id = \`FAC-\${100 + state.faculty.length + 1}\`;
    state.faculty.push({ id, name, department: dept });
    if (nameInput) nameInput.value = '';
    if (deptInput) deptInput.value = '';
    saveState();
    render();
  });

  dateInput?.addEventListener('change', render);
  searchInput?.addEventListener('input', render);
  exportBtn?.addEventListener('click', () => {
    const day = currentDay();
    const dayMap = state.records[day] || {};
    const lines = ['Faculty ID,Name,Department,Date,Status'];
    for (const f of state.faculty) {
      lines.push(\`\${f.id},"\${f.name}","\${f.department}",\${day},\${dayMap[f.id] || 'unmarked'}\`);
    }
    const blob = new Blob([lines.join('\\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = \`faculty-attendance-\${day}.csv\`;
    a.click();
    URL.revokeObjectURL(url);
  });

  render();
})();
`;

  return {
    'index.html': indexHtml,
    'styles.css': stylesCss,
    'app.js': appJs,
  };
}

function buildFullStackFacultyAttendanceBundle(spec) {
  const title = escapeHtml(spec.appTitle || 'Faculty Attendance Management System');
  const isDark = spec.theme !== 'light';

  const packageJson = JSON.stringify(
    {
      name: 'faculty-attendance-system',
      version: '1.0.0',
      private: true,
      type: 'module',
      scripts: {
        start: 'node backend/server.mjs',
        test: 'node --test tests/*.test.mjs',
        lint: 'node --check backend/db.mjs && node --check backend/server.mjs && node --check frontend/app.js',
      },
    },
    null,
    2
  );

  const schemaSql = `-- Faculty Attendance Management System Schema (SQLite)
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS departments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  name TEXT UNIQUE NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS faculty (
  faculty_id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  department TEXT NOT NULL DEFAULT 'General',
  designation TEXT NOT NULL DEFAULT 'Faculty',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS attendance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  faculty_id TEXT NOT NULL,
  day TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('present', 'absent', 'late', 'excused')),
  notes TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  UNIQUE(faculty_id, day),
  FOREIGN KEY(faculty_id) REFERENCES faculty(faculty_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_attendance_day ON attendance(day);
CREATE INDEX IF NOT EXISTS idx_attendance_faculty ON attendance(faculty_id);
`;

  const backendDbMjs = `import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const VALID_STATUSES = new Set(['present', 'absent', 'late', 'excused']);

export function createAttendanceDb(dbFilePath) {
  const resolved = dbFilePath === ':memory:' ? ':memory:' : path.resolve(dbFilePath);
  if (resolved !== ':memory:') {
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
  }
  const db = new DatabaseSync(resolved);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(\`
    CREATE TABLE IF NOT EXISTS departments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      name TEXT UNIQUE NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS faculty (
      faculty_id TEXT PRIMARY KEY,
      full_name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      department TEXT NOT NULL DEFAULT 'General',
      designation TEXT NOT NULL DEFAULT 'Faculty',
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      faculty_id TEXT NOT NULL,
      day TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('present', 'absent', 'late', 'excused')),
      notes TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      UNIQUE(faculty_id, day),
      FOREIGN KEY(faculty_id) REFERENCES faculty(faculty_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_attendance_day ON attendance(day);
    CREATE INDEX IF NOT EXISTS idx_attendance_faculty ON attendance(faculty_id);
  \`);

  // Seed canonical department lookup list only if empty
  const deptCount = db.prepare('SELECT COUNT(*) AS cnt FROM departments').get().cnt;
  if (deptCount === 0) {
    const insDept = db.prepare('INSERT OR IGNORE INTO departments (code, name, created_at) VALUES (?, ?, ?)');
    const now = new Date().toISOString();
    for (const [code, name] of [
      ['CSE', 'Computer Science'],
      ['ECE', 'Electronics & Communication'],
      ['ME', 'Mechanical Engineering'],
      ['MATH', 'Mathematics'],
    ]) {
      insDept.run(code, name, now);
    }
  }

  return {
    close() {
      db.close();
    },

    listDepartments() {
      return db.prepare('SELECT id, code, name, created_at FROM departments ORDER BY name ASC').all();
    },

    createDepartment({ code, name }) {
      const cleanCode = String(code || '').trim().toUpperCase();
      const cleanName = String(name || '').trim();
      if (!cleanCode || !cleanName) {
        const err = new Error('Department code and name are required');
        err.statusCode = 400;
        throw err;
      }
      const now = new Date().toISOString();
      try {
        db.prepare('INSERT INTO departments (code, name, created_at) VALUES (?, ?, ?)').run(cleanCode, cleanName, now);
      } catch (e) {
        const err = new Error(e.message.includes('UNIQUE') ? 'Department already exists' : e.message);
        err.statusCode = 409;
        throw err;
      }
      return db.prepare('SELECT id, code, name, created_at FROM departments WHERE code = ?').get(cleanCode);
    },

    listFaculty({ search = '', department = 'all' } = {}) {
      let sql = 'SELECT faculty_id, full_name, email, department, designation, status, created_at FROM faculty WHERE 1=1';
      const params = [];
      if (department && department !== 'all') {
        sql += ' AND LOWER(department) = LOWER(?)';
        params.push(String(department).trim());
      }
      if (search && String(search).trim()) {
        const term = \`%\${String(search).trim().toLowerCase()}%\`;
        sql += ' AND (LOWER(faculty_id) LIKE ? OR LOWER(full_name) LIKE ? OR LOWER(email) LIKE ? OR LOWER(department) LIKE ?)';
        params.push(term, term, term, term);
      }
      sql += ' ORDER BY created_at DESC, faculty_id ASC';
      return db.prepare(sql).all(...params);
    },

    createFaculty({ faculty_id, full_name, email, department = 'Computer Science', designation = 'Assistant Professor' }) {
      const cleanId = String(faculty_id || '').trim();
      const cleanName = String(full_name || '').trim();
      const cleanEmail = String(email || '').trim().toLowerCase();
      const cleanDept = String(department || 'General').trim() || 'General';
      const cleanRole = String(designation || 'Faculty').trim() || 'Faculty';
      if (!cleanId) {
        const err = new Error('faculty_id must not be blank');
        err.statusCode = 400;
        throw err;
      }
      if (!cleanName) {
        const err = new Error('full_name must not be blank');
        err.statusCode = 400;
        throw err;
      }
      if (!cleanEmail || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(cleanEmail)) {
        const err = new Error('Valid email address is required');
        err.statusCode = 400;
        throw err;
      }
      const now = new Date().toISOString();
      try {
        db.prepare(
          'INSERT INTO faculty (faculty_id, full_name, email, department, designation, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).run(cleanId, cleanName, cleanEmail, cleanDept, cleanRole, 'active', now);
      } catch (e) {
        const err = new Error(e.message.includes('UNIQUE') ? 'Faculty ID or email already exists' : e.message);
        err.statusCode = 409;
        throw err;
      }
      return db.prepare('SELECT * FROM faculty WHERE faculty_id = ?').get(cleanId);
    },

    deleteFaculty(facultyId) {
      const cleanId = String(facultyId || '').trim();
      const info = db.prepare('DELETE FROM faculty WHERE faculty_id = ?').run(cleanId);
      if (info.changes === 0) {
        const err = new Error('Faculty member not found');
        err.statusCode = 404;
        throw err;
      }
      return { deleted: true, faculty_id: cleanId };
    },

    markAttendance({ faculty_id, day, status, notes = '' }) {
      const cleanId = String(faculty_id || '').trim();
      const cleanDay = String(day || '').trim() || new Date().toISOString().slice(0, 10);
      const normStatus = String(status || '').trim().toLowerCase();
      if (!cleanId) {
        const err = new Error('faculty_id is required');
        err.statusCode = 400;
        throw err;
      }
      if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(cleanDay)) {
        const err = new Error('day must be YYYY-MM-DD');
        err.statusCode = 400;
        throw err;
      }
      if (!VALID_STATUSES.has(normStatus)) {
        const err = new Error('status must be present, absent, late, or excused');
        err.statusCode = 400;
        throw err;
      }
      const fac = db.prepare('SELECT faculty_id FROM faculty WHERE faculty_id = ?').get(cleanId);
      if (!fac) {
        const err = new Error(\`Faculty member \${cleanId} not found\`);
        err.statusCode = 404;
        throw err;
      }
      const now = new Date().toISOString();
      db.prepare(\`
        INSERT INTO attendance (faculty_id, day, status, notes, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(faculty_id, day) DO UPDATE SET
          status = excluded.status,
          notes = excluded.notes,
          updated_at = excluded.updated_at
      \`).run(cleanId, cleanDay, normStatus, String(notes || '').trim(), now);
      return db.prepare(\`
        SELECT a.id, a.faculty_id, f.full_name, f.department, a.day, a.status, a.notes, a.updated_at
        FROM attendance a JOIN faculty f ON a.faculty_id = f.faculty_id
        WHERE a.faculty_id = ? AND a.day = ?
      \`).get(cleanId, cleanDay);
    },

    listAttendance({ day = '', month = '', search = '', department = 'all', status = 'all' } = {}) {
      let sql = \`
        SELECT a.id, a.faculty_id, f.full_name, f.department, a.day, a.status, a.notes, a.updated_at
        FROM attendance a
        JOIN faculty f ON a.faculty_id = f.faculty_id
        WHERE 1=1
      \`;
      const params = [];
      if (day) {
        sql += ' AND a.day = ?';
        params.push(String(day).trim());
      }
      if (month) {
        sql += ' AND a.day LIKE ?';
        params.push(\`\${String(month).trim()}%\`);
      }
      if (department && department !== 'all') {
        sql += ' AND LOWER(f.department) = LOWER(?)';
        params.push(String(department).trim());
      }
      if (status && status !== 'all') {
        sql += ' AND a.status = ?';
        params.push(String(status).trim().toLowerCase());
      }
      if (search && String(search).trim()) {
        const term = \`%\${String(search).trim().toLowerCase()}%\`;
        sql += ' AND (LOWER(f.full_name) LIKE ? OR LOWER(f.faculty_id) LIKE ? OR LOWER(f.department) LIKE ?)';
        params.push(term, term, term);
      }
      sql += ' ORDER BY a.day DESC, f.full_name ASC';
      return db.prepare(sql).all(...params);
    },

    getDashboard(targetDay = '') {
      const day = targetDay || new Date().toISOString().slice(0, 10);
      const totalFaculty = db.prepare('SELECT COUNT(*) AS cnt FROM faculty').get().cnt;
      const deptCount = db.prepare('SELECT COUNT(*) AS cnt FROM departments').get().cnt;
      const dayRows = db.prepare('SELECT status, COUNT(*) AS cnt FROM attendance WHERE day = ? GROUP BY status').all(day);
      const counts = { present: 0, absent: 0, late: 0, excused: 0 };
      for (const r of dayRows) counts[r.status] = r.cnt;
      const attended = counts.present + counts.late;
      const rate = totalFaculty > 0 ? Number(((attended / totalFaculty) * 100).toFixed(1)) : 0;
      const recent = this.listAttendance({}).slice(0, 8);
      return {
        day,
        total_faculty: totalFaculty,
        total_departments: deptCount,
        present_today: counts.present,
        late_today: counts.late,
        absent_today: counts.absent,
        excused_today: counts.excused,
        attendance_rate: rate,
        recent_records: recent,
      };
    },

    getDailyReport(day = '') {
      const targetDay = day || new Date().toISOString().slice(0, 10);
      return db.prepare(\`
        SELECT f.faculty_id, f.full_name, f.department, f.designation,
               COALESCE(a.status, 'unmarked') AS status, COALESCE(a.notes, '') AS notes, ? AS day
        FROM faculty f
        LEFT JOIN attendance a ON f.faculty_id = a.faculty_id AND a.day = ?
        ORDER BY f.department ASC, f.full_name ASC
      \`).all(targetDay, targetDay);
    },

    getMonthlyReport(month = '') {
      const targetMonth = month || new Date().toISOString().slice(0, 7);
      const facultyList = this.listFaculty({});
      const stmt = db.prepare(\`
        SELECT status, COUNT(*) AS cnt
        FROM attendance
        WHERE faculty_id = ? AND day LIKE ?
        GROUP BY status
      \`);
      return facultyList.map((f) => {
        const rows = stmt.all(f.faculty_id, \`\${targetMonth}%\`);
        const map = { present: 0, absent: 0, late: 0, excused: 0 };
        for (const r of rows) map[r.status] = r.cnt;
        const total = map.present + map.absent + map.late + map.excused;
        const attended = map.present + map.late;
        const rate = total > 0 ? Number(((attended / total) * 100).toFixed(1)) : 0;
        return {
          faculty_id: f.faculty_id,
          full_name: f.full_name,
          department: f.department,
          month: targetMonth,
          ...map,
          total_marked: total,
          attendance_rate: rate,
        };
      });
    },
  };
}
`;

  const backendServerMjs = `import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAttendanceDb } from './db.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const FRONTEND_DIR = path.join(ROOT_DIR, 'frontend');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.csv': 'text/csv; charset=utf-8',
};

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 1024 * 1024) {
        reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('Invalid JSON body'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

export function createAppServer({ dbPath = path.join(ROOT_DIR, 'data', 'attendance.db') } = {}) {
  const store = createAttendanceDb(dbPath);

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = url.pathname;
      const method = (req.method || 'GET').toUpperCase();

      if (pathname === '/api/health' && method === 'GET') {
        const dash = store.getDashboard();
        return sendJson(res, 200, { status: 'ok', database: 'sqlite', faculty_count: dash.total_faculty });
      }
      if (pathname === '/api/dashboard' && method === 'GET') {
        return sendJson(res, 200, store.getDashboard(url.searchParams.get('day') || ''));
      }
      if (pathname === '/api/departments' && method === 'GET') {
        return sendJson(res, 200, { departments: store.listDepartments() });
      }
      if (pathname === '/api/departments' && method === 'POST') {
        const body = await readJsonBody(req);
        return sendJson(res, 201, store.createDepartment(body));
      }
      if (pathname === '/api/faculty' && method === 'GET') {
        const list = store.listFaculty({
          search: url.searchParams.get('search') || '',
          department: url.searchParams.get('department') || 'all',
        });
        return sendJson(res, 200, { faculty: list });
      }
      if (pathname === '/api/faculty' && method === 'POST') {
        const body = await readJsonBody(req);
        return sendJson(res, 201, store.createFaculty(body));
      }
      if (pathname.startsWith('/api/faculty/') && method === 'DELETE') {
        const id = decodeURIComponent(pathname.slice('/api/faculty/'.length));
        return sendJson(res, 200, store.deleteFaculty(id));
      }
      if (pathname === '/api/attendance' && method === 'GET') {
        const records = store.listAttendance({
          day: url.searchParams.get('day') || '',
          month: url.searchParams.get('month') || '',
          search: url.searchParams.get('search') || '',
          department: url.searchParams.get('department') || 'all',
          status: url.searchParams.get('status') || 'all',
        });
        return sendJson(res, 200, { records });
      }
      if (pathname === '/api/attendance' && method === 'POST') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, store.markAttendance(body));
      }
      if (pathname === '/api/reports/daily' && method === 'GET') {
        const day = url.searchParams.get('day') || new Date().toISOString().slice(0, 10);
        return sendJson(res, 200, { day, rows: store.getDailyReport(day) });
      }
      if (pathname === '/api/reports/monthly' && method === 'GET') {
        const month = url.searchParams.get('month') || new Date().toISOString().slice(0, 7);
        return sendJson(res, 200, { month, rows: store.getMonthlyReport(month) });
      }
      if (pathname === '/api/reports/export.csv' && method === 'GET') {
        const day = url.searchParams.get('day') || new Date().toISOString().slice(0, 10);
        const rows = store.getDailyReport(day);
        const lines = ['faculty_id,full_name,department,day,status,notes'];
        for (const r of rows) {
          lines.push([r.faculty_id, r.full_name, r.department, r.day, r.status, r.notes].map((v) => \`"\${String(v ?? '').replace(/"/g, '""')}"\`).join(','));
        }
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': \`attachment; filename="attendance-\${day}.csv"\`,
        });
        return res.end(lines.join('\\n'));
      }
      if (pathname.startsWith('/api/')) {
        return sendJson(res, 404, { error: 'API route not found' });
      }

      const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\\/+/, '');
      const safePath = path.resolve(FRONTEND_DIR, rel);
      if (!safePath.startsWith(FRONTEND_DIR)) {
        return sendJson(res, 403, { error: 'Forbidden' });
      }
      const target = fs.existsSync(safePath) && fs.statSync(safePath).isFile()
        ? safePath
        : path.join(FRONTEND_DIR, 'index.html');
      const ext = path.extname(target).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(target).pipe(res);
    } catch (err) {
      const code = err?.statusCode || 500;
      sendJson(res, code, { error: err?.message || 'Internal Server Error' });
    }
  });

  return {
    server,
    store,
    close() {
      return new Promise((resolve) => {
        server.close(() => {
          store.close();
          resolve();
        });
      });
    },
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT || 3100);
  const host = process.env.HOST || '127.0.0.1';
  const { server } = createAppServer({ dbPath: process.env.DB_PATH || path.join(ROOT_DIR, 'data', 'attendance.db') });
  server.listen(port, host, () => {
    console.log(\`Faculty Attendance Server listening on http://\${host}:\${port}\`);
  });
}
`;

  const frontendHtml = `<!DOCTYPE html>
<html lang="en" data-theme="${isDark ? 'dark' : 'light'}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <div class="app-shell">
    <header class="topbar">
      <div>
        <h1>${title}</h1>
        <p class="subtitle">Full-stack academic roll call, faculty registry, attendance history &amp; reports</p>
      </div>
      <nav class="nav-tabs" role="tablist">
        <button type="button" class="tab-btn active" data-tab="dashboard">Dashboard</button>
        <button type="button" class="tab-btn" data-tab="daily">Daily Attendance</button>
        <button type="button" class="tab-btn" data-tab="faculty">Faculty Registry</button>
        <button type="button" class="tab-btn" data-tab="history">History</button>
        <button type="button" class="tab-btn" data-tab="reports">Reports</button>
      </nav>
    </header>

    <div id="alert-banner" class="alert hidden" role="alert"></div>

    <main class="content">
      <!-- Dashboard -->
      <section id="tab-dashboard" class="tab-panel active">
        <div class="kpi-grid">
          <article class="kpi-card"><span>Registered Faculty</span><strong id="kpi-total">0</strong></article>
          <article class="kpi-card"><span>Present Today</span><strong id="kpi-present" class="ok">0</strong></article>
          <article class="kpi-card"><span>Late / Absent</span><strong id="kpi-absent" class="warn">0</strong></article>
          <article class="kpi-card"><span>Daily Attendance Rate</span><strong id="kpi-rate">0%</strong></article>
        </div>
        <div class="card">
          <div class="card-head">
            <h2>Recent Attendance Activity</h2>
            <span id="dash-day-label" class="muted"></span>
          </div>
          <div id="recent-list" class="table-wrap"></div>
        </div>
      </section>

      <!-- Daily Attendance -->
      <section id="tab-daily" class="tab-panel">
        <div class="card">
          <div class="card-head">
            <h2>Mark Daily Attendance</h2>
            <div class="toolbar">
              <input type="date" id="daily-date" class="input" />
              <select id="daily-dept" class="input"><option value="all">All Departments</option></select>
              <input type="text" id="daily-search" class="input" placeholder="Filter faculty..." />
            </div>
          </div>
          <div id="daily-roster" class="roster-list"></div>
        </div>
      </section>

      <!-- Faculty Registry -->
      <section id="tab-faculty" class="tab-panel">
        <div class="split-grid">
          <div class="card">
            <h2>Register Faculty Member</h2>
            <form id="faculty-form" class="form-grid">
              <label>Faculty ID <input id="fac-id" class="input" placeholder="FAC-101" required /></label>
              <label>Full Name <input id="fac-name" class="input" placeholder="Dr. Maya Krishnan" required /></label>
              <label>Email <input id="fac-email" type="email" class="input" placeholder="maya@university.edu" required /></label>
              <label>Department <select id="fac-dept" class="input"></select></label>
              <label>Designation <input id="fac-role" class="input" placeholder="Associate Professor" value="Assistant Professor" /></label>
              <button type="submit" class="btn primary">Register Faculty</button>
            </form>
          </div>
          <div class="card">
            <div class="card-head">
              <h2>Faculty Directory</h2>
              <div class="toolbar">
                <select id="fac-filter-dept" class="input"><option value="all">All Departments</option></select>
                <input id="fac-search" class="input" placeholder="Search name, ID or email..." />
              </div>
            </div>
            <div id="faculty-table" class="table-wrap"></div>
          </div>
        </div>
      </section>

      <!-- History -->
      <section id="tab-history" class="tab-panel">
        <div class="card">
          <div class="card-head">
            <h2>Attendance History</h2>
            <div class="toolbar">
              <input id="hist-month" type="month" class="input" />
              <select id="hist-status" class="input">
                <option value="all">All Statuses</option>
                <option value="present">Present</option>
                <option value="absent">Absent</option>
                <option value="late">Late</option>
                <option value="excused">Excused</option>
              </select>
              <input id="hist-search" class="input" placeholder="Search faculty..." />
            </div>
          </div>
          <div id="history-table" class="table-wrap"></div>
        </div>
      </section>

      <!-- Reports -->
      <section id="tab-reports" class="tab-panel">
        <div class="card">
          <div class="card-head">
            <h2>Monthly Attendance Summary &amp; CSV Export</h2>
            <div class="toolbar">
              <input id="rep-month" type="month" class="input" />
              <button type="button" id="rep-download-csv" class="btn secondary">Export Daily CSV</button>
            </div>
          </div>
          <div id="reports-table" class="table-wrap"></div>
        </div>
      </section>
    </main>
  </div>
  <script src="app.js"></script>
</body>
</html>
`;

  const frontendCss = `:root {
  --bg: #0b0f17;
  --surface: #121826;
  --surface-2: #182135;
  --border: #27344e;
  --text: #f3f6fc;
  --muted: #93a1be;
  --accent: #38bdf8;
}
html[data-theme="light"] {
  --bg: #f1f5f9;
  --surface: #ffffff;
  --surface-2: #f8fafc;
  --border: #cbd5e1;
  --text: #0f172a;
  --muted: #475569;
  --accent: #0284c7;
}
* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); padding: 20px; }
.app-shell { max-width: 1180px; margin: 0 auto; display: grid; gap: 16px; }
.topbar { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 16px 20px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
.topbar h1 { margin: 0; font-size: 20px; }
.subtitle { margin: 4px 0 0; font-size: 12px; color: var(--muted); }
.nav-tabs { display: flex; flex-wrap: wrap; gap: 6px; }
.tab-btn { border: 1px solid var(--border); background: var(--surface-2); color: var(--muted); padding: 7px 12px; border-radius: 6px; font-size: 12px; font-weight: 600; cursor: pointer; }
.tab-btn.active { background: var(--accent); color: #09111f; border-color: var(--accent); }
.tab-panel { display: none; gap: 16px; }
.tab-panel.active { display: grid; }
.kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; }
.kpi-card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 14px; }
.kpi-card span { font-size: 12px; color: var(--muted); display: block; }
.kpi-card strong { font-size: 24px; margin-top: 4px; display: block; }
.kpi-card strong.ok { color: #34d399; }
.kpi-card strong.warn { color: #fbbf24; }
.card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 18px; display: grid; gap: 12px; }
.card-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; }
.card-head h2 { margin: 0; font-size: 16px; }
.muted { font-size: 12px; color: var(--muted); }
.split-grid { display: grid; grid-template-columns: 340px 1fr; gap: 16px; }
@media (max-width: 860px) { .split-grid { grid-template-columns: 1fr; } }
.form-grid { display: grid; gap: 10px; }
.form-grid label { display: grid; gap: 4px; font-size: 12px; color: var(--muted); }
.toolbar { display: flex; flex-wrap: wrap; gap: 8px; }
.input { background: var(--bg); color: var(--text); border: 1px solid var(--border); border-radius: 6px; padding: 7px 10px; font-size: 13px; }
.btn { border-radius: 6px; padding: 8px 14px; font-size: 12px; font-weight: 600; cursor: pointer; border: 1px solid var(--border); }
.btn.primary { background: #0284c7; border-color: #38bdf8; color: #fff; }
.btn.secondary { background: var(--surface-2); color: var(--text); }
.btn.danger { background: rgba(244,63,94,0.15); border-color: rgba(244,63,94,0.4); color: #fda4af; padding: 4px 8px; font-size: 11px; }
.roster-list { display: grid; gap: 8px; }
.roster-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 12px; background: var(--surface-2); border: 1px solid var(--border); border-radius: 8px; }
.status-group { display: flex; gap: 6px; flex-wrap: wrap; }
.st-btn { border: 1px solid var(--border); background: var(--bg); color: var(--muted); padding: 5px 9px; border-radius: 5px; font-size: 11px; font-weight: 600; cursor: pointer; }
.st-btn.active.present { background: rgba(16,185,129,0.2); border-color: #10b981; color: #6ee7b7; }
.st-btn.active.absent { background: rgba(244,63,94,0.2); border-color: #f43f5e; color: #fda4af; }
.st-btn.active.late { background: rgba(245,158,11,0.2); border-color: #f59e0b; color: #fcd34d; }
.st-btn.active.excused { background: rgba(56,189,248,0.2); border-color: #38bdf8; color: #7dd3fc; }
.table-wrap { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
th, td { text-align: left; padding: 9px 10px; border-bottom: 1px solid var(--border); }
th { font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
.alert { padding: 10px 14px; border-radius: 8px; font-size: 13px; border: 1px solid rgba(56,189,248,0.4); background: rgba(56,189,248,0.12); color: var(--text); }
.alert.error { border-color: rgba(244,63,94,0.4); background: rgba(244,63,94,0.14); color: #fecdd3; }
.alert.hidden { display: none; }
`;

  const frontendJs = `(() => {
  const today = new Date().toISOString().slice(0, 10);
  const currentMonth = today.slice(0, 7);

  const alertBanner = document.getElementById('alert-banner');
  function showBanner(msg, isError = false) {
    if (!alertBanner) return;
    alertBanner.textContent = msg;
    alertBanner.classList.remove('hidden', 'error');
    if (isError) alertBanner.classList.add('error');
    window.setTimeout(() => alertBanner.classList.add('hidden'), 3500);
  }

  async function api(path, opts = {}) {
    const res = await fetch(path, {
      ...opts,
      headers: {
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
        ...(opts.headers || {}),
      },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || \`Request failed (\${res.status})\`);
    return data;
  }

  const dailyDate = document.getElementById('daily-date');
  const histMonth = document.getElementById('hist-month');
  const repMonth = document.getElementById('rep-month');
  if (dailyDate) dailyDate.value = today;
  if (histMonth) histMonth.value = currentMonth;
  if (repMonth) repMonth.value = currentMonth;

  const tabs = document.querySelectorAll('.tab-btn');
  const panels = document.querySelectorAll('.tab-panel');
  tabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      tabs.forEach((b) => b.classList.toggle('active', b === btn));
      panels.forEach((p) => p.classList.toggle('active', p.id === \`tab-\${btn.dataset.tab}\`));
      void refreshAll();
    });
  });

  function renderTable(container, headers, rowsHtml) {
    if (!container) return;
    if (rowsHtml.length === 0) {
      container.innerHTML = '<p class="muted">No records found.</p>';
      return;
    }
    container.innerHTML = \`<table><thead><tr>\${headers.map((h) => \`<th>\${h}</th>\`).join('')}</tr></thead><tbody>\${rowsHtml.join('')}</tbody></table>\`;
  }

  async function loadDepartments() {
    const { departments } = await api('api/departments');
    const facDept = document.getElementById('fac-dept');
    const dailyDept = document.getElementById('daily-dept');
    const facFilter = document.getElementById('fac-filter-dept');
    if (facDept) {
      facDept.innerHTML = departments.map((d) => \`<option value="\${d.name}">\${d.name} (\${d.code})</option>\`).join('');
    }
    for (const sel of [dailyDept, facFilter]) {
      if (!sel) continue;
      const prev = sel.value || 'all';
      sel.innerHTML = '<option value="all">All Departments</option>' + departments.map((d) => \`<option value="\${d.name}">\${d.name}</option>\`).join('');
      sel.value = prev;
    }
  }

  async function refreshDashboard() {
    const d = await api(\`api/dashboard?day=\${encodeURIComponent(dailyDate?.value || today)}\`);
    document.getElementById('kpi-total').textContent = String(d.total_faculty);
    document.getElementById('kpi-present').textContent = String(d.present_today + d.late_today);
    document.getElementById('kpi-absent').textContent = String(d.absent_today + d.late_today);
    document.getElementById('kpi-rate').textContent = \`\${d.attendance_rate}%\`;
    document.getElementById('dash-day-label').textContent = d.day;
    renderTable(
      document.getElementById('recent-list'),
      ['Faculty', 'Department', 'Day', 'Status'],
      (d.recent_records || []).map((r) => \`<tr><td>\${r.full_name} (\${r.faculty_id})</td><td>\${r.department}</td><td>\${r.day}</td><td>\${r.status}</td></tr>\`)
    );
  }

  async function refreshDaily() {
    const day = dailyDate?.value || today;
    const dept = document.getElementById('daily-dept')?.value || 'all';
    const search = document.getElementById('daily-search')?.value || '';
    const [{ faculty }, { records }] = await Promise.all([
      api(\`api/faculty?department=\${encodeURIComponent(dept)}&search=\${encodeURIComponent(search)}\`),
      api(\`api/attendance?day=\${encodeURIComponent(day)}\`),
    ]);
    const statusById = new Map(records.map((r) => [r.faculty_id, r.status]));
    const container = document.getElementById('daily-roster');
    if (!container) return;
    container.replaceChildren();
    if (faculty.length === 0) {
      container.innerHTML = '<p class="muted">No registered faculty match this filter. Add faculty in Faculty Registry.</p>';
      return;
    }
    for (const f of faculty) {
      const cur = statusById.get(f.faculty_id) || '';
      const row = document.createElement('div');
      row.className = 'roster-row';
      row.innerHTML = \`<div><strong>\${f.full_name}</strong> <span class="muted">(\${f.faculty_id} · \${f.department})</span></div>\`;
      const group = document.createElement('div');
      group.className = 'status-group';
      for (const st of ['present', 'absent', 'late', 'excused']) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = \`st-btn \${st} \${cur === st ? 'active' : ''}\`;
        btn.textContent = st.charAt(0).toUpperCase() + st.slice(1);
        btn.addEventListener('click', async () => {
          try {
            await api('api/attendance', {
              method: 'POST',
              body: JSON.stringify({ faculty_id: f.faculty_id, day, status: st }),
            });
            showBanner(\`Marked \${f.full_name} as \${st} for \${day}\`);
            await refreshAll();
          } catch (err) {
            showBanner(err.message, true);
          }
        });
        group.appendChild(btn);
      }
      row.appendChild(group);
      container.appendChild(row);
    }
  }

  async function refreshFaculty() {
    const dept = document.getElementById('fac-filter-dept')?.value || 'all';
    const search = document.getElementById('fac-search')?.value || '';
    const { faculty } = await api(\`api/faculty?department=\${encodeURIComponent(dept)}&search=\${encodeURIComponent(search)}\`);
    const wrap = document.getElementById('faculty-table');
    renderTable(
      wrap,
      ['ID', 'Name', 'Email', 'Department', 'Designation', 'Actions'],
      faculty.map(
        (f) => \`<tr><td>\${f.faculty_id}</td><td>\${f.full_name}</td><td>\${f.email}</td><td>\${f.department}</td><td>\${f.designation}</td><td><button type="button" class="btn danger" data-del-id="\${f.faculty_id}">Remove</button></td></tr>\`
      )
    );
    wrap?.querySelectorAll('[data-del-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await api(\`api/faculty/\${encodeURIComponent(btn.dataset.delId)}\`, { method: 'DELETE' });
          showBanner(\`Removed faculty \${btn.dataset.delId}\`);
          await refreshAll();
        } catch (err) {
          showBanner(err.message, true);
        }
      });
    });
  }

  async function refreshHistory() {
    const month = histMonth?.value || currentMonth;
    const status = document.getElementById('hist-status')?.value || 'all';
    const search = document.getElementById('hist-search')?.value || '';
    const { records } = await api(\`api/attendance?month=\${encodeURIComponent(month)}&status=\${encodeURIComponent(status)}&search=\${encodeURIComponent(search)}\`);
    renderTable(
      document.getElementById('history-table'),
      ['Day', 'Faculty ID', 'Name', 'Department', 'Status'],
      records.map((r) => \`<tr><td>\${r.day}</td><td>\${r.faculty_id}</td><td>\${r.full_name}</td><td>\${r.department}</td><td>\${r.status}</td></tr>\`)
    );
  }

  async function refreshReports() {
    const month = repMonth?.value || currentMonth;
    const { rows } = await api(\`api/reports/monthly?month=\${encodeURIComponent(month)}\`);
    renderTable(
      document.getElementById('reports-table'),
      ['Faculty ID', 'Name', 'Department', 'Present', 'Late', 'Absent', 'Excused', 'Rate %'],
      rows.map(
        (r) => \`<tr><td>\${r.faculty_id}</td><td>\${r.full_name}</td><td>\${r.department}</td><td>\${r.present}</td><td>\${r.late}</td><td>\${r.absent}</td><td>\${r.excused}</td><td>\${r.attendance_rate}%</td></tr>\`
      )
    );
  }

  async function refreshAll() {
    try {
      await Promise.all([refreshDashboard(), refreshDaily(), refreshFaculty(), refreshHistory(), refreshReports()]);
    } catch (err) {
      showBanner(err.message, true);
    }
  }

  document.getElementById('faculty-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('api/faculty', {
        method: 'POST',
        body: JSON.stringify({
          faculty_id: document.getElementById('fac-id')?.value,
          full_name: document.getElementById('fac-name')?.value,
          email: document.getElementById('fac-email')?.value,
          department: document.getElementById('fac-dept')?.value,
          designation: document.getElementById('fac-role')?.value,
        }),
      });
      document.getElementById('faculty-form')?.reset();
      showBanner('Faculty member registered cleanly.');
      await refreshAll();
    } catch (err) {
      showBanner(err.message, true);
    }
  });

  for (const id of ['daily-date', 'daily-dept', 'daily-search', 'fac-filter-dept', 'fac-search', 'hist-month', 'hist-status', 'hist-search', 'rep-month']) {
    document.getElementById(id)?.addEventListener(id.includes('search') ? 'input' : 'change', () => void refreshAll());
  }

  document.getElementById('rep-download-csv')?.addEventListener('click', () => {
    const day = dailyDate?.value || today;
    window.location.href = \`api/reports/export.csv?day=\${encodeURIComponent(day)}\`;
  });

  void loadDepartments().then(refreshAll);
})();
`;

  const testMjs = `import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../backend/server.mjs';

let instance;
let baseUrl = '';
let tmpDir = '';

describe('Faculty Attendance Full-Stack API & SQLite Integration', () => {
  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fac-att-'));
    instance = createAppServer({ dbPath: path.join(tmpDir, 'test.db') });
    await new Promise((resolve) => {
      instance.server.listen(0, '127.0.0.1', () => {
        const addr = instance.server.address();
        baseUrl = \`http://127.0.0.1:\${addr.port}\`;
        resolve();
      });
    });
  });

  after(async () => {
    await instance.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('registers faculty, rejects blank input, marks attendance, and computes monthly reports', async () => {
    const health = await fetch(\`\${baseUrl}/api/health\`).then((r) => r.json());
    assert.equal(health.status, 'ok');

    const bad = await fetch(\`\${baseUrl}/api/faculty\`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ faculty_id: '   ', full_name: '', email: 'bad' }),
    });
    assert.equal(bad.status, 400);

    const created = await fetch(\`\${baseUrl}/api/faculty\`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        faculty_id: 'FAC-201',
        full_name: 'Dr. Priya Raman',
        email: 'priya@college.edu',
        department: 'Computer Science',
      }),
    });
    assert.equal(created.status, 201);

    const mark = await fetch(\`\${baseUrl}/api/attendance\`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ faculty_id: 'FAC-201', day: '2026-12-10', status: 'present' }),
    });
    assert.equal(mark.status, 200);

    const filtered = await fetch(\`\${baseUrl}/api/faculty?search=priya\`).then((r) => r.json());
    assert.equal(filtered.faculty.length, 1);

    const rep = await fetch(\`\${baseUrl}/api/reports/monthly?month=2026-12\`).then((r) => r.json());
    assert.equal(rep.rows[0].present, 1);
    assert.equal(rep.rows[0].attendance_rate, 100);
  });
});
`;

  return {
    'package.json': packageJson,
    'database/schema.sql': schemaSql,
    'backend/db.mjs': backendDbMjs,
    'backend/server.mjs': backendServerMjs,
    'frontend/index.html': frontendHtml,
    'frontend/styles.css': frontendCss,
    'frontend/app.js': frontendJs,
    'tests/app.test.mjs': testMjs,
  };
}

function buildGenericFullStackDomainBundle(spec) {
  const dom = spec.customDomain;
  const title = escapeHtml(dom.title);
  const isDark = spec.theme !== 'light';
  const defaultStatus = dom.statuses[0];
  const statusesJson = JSON.stringify(dom.statuses);
  const categoriesJson = JSON.stringify(dom.categories);

  const packageJson = JSON.stringify(
    {
      name: deriveCleanSlug(dom.title).replace(/_/g, '-'),
      version: '1.0.0',
      private: true,
      type: 'module',
      scripts: {
        start: 'node backend/server.mjs',
        test: 'node --test tests/*.test.mjs',
        lint: 'node --check backend/db.mjs && node --check backend/server.mjs && node --check frontend/app.js',
      },
    },
    null,
    2
  );

  const schemaSql = `-- ${dom.title} Schema (SQLite)
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS ${dom.tableName} (
  record_code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  status TEXT NOT NULL,
  metric_value REAL NOT NULL DEFAULT 0,
  extra_info TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_${dom.tableName}_status ON ${dom.tableName}(status);
CREATE INDEX IF NOT EXISTS idx_${dom.tableName}_category ON ${dom.tableName}(category);
`;

  const dbMjs = `import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const VALID_STATUSES = new Set(${statusesJson});

export function createDomainDb(dbFilePath) {
  const resolved = dbFilePath === ':memory:' ? ':memory:' : path.resolve(dbFilePath);
  if (resolved !== ':memory:') {
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
  }
  const db = new DatabaseSync(resolved);
  db.exec(\`
    CREATE TABLE IF NOT EXISTS ${dom.tableName} (
      record_code TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      status TEXT NOT NULL,
      metric_value REAL NOT NULL DEFAULT 0,
      extra_info TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_${dom.tableName}_status ON ${dom.tableName}(status);
    CREATE INDEX IF NOT EXISTS idx_${dom.tableName}_category ON ${dom.tableName}(category);
  \`);

  return {
    close() {
      db.close();
    },

    listRecords({ search = '', category = 'all', status = 'all' } = {}) {
      let sql = 'SELECT * FROM ${dom.tableName} WHERE 1=1';
      const params = [];
      if (category && category !== 'all') {
        sql += ' AND LOWER(category) = LOWER(?)';
        params.push(String(category).trim());
      }
      if (status && status !== 'all') {
        sql += ' AND LOWER(status) = LOWER(?)';
        params.push(String(status).trim());
      }
      if (search && String(search).trim()) {
        const term = \`%\${String(search).trim().toLowerCase()}%\`;
        sql += ' AND (LOWER(record_code) LIKE ? OR LOWER(name) LIKE ? OR LOWER(category) LIKE ? OR LOWER(extra_info) LIKE ?)';
        params.push(term, term, term, term);
      }
      sql += ' ORDER BY updated_at DESC, record_code ASC';
      return db.prepare(sql).all(...params);
    },

    createRecord({ record_code, name, category = ${JSON.stringify(dom.categories[0])}, status = ${JSON.stringify(defaultStatus)}, metric_value = 0, extra_info = '' }) {
      const cleanCode = String(record_code || '').trim();
      const cleanName = String(name || '').trim();
      const cleanCat = String(category || 'General').trim() || 'General';
      const normStatus = String(status || ${JSON.stringify(defaultStatus)}).trim().toLowerCase();
      const metric = Number(metric_value || 0);
      if (!cleanCode) {
        const err = new Error('record_code must not be blank');
        err.statusCode = 400;
        throw err;
      }
      if (!cleanName) {
        const err = new Error('name must not be blank');
        err.statusCode = 400;
        throw err;
      }
      if (!VALID_STATUSES.has(normStatus)) {
        const err = new Error(\`Unsupported status: \${normStatus}\`);
        err.statusCode = 400;
        throw err;
      }
      const now = new Date().toISOString();
      try {
        db.prepare(
          'INSERT INTO ${dom.tableName} (record_code, name, category, status, metric_value, extra_info, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        ).run(cleanCode, cleanName, cleanCat, normStatus, Number.isFinite(metric) ? metric : 0, String(extra_info || '').trim(), now, now);
      } catch (e) {
        const err = new Error(e.message.includes('UNIQUE') ? 'Record code already exists' : e.message);
        err.statusCode = 409;
        throw err;
      }
      return db.prepare('SELECT * FROM ${dom.tableName} WHERE record_code = ?').get(cleanCode);
    },

    updateRecordStatus(recordCode, status) {
      const cleanCode = String(recordCode || '').trim();
      const normStatus = String(status || '').trim().toLowerCase();
      if (!VALID_STATUSES.has(normStatus)) {
        const err = new Error(\`Unsupported status: \${normStatus}\`);
        err.statusCode = 400;
        throw err;
      }
      const now = new Date().toISOString();
      const info = db.prepare('UPDATE ${dom.tableName} SET status = ?, updated_at = ? WHERE record_code = ?').run(normStatus, now, cleanCode);
      if (info.changes === 0) {
        const err = new Error('Record not found');
        err.statusCode = 404;
        throw err;
      }
      return db.prepare('SELECT * FROM ${dom.tableName} WHERE record_code = ?').get(cleanCode);
    },

    deleteRecord(recordCode) {
      const cleanCode = String(recordCode || '').trim();
      const info = db.prepare('DELETE FROM ${dom.tableName} WHERE record_code = ?').run(cleanCode);
      if (info.changes === 0) {
        const err = new Error('Record not found');
        err.statusCode = 404;
        throw err;
      }
      return { deleted: true, record_code: cleanCode };
    },

    getSummary() {
      const total = db.prepare('SELECT COUNT(*) AS cnt, COALESCE(SUM(metric_value), 0) AS metric_sum FROM ${dom.tableName}').get();
      const byStatus = db.prepare('SELECT status, COUNT(*) AS cnt FROM ${dom.tableName} GROUP BY status').all();
      const byCategory = db.prepare('SELECT category, COUNT(*) AS cnt, COALESCE(SUM(metric_value), 0) AS metric_sum FROM ${dom.tableName} GROUP BY category').all();
      return {
        total_records: total.cnt,
        metric_sum: Number(total.metric_sum || 0),
        by_status: byStatus,
        by_category: byCategory,
      };
    },
  };
}
`;

  const serverMjs = `import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDomainDb } from './db.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const FRONTEND_DIR = path.join(ROOT_DIR, 'frontend');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('Invalid JSON body'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

export function createAppServer({ dbPath = path.join(ROOT_DIR, 'data', 'app.db') } = {}) {
  const store = createDomainDb(dbPath);
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = url.pathname;
      const method = (req.method || 'GET').toUpperCase();

      if (pathname === '/api/health' && method === 'GET') {
        const sum = store.getSummary();
        return sendJson(res, 200, { status: 'ok', database: 'sqlite', total_records: sum.total_records });
      }
      if (pathname === '/api/summary' && method === 'GET') {
        return sendJson(res, 200, store.getSummary());
      }
      if (pathname === '/api/records' && method === 'GET') {
        const records = store.listRecords({
          search: url.searchParams.get('search') || '',
          category: url.searchParams.get('category') || 'all',
          status: url.searchParams.get('status') || 'all',
        });
        return sendJson(res, 200, { records });
      }
      if (pathname === '/api/records' && method === 'POST') {
        const body = await readJsonBody(req);
        return sendJson(res, 201, store.createRecord(body));
      }
      if (pathname.startsWith('/api/records/') && method === 'PATCH') {
        const code = decodeURIComponent(pathname.slice('/api/records/'.length));
        const body = await readJsonBody(req);
        return sendJson(res, 200, store.updateRecordStatus(code, body.status));
      }
      if (pathname.startsWith('/api/records/') && method === 'DELETE') {
        const code = decodeURIComponent(pathname.slice('/api/records/'.length));
        return sendJson(res, 200, store.deleteRecord(code));
      }
      if (pathname.startsWith('/api/')) {
        return sendJson(res, 404, { error: 'Not found' });
      }

      const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\\/+/, '');
      const safePath = path.resolve(FRONTEND_DIR, rel);
      if (!safePath.startsWith(FRONTEND_DIR)) {
        return sendJson(res, 403, { error: 'Forbidden' });
      }
      const target = fs.existsSync(safePath) && fs.statSync(safePath).isFile()
        ? safePath
        : path.join(FRONTEND_DIR, 'index.html');
      const ext = path.extname(target).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(target).pipe(res);
    } catch (err) {
      sendJson(res, err?.statusCode || 500, { error: err?.message || 'Internal Server Error' });
    }
  });

  return {
    server,
    store,
    close() {
      return new Promise((resolve) => {
        server.close(() => {
          store.close();
          resolve();
        });
      });
    },
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT || 3100);
  const host = process.env.HOST || '127.0.0.1';
  const { server } = createAppServer({ dbPath: process.env.DB_PATH || path.join(ROOT_DIR, 'data', 'app.db') });
  server.listen(port, host, () => {
    console.log(\`Server listening on http://\${host}:\${port}\`);
  });
}
`;

  const frontendHtml = `<!DOCTYPE html>
<html lang="en" data-theme="${isDark ? 'dark' : 'light'}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <div class="app-layout">
    <aside id="app-sidebar" class="app-sidebar" aria-label="Workspace navigation">
      <div class="sidebar-brand">
        <span class="brand-mark">VW</span>
        <span class="brand-name">${title}</span>
      </div>
      <nav class="sidebar-nav">
        <a href="#overview-section" class="nav-link active" data-nav="overview">Overview</a>
        <a href="#create-form" class="nav-link" data-nav="create">New ${escapeHtml(dom.entitySingular)}</a>
        <a href="#records-card" class="nav-link" data-nav="records">${escapeHtml(dom.entityPlural)}</a>
      </nav>
    </aside>
    <div class="shell">
      <header class="header" id="overview-section">
        <div>
          <h1>${title}</h1>
          <p class="sub">Interactive full-stack workspace powered by REST API &amp; SQLite persistence</p>
        </div>
      </header>
      <div id="banner" class="banner hidden"></div>
      <section class="kpis">
        <div class="kpi card"><span>Total ${escapeHtml(dom.entityPlural)}</span><strong id="kpi-total">0</strong></div>
        <div class="kpi card"><span>Total ${escapeHtml(dom.metricLabel)}</span><strong id="kpi-metric">0</strong></div>
        <div class="kpi card"><span>Categories</span><strong id="kpi-cats">0</strong></div>
      </section>
      <section class="grid">
        <form id="create-form" class="card form">
          <h2>Add ${escapeHtml(dom.entitySingular)}</h2>
          <label>${escapeHtml(dom.codeLabel)} <input id="f-code" class="input" placeholder="REC-101" required /></label>
          <label>${escapeHtml(dom.nameLabel)} <input id="f-name" class="input" placeholder="Enter name" required /></label>
          <label>${escapeHtml(dom.categoryLabel)} <select id="f-cat" class="input"></select></label>
          <label>Status <select id="f-status" class="input"></select></label>
          <label>${escapeHtml(dom.metricLabel)} <input id="f-metric" type="number" step="0.01" class="input" value="1" /></label>
          <label>${escapeHtml(dom.extraFieldLabel)} <input id="f-extra" class="input" placeholder="Optional details" /></label>
          <button type="submit" class="btn primary">Save ${escapeHtml(dom.entitySingular)}</button>
        </form>
        <div id="records-card" class="card">
          <div class="card-head">
            <h2>${escapeHtml(dom.entityPlural)}</h2>
            <div class="filters">
              <select id="q-cat" class="input"><option value="all">All Categories</option></select>
              <select id="q-status" class="input"><option value="all">All Statuses</option></select>
              <input id="q-search" class="input" placeholder="Filter records..." />
            </div>
          </div>
          <div id="records-table" class="table-wrap"></div>
        </div>
      </section>
    </div>
  </div>
  <script src="app.js"></script>
</body>
</html>
`;

  const frontendCss = `:root { --bg: #0b0f17; --surface: #121826; --surface-2: #182135; --border: #27344e; --text: #f3f6fc; --muted: #93a1be; --accent: #38bdf8; --accent-2: #818cf8; }
html[data-theme="light"] { --bg: #f1f5f9; --surface: #ffffff; --surface-2: #f8fafc; --border: #cbd5e1; --text: #0f172a; --muted: #475569; --accent: #0284c7; --accent-2: #6366f1; }
* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); min-height: 100vh; }
.app-layout { display: grid; grid-template-columns: 230px 1fr; min-height: 100vh; }
.app-sidebar { background: var(--surface); border-right: 1px solid var(--border); padding: 18px 14px; display: flex; flex-direction: column; gap: 18px; }
.sidebar-brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 14px; }
.brand-mark { width: 28px; height: 28px; border-radius: 8px; background: linear-gradient(135deg, var(--accent), var(--accent-2)); color: #fff; display: grid; place-items: center; font-size: 11px; flex-shrink: 0; }
.brand-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sidebar-nav { display: grid; gap: 6px; }
.nav-link { display: flex; align-items: center; gap: 8px; padding: 9px 12px; border-radius: 8px; color: var(--muted); text-decoration: none; font-size: 13px; font-weight: 500; transition: background 0.15s ease, color 0.15s ease; }
.nav-link:hover, .nav-link.active { background: var(--surface-2); color: var(--text); }
.shell { width: 100%; max-width: 1140px; margin: 0 auto; padding: 20px; display: grid; gap: 16px; align-content: start; }
.header, .card, .kpi { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 16px; }
.header h1 { margin: 0; font-size: 20px; }
.sub { margin: 4px 0 0; font-size: 12px; color: var(--muted); }
.kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; }
.kpi span { font-size: 12px; color: var(--muted); display: block; }
.kpi strong { font-size: 22px; margin-top: 4px; display: block; color: var(--accent); }
.grid { display: grid; grid-template-columns: 320px 1fr; gap: 16px; }
@media (max-width: 900px) { .app-layout { grid-template-columns: 1fr; } .app-sidebar { border-right: 0; border-bottom: 1px solid var(--border); } .grid { grid-template-columns: 1fr; } }
.form { display: grid; gap: 10px; align-content: start; }
.form label { display: grid; gap: 4px; font-size: 12px; color: var(--muted); }
.card-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 12px; }
.card-head h2, .form h2 { margin: 0; font-size: 15px; }
.filters { display: flex; flex-wrap: wrap; gap: 6px; }
.input { background: var(--bg); color: var(--text); border: 1px solid var(--border); border-radius: 6px; padding: 7px 10px; font-size: 13px; }
.btn { border-radius: 6px; padding: 8px 12px; font-size: 12px; font-weight: 600; cursor: pointer; border: 1px solid var(--border); }
.btn.primary { background: #0284c7; border-color: #38bdf8; color: #fff; }
.btn.danger { background: rgba(244,63,94,0.15); border-color: rgba(244,63,94,0.4); color: #fda4af; padding: 4px 8px; font-size: 11px; }
.table-wrap { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
th, td { padding: 8px 10px; text-align: left; border-bottom: 1px solid var(--border); }
th { font-size: 11px; color: var(--muted); text-transform: uppercase; }
.banner { padding: 10px 14px; border-radius: 8px; border: 1px solid rgba(56,189,248,0.4); background: rgba(56,189,248,0.1); font-size: 13px; }
.banner.error { border-color: rgba(244,63,94,0.4); background: rgba(244,63,94,0.15); color: #fecdd3; }
.banner.hidden { display: none; }
`;

  const frontendJs = `(() => {
  const CATEGORIES = ${categoriesJson};
  const STATUSES = ${statusesJson};
  const banner = document.getElementById('banner');
  function notify(msg, isError = false) {
    if (!banner) return;
    banner.textContent = msg;
    banner.classList.remove('hidden', 'error');
    if (isError) banner.classList.add('error');
    window.setTimeout(() => banner.classList.add('hidden'), 3000);
  }
  async function api(url, opts = {}) {
    const res = await fetch(url, { ...opts, headers: { ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...(opts.headers || {}) } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || \`Error (\${res.status})\`);
    return data;
  }

  for (const id of ['f-cat', 'q-cat']) {
    const el = document.getElementById(id);
    if (el) el.innerHTML = (id === 'q-cat' ? '<option value="all">All Categories</option>' : '') + CATEGORIES.map((c) => \`<option value="\${c}">\${c}</option>\`).join('');
  }
  for (const id of ['f-status', 'q-status']) {
    const el = document.getElementById(id);
    if (el) el.innerHTML = (id === 'q-status' ? '<option value="all">All Statuses</option>' : '') + STATUSES.map((s) => \`<option value="\${s}">\${s}</option>\`).join('');
  }

  async function refresh() {
    try {
      const cat = document.getElementById('q-cat')?.value || 'all';
      const st = document.getElementById('q-status')?.value || 'all';
      const q = document.getElementById('q-search')?.value || '';
      const [sum, list] = await Promise.all([
        api('api/summary'),
        api(\`api/records?category=\${encodeURIComponent(cat)}&status=\${encodeURIComponent(st)}&search=\${encodeURIComponent(q)}\`),
      ]);
      const totalEl = document.getElementById('kpi-total');
      const metricEl = document.getElementById('kpi-metric');
      const catsEl = document.getElementById('kpi-cats');
      if (totalEl) totalEl.textContent = String(sum.total_records);
      if (metricEl) metricEl.textContent = String(sum.metric_sum);
      if (catsEl) catsEl.textContent = String((sum.by_category || []).length);
      const wrap = document.getElementById('records-table');
      if (!wrap) return;
      if (!list.records.length) {
        wrap.innerHTML = '<p style="color:var(--muted);font-size:13px">No records match the current filters.</p>';
        return;
      }
      wrap.innerHTML = \`<table><thead><tr><th>Code</th><th>Name</th><th>Category</th><th>Status</th><th>Value</th><th>Details</th><th>Action</th></tr></thead><tbody>\${list.records.map((r) => \`<tr><td>\${r.record_code}</td><td>\${r.name}</td><td>\${r.category}</td><td><select class="input row-status" data-status-code="\${r.record_code}">\${STATUSES.map((s) => \`<option value="\${s}"\${s === r.status ? ' selected' : ''}>\${s}</option>\`).join('')}</select></td><td>\${r.metric_value}</td><td>\${r.extra_info}</td><td><button type="button" class="btn danger" data-del="\${r.record_code}">Delete</button></td></tr>\`).join('')}</tbody></table>\`;
      wrap.querySelectorAll('[data-status-code]').forEach((sel) => {
        sel.addEventListener('change', async () => {
          try {
            await api(\`api/records/\${encodeURIComponent(sel.dataset.statusCode)}\`, {
              method: 'PATCH',
              body: JSON.stringify({ status: sel.value }),
            });
            notify(\`Updated status for \${sel.dataset.statusCode}\`);
            await refresh();
          } catch (err) {
            notify(err.message, true);
          }
        });
      });
      wrap.querySelectorAll('[data-del]').forEach((b) => {
        b.addEventListener('click', async () => {
          await api(\`api/records/\${encodeURIComponent(b.dataset.del)}\`, { method: 'DELETE' });
          notify(\`Deleted \${b.dataset.del}\`);
          await refresh();
        });
      });
    } catch (err) {
      notify(err.message, true);
    }
  }

  document.getElementById('create-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('api/records', {
        method: 'POST',
        body: JSON.stringify({
          record_code: document.getElementById('f-code')?.value,
          name: document.getElementById('f-name')?.value,
          category: document.getElementById('f-cat')?.value,
          status: document.getElementById('f-status')?.value,
          metric_value: document.getElementById('f-metric')?.value,
          extra_info: document.getElementById('f-extra')?.value,
        }),
      });
      document.getElementById('create-form')?.reset();
      notify('Saved record cleanly.');
      await refresh();
    } catch (err) {
      notify(err.message, true);
    }
  });

  for (const id of ['q-cat', 'q-status', 'q-search']) {
    document.getElementById(id)?.addEventListener(id === 'q-search' ? 'input' : 'change', () => void refresh());
  }
  void refresh();
})();
`;

  const testMjs = `import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../backend/server.mjs';

let instance;
let baseUrl = '';
let tmpDir = '';

describe('${dom.title} API & SQLite Tests', () => {
  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vw-domain-'));
    instance = createAppServer({ dbPath: path.join(tmpDir, 'app.db') });
    await new Promise((resolve) => {
      instance.server.listen(0, '127.0.0.1', () => {
        const addr = instance.server.address();
        baseUrl = \`http://127.0.0.1:\${addr.port}\`;
        resolve();
      });
    });
  });

  after(async () => {
    await instance.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('validates input, persists records, filters, and aggregates summary', async () => {
    const bad = await fetch(\`\${baseUrl}/api/records\`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ record_code: ' ', name: '' }),
    });
    assert.equal(bad.status, 400);

    const created = await fetch(\`\${baseUrl}/api/records\`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        record_code: 'REC-100',
        name: 'Primary Sample',
        category: ${JSON.stringify(dom.categories[0])},
        status: ${JSON.stringify(defaultStatus)},
        metric_value: 25,
      }),
    });
    assert.equal(created.status, 201);

    const summary = await fetch(\`\${baseUrl}/api/summary\`).then((r) => r.json());
    assert.equal(summary.total_records, 1);
    assert.equal(summary.metric_sum, 25);
  });
});
`;

  return {
    'package.json': packageJson,
    'database/schema.sql': schemaSql,
    'backend/db.mjs': dbMjs,
    'backend/server.mjs': serverMjs,
    'frontend/index.html': frontendHtml,
    'frontend/styles.css': frontendCss,
    'frontend/app.js': frontendJs,
    'tests/app.test.mjs': testMjs,
  };
}

function buildStaticGenericWebBundle(spec) {
  const title = escapeHtml(spec.appTitle || spec.customDomain.title);
  const indexHtml = `<!DOCTYPE html>
<html lang="en" data-theme="${spec.theme}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
  <main class="app-card">
    <header class="app-head">
      <div>
        <h1>${title}</h1>
        <p class="desc">${escapeHtml(spec.goal || 'Interactive client-side web application')}</p>
      </div>
      <span id="count-badge" class="count-badge">0 items</span>
    </header>
    <div class="input-row">
      <input id="item-input" type="text" placeholder="Enter item..." />
      <input id="search-input" type="text" placeholder="Filter items..." />
      <button id="add-btn" type="button">Add</button>
    </div>
    <ul id="item-list" class="item-list"></ul>
  </main>
  <script src="app.js"></script>
</body>
</html>
`;

  const stylesCss = `:root { --bg: #0b0f17; --surface: #121826; --surface-2: #1a2234; --border: #27324a; --text: #f3f6fc; --muted: #93a1be; }
html[data-theme="light"] { --bg: #f1f5f9; --surface: #ffffff; --surface-2: #f8fafc; --border: #cbd5e1; --text: #0f172a; --muted: #475569; }
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; background: var(--bg); color: var(--text); font-family: system-ui, sans-serif; }
.app-card { width: 100%; max-width: 620px; background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 24px; display: grid; gap: 14px; }
.app-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
h1 { margin: 0; font-size: 22px; }
.desc { margin: 4px 0 0; color: var(--muted); font-size: 13px; }
.count-badge { font-size: 12px; font-weight: 600; color: #38bdf8; }
.input-row { display: flex; flex-wrap: wrap; gap: 8px; }
input { flex: 1; min-width: 150px; padding: 9px 12px; border-radius: 6px; border: 1px solid var(--border); background: var(--bg); color: var(--text); }
button { padding: 9px 14px; border-radius: 6px; border: 1px solid #3b82f6; background: #2563eb; color: #fff; font-weight: 600; cursor: pointer; }
.item-list { list-style: none; padding: 0; margin: 0; display: grid; gap: 8px; }
.item-list li { display: flex; align-items: center; justify-content: space-between; padding: 9px 12px; border-radius: 6px; background: var(--surface-2); border: 1px solid var(--border); font-size: 13px; }
`;

  const appJs = `(() => {
  const input = document.getElementById('item-input');
  const search = document.getElementById('search-input');
  const addBtn = document.getElementById('add-btn');
  const list = document.getElementById('item-list');
  const badge = document.getElementById('count-badge');
  const items = [];

  function render() {
    if (!list) return;
    const q = (search?.value || '').trim().toLowerCase();
    const filtered = items.filter((v) => !q || v.toLowerCase().includes(q));
    list.replaceChildren();
    for (const val of filtered) {
      const li = document.createElement('li');
      const span = document.createElement('span');
      span.textContent = val;
      const del = document.createElement('button');
      del.type = 'button';
      del.textContent = 'Remove';
      del.style.padding = '4px 8px';
      del.style.fontSize = '11px';
      del.addEventListener('click', () => {
        const idx = items.indexOf(val);
        if (idx !== -1) items.splice(idx, 1);
        render();
      });
      li.append(span, del);
      list.appendChild(li);
    }
    if (badge) badge.textContent = \`\${items.length} item\${items.length === 1 ? '' : 's'}\`;
  }

  function addItem() {
    const val = (input?.value || '').trim();
    if (!val) return;
    items.push(val);
    if (input) input.value = '';
    render();
  }

  addBtn?.addEventListener('click', addItem);
  input?.addEventListener('keydown', (e) => { if (e.key === 'Enter') addItem(); });
  search?.addEventListener('input', render);
  render();
})();
`;

  const testMjs = `import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

describe('Static Web Assets Integrity', () => {
  it('verifies index.html links styles.css and app.js cleanly', () => {
    const html = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');
    const css = fs.readFileSync(path.join(process.cwd(), 'styles.css'), 'utf8');
    const js = fs.readFileSync(path.join(process.cwd(), 'app.js'), 'utf8');
    assert.match(html, /styles\\.css/);
    assert.match(html, /app\\.js/);
    assert.ok(css.trim().length > 20);
    assert.ok(js.trim().length > 20);
  });
});
`;

  return {
    'index.html': indexHtml,
    'styles.css': stylesCss,
    'app.js': appJs,
    'tests/app.test.mjs': testMjs,
  };
}

export async function probeOllamaAvailability(baseUrl, timeoutMs = 1200) {
  const cleanUrl = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) return { available: false, reason: 'No URL' };
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch(`${cleanUrl}/api/tags`, { signal: ctrl.signal });
    clearTimeout(timer);
    return { available: res.ok, status: res.status };
  } catch (err) {
    return { available: false, reason: err?.message || 'unreachable' };
  }
}

export function synthesizeApplicationWorkspace({
  goal,
  projectLabel = '',
  projectDescription = '',
  existingFiles = [],
  priorTasks = [],
  patched = false,
}) {
  const spec = analyzeRequirementsSpec({
    goal,
    projectLabel,
    projectDescription,
    existingFiles,
    priorTasks,
  });

  if (spec.isTicTacToe) {
    const files = buildTicTacToeBundle();
    return { stackType: 'static_html', files, spec };
  }

  if (spec.stackType === 'static_html') {
    const files = spec.isFacultyAttendance
      ? buildStaticAttendanceBundle()
      : buildStaticGenericWebBundle(spec);
    return { stackType: 'static_html', files, spec };
  }

  if (spec.stackType === 'node_fullstack') {
    const files = spec.isFacultyAttendance
      ? buildFullStackFacultyAttendanceBundle(spec)
      : buildGenericFullStackDomainBundle(spec);
    return { stackType: 'node_fullstack', files, spec };
  }

  // Fallback for python utility modules kept compatible with tests
  void patched;
  void fs;
  return { stackType: 'python_module', files: null, spec };
}
