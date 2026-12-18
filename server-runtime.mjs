import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function checkPortHttpReady(port, probePath = '/api/health') {
  return new Promise((resolve) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: probePath,
        method: 'GET',
        timeout: 900,
      },
      (res) => {
        res.resume();
        resolve(res.statusCode >= 200 && res.statusCode < 500);
      }
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.end();
  });
}

export class RuntimePreviewManager {
  constructor({ getFilesMap, getWorkspaceDir, isExcludedPath, staticMimeTypes, onLog }) {
    this.getFilesMap = getFilesMap;
    this.getWorkspaceDir = getWorkspaceDir;
    this.isExcludedPath = isExcludedPath;
    this.staticMimeTypes = staticMimeTypes;
    this.runtimes = new Map(); // Map<projectId, { projectId, stackType, port, proc, logs, startedAt, exited, exitCode }>
    this.onLog = typeof onLog === 'function' ? onLog : () => {};
  }

  detectStack(projectId) {
    const filesMap = this.getFilesMap(projectId);
    if (!filesMap) {
      return {
        supported: false,
        project_type: 'unsupported',
        entry_file: 'index.html',
        entry_exists: false,
        static_file_count: 0,
        reason: 'Workspace not found.',
      };
    }

    const fileNames = Array.from(filesMap.keys()).filter((name) => !this.isExcludedPath(name));
    const staticFiles = fileNames.filter((name) => {
      const ext = path.extname(name).toLowerCase();
      return Boolean(this.staticMimeTypes[ext]);
    });

    if (filesMap.has('backend/server.mjs') || filesMap.has('server.mjs')) {
      const entryFile = filesMap.has('backend/server.mjs') ? 'backend/server.mjs' : 'server.mjs';
      return {
        supported: true,
        project_type: 'node_fullstack',
        entry_file: entryFile,
        entry_exists: true,
        static_file_count: staticFiles.length,
        reason: `Full-stack Node.js + SQLite application detected (${entryFile} + frontend).`,
      };
    }

    if (filesMap.has('app.py') || filesMap.has('backend/app.py')) {
      const entryFile = filesMap.has('backend/app.py') ? 'backend/app.py' : 'app.py';
      return {
        supported: true,
        project_type: 'python_http',
        entry_file: entryFile,
        entry_exists: true,
        static_file_count: staticFiles.length,
        reason: `Python HTTP server application detected (${entryFile}).`,
      };
    }

    if (filesMap.has('frontend/index.html') || filesMap.has('index.html')) {
      const entryFile = filesMap.has('index.html') ? 'index.html' : 'frontend/index.html';
      return {
        supported: true,
        project_type: 'static_html',
        entry_file: entryFile,
        entry_exists: true,
        static_file_count: staticFiles.length,
        reason: `Static HTML/CSS/JS application detected (${entryFile} entry point found).`,
      };
    }

    return {
      supported: false,
      project_type: 'unsupported',
      entry_file: 'index.html',
      entry_exists: false,
      static_file_count: staticFiles.length,
      reason: fileNames.length === 0
        ? 'Workspace is empty. Generate or add an application entry point to launch live preview.'
        : 'No runnable web entry point (index.html, frontend/index.html, or backend/server.mjs) found.',
    };
  }

  getRuntime(projectId) {
    return this.runtimes.get(projectId) || null;
  }

  getLogs(projectId) {
    return this.runtimes.get(projectId)?.logs || [];
  }

  appendRuntimeLog(rt, stream, text) {
    const lines = String(text || '').split('\n').map((l) => l.trimEnd()).filter(Boolean);
    for (const line of lines) {
      rt.logs.push(`[${stream}] ${line}`);
      if (rt.logs.length > 100) rt.logs.shift();
    }
  }

  async stop(projectId) {
    const rt = this.runtimes.get(projectId);
    if (!rt) return;
    this.runtimes.delete(projectId);
    if (rt.proc && !rt.proc.killed) {
      try {
        rt.proc.kill('SIGTERM');
        await new Promise((r) => setTimeout(r, 150));
        if (!rt.exited && !rt.proc.killed) {
          rt.proc.kill('SIGKILL');
        }
      } catch {
        // ignore cleanup error
      }
    }
  }

  async stopAll() {
    const ids = Array.from(this.runtimes.keys());
    await Promise.all(ids.map((id) => this.stop(id)));
  }

  async start(projectId) {
    const info = this.detectStack(projectId);
    if (!info.supported || !info.entry_exists) {
      throw Object.assign(new Error(info.reason), { statusCode: 400 });
    }

    if (info.project_type === 'static_html') {
      await this.stop(projectId);
      return {
        mode: 'static',
        stackType: 'static_html',
        port: null,
        logs: [`[static] Serving ${info.entry_file} safely from project workspace`],
      };
    }

    // Stop any previous runtime cleanly first
    await this.stop(projectId);

    const workspaceDir = this.getWorkspaceDir(projectId);
    if (!workspaceDir || !fs.existsSync(workspaceDir)) {
      throw Object.assign(new Error('Project workspace directory is missing on disk.'), { statusCode: 500 });
    }

    const port = await findFreePort();
    const dbDir = path.join(workspaceDir, 'data');
    fs.mkdirSync(dbDir, { recursive: true });
    const dbPath = path.join(dbDir, 'app.db');

    const cmd = info.project_type === 'node_fullstack' ? 'node' : 'python3';
    const args = [info.entry_file];

    const proc = spawn(cmd, args, {
      cwd: workspaceDir,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
        HOME: process.env.HOME || '/tmp',
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: String(port),
        DB_PATH: dbPath,
      },
    });

    const rt = {
      projectId,
      stackType: info.project_type,
      port,
      proc,
      logs: [`[runtime] Spawning ${cmd} ${args.join(' ')} on 127.0.0.1:${port}`],
      startedAt: Date.now() / 1000,
      exited: false,
      exitCode: null,
    };
    this.runtimes.set(projectId, rt);

    proc.stdout?.on('data', (chunk) => this.appendRuntimeLog(rt, 'stdout', chunk.toString('utf8')));
    proc.stderr?.on('data', (chunk) => this.appendRuntimeLog(rt, 'stderr', chunk.toString('utf8')));
    proc.on('exit', (code) => {
      rt.exited = true;
      rt.exitCode = code;
      this.appendRuntimeLog(rt, 'exit', `Process exited with code ${code}`);
    });

    const probePath = info.project_type === 'node_fullstack' ? '/api/health' : '/';
    const deadline = Date.now() + 7000;
    let ready = false;
    while (Date.now() < deadline) {
      if (rt.exited) break;
      if (await checkPortHttpReady(port, probePath)) {
        ready = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 120));
    }

    if (!ready) {
      const captured = rt.logs.slice(-12).join(' | ');
      await this.stop(projectId);
      throw Object.assign(
        new Error(`Preview process failed to become healthy on port ${port}: ${captured}`),
        { statusCode: 500 }
      );
    }

    this.onLog(`Started isolated ${info.project_type} preview runtime for ${projectId} on 127.0.0.1:${port}`);
    return {
      mode: 'process',
      stackType: info.project_type,
      port,
      logs: rt.logs,
    };
  }

  proxyRequest(projectId, req, res, subPath = '') {
    const rt = this.runtimes.get(projectId);
    if (!rt || rt.exited || !rt.port) {
      return false;
    }

    const qIdx = req.originalUrl.indexOf('?');
    const queryStr = qIdx !== -1 ? req.originalUrl.slice(qIdx) : '';
    const cleanSub = String(subPath || '').replace(/^\/+/, '');
    const upstreamPath = `/${cleanSub}${queryStr}`;
    const baseHref = `/api/v1/projects/${encodeURIComponent(projectId)}/preview/app/`;

    const forwardHeaders = { ...req.headers };
    delete forwardHeaders.host;
    delete forwardHeaders['accept-encoding']; // avoid gzip so HTML <base> rewrite stays clean
    delete forwardHeaders['content-length'];

    const chunks = [];
    const sendUpstream = (bodyBuf) => {
      if (bodyBuf && bodyBuf.length > 0) {
        forwardHeaders['content-length'] = String(bodyBuf.length);
      }
      const proxyReq = http.request(
        {
          hostname: '127.0.0.1',
          port: rt.port,
          path: upstreamPath,
          method: req.method,
          headers: forwardHeaders,
          timeout: 15000,
        },
        (proxyRes) => {
          const contentType = String(proxyRes.headers['content-type'] || '');
          const isHtml = contentType.includes('text/html');
          const outHeaders = { ...proxyRes.headers };
          delete outHeaders['content-length'];
          outHeaders['cache-control'] = 'no-store';
          if (outHeaders.location && typeof outHeaders.location === 'string' && outHeaders.location.startsWith('/')) {
            outHeaders.location = `${baseHref}${outHeaders.location.slice(1)}`;
          }

          if (isHtml) {
            const htmlChunks = [];
            proxyRes.on('data', (c) => htmlChunks.push(c));
            proxyRes.on('end', () => {
              let html = Buffer.concat(htmlChunks).toString('utf8');
              if (!/<base\b/i.test(html)) {
                html = html.replace(/<head([^>]*)>/i, `<head$1>\n  <base href="${baseHref}" />`);
              }
              res.writeHead(proxyRes.statusCode || 200, outHeaders);
              res.end(html);
            });
            return;
          }

          res.writeHead(proxyRes.statusCode || 200, outHeaders);
          proxyRes.pipe(res);
        }
      );

      proxyReq.on('error', (err) => {
        if (!res.headersSent) {
          res.status(502).json({
            error: {
              code: 502,
              message: `Preview upstream error: ${err.message}`,
            },
          });
        }
      });

      if (bodyBuf && bodyBuf.length > 0) {
        proxyReq.write(bodyBuf);
      }
      proxyReq.end();
    };

    // Express json middleware may have already parsed req.body for JSON requests
    if (['GET', 'HEAD'].includes((req.method || 'GET').toUpperCase())) {
      sendUpstream(null);
    } else if (req.readableEnded && req.body !== undefined && req.headers['content-type']?.includes('application/json')) {
      sendUpstream(Buffer.from(JSON.stringify(req.body), 'utf8'));
    } else {
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => sendUpstream(chunks.length > 0 ? Buffer.concat(chunks) : null));
    }
    return true;
  }
}
