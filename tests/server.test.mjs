import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  app,
  clearAllStores,
  loadChromaVectors,
  loadSeedRagDocs,
  runtimeManager,
  seedInitialWorkspace,
} from '../server.js';

let server;
let baseUrl = '';

async function apiJson(route, options = {}) {
  const res = await fetch(`${baseUrl}${route}`, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, data: json, raw: text };
}

async function pollTaskUntil(taskId, predicate, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const { status, data } = await apiJson(`/api/v1/tasks/${encodeURIComponent(taskId)}`);
    if (status === 200 && predicate(data)) {
      return data;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  const latest = await apiJson(`/api/v1/tasks/${encodeURIComponent(taskId)}`);
  throw new Error(`Timed out waiting for task ${taskId}. Latest status: ${latest.data?.status}`);
}

describe('VOIDWALKER Express API & Orchestration Integration Tests', () => {
  before(async () => {
    clearAllStores();
    loadChromaVectors();
    loadSeedRagDocs();
    seedInitialWorkspace();

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await runtimeManager.stopAll();
    clearAllStores();
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('reports honest development_simulation metadata on /api/v1/health and idle baseline agents', async () => {
    const health = await apiJson('/api/v1/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.runtime_mode, 'development_simulation');
    assert.equal(health.data.is_simulated, true);
    assert.equal(health.data.ollama_status, 'unavailable');
    assert.match(health.data.simulation_notice, /qwen3:4b/);

    const agents = await apiJson('/api/v1/agents');
    assert.equal(agents.status, 200);
    assert.equal(agents.data.agents.length, 8);
    assert.equal(agents.data.active_agent, null);
    for (const ag of agents.data.agents) {
      assert.notEqual(ag.status, 'running');
      assert.notEqual(ag.status, 'active');
    }
  });

  it('supports project creation with distinct prj_ IDs, soft delete, trash restore, and permanent delete', async () => {
    const created = await apiJson('/api/v1/projects', {
      method: 'POST',
      body: JSON.stringify({ name: 'Attendance Portal', description: 'Term 2 pilot' }),
    });
    assert.equal(created.status, 200);
    assert.match(created.data.project_id, /^prj_[a-f0-9]{8}$/);
    assert.equal(created.data.label, 'Attendance Portal');
    assert.notEqual(created.data.project_id, created.data.label);

    const projectId = created.data.project_id;

    // Soft delete moves to trash
    const softDel = await apiJson(`/api/v1/projects/${projectId}`, { method: 'DELETE' });
    assert.equal(softDel.status, 200);
    assert.equal(softDel.data.status, 'deleted');

    const trash = await apiJson('/api/v1/projects/trash');
    assert.equal(trash.status, 200);
    assert.ok(trash.data.some((p) => p.project_id === projectId));

    // Restore brings back to active projects
    const restored = await apiJson(`/api/v1/projects/${projectId}/restore`, { method: 'POST' });
    assert.equal(restored.status, 200);
    const active = await apiJson('/api/v1/projects');
    assert.ok(active.data.some((p) => p.project_id === projectId));

    // Soft delete again then permanent delete removes completely
    await apiJson(`/api/v1/projects/${projectId}`, { method: 'DELETE' });
    const permDel = await apiJson(`/api/v1/projects/${projectId}?permanent=true`, { method: 'DELETE' });
    assert.equal(permDel.status, 200);
    assert.equal(permDel.data.status, 'permanently_deleted');

    const trashAfter = await apiJson('/api/v1/projects/trash');
    assert.ok(!trashAfter.data.some((p) => p.project_id === projectId));
  });

  it('blocks path traversal on workspace file endpoints', async () => {
    const res = await fetch(`${baseUrl}/api/v1/projects/Student_Attendance_System/files/..%2F..%2Fpackage.json`);
    assert.equal(res.status, 403);

    const postRes = await apiJson('/api/v1/projects/Student_Attendance_System/files', {
      method: 'POST',
      body: JSON.stringify({ name: '../evil.py', content: 'print(1)' }),
    });
    assert.equal(postRes.status, 400);
  });

  it('validates and executes manual agent selection accurately', async () => {
    const emptyManual = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: 'Student_Attendance_System',
        original_task: 'Analyze system',
        execution_mode: 'manual',
        selected_agents: [],
      }),
    });
    assert.equal(emptyManual.status, 400);

    const badAgent = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: 'Student_Attendance_System',
        original_task: 'Analyze system',
        execution_mode: 'manual',
        selected_agents: ['unknown_agent'],
      }),
    });
    assert.equal(badAgent.status, 400);

    const created = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: 'Student_Attendance_System',
        original_task: 'Design schema for attendance subsystem',
        execution_mode: 'manual',
        selected_agents: ['planner', 'architect'],
      }),
    });
    assert.equal(created.status, 200);
    assert.equal(created.data.execution_mode, 'manual');
    assert.deepEqual(created.data.selected_agents, ['planner', 'architect']);

    const done = await pollTaskUntil(created.data.task_id, (t) => t.status === 'completed');
    const ranAgents = done.agent_activity.map((a) => a.agent);
    assert.deepEqual(ranAgents, ['planner', 'architect']);
  });

  it('runs autonomous Student Attendance workflow end-to-end and generates valid Python SQLite code', async () => {
    const createdProj = await apiJson('/api/v1/projects', {
      method: 'POST',
      body: JSON.stringify({ name: 'Attendance Demo Workspace', description: 'Final demo' }),
    });
    const projectId = createdProj.data.project_id;

    const taskRes = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: projectId,
        original_task: 'Build a Student Attendance Management System with teacher login and daily attendance SQLite storage',
        execution_mode: 'autonomous',
      }),
    });
    assert.equal(taskRes.status, 200);
    const taskId = taskRes.data.task_id;

    const done = await pollTaskUntil(taskId, (t) => t.status === 'completed');
    assert.ok(done.generated_files.includes('student_attendance.py'));
    assert.ok(done.generated_files.includes('test_student_attendance.py'));

    // Verify debugger ran a proactive diagnostic sweep instead of sitting skipped/idle
    const dbgSubtask = done.subtasks.find((s) => s.agent === 'debugger');
    assert.equal(dbgSubtask?.status, 'completed');
    assert.ok(done.agent_activity.some((a) => a.agent === 'debugger' && a.status === 'completed'));
    const agentsAfter = await apiJson('/api/v1/agents');
    const dbgState = agentsAfter.data.agents.find((a) => a.id === 'debugger');
    assert.ok(dbgState && dbgState.runs >= 1 && dbgState.successes >= 1 && dbgState.last_output.length > 0);

    // Fetch generated Python files and execute them inside a temporary directory
    const codeFile = await apiJson(`/api/v1/projects/${projectId}/files/student_attendance.py`);
    const testFile = await apiJson(`/api/v1/projects/${projectId}/files/test_student_attendance.py`);
    assert.equal(codeFile.status, 200);
    assert.equal(testFile.status, 200);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vw-attendance-'));
    try {
      fs.writeFileSync(path.join(tmpDir, 'student_attendance.py'), codeFile.raw, 'utf8');
      fs.writeFileSync(path.join(tmpDir, 'test_student_attendance.py'), testFile.raw, 'utf8');
      execFileSync(
        'python3',
        [
          '-c',
          'import test_student_attendance as t; t.test_attendance_workflow(); print("PY_OK")',
        ],
        { cwd: tmpDir, encoding: 'utf8' }
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    // Verify timeline excludes heartbeats and filters by project_id & task_id
    const tl = await apiJson(`/api/v1/timeline?project_id=${projectId}&task_id=${taskId}&order=asc`);
    assert.equal(tl.status, 200);
    assert.ok(tl.data.events.length >= 2);
    assert.ok(tl.data.events.every((e) => e.type !== 'heartbeat' && e.project_id === projectId && e.task_id === taskId));
  });

  it('pauses at human approval gate on sensitive operations and handles approve & reject', async () => {
    const taskApprove = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: 'Student_Attendance_System',
        original_task: 'Deploy attendance report service to production',
        execution_mode: 'autonomous',
      }),
    });
    assert.equal(taskApprove.status, 200);
    const gated = await pollTaskUntil(taskApprove.data.task_id, (t) => t.status === 'awaiting_approval');
    assert.ok(gated.approval_id);

    const apprList = await apiJson('/api/v1/approvals');
    const pendingItem = apprList.data.pending.find((a) => a.approval_id === gated.approval_id);
    assert.ok(pendingItem);
    assert.ok(pendingItem.reason && pendingItem.reason.length > 10);

    const approved = await apiJson('/api/v1/approvals/approve', {
      method: 'POST',
      body: JSON.stringify({ approval_id: gated.approval_id, note: 'Approved for release' }),
    });
    assert.equal(approved.status, 200);

    const resumed = await pollTaskUntil(taskApprove.data.task_id, (t) => t.status === 'completed');
    assert.equal(resumed.status, 'completed');

    // Rejection path
    const taskReject = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: 'Student_Attendance_System',
        original_task: 'Drop production audit table',
        execution_mode: 'autonomous',
      }),
    });
    const gated2 = await pollTaskUntil(taskReject.data.task_id, (t) => t.status === 'awaiting_approval');
    const rejRes = await apiJson('/api/v1/approvals/reject', {
      method: 'POST',
      body: JSON.stringify({ approval_id: gated2.approval_id, note: 'Destructive action denied' }),
    });
    assert.equal(rejRes.status, 200);

    const failedTask = await apiJson(`/api/v1/tasks/${taskReject.data.task_id}`);
    assert.equal(failedTask.data.status, 'failed');
    assert.match(failedTask.data.error, /Approval rejected/);
  });

  it('triggers bounded Debugger self-correction on failure and supports RAG indexing & search', async () => {
    const taskRes = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: 'Student_Attendance_System',
        original_task: 'Implement attendance helper',
        execution_mode: 'autonomous',
        simulate_failure: true,
      }),
    });
    const done = await pollTaskUntil(taskRes.data.task_id, (t) => t.status === 'completed');
    assert.ok(done.diagnosis);
    assert.equal(done.diagnosis.retry_count, 1);

    const idxRes = await apiJson('/api/v1/memory/index', {
      method: 'POST',
      body: JSON.stringify({
        content: 'Attendance summaries round rate percentages to two decimal places.',
        document_type: 'conventions',
        agent_name: 'architect',
        project_id: 'Student_Attendance_System',
      }),
    });
    assert.equal(idxRes.status, 200);

    const searchRes = await apiJson('/api/v1/memory/search?q=attendance+decimal+places');
    assert.equal(searchRes.status, 200);
    assert.ok(searchRes.data.results.some((d) => d.id === idxRes.data.document.id));

    // Verify project_id filtering on /api/v1/memory/search
    const otherProjNote = await apiJson('/api/v1/memory/index', {
      method: 'POST',
      body: JSON.stringify({
        content: 'Decimal precision policy for finance ledger.',
        document_type: 'conventions',
        agent_name: 'architect',
        project_id: 'prj_other_demo',
      }),
    });
    assert.equal(otherProjNote.status, 200);

    const filteredSearch = await apiJson(
      '/api/v1/memory/search?q=decimal&project_id=Student_Attendance_System'
    );
    assert.equal(filteredSearch.status, 200);
    assert.ok(filteredSearch.data.results.some((d) => d.id === idxRes.data.document.id));
    assert.ok(!filteredSearch.data.results.some((d) => d.id === otherProjNote.data.document.id));
  });

  it('reads, validates, and persists user profile details via /api/v1/profile', async () => {
    const initial = await apiJson('/api/v1/profile');
    assert.equal(initial.status, 200);
    assert.ok(initial.data.name);
    assert.ok(initial.data.email);

    const invalid = await apiJson('/api/v1/profile', {
      method: 'PATCH',
      body: JSON.stringify({ name: '   ' }),
    });
    assert.equal(invalid.status, 400);

    const updated = await apiJson('/api/v1/profile', {
      method: 'PATCH',
      body: JSON.stringify({
        name: 'Dhruva Devaiah P M',
        email: 'dhruvadevaiahpm@gmail.com',
        role: 'Lead Engineer',
        organization: 'Academic Demo Workspace',
        bio: 'Autonomous multi-agent orchestration showcase.',
      }),
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.data.role, 'Lead Engineer');

    const fetched = await apiJson('/api/v1/profile');
    assert.equal(fetched.status, 200);
    assert.equal(fetched.data.name, 'Dhruva Devaiah P M');
    assert.equal(fetched.data.organization, 'Academic Demo Workspace');
  });

  it('exports valid extractable ZIP archives with exclusions, nested paths, and 400 on empty workspaces', async () => {
    // Empty workspace c9c02de4 must return 400 instead of generating a fake README ZIP
    const emptyRes = await fetch(`${baseUrl}/api/v1/projects/c9c02de4/export`);
    assert.equal(emptyRes.status, 400);

    const missingRes = await fetch(`${baseUrl}/api/v1/projects/prj_unknown_999/export`);
    assert.equal(missingRes.status, 404);

    const projRes = await apiJson('/api/v1/projects', {
      method: 'POST',
      body: JSON.stringify({ name: 'ZIP Export Demo App', description: 'Nested & filtered export test' }),
    });
    assert.equal(projRes.status, 200);
    const projectId = projRes.data.project_id;

    // Add valid nested files and files with spaces
    await apiJson(`/api/v1/projects/${projectId}/files`, {
      method: 'POST',
      body: JSON.stringify({ name: 'index.html', content: '<h1>ZIP Demo</h1>\n' }),
    });
    await apiJson(`/api/v1/projects/${projectId}/files`, {
      method: 'POST',
      body: JSON.stringify({ name: 'assets/styles/main app.css', content: 'body { margin: 0; }\n' }),
    });
    // Add files that should be excluded by ZIP filter
    await apiJson(`/api/v1/projects/${projectId}/files`, {
      method: 'POST',
      body: JSON.stringify({ name: '.env', content: 'SECRET_TOKEN=123\n' }),
    });
    await apiJson(`/api/v1/projects/${projectId}/files`, {
      method: 'POST',
      body: JSON.stringify({ name: 'node_modules/pkg/index.js', content: 'ignored' }),
    });

    const exportRes = await fetch(`${baseUrl}/api/v1/projects/${projectId}/export`);
    assert.equal(exportRes.status, 200);
    assert.match(exportRes.headers.get('content-disposition') || '', /filename="ZIP_Export_Demo_App\.zip"/);
    assert.equal(exportRes.headers.get('x-export-file-count'), '2');

    const zipBuffer = Buffer.from(await exportRes.arrayBuffer());
    assert.ok(zipBuffer.length > 22);
    assert.equal(zipBuffer.subarray(0, 4).toString('binary'), 'PK\x03\x04');

    // Verify integrity and extraction using Python zipfile
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vw-zip-test-'));
    try {
      const zipPath = path.join(tmpDir, 'export.zip');
      const extractDir = path.join(tmpDir, 'out');
      fs.writeFileSync(zipPath, zipBuffer);
      const out = execFileSync(
        'python3',
        [
          '-c',
          [
            'import zipfile, json, sys',
            'zp, ed = sys.argv[1], sys.argv[2]',
            'with zipfile.ZipFile(zp, "r") as zf:',
            '    assert zf.testzip() is None',
            '    names = sorted(zf.namelist())',
            '    zf.extractall(ed)',
            'print(json.dumps(names))',
          ].join('\n'),
          zipPath,
          extractDir,
        ],
        { encoding: 'utf8' }
      );
      const names = JSON.parse(out);
      assert.deepEqual(names, [
        `${projectId}/assets/styles/main app.css`,
        `${projectId}/index.html`,
      ]);
      const cssExtracted = fs.readFileSync(
        path.join(extractDir, projectId, 'assets', 'styles', 'main app.css'),
        'utf8'
      );
      assert.equal(cssExtracted, 'body { margin: 0; }\n');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('generates Tic-Tac-Toe app, enforces preview security, and runs Start/Restart/Stop preview lifecycle', async () => {
    const createdProj = await apiJson('/api/v1/projects', {
      method: 'POST',
      body: JSON.stringify({ name: 'Tic Tac Toe Game', description: 'Interactive browser game' }),
    });
    assert.equal(createdProj.status, 200);
    const projectId = createdProj.data.project_id;

    // Missing index.html returns 400 when attempting to start preview
    const missingStart = await apiJson(`/api/v1/projects/${projectId}/preview/start`, { method: 'POST' });
    assert.equal(missingStart.status, 400);

    // Run multi-agent task to build Tic-Tac-Toe
    const taskRes = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: projectId,
        original_task: 'Create a playable Tic-Tac-Toe game with HTML, CSS, and JavaScript',
        execution_mode: 'autonomous',
      }),
    });
    assert.equal(taskRes.status, 200);

    const done = await pollTaskUntil(taskRes.data.task_id, (t) => t.status === 'completed');
    assert.ok(done.generated_files.includes('index.html'));
    assert.ok(done.generated_files.includes('styles.css'));
    assert.ok(done.generated_files.includes('app.js'));

    // Add a non-static file to verify static preview blocks it
    await apiJson(`/api/v1/projects/${projectId}/files`, {
      method: 'POST',
      body: JSON.stringify({ name: 'helper.py', content: 'print("secret")' }),
    });

    const startRes = await apiJson(`/api/v1/projects/${projectId}/preview/start`, { method: 'POST' });
    assert.equal(startRes.status, 200);
    assert.equal(startRes.data.status, 'running');
    assert.equal(startRes.data.project_type, 'static_html');

    const htmlRes = await fetch(`${baseUrl}/api/v1/projects/${projectId}/preview/app/`);
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.headers.get('content-type') || '', /text\/html/);
    const htmlText = await htmlRes.text();
    assert.match(htmlText, /Tic-Tac-Toe/);

    const cssRes = await fetch(`${baseUrl}/api/v1/projects/${projectId}/preview/app/styles.css`);
    assert.equal(cssRes.status, 200);
    assert.match(cssRes.headers.get('content-type') || '', /text\/css/);

    const jsRes = await fetch(`${baseUrl}/api/v1/projects/${projectId}/preview/app/app.js`);
    assert.equal(jsRes.status, 200);
    assert.match(jsRes.headers.get('content-type') || '', /javascript/);
    const jsText = await jsRes.text();
    assert.match(jsText, /WIN_LINES/);

    // Security: disallowed script (.py) & traversal must be blocked (403)
    const blockedPy = await fetch(`${baseUrl}/api/v1/projects/${projectId}/preview/app/helper.py`);
    assert.equal(blockedPy.status, 403);
    const blockedTrav = await fetch(`${baseUrl}/api/v1/projects/${projectId}/preview/app/..%2Fpackage.json`);
    assert.equal(blockedTrav.status, 403);

    const restartRes = await apiJson(`/api/v1/projects/${projectId}/preview/restart`, { method: 'POST' });
    assert.equal(restartRes.status, 200);
    assert.equal(restartRes.data.restart_count, 1);

    const stopRes = await apiJson(`/api/v1/projects/${projectId}/preview/stop`, { method: 'POST' });
    assert.equal(stopRes.status, 200);
    assert.equal(stopRes.data.status, 'stopped');

    const stoppedApp = await fetch(`${baseUrl}/api/v1/projects/${projectId}/preview/app/`);
    assert.equal(stoppedApp.status, 409);
  });

  it('stores, lists, and downloads binary base64 .zip workspace files while excluding nested zips from /export', async () => {
    const projRes = await apiJson('/api/v1/projects', {
      method: 'POST',
      body: JSON.stringify({ name: 'Archive Host App', description: 'Binary ZIP workspace test' }),
    });
    assert.equal(projRes.status, 200);
    const projectId = projRes.data.project_id;

    // Build a valid minimal ZIP using Python zipfile and upload via base64
    const b64Zip = execFileSync(
      'python3',
      [
        '-c',
        [
          'import io, zipfile, base64',
          'buf = io.BytesIO()',
          'with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:',
          '    zf.writestr("sample-app/index.html", "<h1>Hello</h1>")',
          'print(base64.b64encode(buf.getvalue()).decode("ascii"))',
        ].join('\n'),
      ],
      { encoding: 'utf8' }
    ).trim();

    await apiJson(`/api/v1/projects/${projectId}/files`, {
      method: 'POST',
      body: JSON.stringify({ name: 'index.html', content: '<h1>Host</h1>' }),
    });
    const zipUpload = await apiJson(`/api/v1/projects/${projectId}/files`, {
      method: 'POST',
      body: JSON.stringify({ name: 'sample-app.zip', content: b64Zip, encoding: 'base64' }),
    });
    assert.equal(zipUpload.status, 200);

    const listRes = await apiJson(`/api/v1/projects/${projectId}/files`);
    assert.equal(listRes.status, 200);
    const zipEntry = listRes.data.find((f) => f.name === 'sample-app.zip');
    assert.ok(zipEntry);
    assert.equal(zipEntry.ext, 'zip');

    const dlRes = await fetch(`${baseUrl}/api/v1/projects/${projectId}/files/sample-app.zip?download=1`);
    assert.equal(dlRes.status, 200);
    assert.match(dlRes.headers.get('content-type') || '', /application\/zip/);
    const dlBuf = Buffer.from(await dlRes.arrayBuffer());
    assert.equal(dlBuf.toString('base64'), b64Zip);

    // /export must exclude nested *.zip files
    const expRes = await fetch(`${baseUrl}/api/v1/projects/${projectId}/export`);
    assert.equal(expRes.status, 200);
    assert.equal(expRes.headers.get('x-export-file-count'), '1');
  });

  it('generates static HTML/CSS/JS apps without crashing and recovers cleanly from malformed JSON', async () => {
    const badJsonRes = await fetch(`${baseUrl}/api/v1/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid json',
    });
    assert.equal(badJsonRes.status, 400);

    const genericProj = await apiJson('/api/v1/projects', {
      method: 'POST',
      body: JSON.stringify({ name: 'Landing Page', description: 'Static web test' }),
    });
    assert.equal(genericProj.status, 200);
    const genericTask = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: genericProj.data.project_id,
        original_task: 'Create an index.html landing page',
        execution_mode: 'autonomous',
      }),
    });
    assert.equal(genericTask.status, 200);
    const genericDone = await pollTaskUntil(genericTask.data.task_id, (t) => t.status === 'completed');
    assert.ok(genericDone.generated_files.includes('index.html'));

    const facProj = await apiJson('/api/v1/projects', {
      method: 'POST',
      body: JSON.stringify({ name: 'Faculty Attendance Management System', description: 'Attendance web preview' }),
    });
    assert.equal(facProj.status, 200);
    const facTask = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: facProj.data.project_id,
        original_task: 'create the index.html file for this project',
        execution_mode: 'autonomous',
      }),
    });
    const facDone = await pollTaskUntil(facTask.data.task_id, (t) => t.status === 'completed');
    assert.ok(facDone.generated_files.includes('index.html'));
    assert.ok(facDone.generated_files.includes('app.js'));

    const startRes = await apiJson(`/api/v1/projects/${facProj.data.project_id}/preview/start`, { method: 'POST' });
    assert.equal(startRes.status, 200);
    const htmlRes = await fetch(`${baseUrl}/api/v1/projects/${facProj.data.project_id}/preview/app/`);
    assert.equal(htmlRes.status, 200);
    const htmlText = await htmlRes.text();
    assert.match(htmlText, /Mark Daily Attendance/);
  });

  it('A/D: generates real architecture docs and truthful README on planning tasks with SSE anti-buffering headers', async () => {
    const projRes = await apiJson('/api/v1/projects', {
      method: 'POST',
      body: JSON.stringify({ name: 'Task_Manager_Arch', description: 'Task Management web app with backend API and PostgreSQL database' }),
    });
    assert.equal(projRes.status, 200);
    const projectId = projRes.data.project_id;

    // SSE headers must disable proxy buffering
    const sseController = new AbortController();
    const sseRes = await fetch(`${baseUrl}/api/v1/sse`, { signal: sseController.signal });
    assert.equal(sseRes.status, 200);
    assert.equal(sseRes.headers.get('x-accel-buffering'), 'no');
    assert.match(sseRes.headers.get('cache-control') || '', /no-transform/);
    sseController.abort();

    const taskRes = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: projectId,
        original_task: 'Design system architecture and planning documentation for a Task Management web app with REST API and database',
        execution_mode: 'autonomous',
      }),
    });
    assert.equal(taskRes.status, 200);
    assert.deepEqual(taskRes.data.selected_agents, ['planner', 'researcher', 'architect', 'reviewer', 'memory']);

    const done = await pollTaskUntil(taskRes.data.task_id, (t) => t.status === 'completed');
    assert.ok(done.generated_files.includes('docs/architecture/ARCHITECTURE.md'));
    assert.ok(done.generated_files.includes('docs/architecture/REQUIREMENTS.md'));
    assert.ok(done.generated_files.includes('docs/architecture/API_DESIGN.md'));
    assert.ok(done.generated_files.includes('docs/architecture/DATABASE_DESIGN.md'));
    assert.ok(done.generated_files.includes('README.md'));

    const filesRes = await apiJson(`/api/v1/projects/${projectId}/files`);
    const fileNames = filesRes.data.map((f) => f.name);
    assert.ok(fileNames.includes('docs/architecture/ARCHITECTURE.md'));
    assert.ok(fileNames.includes('docs/architecture/TESTING_PLAN.md'));
    assert.ok(fileNames.includes('README.md'));

    const readmeRes = await fetch(`${baseUrl}/api/v1/projects/${projectId}/files/README.md`);
    const readmeText = await readmeRes.text();
    assert.match(readmeText, /```mermaid/);
    assert.match(readmeText, /### Implemented/);
    assert.match(readmeText, /### Tested/);
    assert.match(readmeText, /### Planned/);
    assert.match(readmeText, /have not been executed yet/i);
  });

  it('B/E: omits irrelevant backend/DB docs for standalone browser games and isolates workspaces', async () => {
    const gameProj = await apiJson('/api/v1/projects', {
      method: 'POST',
      body: JSON.stringify({ name: 'Game_Arch_Isolation', description: 'Standalone Tic-Tac-Toe browser game' }),
    });
    const otherProj = await apiJson('/api/v1/projects', {
      method: 'POST',
      body: JSON.stringify({ name: 'Isolated_Sibling', description: 'Empty sibling project' }),
    });

    const taskRes = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: gameProj.data.project_id,
        original_task: 'Design architecture for a standalone Tic-Tac-Toe browser game',
        execution_mode: 'autonomous',
      }),
    });
    const done = await pollTaskUntil(taskRes.data.task_id, (t) => t.status === 'completed');
    assert.ok(done.generated_files.includes('docs/architecture/ARCHITECTURE.md'));
    assert.ok(!done.generated_files.includes('docs/architecture/DATABASE_DESIGN.md'));
    assert.ok(!done.generated_files.includes('docs/architecture/API_DESIGN.md'));

    const otherFiles = await apiJson(`/api/v1/projects/${otherProj.data.project_id}/files`);
    assert.equal(otherFiles.data.length, 0);
  });

  it('C: creates nested folders, prevents path traversal, and updates files without clobbering unrelated files', async () => {
    const projRes = await apiJson('/api/v1/projects', {
      method: 'POST',
      body: JSON.stringify({ name: 'Folder_Ops_Test', description: 'Folder & file isolation' }),
    });
    const projectId = projRes.data.project_id;

    const travFolder = await apiJson(`/api/v1/projects/${projectId}/folders`, {
      method: 'POST',
      body: JSON.stringify({ path: '../escape' }),
    });
    assert.equal(travFolder.status, 403);

    const okFolder = await apiJson(`/api/v1/projects/${projectId}/folders`, {
      method: 'POST',
      body: JSON.stringify({ path: 'docs/specs' }),
    });
    assert.equal(okFolder.status, 200);
    assert.ok(okFolder.data.folders.includes('docs'));
    assert.ok(okFolder.data.folders.includes('docs/specs'));

    await apiJson(`/api/v1/projects/${projectId}/files`, {
      method: 'POST',
      body: JSON.stringify({ name: 'docs/specs/v1.md', content: 'initial spec\n' }),
    });
    await apiJson(`/api/v1/projects/${projectId}/files`, {
      method: 'POST',
      body: JSON.stringify({ name: 'notes.txt', content: 'keep untouched\n' }),
    });
    await apiJson(`/api/v1/projects/${projectId}/files`, {
      method: 'POST',
      body: JSON.stringify({ name: 'docs/specs/v1.md', content: 'updated spec\n' }),
    });

    const notesRes = await fetch(`${baseUrl}/api/v1/projects/${projectId}/files/notes.txt`);
    assert.equal(await notesRes.text(), 'keep untouched\n');

    const foldersGet = await apiJson(`/api/v1/projects/${projectId}/folders`);
    assert.equal(foldersGet.status, 200);
    assert.ok(foldersGet.data.folders.includes('docs/specs'));
  });

  it('F: resumes paused approval task cleanly to generate docs/code without 502', async () => {
    const projRes = await apiJson('/api/v1/projects', {
      method: 'POST',
      body: JSON.stringify({ name: 'Approval_Docs_Flow', description: 'Gated execution verification' }),
    });
    const projectId = projRes.data.project_id;

    const taskRes = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: projectId,
        original_task: 'Build a small helper module with approval gate',
        execution_mode: 'autonomous',
        require_approval: true,
      }),
    });
    assert.equal(taskRes.status, 200);
    const taskId = taskRes.data.task_id;

    const paused = await pollTaskUntil(taskId, (t) => t.status === 'awaiting_approval');
    assert.ok(paused.approval_id);

    const apprRes = await apiJson('/api/v1/approvals/approve', {
      method: 'POST',
      body: JSON.stringify({ task_id: taskId, approval_id: paused.approval_id }),
    });
    assert.equal(apprRes.status, 200);

    const done = await pollTaskUntil(taskId, (t) => t.status === 'completed');
    assert.ok(done.generated_files.includes('docs/architecture/ARCHITECTURE.md'));
    assert.ok(done.generated_files.includes('README.md'));
  });

  it('G: handles natural-language architecture intents, Faculty Attendance ER/API docs, Frontend-only omission, update without duplicates, and approval modifications', async () => {
    // 1. Faculty Attendance Management System ("Design the complete system architecture.")
    const facProj = await apiJson('/api/v1/projects', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Faculty Attendance Management System',
        description: 'Portal for faculty roll call, student rosters, and attendance analytics reports',
      }),
    });
    assert.equal(facProj.status, 200);
    const facPid = facProj.data.project_id;

    const facTask = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: facPid,
        original_task: 'Design the complete system architecture.',
        execution_mode: 'autonomous',
      }),
    });
    assert.equal(facTask.status, 200);
    assert.deepEqual(facTask.data.selected_agents, ['planner', 'researcher', 'architect', 'reviewer', 'memory']);

    const facDone = await pollTaskUntil(facTask.data.task_id, (t) => t.status === 'completed');
    assert.ok(facDone.generated_files.includes('docs/architecture/ARCHITECTURE.md'));
    assert.ok(facDone.generated_files.includes('docs/architecture/API_DESIGN.md'));
    assert.ok(facDone.generated_files.includes('docs/architecture/DATABASE_DESIGN.md'));
    assert.ok(facDone.generated_files.includes('docs/architecture/SYSTEM_DIAGRAM.md'));
    assert.ok(facDone.architecture_review?.passed);

    const dbDocRes = await fetch(`${baseUrl}/api/v1/projects/${facPid}/files/docs/architecture/DATABASE_DESIGN.md`);
    const dbDocText = await dbDocRes.text();
    assert.match(dbDocText, /erDiagram/);
    assert.match(dbDocText, /FACULTY/);
    assert.match(dbDocText, /ATTENDANCE_RECORDS/);

    // 2. Update existing architecture cleanly without duplicates & preserve custom code file
    await apiJson(`/api/v1/projects/${facPid}/files`, {
      method: 'POST',
      body: JSON.stringify({ name: 'custom_keep.txt', content: 'preserve-me' }),
    });
    const updTask = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: facPid,
        original_task: 'Update the existing architecture based on the latest requirements.',
        execution_mode: 'autonomous',
      }),
    });
    assert.deepEqual(updTask.data.selected_agents, ['planner', 'researcher', 'architect', 'reviewer', 'memory']);
    await pollTaskUntil(updTask.data.task_id, (t) => t.status === 'completed');
    const facFilesRes = await apiJson(`/api/v1/projects/${facPid}/files`);
    const facNames = facFilesRes.data.map((f) => f.name);
    assert.ok(facNames.includes('custom_keep.txt'));
    assert.equal(facNames.filter((n) => /ARCHITECTURE\.md$/i.test(n)).length, 1);

    // 3. Frontend-only project omits backend/DB docs
    const feProj = await apiJson('/api/v1/projects', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Frontend Portfolio Site',
        description: 'Frontend-only static web portfolio dashboard with no backend',
      }),
    });
    const feTask = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: feProj.data.project_id,
        original_task: 'Create the architecture.',
        execution_mode: 'autonomous',
      }),
    });
    assert.deepEqual(feTask.data.selected_agents, ['planner', 'researcher', 'architect', 'reviewer', 'memory']);
    const feDone = await pollTaskUntil(feTask.data.task_id, (t) => t.status === 'completed');
    assert.ok(feDone.generated_files.includes('docs/architecture/ARCHITECTURE.md'));
    assert.ok(!feDone.generated_files.includes('docs/architecture/API_DESIGN.md'));
    assert.ok(!feDone.generated_files.includes('docs/architecture/DATABASE_DESIGN.md'));

    // 4. Human approval checkpoint with architecture_preview + Request Modifications loop
    const modProj = await apiJson('/api/v1/projects', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Approval Mod Check',
        description: 'Interactive frontend utility app',
      }),
    });
    const gated = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: modProj.data.project_id,
        original_task: 'Create the architecture and README.',
        execution_mode: 'autonomous',
        require_approval: true,
      }),
    });
    const paused = await pollTaskUntil(gated.data.task_id, (t) => t.status === 'awaiting_approval');
    assert.ok(paused.architecture_preview);
    assert.ok(paused.architecture_preview.system_diagram.includes('mermaid'));

    const modRes = await apiJson('/api/v1/approvals/modify', {
      method: 'POST',
      body: JSON.stringify({
        approval_id: paused.approval_id,
        feedback: 'Add LocalStorage persistence and REST API sync with SQLite database',
      }),
    });
    assert.equal(modRes.status, 200);
    assert.ok(modRes.data.approval.approval_id);
    assert.ok(modRes.data.approval.architecture_preview.needs_database);

    const apprFinal = await apiJson('/api/v1/approvals/approve', {
      method: 'POST',
      body: JSON.stringify({ approval_id: modRes.data.approval.approval_id }),
    });
    assert.equal(apprFinal.status, 200);
    const modDone = await pollTaskUntil(gated.data.task_id, (t) => t.status === 'completed');
    assert.ok(modDone.generated_files.includes('docs/architecture/DATABASE_DESIGN.md'));
  });

  it('H: supports file rename with collision/traversal guards and autonomous full-stack synthesis + isolated live preview + iterative edit', async () => {
    // 1. File rename validation, collision, and traversal safety
    const renProj = await apiJson('/api/v1/projects', {
      method: 'POST',
      body: JSON.stringify({ name: 'Rename Guard Project', description: 'Workspace rename checks' }),
    });
    assert.equal(renProj.status, 200);
    const renPid = renProj.data.project_id;

    await apiJson(`/api/v1/projects/${renPid}/files`, {
      method: 'POST',
      body: JSON.stringify({ name: 'draft.txt', content: 'hello rename' }),
    });
    await apiJson(`/api/v1/projects/${renPid}/files`, {
      method: 'POST',
      body: JSON.stringify({ name: 'existing.txt', content: 'occupied' }),
    });

    const travRen = await apiJson(`/api/v1/projects/${renPid}/files/rename`, {
      method: 'PATCH',
      body: JSON.stringify({ old_name: 'draft.txt', new_name: '../escape.txt' }),
    });
    assert.equal(travRen.status, 403);

    const collisionRen = await apiJson(`/api/v1/projects/${renPid}/files/rename`, {
      method: 'PATCH',
      body: JSON.stringify({ old_name: 'draft.txt', new_name: 'existing.txt' }),
    });
    assert.equal(collisionRen.status, 409);

    const missingRen = await apiJson(`/api/v1/projects/${renPid}/files/rename`, {
      method: 'PATCH',
      body: JSON.stringify({ old_name: 'nope.txt', new_name: 'renamed.txt' }),
    });
    assert.equal(missingRen.status, 404);

    const okRen = await apiJson(`/api/v1/projects/${renPid}/files/rename`, {
      method: 'PATCH',
      body: JSON.stringify({ old_name: 'draft.txt', new_name: 'notes/renamed.txt' }),
    });
    assert.equal(okRen.status, 200);
    assert.equal(okRen.data.name, 'notes/renamed.txt');

    // 2. Full-stack Faculty Attendance app synthesis, real verification logs, and isolated Node+SQLite preview proxy
    const fsProj = await apiJson('/api/v1/projects', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Faculty Attendance Portal',
        description: 'Full-stack attendance management with SQLite and dashboard',
      }),
    });
    assert.equal(fsProj.status, 200);
    const fsPid = fsProj.data.project_id;

    const buildTask = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: fsPid,
        original_task:
          'Build a modern Faculty Attendance Management System with a dashboard, faculty registration, daily attendance, attendance history and reports.',
        execution_mode: 'autonomous',
      }),
    });
    assert.equal(buildTask.status, 200);

    const built = await pollTaskUntil(buildTask.data.task_id, (t) => t.status === 'completed', 20000);
    assert.equal(built.build_stage, 'Completed');
    assert.equal(built.stack_type, 'node_fullstack');
    assert.ok(Array.isArray(built.verification_logs) && built.verification_logs.length > 0);
    assert.ok(Array.isArray(built.file_changes) && built.file_changes.length > 0);
    assert.ok(built.generated_files.includes('backend/server.mjs'));
    assert.ok(built.generated_files.includes('backend/db.mjs'));
    assert.ok(built.generated_files.includes('database/schema.sql'));
    assert.ok(built.generated_files.includes('frontend/index.html'));
    assert.ok(built.generated_files.includes('tests/app.test.mjs'));

    // Preserve a custom user file across iterative follow-up edits
    await apiJson(`/api/v1/projects/${fsPid}/files`, {
      method: 'POST',
      body: JSON.stringify({ name: 'custom_notes.txt', content: 'do-not-clobber' }),
    });

    // Start isolated Node.js full-stack preview
    const started = await apiJson(`/api/v1/projects/${fsPid}/preview/start`, { method: 'POST' });
    assert.equal(started.status, 200);
    assert.equal(started.data.status, 'running');
    assert.equal(started.data.stack_type, 'node_fullstack');
    assert.ok(started.data.port > 0);

    // Fetch SPA HTML via preview proxy and check base href injection
    const appHtmlRes = await fetch(`${baseUrl}/api/v1/projects/${fsPid}/preview/app/`);
    assert.equal(appHtmlRes.status, 200);
    const appHtml = await appHtmlRes.text();
    assert.match(appHtml, /<base href="\/api\/v1\/projects\/[^"]+\/preview\/app\/"/);

    // Verify full-stack SQLite API through reverse proxy (POST + GET)
    const createFacRes = await apiJson(`/api/v1/projects/${fsPid}/preview/app/api/faculty`, {
      method: 'POST',
      body: JSON.stringify({
        faculty_id: 'FAC-TEST-99',
        full_name: 'Dr. Kavya Rao',
        department: 'Computer Science',
        designation: 'Professor',
        email: 'kavya.rao@campus.edu',
      }),
    });
    assert.equal(createFacRes.status, 201);

    const listFacRes = await apiJson(`/api/v1/projects/${fsPid}/preview/app/api/faculty`);
    assert.equal(listFacRes.status, 200);
    assert.ok(listFacRes.data.faculty.some((f) => f.faculty_id === 'FAC-TEST-99'));

    const logsRes = await apiJson(`/api/v1/projects/${fsPid}/preview/logs`);
    assert.equal(logsRes.status, 200);
    assert.ok(Array.isArray(logsRes.data.logs));

    // Concurrent second preview (static Tic-Tac-Toe) running alongside node_fullstack
    const gameProj = await apiJson('/api/v1/projects', {
      method: 'POST',
      body: JSON.stringify({ name: 'Concurrent Game', description: 'Second simultaneous preview' }),
    });
    const gamePid = gameProj.data.project_id;
    const gameTask = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: gamePid,
        original_task: 'Build Tic-Tac-Toe web game',
        execution_mode: 'autonomous',
      }),
    });
    await pollTaskUntil(gameTask.data.task_id, (t) => t.status === 'completed');
    const gamePreview = await apiJson(`/api/v1/projects/${gamePid}/preview/start`, { method: 'POST' });
    assert.equal(gamePreview.status, 200);
    assert.equal(gamePreview.data.status, 'running');

    // Stop previews before iterative edit
    await apiJson(`/api/v1/projects/${gamePid}/preview/stop`, { method: 'POST' });
    await apiJson(`/api/v1/projects/${fsPid}/preview/stop`, { method: 'POST' });

    // 3. Iterative NL edit: switch to light theme & verify SQLite DB + custom_notes.txt remain intact
    const editTask = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: fsPid,
        original_task: 'Switch UI to light theme and add department summary report',
        execution_mode: 'autonomous',
      }),
    });
    assert.equal(editTask.status, 200);
    const edited = await pollTaskUntil(editTask.data.task_id, (t) => t.status === 'completed', 20000);
    assert.equal(edited.intent_analysis?.intentType, 'code_edit');

    const keepRes = await fetch(`${baseUrl}/api/v1/projects/${fsPid}/files/custom_notes.txt`);
    assert.equal(keepRes.status, 200);
    assert.equal(await keepRes.text(), 'do-not-clobber');

    const cssAfter = await fetch(`${baseUrl}/api/v1/projects/${fsPid}/files/frontend/styles.css`);
    assert.match(await cssAfter.text(), /#f8fafc/i);

    const restarted = await apiJson(`/api/v1/projects/${fsPid}/preview/start`, { method: 'POST' });
    assert.equal(restarted.status, 200);
    const listAfterEdit = await apiJson(`/api/v1/projects/${fsPid}/preview/app/api/faculty`);
    assert.equal(listAfterEdit.status, 200);
    assert.ok(listAfterEdit.data.faculty.some((f) => f.faculty_id === 'FAC-TEST-99'));

    await apiJson(`/api/v1/projects/${fsPid}/preview/stop`, { method: 'POST' });
  });

  it('I: executes all 10 autonomous app-builder acceptance scenarios including informal NL UI edits, post-run preview sync, real error repair, and project isolation', async () => {
    // Test 1: Simple task management app from scratch
    const projA = await apiJson('/api/v1/projects', {
      method: 'POST',
      body: JSON.stringify({
        name: 'TaskFlow Workspace',
        description: 'Modern task management web app with dashboard, sidebar, and REST API',
      }),
    });
    assert.equal(projA.status, 200);
    const pidA = projA.data.project_id;

    const t1 = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: pidA,
        original_task: 'Create a simple modern task management application.',
        execution_mode: 'autonomous',
        client_request_id: 'req-acc-1',
      }),
    });
    assert.equal(t1.status, 200);
    // Test 9b: Duplicate request protection via client_request_id
    const t1Dup = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: pidA,
        original_task: 'Create a simple modern task management application.',
        execution_mode: 'autonomous',
        client_request_id: 'req-acc-1',
      }),
    });
    assert.equal(t1Dup.status, 200);
    assert.equal(t1Dup.data.task_id, t1.data.task_id);

    const d1 = await pollTaskUntil(t1.data.task_id, (t) => t.status === 'completed', 25000);
    assert.equal(d1.lifecycle_stage, 'COMPLETED');
    assert.equal(d1.stack_type, 'node_fullstack');
    assert.ok(d1.generated_files.includes('backend/server.mjs'));
    assert.ok(d1.generated_files.includes('frontend/index.html'));
    assert.ok(d1.generated_files.includes('frontend/styles.css'));
    assert.ok(d1.generated_files.includes('frontend/app.js'));

    // Test 2: Informal UI enhancement ("Make the UI colorful and attractive.")
    const t2 = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: pidA,
        original_task: 'Make the UI colorful and attractive.',
        execution_mode: 'autonomous',
      }),
    });
    const d2 = await pollTaskUntil(t2.data.task_id, (t) => t.status === 'completed', 20000);
    assert.equal(d2.intent_analysis?.intentType, 'code_edit');
    assert.equal(d2.intent_analysis?.primaryIntent, 'IMPROVE');
    const css2 = await (await fetch(`${baseUrl}/api/v1/projects/${pidA}/files/frontend/styles.css`)).text();
    assert.match(css2, /linear-gradient/i);

    // Test 3: Add search bar ("Add a search bar to the task list.")
    const t3 = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: pidA,
        original_task: 'Add a search bar to the task list.',
        execution_mode: 'autonomous',
      }),
    });
    const d3 = await pollTaskUntil(t3.data.task_id, (t) => t.status === 'completed', 20000);
    assert.equal(d3.intent_analysis?.intentType, 'code_edit');
    const html3 = await (await fetch(`${baseUrl}/api/v1/projects/${pidA}/files/frontend/index.html`)).text();
    const js3 = await (await fetch(`${baseUrl}/api/v1/projects/${pidA}/files/frontend/app.js`)).text();
    assert.match(html3, /id="vw-search-input"/);
    assert.match(js3, /applyDomFilter/);

    // Test 4: Collapsible sidebar ("Make the sidebar collapsible.")
    const t4 = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: pidA,
        original_task: 'Make the sidebar collapsible.',
        execution_mode: 'autonomous',
      }),
    });
    const d4 = await pollTaskUntil(t4.data.task_id, (t) => t.status === 'completed', 20000);
    assert.equal(d4.intent_analysis?.intentType, 'code_edit');
    const html4 = await (await fetch(`${baseUrl}/api/v1/projects/${pidA}/files/frontend/index.html`)).text();
    const css4 = await (await fetch(`${baseUrl}/api/v1/projects/${pidA}/files/frontend/styles.css`)).text();
    const js4 = await (await fetch(`${baseUrl}/api/v1/projects/${pidA}/files/frontend/app.js`)).text();
    assert.match(html4, /id="sidebar-toggle-btn"/);
    assert.match(css4, /\.sidebar-collapsed/);
    assert.match(js4, /sidebar-toggle-btn/);

    // Test 5 & Test 10: Start Live Preview FIRST, verify live running API, then modify WHILE preview runs
    const runTask = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: pidA,
        original_task: 'Run the application.',
        execution_mode: 'autonomous',
      }),
    });
    const runDone = await pollTaskUntil(runTask.data.task_id, (t) => t.status === 'completed', 20000);
    assert.equal(runDone.intent_analysis?.intentType, 'run_preview');

    const prevStatus1 = await apiJson(`/api/v1/projects/${pidA}/preview/status`);
    assert.equal(prevStatus1.status, 200);
    assert.equal(prevStatus1.data.status, 'running');
    const initialVersion = prevStatus1.data.preview_version || 1;

    // Seed a SQLite record via preview proxy to verify SQLite survives live post-run edit
    const recSeed = await apiJson(`/api/v1/projects/${pidA}/preview/app/api/records`, {
      method: 'POST',
      body: JSON.stringify({
        record_code: 'REC-LIVE-01',
        name: 'Live Preview Persistence Check',
        category: 'Frontend',
        status: 'in_progress',
        metric_value: 5,
        extra_info: 'QA live check',
      }),
    });
    assert.equal(recSeed.status, 201);

    // Edit while preview is running
    const t5 = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: pidA,
        original_task: 'Change the dashboard background to a light theme and improve the cards.',
        execution_mode: 'autonomous',
      }),
    });
    const d5 = await pollTaskUntil(t5.data.task_id, (t) => t.status === 'completed', 20000);
    assert.equal(d5.intent_analysis?.intentType, 'code_edit');
    assert.ok((d5.preview_version || 0) > initialVersion);

    const prevStatus2 = await apiJson(`/api/v1/projects/${pidA}/preview/status`);
    assert.equal(prevStatus2.data.status, 'running');
    assert.ok(prevStatus2.data.preview_version > initialVersion);

    const liveHtmlRes = await fetch(`${baseUrl}/api/v1/projects/${pidA}/preview/app/`);
    assert.equal(liveHtmlRes.status, 200);
    assert.match(liveHtmlRes.headers.get('cache-control') || '', /no-store/);

    const liveCssRes = await fetch(`${baseUrl}/api/v1/projects/${pidA}/preview/app/styles.css`);
    assert.equal(liveCssRes.status, 200);
    const liveCssText = await liveCssRes.text();
    assert.match(liveCssText, /#f8fafc/i);
    assert.match(liveCssText, /box-shadow:/i);

    // Test 7: Consecutive edits all remain present simultaneously
    const liveHtmlText = await liveHtmlRes.text();
    assert.match(liveHtmlText, /id="vw-search-input"/);
    assert.match(liveHtmlText, /id="sidebar-toggle-btn"/);
    assert.match(liveCssText, /linear-gradient/i);
    assert.match(liveCssText, /\.sidebar-collapsed/);

    // Verify SQLite data survived post-run edit
    const recCheck = await apiJson(`/api/v1/projects/${pidA}/preview/app/api/records`);
    assert.equal(recCheck.status, 200);
    assert.ok(recCheck.data.records.some((r) => r.record_code === 'REC-LIVE-01'));

    // Test 6: Inject a real JS syntax error -> "Fix the error in the application." heals it cleanly & serves valid JS
    await apiJson(`/api/v1/projects/${pidA}/files`, {
      method: 'POST',
      body: JSON.stringify({
        name: 'frontend/app.js',
        content: `${js4}\nSYNTAX_ERROR(;`,
      }),
    });
    const t6 = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: pidA,
        original_task: 'Fix the error in the application.',
        execution_mode: 'autonomous',
      }),
    });
    const d6 = await pollTaskUntil(t6.data.task_id, (t) => t.status === 'completed', 25000);
    assert.equal(d6.lifecycle_stage, 'COMPLETED');
    const healedJs = await (await fetch(`${baseUrl}/api/v1/projects/${pidA}/preview/app/app.js`)).text();
    assert.ok(!healedJs.includes('SYNTAX_ERROR(;'));

    // Test 9a: Read-only EXPLAIN intent preserves files without mutating them
    const beforeExplainFiles = await apiJson(`/api/v1/projects/${pidA}/files`);
    const t9 = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: pidA,
        original_task: 'Explain how this application works.',
        execution_mode: 'autonomous',
      }),
    });
    const d9 = await pollTaskUntil(t9.data.task_id, (t) => t.status === 'completed', 20000);
    assert.equal(d9.intent_analysis?.intentType, 'explain');
    assert.ok(typeof d9.explanation === 'string' && d9.explanation.length > 20);
    const afterExplainFiles = await apiJson(`/api/v1/projects/${pidA}/files`);
    assert.equal(afterExplainFiles.data.length, beforeExplainFiles.data.length);

    // Test 8: Project isolation — separate Project B edits do not leak into Project A
    const projB = await apiJson('/api/v1/projects', {
      method: 'POST',
      body: JSON.stringify({ name: 'Isolated Static Project', description: 'Tic-Tac-Toe isolation target' }),
    });
    const pidB = projB.data.project_id;
    const tB = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: pidB,
        original_task: 'Build Tic-Tac-Toe web game',
        execution_mode: 'autonomous',
      }),
    });
    await pollTaskUntil(tB.data.task_id, (t) => t.status === 'completed', 20000);
    const filesA = await apiJson(`/api/v1/projects/${pidA}/files`);
    const filesB = await apiJson(`/api/v1/projects/${pidB}/files`);
    assert.ok(!filesA.data.some((f) => f.name === 'index.html'));
    assert.ok(filesB.data.some((f) => f.name === 'index.html'));

    await apiJson(`/api/v1/projects/${pidA}/preview/stop`, { method: 'POST' });
  });

  it('J: populates project architecture automatically after completion and serves GET/POST /projects/:id/architecture', async () => {
    const proj = await apiJson('/api/v1/projects', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Inventory Architecture Target',
        description: 'Warehouse inventory management app with suppliers and stock levels',
      }),
    });
    assert.equal(proj.status, 200);
    const pid = proj.data.project_id;

    const buildRes = await apiJson('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({
        project_id: pid,
        original_task: 'Build an inventory management application with supplier tracking and reports.',
        execution_mode: 'autonomous',
      }),
    });
    assert.equal(buildRes.status, 200);

    const completed = await pollTaskUntil(buildRes.data.task_id, (t) => t.status === 'completed', 25000);
    assert.ok(completed.architecture_preview, 'completed task should include architecture_preview');
    assert.ok(typeof completed.architecture_preview.architecture_style === 'string' && completed.architecture_preview.architecture_style.length > 0);
    assert.ok(typeof completed.architecture_preview.system_diagram === 'string' && completed.architecture_preview.system_diagram.includes('mermaid'));
    assert.ok(typeof completed.architecture_preview.component_diagram === 'string' && completed.architecture_preview.component_diagram.includes('mermaid'));
    assert.ok(Array.isArray(completed.architecture_preview.modules) && completed.architecture_preview.modules.length > 0);
    assert.ok(Array.isArray(completed.architecture_preview.actual_files) && completed.architecture_preview.actual_files.length > 0);
    assert.ok(completed.architecture_preview.tech_stack && completed.architecture_preview.tech_stack.frontend);

    const getArch = await apiJson(`/api/v1/projects/${pid}/architecture`);
    assert.equal(getArch.status, 200);
    assert.equal(getArch.data.project_id, pid);
    assert.ok(getArch.data.architecture);
    assert.ok(Array.isArray(getArch.data.architecture.actual_files) && getArch.data.architecture.actual_files.length > 0);

    const postArch = await apiJson(`/api/v1/projects/${pid}/architecture`, {
      method: 'POST',
      body: JSON.stringify({ goal: 'Sync full architecture docs for inventory app' }),
    });
    assert.equal(postArch.status, 200);
    assert.equal(postArch.data.has_docs, true);
    assert.ok(Array.isArray(postArch.data.architecture.doc_files) && postArch.data.architecture.doc_files.includes('docs/architecture/ARCHITECTURE.md'));

    const archDocRes = await fetch(`${baseUrl}/api/v1/projects/${pid}/files/docs/architecture/ARCHITECTURE.md`);
    assert.equal(archDocRes.status, 200);
    const archDocText = await archDocRes.text();
    assert.match(archDocText, /System Architecture/i);
  });
});



