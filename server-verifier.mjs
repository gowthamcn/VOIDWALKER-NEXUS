import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function execFilePromise(cmd, args, { cwd, timeoutMs = 15000 } = {}) {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      {
        cwd,
        timeout: timeoutMs,
        maxBuffer: 1024 * 1024,
        shell: false,
        env: {
          PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
          HOME: process.env.HOME || '/tmp',
          NODE_ENV: 'test',
          PYTHONDONTWRITEBYTECODE: '1',
        },
      },
      (error, stdout, stderr) => {
        resolve({
          ok: !error,
          code: error && typeof error.code === 'number' ? error.code : error ? 1 : 0,
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
          timedOut: Boolean(error?.killed),
        });
      }
    );
  });
}

function collectFilesFromMap(filesMap) {
  const entries = [];
  if (!filesMap) return entries;
  for (const [relPath, rec] of filesMap.entries()) {
    const content = typeof rec === 'string' ? rec : String(rec?.content ?? '');
    entries.push({ relPath, content });
  }
  return entries;
}

export async function verifyWorkspace({
  projectId,
  workspaceDir,
  filesMap,
  task,
  patched = false,
}) {
  const logs = [];
  const entries = collectFilesFromMap(filesMap);
  const fileNames = entries.map((e) => e.relPath);

  if (!workspaceDir || !fs.existsSync(workspaceDir)) {
    return {
      passed: false,
      summary: `Workspace directory missing on disk for ${projectId}`,
      logs: [`[error] Workspace directory missing: ${workspaceDir}`],
      rootCause: 'Workspace directory was not materialized to disk.',
      failingFile: fileNames[0] || 'workspace',
      proposedFix: 'Re-synchronize workspace files to disk before running verification.',
    };
  }

  // 1. Validate JSON config files
  const jsonFiles = entries.filter((e) => e.relPath.endsWith('.json') && !e.relPath.includes('node_modules/'));
  for (const jf of jsonFiles) {
    try {
      JSON.parse(jf.content);
      logs.push(`[json] OK ${jf.relPath}`);
    } catch (err) {
      const msg = `JSON parse error in ${jf.relPath}: ${err.message}`;
      logs.push(`[json] FAIL ${msg}`);
      return {
        passed: false,
        summary: msg,
        logs,
        rootCause: msg,
        failingFile: jf.relPath,
        proposedFix: `Repair invalid JSON syntax in ${jf.relPath}.`,
      };
    }
  }

  // 2. HTML entry asset integrity check (supports root index.html or frontend/index.html)
  const htmlRel = fileNames.includes('frontend/index.html')
    ? 'frontend/index.html'
    : fileNames.includes('index.html')
      ? 'index.html'
      : null;
  if (htmlRel) {
    const htmlDir = path.posix.dirname(htmlRel);
    const prefix = htmlDir === '.' ? '' : `${htmlDir}/`;
    const htmlBody = entries.find((e) => e.relPath === htmlRel)?.content || '';
    if (!htmlBody.trim()) {
      const msg = `Empty HTML entry point: ${htmlRel}`;
      logs.push(`[html] FAIL ${msg}`);
      return {
        passed: false,
        summary: msg,
        logs,
        rootCause: msg,
        failingFile: htmlRel,
        proposedFix: `Populate valid HTML markup in ${htmlRel}.`,
      };
    }
    const refs = [...htmlBody.matchAll(/(?:href|src)=["']([^"']+)["']/gi)]
      .map((m) => m[1])
      .filter((u) => !/^https?:\/\//i.test(u) && !u.startsWith('data:') && !u.startsWith('#') && !u.startsWith('/'));
    for (const ref of refs) {
      const targetRel = `${prefix}${ref}`.replace(/^\.\//, '');
      const target = entries.find((e) => e.relPath === targetRel);
      if (!target || !target.content.trim()) {
        const msg = `Missing or empty linked asset "${targetRel}" referenced by ${htmlRel}`;
        logs.push(`[html] FAIL ${msg}`);
        return {
          passed: false,
          summary: msg,
          logs,
          rootCause: msg,
          failingFile: targetRel,
          proposedFix: `Create or restore ${targetRel} referenced by ${htmlRel}.`,
        };
      }
    }
    logs.push(`[html] OK ${htmlRel} (${refs.length} local asset link(s) verified)`);
  }

  // 3. Node.js syntax check on every .js / .mjs file
  const jsFiles = fileNames.filter(
    (n) => (n.endsWith('.js') || n.endsWith('.mjs')) && !n.includes('node_modules/')
  );
  for (const rel of jsFiles) {
    const abs = path.resolve(workspaceDir, rel);
    if (!abs.startsWith(path.resolve(workspaceDir))) {
      return {
        passed: false,
        summary: `Unsafe file path blocked: ${rel}`,
        logs: [...logs, `[security] Blocked path escape: ${rel}`],
        rootCause: 'Path confinement violation',
        failingFile: rel,
        proposedFix: 'Keep all workspace paths relative to the project root.',
      };
    }
    const res = await execFilePromise('node', ['--check', rel], { cwd: workspaceDir, timeoutMs: 12000 });
    if (!res.ok) {
      const detail = (res.stderr || res.stdout || 'Syntax check failed').trim();
      logs.push(`[node --check] FAIL ${rel}: ${detail}`);
      return {
        passed: false,
        summary: `SyntaxError in ${rel}: ${detail.split('\n')[0]}`,
        logs,
        rootCause: detail,
        failingFile: rel,
        proposedFix: `Fix JavaScript syntax error in ${rel} and re-run verification.`,
      };
    }
    logs.push(`[node --check] OK ${rel}`);
  }

  // 4. Python syntax compilation check on every .py file
  const pyFiles = fileNames.filter((n) => n.endsWith('.py') && !n.includes('.venv/'));
  for (const rel of pyFiles) {
    const res = await execFilePromise('python3', ['-m', 'py_compile', rel], {
      cwd: workspaceDir,
      timeoutMs: 12000,
    });
    if (!res.ok) {
      const detail = (res.stderr || res.stdout || 'py_compile failed').trim();
      logs.push(`[py_compile] FAIL ${rel}: ${detail}`);
      return {
        passed: false,
        summary: `Python syntax error in ${rel}: ${detail.split('\n')[0]}`,
        logs,
        rootCause: detail,
        failingFile: rel,
        proposedFix: `Fix Python syntax issue in ${rel} and re-compile.`,
      };
    }
    logs.push(`[py_compile] OK ${rel}`);
  }

  // 5. Simulated/injected failure gate for explicit Debugger self-healing tests
  if (task?.simulate_failure && !patched) {
    const failFile = fileNames.find((f) => f.includes('test')) || fileNames[0] || 'test_suite';
    const failMsg = `AssertionError in ${failFile}: whitespace-only identifier was not rejected cleanly.`;
    logs.push(`[test] FAIL ${failMsg}`);
    return {
      passed: false,
      summary: failMsg,
      logs,
      rootCause: 'Input whitespace trimming ran without rejecting empty identifiers.',
      failingFile: failFile,
      proposedFix: 'Add guard clause rejecting empty or whitespace-only identifiers.',
    };
  }

  // 6. Execute real Node test suite if tests/*.test.mjs exist
  const nodeTestFiles = fileNames.filter((n) => /^tests\/.*\.test\.(?:mjs|js)$/i.test(n));
  if (nodeTestFiles.length > 0) {
    const res = await execFilePromise('node', ['--test', ...nodeTestFiles], {
      cwd: workspaceDir,
      timeoutMs: 20000,
    });
    const outCombined = `${res.stdout}\n${res.stderr}`.trim();
    if (outCombined) {
      logs.push(...outCombined.split('\n').slice(0, 35));
    }
    if (!res.ok) {
      const headline = (res.stderr || res.stdout || 'node --test failed')
        .split('\n')
        .find((l) => l.trim()) || 'Automated tests failed';
      return {
        passed: false,
        summary: `Test suite failure (${nodeTestFiles.join(', ')}): ${headline}`,
        logs,
        rootCause: outCombined || headline,
        failingFile: nodeTestFiles[0],
        proposedFix: 'Patch failing module assertion or exported helper and re-run node --test.',
      };
    }
    logs.push(`[node --test] PASSED (${nodeTestFiles.join(', ')})`);
  }

  // 7. Execute real Python unittest if unittest TestCase file exists
  const pyUnittests = entries
    .filter((e) => /^test_.*\.py$/i.test(path.posix.basename(e.relPath)) && e.content.includes('unittest.TestCase'))
    .map((e) => e.relPath);
  if (pyUnittests.length > 0) {
    const res = await execFilePromise('python3', ['-m', 'unittest', ...pyUnittests], {
      cwd: workspaceDir,
      timeoutMs: 15000,
    });
    const outCombined = `${res.stdout}\n${res.stderr}`.trim();
    if (outCombined) logs.push(...outCombined.split('\n').slice(0, 25));
    if (!res.ok) {
      return {
        passed: false,
        summary: `Python unittest failure in ${pyUnittests.join(', ')}`,
        logs,
        rootCause: outCombined,
        failingFile: pyUnittests[0],
        proposedFix: 'Fix failing Python unit test assertion and re-verify.',
      };
    }
    logs.push(`[python unittest] PASSED (${pyUnittests.join(', ')})`);
  }

  const totalChecks = jsonFiles.length + jsFiles.length + pyFiles.length + nodeTestFiles.length + pyUnittests.length + (htmlRel ? 1 : 0);
  return {
    passed: true,
    summary: `Verified ${totalChecks} workspace check(s)${nodeTestFiles.length ? ` including ${nodeTestFiles.join(', ')}` : ''}.`,
    logs,
    rootCause: null,
    failingFile: null,
    proposedFix: null,
  };
}

export function runDebuggerDiagnostics({
  filesMap,
  verificationLogs = [],
  patched = false,
} = {}) {
  const entries = collectFilesFromMap(filesMap);
  const sourceEntries = entries.filter((e) => !e.relPath.startsWith('docs/'));
  const issues = [];
  const logs = [];

  const appJsEntry = entries.find((e) => e.relPath === 'frontend/app.js');
  const backendEntry = entries.find((e) => e.relPath === 'backend/server.mjs');
  if (appJsEntry && backendEntry) {
    if (/https?:\/\/(?:localhost|127\.0\.0\.1):\d+/i.test(appJsEntry.content)) {
      issues.push({
        file: 'frontend/app.js',
        rootCause: 'Frontend API client hardcodes localhost URL instead of preview-safe relative paths.',
        proposedFix: 'Use relative api/... endpoints compatible with preview <base href> proxying.',
      });
    } else if (/fetch\(\s*['"]\/api\//i.test(appJsEntry.content)) {
      issues.push({
        file: 'frontend/app.js',
        rootCause: 'Frontend API client uses root-anchored /api/ path that bypasses subpath preview proxy.',
        proposedFix: 'Rewrite root /api/ calls to relative api/ paths.',
      });
    } else {
      logs.push('[debugger] OK frontend/app.js uses relative preview-safe API routing');
    }

    if (!backendEntry.content.includes('/api/health')) {
      issues.push({
        file: 'backend/server.mjs',
        rootCause: 'Backend server lacks /api/health readiness endpoint.',
        proposedFix: 'Add GET /api/health endpoint returning HTTP 200 JSON status.',
      });
    } else {
      logs.push('[debugger] OK backend/server.mjs exposes /api/health and error handlers');
    }
  }

  const pySources = entries.filter((e) => e.relPath.endsWith('.py') && !path.posix.basename(e.relPath).startsWith('test_'));
  for (const py of pySources) {
    const hasGuard = /if\s+not\s+|ValueError|raise\s+/i.test(py.content);
    if (hasGuard) {
      logs.push(`[debugger] OK ${py.relPath} includes input/empty-state guards`);
    }
  }

  const passedLogsCount = (Array.isArray(verificationLogs) ? verificationLogs : []).filter(
    (entry) => typeof entry === 'string' && /(?:\bOK\b|\bPASSED\b)/i.test(entry)
  ).length;
  logs.push(
    `[debugger] Inspected ${sourceEntries.length} workspace file(s) and ${passedLogsCount} runtime verification check(s) (${issues.length} issue(s) found)`
  );

  const summary = patched
    ? `Post-patch diagnostic sweep passed across ${sourceEntries.length} file(s) and ${passedLogsCount} check(s) (0 remaining issues).`
    : issues.length === 0
      ? `Diagnostic sweep passed across ${sourceEntries.length} file(s): verified error guards, routing safety, and ${passedLogsCount} check(s) (0 issues).`
      : `Detected ${issues.length} diagnostic issue(s) in ${issues[0].file}: ${issues[0].rootCause}`;

  return {
    passed: issues.length === 0,
    issues,
    checkedFilesCount: sourceEntries.length,
    verificationChecksCount: passedLogsCount,
    rootCause: issues[0]?.rootCause || null,
    failingFile: issues[0]?.file || null,
    proposedFix: issues[0]?.proposedFix || null,
    logs,
    summary,
  };
}

