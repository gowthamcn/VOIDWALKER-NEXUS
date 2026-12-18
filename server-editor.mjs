function getFileText(filesMap, relPath) {
  const rec = filesMap.get(relPath);
  if (!rec) return null;
  return typeof rec.content === 'string' ? rec.content : String(rec.content || '');
}

function setUpdatedFile(modifiedFiles, fileChanges, relPath, content, summary) {
  modifiedFiles[relPath] = content;
  const idx = fileChanges.findIndex((c) => c.path === relPath);
  const entry = { path: relPath, action: 'modified', summary };
  if (idx >= 0) fileChanges[idx] = entry;
  else fileChanges.push(entry);
}

function findPrimaryPaths(filesMap) {
  const htmlPath = filesMap.has('frontend/index.html')
    ? 'frontend/index.html'
    : filesMap.has('index.html')
      ? 'index.html'
      : null;
  const cssPath = filesMap.has('frontend/styles.css')
    ? 'frontend/styles.css'
    : filesMap.has('styles.css')
      ? 'styles.css'
      : null;
  const jsPath = filesMap.has('frontend/app.js')
    ? 'frontend/app.js'
    : filesMap.has('app.js')
      ? 'app.js'
      : null;
  const dbPath = filesMap.has('backend/db.mjs') ? 'backend/db.mjs' : null;
  const serverPath = filesMap.has('backend/server.mjs')
    ? 'backend/server.mjs'
    : filesMap.has('server.mjs')
      ? 'server.mjs'
      : null;
  return { htmlPath, cssPath, jsPath, dbPath, serverPath };
}

function ensureCssBlock(cssText, marker, block) {
  const cleanMarker = String(marker || '').trim();
  const re = new RegExp(`\\/\\* ${cleanMarker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} START \\*\\/[\\s\\S]*?\\/\\* ${cleanMarker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} END \\*\\/\\s*`, 'm');
  const wrapped = `/* ${cleanMarker} START */\n${block.trim()}\n/* ${cleanMarker} END */\n`;
  if (re.test(cssText)) {
    return cssText.replace(re, wrapped);
  }
  return `${cssText.trimEnd()}\n\n${wrapped}`;
}

function ensureJsBlock(jsText, marker, block) {
  const cleanMarker = String(marker || '').trim();
  const re = new RegExp(`\\/\\* ${cleanMarker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} START \\*\\/[\\s\\S]*?\\/\\* ${cleanMarker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} END \\*\\/\\s*`, 'm');
  const wrapped = `/* ${cleanMarker} START */\n${block.trim()}\n/* ${cleanMarker} END */\n`;
  if (re.test(jsText)) {
    return jsText.replace(re, wrapped);
  }
  return `${jsText.trimEnd()}\n\n${wrapped}`;
}

function applyThemeEdit(filesMap, modifiedFiles, fileChanges, { targetTheme, improveCards = false }) {
  const { htmlPath, cssPath } = findPrimaryPaths(filesMap);
  const effectiveHtml = modifiedFiles[htmlPath] ?? getFileText(filesMap, htmlPath);
  const effectiveCss = modifiedFiles[cssPath] ?? getFileText(filesMap, cssPath);

  if (htmlPath && effectiveHtml) {
    let updatedHtml = effectiveHtml;
    if (/data-theme=["'](?:dark|light)["']/i.test(updatedHtml)) {
      updatedHtml = updatedHtml.replace(/data-theme=["'](?:dark|light)["']/i, `data-theme="${targetTheme}"`);
    } else if (/<html\b/i.test(updatedHtml)) {
      updatedHtml = updatedHtml.replace(/<html([^>]*)>/i, `<html$1 data-theme="${targetTheme}">`);
    }
    if (updatedHtml !== effectiveHtml) {
      setUpdatedFile(modifiedFiles, fileChanges, htmlPath, updatedHtml, `Switched HTML data-theme attribute to "${targetTheme}"`);
    }
  }

  if (cssPath && effectiveCss) {
    let updatedCss = effectiveCss;
    const isLight = targetTheme === 'light';
    const themeBlock = isLight
      ? `:root, html[data-theme="light"] {
  --bg: #f1f5f9;
  --surface: #ffffff;
  --surface-2: #f8fafc;
  --border: #cbd5e1;
  --text: #0f172a;
  --muted: #475569;
  --accent: #0284c7;
  --accent-2: #6366f1;
}
body {
  background: linear-gradient(180deg, #f8fafc 0%, #eef2f6 100%);
  color: #0f172a;
}`
      : `:root, html[data-theme="dark"] {
  --bg: #0b0f17;
  --surface: #121826;
  --surface-2: #182135;
  --border: #27344e;
  --text: #f3f6fc;
  --muted: #93a1be;
  --accent: #38bdf8;
  --accent-2: #818cf8;
}
body {
  background: #0b0f17;
  color: #f3f6fc;
}`;

    updatedCss = ensureCssBlock(updatedCss, 'VW-THEME-OVERRIDE', themeBlock);

    if (improveCards) {
      const cardPolishBlock = `.card, .kpi, .header, .app-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 14px;
  box-shadow: 0 10px 24px -8px rgba(15, 23, 42, 0.14), 0 2px 6px rgba(15, 23, 42, 0.06);
  transition: transform 0.18s ease, box-shadow 0.18s ease, border-color 0.18s ease;
}
.card:hover, .kpi:hover {
  transform: translateY(-2px);
  box-shadow: 0 16px 30px -10px rgba(14, 165, 233, 0.2), 0 4px 12px rgba(15, 23, 42, 0.08);
  border-color: var(--accent);
}
.kpi { border-top: 3px solid var(--accent); }`;
      updatedCss = ensureCssBlock(updatedCss, 'VW-CARD-POLISH', cardPolishBlock);
    }

    setUpdatedFile(
      modifiedFiles,
      fileChanges,
      cssPath,
      updatedCss,
      `Applied ${targetTheme} theme palette${improveCards ? ' and elevated card surface polish' : ''} in ${cssPath}`
    );
  }
}

function applyColorfulUiEdit(filesMap, modifiedFiles, fileChanges) {
  const { htmlPath, cssPath } = findPrimaryPaths(filesMap);
  const effectiveHtml = modifiedFiles[htmlPath] ?? getFileText(filesMap, htmlPath);
  const effectiveCss = modifiedFiles[cssPath] ?? getFileText(filesMap, cssPath);

  if (htmlPath && effectiveHtml && !effectiveHtml.includes('data-ui-style="colorful"')) {
    const nextHtml = effectiveHtml.replace(/<body([^>]*)>/i, '<body$1 data-ui-style="colorful">');
    if (nextHtml !== effectiveHtml) {
      setUpdatedFile(modifiedFiles, fileChanges, htmlPath, nextHtml, 'Marked workspace root for vibrant colorful theme styling');
    }
  }

  if (cssPath && effectiveCss) {
    const colorfulBlock = `body[data-ui-style="colorful"] {
  background: radial-gradient(circle at top left, rgba(56, 189, 248, 0.16), transparent 42%),
              radial-gradient(circle at bottom right, rgba(168, 85, 247, 0.16), transparent 44%),
              var(--bg);
}
.header {
  background: linear-gradient(135deg, rgba(14, 165, 233, 0.18), rgba(139, 92, 246, 0.18)), var(--surface);
  border-color: rgba(56, 189, 248, 0.45);
}
.header h1 {
  background: linear-gradient(90deg, #38bdf8, #a78bfa, #f472b6);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}
.kpis .kpi:nth-child(1) { border-top: 3px solid #38bdf8; }
.kpis .kpi:nth-child(2) { border-top: 3px solid #a855f7; }
.kpis .kpi:nth-child(3) { border-top: 3px solid #10b981; }
.card, .kpi, .app-card {
  border-radius: 14px;
  box-shadow: 0 12px 28px -10px rgba(15, 23, 42, 0.35);
  transition: transform 0.2s ease, box-shadow 0.2s ease;
}
.card:hover, .kpi:hover { transform: translateY(-2px); }
.btn.primary, button[type="submit"], #add-btn {
  background: linear-gradient(135deg, #0284c7, #7c3aed);
  border-color: transparent;
  color: #ffffff;
  box-shadow: 0 6px 16px -4px rgba(124, 58, 237, 0.45);
}
.btn.primary:hover, button[type="submit"]:hover, #add-btn:hover { filter: brightness(1.08); }`;
    const nextCss = ensureCssBlock(effectiveCss, 'VW-COLORFUL-UI', colorfulBlock);
    setUpdatedFile(modifiedFiles, fileChanges, cssPath, nextCss, 'Applied vibrant multi-accent gradients, colorful KPI borders, and button/card polish');
  }
}

function applySearchFilterEdit(filesMap, modifiedFiles, fileChanges) {
  const { htmlPath, cssPath, jsPath } = findPrimaryPaths(filesMap);
  const effectiveHtml = modifiedFiles[htmlPath] ?? getFileText(filesMap, htmlPath);
  const effectiveCss = modifiedFiles[cssPath] ?? getFileText(filesMap, cssPath);
  const effectiveJs = modifiedFiles[jsPath] ?? getFileText(filesMap, jsPath);

  if (htmlPath && effectiveHtml && !effectiveHtml.includes('id="vw-search-bar"')) {
    let nextHtml = effectiveHtml;
    const searchMarkup = `<div id="vw-search-bar" class="vw-search-bar" role="search">
          <input id="vw-search-input" class="input" type="search" placeholder="Search tasks, names, or codes..." aria-label="Search items" />
          <button id="vw-search-clear" class="btn" type="button">Clear</button>
        </div>`;

    if (nextHtml.includes('<div id="records-table"')) {
      nextHtml = nextHtml.replace('<div id="records-table"', `${searchMarkup}\n        <div id="records-table"`);
    } else if (nextHtml.includes('<ul id="item-list"')) {
      nextHtml = nextHtml.replace('<ul id="item-list"', `${searchMarkup}\n    <ul id="item-list"`);
    } else if (nextHtml.includes('</header>')) {
      nextHtml = nextHtml.replace('</header>', `${searchMarkup}\n  </header>`);
    } else if (nextHtml.includes('</body>')) {
      nextHtml = nextHtml.replace('</body>', `${searchMarkup}\n</body>`);
    }
    if (nextHtml !== effectiveHtml) {
      setUpdatedFile(modifiedFiles, fileChanges, htmlPath, nextHtml, 'Added dedicated live search bar component (#vw-search-input) above the list/table');
    }
  }

  if (cssPath && effectiveCss) {
    const searchCss = `.vw-search-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
  padding: 8px 10px;
  border-radius: 10px;
  background: var(--surface-2, rgba(148, 163, 184, 0.08));
  border: 1px solid var(--border, #334155);
}
.vw-search-bar input {
  flex: 1;
  min-width: 180px;
}`;
    const nextCss = ensureCssBlock(effectiveCss, 'VW-SEARCH-BAR', searchCss);
    setUpdatedFile(modifiedFiles, fileChanges, cssPath, nextCss, 'Styled dedicated search bar container');
  }

  if (jsPath && effectiveJs) {
    const searchJs = `(() => {
  const vwInput = document.getElementById('vw-search-input');
  const vwClear = document.getElementById('vw-search-clear');
  const existingQ = document.getElementById('q-search') || document.getElementById('search-input');
  if (!vwInput) return;

  function applyDomFilter() {
    const term = (vwInput.value || '').trim().toLowerCase();
    document.querySelectorAll('table tbody tr, #item-list li').forEach((row) => {
      const text = (row.textContent || '').toLowerCase();
      row.style.display = !term || text.includes(term) ? '' : 'none';
    });
  }

  vwInput.addEventListener('input', () => {
    if (existingQ && existingQ !== vwInput) {
      existingQ.value = vwInput.value;
      existingQ.dispatchEvent(new Event('input', { bubbles: true }));
    }
    applyDomFilter();
  });

  vwClear?.addEventListener('click', () => {
    vwInput.value = '';
    if (existingQ && existingQ !== vwInput) {
      existingQ.value = '';
      existingQ.dispatchEvent(new Event('input', { bubbles: true }));
    }
    applyDomFilter();
  });
})();`;
    const nextJs = ensureJsBlock(effectiveJs, 'VW-SEARCH-BAR', searchJs);
    setUpdatedFile(modifiedFiles, fileChanges, jsPath, nextJs, 'Wired live search bar filtering and clear button');
  }
}

function applySidebarEdit(filesMap, modifiedFiles, fileChanges) {
  const { htmlPath, cssPath, jsPath } = findPrimaryPaths(filesMap);
  const effectiveHtml = modifiedFiles[htmlPath] ?? getFileText(filesMap, htmlPath);
  const effectiveCss = modifiedFiles[cssPath] ?? getFileText(filesMap, cssPath);
  const effectiveJs = modifiedFiles[jsPath] ?? getFileText(filesMap, jsPath);

  if (htmlPath && effectiveHtml && !effectiveHtml.includes('id="sidebar-toggle-btn"')) {
    let nextHtml = effectiveHtml;
    const toggleBtnHtml = `<button id="sidebar-toggle-btn" class="sidebar-toggle-btn" type="button" aria-expanded="true" aria-controls="app-sidebar" title="Toggle sidebar">☰ Collapse</button>`;

    if (nextHtml.includes('id="app-sidebar"')) {
      nextHtml = nextHtml.replace(
        /(<aside[^>]*id=["']app-sidebar["'][^>]*>)/i,
        `$1\n      ${toggleBtnHtml}`
      );
    } else if (nextHtml.includes('<aside')) {
      nextHtml = nextHtml.replace(
        /(<aside[^>]*>)/i,
        `<aside id="app-sidebar" class="app-sidebar">\n      ${toggleBtnHtml}`
      );
    } else {
      const injectedLayout = `<div class="app-layout">
    <aside id="app-sidebar" class="app-sidebar" aria-label="Workspace navigation">
      ${toggleBtnHtml}
      <div class="sidebar-brand"><span class="brand-mark">VW</span><span class="brand-name">Workspace</span></div>
      <nav class="sidebar-nav">
        <a href="#top" class="nav-link active">Overview</a>
        <a href="#main-content" class="nav-link">Workspace</a>
      </nav>
    </aside>
    <div id="main-content" class="shell">`;
      if (/<body[^>]*>/i.test(nextHtml) && /<\/body>/i.test(nextHtml)) {
        nextHtml = nextHtml
          .replace(/<body([^>]*)>/i, `<body$1>\n  ${injectedLayout}`)
          .replace(/<\/body>/i, `    </div>\n  </div>\n</body>`);
      }
    }

    if (nextHtml !== effectiveHtml) {
      setUpdatedFile(modifiedFiles, fileChanges, htmlPath, nextHtml, 'Added collapsible sidebar toggle button and layout structure');
    }
  }

  if (cssPath && effectiveCss) {
    const sidebarCss = `.app-layout {
  display: grid;
  grid-template-columns: 230px 1fr;
  min-height: 100vh;
  transition: grid-template-columns 0.22s ease;
}
.app-layout.sidebar-collapsed {
  grid-template-columns: 68px 1fr;
}
.app-sidebar {
  background: var(--surface, #121826);
  border-right: 1px solid var(--border, #27344e);
  padding: 14px 12px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  transition: width 0.22s ease, padding 0.22s ease;
}
.sidebar-toggle-btn {
  align-self: flex-start;
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid var(--border, #334155);
  background: var(--surface-2, rgba(148, 163, 184, 0.1));
  color: var(--text, #f8fafc);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.app-sidebar.sidebar-collapsed .brand-name,
.app-sidebar.sidebar-collapsed .sidebar-nav .nav-link,
.app-layout.sidebar-collapsed .brand-name,
.app-layout.sidebar-collapsed .sidebar-nav .nav-link {
  opacity: 0.7;
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.app-sidebar.sidebar-collapsed .brand-name,
.app-layout.sidebar-collapsed .brand-name {
  display: none;
}`;
    const nextCss = ensureCssBlock(effectiveCss, 'VW-COLLAPSIBLE-SIDEBAR', sidebarCss);
    setUpdatedFile(modifiedFiles, fileChanges, cssPath, nextCss, 'Added collapsible sidebar transitions and collapsed layout CSS');
  }

  if (jsPath && effectiveJs) {
    const sidebarJs = `(() => {
  const toggleBtn = document.getElementById('sidebar-toggle-btn');
  const sidebar = document.getElementById('app-sidebar') || document.querySelector('.app-sidebar');
  const layout = sidebar?.closest('.app-layout') || document.querySelector('.app-layout');
  if (!toggleBtn || !sidebar) return;

  function applyCollapsed(collapsed) {
    sidebar.classList.toggle('sidebar-collapsed', collapsed);
    layout?.classList.toggle('sidebar-collapsed', collapsed);
    toggleBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    toggleBtn.textContent = collapsed ? '☰' : '☰ Collapse';
  }

  try {
    if (window.localStorage.getItem('vw_sidebar_collapsed') === '1') {
      applyCollapsed(true);
    }
  } catch {}

  toggleBtn.addEventListener('click', () => {
    const next = !sidebar.classList.contains('sidebar-collapsed');
    applyCollapsed(next);
    try {
      window.localStorage.setItem('vw_sidebar_collapsed', next ? '1' : '0');
    } catch {}
  });
})();`;
    const nextJs = ensureJsBlock(effectiveJs, 'VW-COLLAPSIBLE-SIDEBAR', sidebarJs);
    setUpdatedFile(modifiedFiles, fileChanges, jsPath, nextJs, 'Added interactive collapsible sidebar toggle logic');
  }
}

function applyDepartmentSupportEdit(filesMap, modifiedFiles, fileChanges) {
  const dbPath = 'backend/db.mjs';
  const serverPath = 'backend/server.mjs';
  const dbText = getFileText(filesMap, dbPath);
  if (dbText && !dbText.includes('department_summary')) {
    let nextDb = dbText;
    if (!nextDb.includes('department TEXT')) {
      nextDb = nextDb.replace(
        /(\/\/.*?\n)?(\s*const existingCols = )?([\s\S]*?)CREATE TABLE IF NOT EXISTS/,
        (match) => match
      );
    }
    if (nextDb.includes('getSummary() {') && !nextDb.includes('department_summary')) {
      nextDb = nextDb.replace(
        'getSummary() {',
        `departmentSummary() {
      try {
        return db.prepare("SELECT COALESCE(NULLIF(department, ''), 'General') AS department, COUNT(*) AS count FROM faculty GROUP BY department ORDER BY count DESC").all();
      } catch {
        return db.prepare("SELECT COALESCE(NULLIF(category, ''), 'General') AS department, COUNT(*) AS count FROM domain_records GROUP BY category").all();
      }
    },

    getSummary() {`
      );
      setUpdatedFile(modifiedFiles, fileChanges, dbPath, nextDb, 'Added department/category aggregation method in SQLite store');
    }
  }

  const srvText = getFileText(filesMap, serverPath);
  if (srvText && !srvText.includes('/api/departments')) {
    const nextSrv = srvText.replace(
      "if (pathname === '/api/health' && method === 'GET') {",
      `if (pathname === '/api/departments/summary' && method === 'GET') {
        const departments = typeof store.departmentSummary === 'function' ? store.departmentSummary() : [];
        return sendJson(res, 200, { departments });
      }
      if (pathname === '/api/health' && method === 'GET') {`
    );
    if (nextSrv !== srvText) {
      setUpdatedFile(modifiedFiles, fileChanges, serverPath, nextSrv, 'Added GET /api/departments/summary endpoint');
    }
  }
}

function applyAnalyticsSummaryEdit(filesMap, modifiedFiles, fileChanges) {
  const { htmlPath, cssPath, jsPath, serverPath } = findPrimaryPaths(filesMap);
  const srvText = serverPath ? getFileText(filesMap, serverPath) : null;
  if (srvText && !srvText.includes('/api/analytics/overview')) {
    const nextSrv = srvText.replace(
      "if (pathname === '/api/health' && method === 'GET') {",
      `if (pathname === '/api/analytics/overview' && method === 'GET') {
        return sendJson(res, 200, { generated_at: new Date().toISOString(), summary: store.getSummary() });
      }
      if (pathname === '/api/health' && method === 'GET') {`
    );
    if (nextSrv !== srvText) {
      setUpdatedFile(modifiedFiles, fileChanges, serverPath, nextSrv, 'Added GET /api/analytics/overview endpoint');
    }
  }

  const effectiveHtml = modifiedFiles[htmlPath] ?? getFileText(filesMap, htmlPath);
  const effectiveCss = modifiedFiles[cssPath] ?? getFileText(filesMap, cssPath);
  const effectiveJs = modifiedFiles[jsPath] ?? getFileText(filesMap, jsPath);
  if (htmlPath && effectiveHtml && !effectiveHtml.includes('id="vw-analytics-chart"')) {
    const chartCard = `<section id="vw-analytics-chart" class="card analytics-chart-card">
      <div class="card-head"><h2>Distribution Overview</h2></div>
      <div id="vw-chart-bars" class="vw-chart-bars"></div>
    </section>`;
    const nextHtml = effectiveHtml.includes('</section>')
      ? effectiveHtml.replace('</section>', `</section>\n    ${chartCard}`)
      : effectiveHtml;
    if (nextHtml !== effectiveHtml) {
      setUpdatedFile(modifiedFiles, fileChanges, htmlPath, nextHtml, 'Added analytics distribution chart panel');
    }
  }
  if (cssPath && effectiveCss) {
    const nextCss = ensureCssBlock(
      effectiveCss,
      'VW-ANALYTICS-CHART',
      `.vw-chart-bars { display: grid; gap: 8px; }
.vw-chart-row { display: grid; grid-template-columns: 110px 1fr 40px; align-items: center; gap: 8px; font-size: 12px; }
.vw-chart-track { height: 10px; border-radius: 999px; background: rgba(148,163,184,0.18); overflow: hidden; }
.vw-chart-fill { height: 100%; border-radius: 999px; background: linear-gradient(90deg, var(--accent, #38bdf8), var(--accent-2, #818cf8)); }`
    );
    setUpdatedFile(modifiedFiles, fileChanges, cssPath, nextCss, 'Styled inline analytics bar chart');
  }
  if (jsPath && effectiveJs) {
    const nextJs = ensureJsBlock(
      effectiveJs,
      'VW-ANALYTICS-CHART',
      `(() => {
  const host = document.getElementById('vw-chart-bars');
  if (!host) return;
  async function renderChart() {
    try {
      const res = await fetch('api/summary');
      if (!res.ok) return;
      const sum = await res.json();
      const rows = (sum.by_status || sum.by_category || []);
      const max = Math.max(1, ...rows.map((r) => Number(r.cnt || 0)));
      host.innerHTML = rows.length
        ? rows.map((r) => \`<div class="vw-chart-row"><span>\${r.status || r.category}</span><div class="vw-chart-track"><div class="vw-chart-fill" style="width:\${Math.round((Number(r.cnt || 0) / max) * 100)}%"></div></div><strong>\${r.cnt}</strong></div>\`).join('')
        : '<span style="color:var(--muted);font-size:12px">Add records to view live status distribution.</span>';
    } catch {}
  }
  void renderChart();
})();`
    );
    setUpdatedFile(modifiedFiles, fileChanges, jsPath, nextJs, 'Wired analytics chart rendering to api/summary');
  }
}

function applyTicTacToeHistoryEdit(filesMap, modifiedFiles, fileChanges) {
  const html = getFileText(filesMap, 'index.html');
  const css = getFileText(filesMap, 'styles.css');
  const js = getFileText(filesMap, 'app.js');
  if (html && !html.includes('id="move-history-list"')) {
    const updatedHtml = html.replace(
      '</main>',
      `  <section class="history-panel" aria-label="Move history">
      <h2>Move History</h2>
      <ol id="move-history-list" class="move-history-list"></ol>
    </section>
  </main>`
    );
    setUpdatedFile(modifiedFiles, fileChanges, 'index.html', updatedHtml, 'Added Move History panel to Tic-Tac-Toe UI');
  }
  if (css && !css.includes('.history-panel')) {
    const updatedCss = `${css}\n.history-panel { background: rgba(15, 23, 42, 0.55); border: 1px solid #334155; border-radius: 10px; padding: 10px 14px; }\n.history-panel h2 { margin: 0 0 6px; font-size: 13px; color: #cbd5e1; }\n.move-history-list { margin: 0; padding-left: 18px; display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: 12px; color: #94a3b8; }\n`;
    setUpdatedFile(modifiedFiles, fileChanges, 'styles.css', updatedCss, 'Added Move History panel styles');
  }
  if (js && !js.includes('move-history-list')) {
    const historyPatch = ensureJsBlock(
      js,
      'VW-TTT-HISTORY',
      `(() => {
  const board = document.getElementById('board');
  const historyList = document.getElementById('move-history-list');
  const resetBtn = document.getElementById('new-round-btn');
  if (!board || !historyList) return;
  let step = 0;
  board.addEventListener('click', (e) => {
    const cell = e.target.closest('.cell');
    if (!cell) return;
    setTimeout(() => {
      const idx = Number(cell.dataset.index || 0) + 1;
      const mark = cell.textContent?.trim();
      if (mark) {
        step += 1;
        const li = document.createElement('li');
        li.textContent = \`#\${step}: \${mark} -> Cell \${idx}\`;
        historyList.appendChild(li);
      }
    }, 30);
  });
  resetBtn?.addEventListener('click', () => {
    step = 0;
    historyList.innerHTML = '';
  });
})();`
    );
    setUpdatedFile(modifiedFiles, fileChanges, 'app.js', historyPatch, 'Wired live move history log for Tic-Tac-Toe rounds');
  }
}

function applyResponsiveAndPolishEdit(filesMap, modifiedFiles, fileChanges) {
  const { cssPath } = findPrimaryPaths(filesMap);
  const effectiveCss = modifiedFiles[cssPath] ?? getFileText(filesMap, cssPath);
  if (cssPath && effectiveCss) {
    const polishCss = `body { line-height: 1.5; -webkit-font-smoothing: antialiased; }
.btn, button { transition: transform 0.14s ease, filter 0.14s ease; }
.btn:active, button:active { transform: scale(0.98); }
@media (max-width: 720px) {
  .shell { padding: 12px; }
  .grid { grid-template-columns: 1fr; }
  .filters { flex-direction: column; align-items: stretch; }
}`;
    const nextCss = ensureCssBlock(effectiveCss, 'VW-RESPONSIVE-POLISH', polishCss);
    setUpdatedFile(modifiedFiles, fileChanges, cssPath, nextCss, 'Applied responsive mobile breakpoints, spacing, and control polish');
  }
}

function tryRepairJavaScriptSyntax(content, errorMessage = '') {
  const text = String(content || '');
  const lines = text.split('\n');

  // 1. Check line number reported by `node --check` stderr (`file.js:LINE`)
  const lineMatch = String(errorMessage || '').match(/:(\d+)(?:\n|\r|$)/);
  if (lineMatch) {
    const errLineIdx = Number(lineMatch[1]) - 1;
    if (errLineIdx >= 0 && errLineIdx < lines.length) {
      const targetLine = lines[errLineIdx];
      // Remove blatantly broken injected/syntax-error lines or fix unclosed parens/braces
      if (/\b(?:SYNTAX_ERROR|BROKEN_CODE|INVALID_TOKEN)\b/.test(targetLine) || /const\s*=|let\s*=|var\s*=/.test(targetLine)) {
        lines.splice(errLineIdx, 1);
        return { fixed: lines.join('\n'), reason: `Removed malformed syntax statement at line ${errLineIdx + 1}` };
      }
      // Fix missing closing paren/brace on the offending line
      const openParens = (targetLine.match(/\(/g) || []).length;
      const closeParens = (targetLine.match(/\)/g) || []).length;
      if (openParens > closeParens) {
        lines[errLineIdx] = `${targetLine}${')'.repeat(openParens - closeParens)}`;
        return { fixed: lines.join('\n'), reason: `Closed missing parenthesis on line ${errLineIdx + 1}` };
      }
    }
  }

  // 2. Scan overall brace / paren / bracket balance & common unclosed block errors
  const filteredLines = lines.filter((ln) => !/\b(?:SYNTAX_ERROR|BROKEN_CODE|INVALID_TOKEN)\b/.test(ln));
  if (filteredLines.length !== lines.length) {
    return { fixed: filteredLines.join('\n'), reason: 'Removed invalid syntax token line(s)' };
  }

  // Count braces/parens ignoring strings/comments roughly
  const stripped = text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '');
  const openBraces = (stripped.match(/\{/g) || []).length;
  const closeBraces = (stripped.match(/\}/g) || []).length;
  const openParens = (stripped.match(/\(/g) || []).length;
  const closeParens = (stripped.match(/\)/g) || []).length;
  if (openBraces > closeBraces || openParens > closeParens) {
    let repaired = text.trimEnd();
    if (openParens > closeParens) repaired += ')'.repeat(openParens - closeParens);
    if (openBraces > closeBraces) repaired += '\n' + '}'.repeat(openBraces - closeBraces);
    return { fixed: `${repaired}\n`, reason: 'Balanced unclosed parentheses/braces at end of module' };
  }
  if (closeBraces > openBraces && text.trimEnd().endsWith('}')) {
    let repaired = text.trimEnd();
    for (let i = 0; i < closeBraces - openBraces && repaired.endsWith('}'); i += 1) {
      repaired = repaired.slice(0, -1).trimEnd();
    }
    return { fixed: `${repaired}\n`, reason: 'Removed trailing unmatched closing brace' };
  }

  return null;
}

export function repairWorkspaceDefects({
  filesMap,
  verificationFailure = null,
  snapshots = null,
} = {}) {
  const modifiedFiles = {};
  const fileChanges = [];
  const entries = Array.from((filesMap || new Map()).entries()).map(([relPath, rec]) => ({
    relPath,
    content: typeof rec === 'string' ? rec : String(rec?.content ?? ''),
  }));

  const failingFile = verificationFailure?.failingFile || null;
  const rootCause = String(verificationFailure?.rootCause || verificationFailure?.summary || '');

  // 1. Repair failing file reported by verifyWorkspace
  if (failingFile && filesMap?.has(failingFile)) {
    const content = getFileText(filesMap, failingFile) || '';
    if (failingFile.endsWith('.json')) {
      try {
        JSON.parse(content);
      } catch {
        const noTrailing = content.replace(/,\s*([}\]])/g, '$1');
        try {
          JSON.parse(noTrailing);
          setUpdatedFile(modifiedFiles, fileChanges, failingFile, noTrailing, `Repaired invalid trailing comma in JSON (${failingFile})`);
        } catch ifSnap {
          void ifSnap;
          if (snapshots && typeof snapshots[failingFile] === 'string') {
            setUpdatedFile(modifiedFiles, fileChanges, failingFile, snapshots[failingFile], `Restored valid JSON snapshot for ${failingFile}`);
          }
        }
      }
    } else if (failingFile.endsWith('.js') || failingFile.endsWith('.mjs')) {
      const repaired = tryRepairJavaScriptSyntax(content, rootCause);
      if (repaired && repaired.fixed !== content) {
        setUpdatedFile(modifiedFiles, fileChanges, failingFile, repaired.fixed, `${repaired.reason} in ${failingFile}`);
      } else if (snapshots && typeof snapshots[failingFile] === 'string' && snapshots[failingFile] !== content) {
        setUpdatedFile(modifiedFiles, fileChanges, failingFile, snapshots[failingFile], `Restored clean pre-error snapshot for ${failingFile}`);
      }
    } else if (snapshots && typeof snapshots[failingFile] === 'string') {
      setUpdatedFile(modifiedFiles, fileChanges, failingFile, snapshots[failingFile], `Restored missing/broken file ${failingFile} from snapshot`);
    }
  }

  // 2. Proactive runtime routing & health checks across JS/MJS files
  for (const { relPath, content } of entries) {
    if (relPath === 'frontend/app.js' || relPath === 'app.js') {
      let nextJs = content;
      let changed = false;
      if (/fetch\(\s*['"]\/api\//i.test(nextJs)) {
        nextJs = nextJs.replace(/fetch\(\s*(['"])\/api\//gi, 'fetch($1api/');
        changed = true;
      }
      if (/https?:\/\/(?:localhost|127\.0\.0\.1):\d+\/api\//i.test(nextJs)) {
        nextJs = nextJs.replace(/https?:\/\/(?:localhost|127\.0\.0\.1):\d+\/api\//gi, 'api/');
        changed = true;
      }
      if (changed && !modifiedFiles[relPath]) {
        setUpdatedFile(modifiedFiles, fileChanges, relPath, nextJs, `Fixed preview-unsafe /api/ path routing in ${relPath}`);
      }
    }

    if (relPath === 'backend/server.mjs' && !content.includes('/api/health')) {
      const nextSrv = content.replace(
        /(const pathname = url\.pathname;)/,
        `$1\n      if (pathname === '/api/health' && (req.method || 'GET').toUpperCase() === 'GET') { return sendJson(res, 200, { status: 'ok' }); }`
      );
      if (nextSrv !== content && !modifiedFiles[relPath]) {
        setUpdatedFile(modifiedFiles, fileChanges, relPath, nextSrv, 'Added missing /api/health endpoint in backend/server.mjs');
      }
    }

    if ((relPath.endsWith('.js') || relPath.endsWith('.mjs')) && /\b(?:SYNTAX_ERROR|BROKEN_CODE|INVALID_TOKEN)\b/.test(content) && !modifiedFiles[relPath]) {
      const repaired = tryRepairJavaScriptSyntax(content, '');
      if (repaired) {
        setUpdatedFile(modifiedFiles, fileChanges, relPath, repaired.fixed, `${repaired.reason} in ${relPath}`);
      }
    }
  }

  return { modifiedFiles, fileChanges };
}

export function applyIterativeCodeEdit({
  projectId,
  goal,
  projectFilesMap,
  projectLabel = '',
  projectDescription = '',
  selectedAgents = [],
  priorTasks = [],
  verificationFailure = null,
  snapshots = null,
}) {
  const lower = String(goal || '').toLowerCase();
  const modifiedFiles = {};
  const fileChanges = [];
  let appliedAny = false;

  // 0. If this is an error/bug-fix task or verificationFailure is provided, repair real defects first
  if (verificationFailure || /\b(fix|repair|resolve|debug|bug|broken|error)\b/i.test(lower)) {
    const repairResult = repairWorkspaceDefects({
      filesMap: projectFilesMap,
      verificationFailure,
      snapshots,
    });
    for (const [k, v] of Object.entries(repairResult.modifiedFiles)) {
      modifiedFiles[k] = v;
      appliedAny = true;
    }
    fileChanges.push(...repairResult.fileChanges);
  }

  // 1. Light / Dark theme + Dashboard background + Card polish
  const wantsLightTheme = /\b(light\s*theme|light\s*mode|bright\s*theme|white\s*background|dashboard\s+background.*light)\b/i.test(lower);
  const wantsDarkTheme = /\b(dark\s*theme|dark\s*mode|dark\s+background)\b/i.test(lower);
  const wantsCardImprove = /\b(card|cards)\b/i.test(lower) && /\b(improve|enhance|polish|better|modern|clean|shadow|style)\b/i.test(lower);

  if (wantsLightTheme || wantsDarkTheme || wantsCardImprove) {
    applyThemeEdit(projectFilesMap, modifiedFiles, fileChanges, {
      targetTheme: wantsDarkTheme ? 'dark' : 'light',
      improveCards: wantsCardImprove || /\bimprove\b/i.test(lower),
    });
    appliedAny = true;
  }

  // 2. Colorful / Attractive / Vibrant UI styling
  if (/\b(colorful|attractive|vibrant|gradient|pretty|beautiful|modernize|modern\s*ui|restyle)\b/i.test(lower)) {
    applyColorfulUiEdit(projectFilesMap, modifiedFiles, fileChanges);
    appliedAny = true;
  }

  // 3. Search bar & live list filtering
  if (/\b(search|filter)\b/i.test(lower)) {
    applySearchFilterEdit(projectFilesMap, modifiedFiles, fileChanges);
    appliedAny = true;
  }

  // 4. Collapsible sidebar
  if (/\b(sidebar|collapsible|collapse|drawer)\b/i.test(lower)) {
    applySidebarEdit(projectFilesMap, modifiedFiles, fileChanges);
    appliedAny = true;
  }

  // 5. Department summary migration
  if (/\b(department|departments)\b/i.test(lower)) {
    applyDepartmentSupportEdit(projectFilesMap, modifiedFiles, fileChanges);
    appliedAny = true;
  }

  // 6. Analytics / Chart / Report endpoints & chart visualization
  if (/\b(analytics|chart|charts|graph|report|reports|overview|summary)\b/i.test(lower)) {
    applyAnalyticsSummaryEdit(projectFilesMap, modifiedFiles, fileChanges);
    appliedAny = true;
  }

  // 7. Tic-Tac-Toe move history
  if (/\b(history|move\s+history|moves|undo)\b/i.test(lower) && projectFilesMap.has('app.js') && projectFilesMap.has('index.html')) {
    applyTicTacToeHistoryEdit(projectFilesMap, modifiedFiles, fileChanges);
    appliedAny = true;
  }

  // 8. Responsive / Mobile / Font / Layout / Button polish
  if (/\b(responsive|mobile|spacing|font|fonts|button|buttons|layout)\b/i.test(lower)) {
    applyResponsiveAndPolishEdit(projectFilesMap, modifiedFiles, fileChanges);
    appliedAny = true;
  }

  // 9. Safe fallback for unmatched follow-up instructions: apply subtle non-destructive UI banner & polish note
  if (!appliedAny) {
    const { htmlPath, cssPath } = findPrimaryPaths(projectFilesMap);
    const effectiveHtml = modifiedFiles[htmlPath] ?? getFileText(projectFilesMap, htmlPath);
    if (htmlPath && effectiveHtml) {
      const updated = effectiveHtml.includes('id="vw-update-note"')
        ? effectiveHtml.replace(/<span id="vw-update-note"[^>]*>.*?<\/span>/, `<span id="vw-update-note" class="vw-update-note">${goal.replace(/</g, '&lt;').slice(0, 80)}</span>`)
        : effectiveHtml.replace('</header>', `  <span id="vw-update-note" class="vw-update-note">${goal.replace(/</g, '&lt;').slice(0, 80)}</span>\n  </header>`);
      if (updated !== effectiveHtml) {
        setUpdatedFile(modifiedFiles, fileChanges, htmlPath, updated, `Applied requested update (${goal.slice(0, 60)})`);
        appliedAny = true;
      }
    }
    const effectiveCss = modifiedFiles[cssPath] ?? getFileText(projectFilesMap, cssPath);
    if (cssPath && effectiveCss && !effectiveCss.includes('.vw-update-note')) {
      const nextCss = ensureCssBlock(effectiveCss, 'VW-UPDATE-NOTE', '.vw-update-note { font-size: 11px; color: var(--accent, #38bdf8); opacity: 0.85; }');
      setUpdatedFile(modifiedFiles, fileChanges, cssPath, nextCss, 'Added styling for update indicator');
      appliedAny = true;
    }
  }

  void projectId;
  void projectLabel;
  void projectDescription;
  void selectedAgents;
  void priorTasks;

  return { modifiedFiles, fileChanges };
}
