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
    clearAllStores();
    if (server) {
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

    // Verify debugger was skipped since no failure occurred
    const skippedDbg = done.subtasks.find((s) => s.agent === 'debugger');
    assert.equal(skippedDbg?.status, 'skipped');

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
});

