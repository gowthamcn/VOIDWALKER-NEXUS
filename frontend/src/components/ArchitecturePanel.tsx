import React, { useMemo, useState } from 'react';
import { ArchitecturePreview } from '../services/api';
import { IconCheck, IconFileCode, IconFileText, IconFolder, IconRotateCcw } from './Icons';

interface ArchitecturePanelProps {
  architecture: ArchitecturePreview;
  projectId: string;
  heading?: string;
  subtitle?: string;
  onOpenFile?: (filePath: string) => void;
  onSyncDocs?: () => void;
  isSyncingDocs?: boolean;
  onOpenFullView?: () => void;
  onClose?: () => void;
  compact?: boolean;
}

type DiagramTabKey = 'system' | 'component' | 'sequence' | 'er' | 'deployment';

export function ArchitecturePanel({
  architecture,
  heading = 'Project Architecture',
  subtitle,
  onOpenFile,
  onSyncDocs,
  isSyncingDocs = false,
  onOpenFullView,
  onClose,
  compact = false,
}: ArchitecturePanelProps) {
  const diagramTabs = useMemo(() => {
    const list: Array<{ key: DiagramTabKey; label: string; code: string }> = [];
    if (architecture.system_diagram) {
      list.push({ key: 'system', label: 'System Topology', code: architecture.system_diagram });
    }
    if (architecture.component_diagram) {
      list.push({ key: 'component', label: 'Components', code: architecture.component_diagram });
    }
    if (architecture.sequence_diagram) {
      list.push({ key: 'sequence', label: 'Sequence Flow', code: architecture.sequence_diagram });
    }
    if (architecture.er_diagram) {
      list.push({ key: 'er', label: 'ER Diagram', code: architecture.er_diagram });
    }
    if (architecture.deployment_diagram) {
      list.push({ key: 'deployment', label: 'Deployment', code: architecture.deployment_diagram });
    }
    return list;
  }, [architecture]);

  const [activeDiagram, setActiveDiagram] = useState<DiagramTabKey>('system');
  const [copiedDiagram, setCopiedDiagram] = useState(false);

  const selectedTab = diagramTabs.find((d) => d.key === activeDiagram) || diagramTabs[0] || null;
  const docFiles = architecture.doc_files || [];
  const actualFiles = architecture.actual_files || [];
  const folderList = (actualFiles.length > 0 ? actualFiles : architecture.folder_structure || []).slice(0, 24);

  const handleCopyDiagram = async () => {
    if (!selectedTab?.code || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(selectedTab.code);
      setCopiedDiagram(true);
      window.setTimeout(() => setCopiedDiagram(false), 1600);
    } catch {
      // ignore clipboard permissions error
    }
  };

  return (
    <section className="rounded-lg border border-teal-500/35 bg-[#0F1623] p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800/80 pb-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-slate-100">{heading}</h3>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded border border-teal-500/40 bg-teal-500/10 text-teal-300">
              {architecture.architecture_style}
            </span>
          </div>
          <p className="text-xs text-slate-400">
            {subtitle || architecture.summary}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onSyncDocs ? (
            <button
              type="button"
              disabled={isSyncingDocs}
              onClick={onSyncDocs}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-teal-500/40 bg-teal-500/15 hover:bg-teal-500/25 disabled:opacity-50 text-xs font-medium text-teal-200 whitespace-nowrap"
            >
              <IconRotateCcw className={`w-3.5 h-3.5 ${isSyncingDocs ? 'animate-spin' : ''}`} />
              {isSyncingDocs
                ? 'Syncing Docs…'
                : docFiles.length > 0
                  ? 'Refresh Architecture Docs'
                  : 'Generate Architecture Docs'}
            </button>
          ) : null}
          {onOpenFullView ? (
            <button
              type="button"
              onClick={onOpenFullView}
              className="px-2.5 py-1.5 rounded bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs whitespace-nowrap"
            >
              Open Full Architecture
            </button>
          ) : null}
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              className="px-2.5 py-1.5 rounded text-xs text-slate-400 hover:text-slate-200 whitespace-nowrap"
            >
              Hide
            </button>
          ) : null}
        </div>
      </div>

      {/* Visual Layered Topology */}
      <div className="rounded-md border border-slate-800 bg-[#0B101B] p-3.5 space-y-2.5">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 block">
          Layered System Flow
        </span>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 items-stretch">
          <div className="rounded border border-sky-500/30 bg-sky-500/5 p-3 space-y-1">
            <div className="text-[11px] font-mono text-sky-300">1. Client / Presentation Tier</div>
            <div className="text-xs font-medium text-slate-100">{architecture.tech_stack.frontend}</div>
            <div className="text-[11px] text-slate-400">
              {architecture.needs_backend_api ? 'Interactive SPA & REST fetch layer' : 'Browser UI, state controller & local rules'}
            </div>
          </div>
          <div className="rounded border border-teal-500/30 bg-teal-500/5 p-3 space-y-1">
            <div className="text-[11px] font-mono text-teal-300">
              2. {architecture.needs_backend_api ? 'Application / API Tier' : 'Execution & Logic Tier'}
            </div>
            <div className="text-xs font-medium text-slate-100">{architecture.tech_stack.backend}</div>
            <div className="text-[11px] text-slate-400">
              {architecture.endpoints && architecture.endpoints.length > 0
                ? `${architecture.endpoints.length} REST endpoint(s) & input validation`
                : 'Client event rules & isolated runtime execution'}
            </div>
          </div>
          <div className="rounded border border-emerald-500/30 bg-emerald-500/5 p-3 space-y-1">
            <div className="text-[11px] font-mono text-emerald-300">3. Data & Verification Tier</div>
            <div className="text-xs font-medium text-slate-100">{architecture.tech_stack.database}</div>
            <div className="text-[11px] text-slate-400">
              Tests: {architecture.tech_stack.testing}
            </div>
          </div>
        </div>
      </div>

      {/* Tech Stack Metadata */}
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs rounded-md border border-slate-800 bg-[#0B101B] p-3">
        <div>
          <dt className="text-[11px] text-slate-500">Frontend</dt>
          <dd className="font-mono text-slate-200 truncate" title={architecture.tech_stack.frontend}>
            {architecture.tech_stack.frontend}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] text-slate-500">Backend</dt>
          <dd className="font-mono text-slate-200 truncate" title={architecture.tech_stack.backend}>
            {architecture.tech_stack.backend}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] text-slate-500">Database</dt>
          <dd className="font-mono text-slate-200 truncate" title={architecture.tech_stack.database}>
            {architecture.tech_stack.database}
          </dd>
        </div>
        <div>
          <dt className="text-[11px] text-slate-500">Deployment</dt>
          <dd className="font-mono text-slate-200 truncate" title={architecture.tech_stack.deployment || 'Isolated Live Preview'}>
            {architecture.tech_stack.deployment || 'VOIDWALKER Live Preview'}
          </dd>
        </div>
      </dl>

      {!compact && ((architecture.modules || []).length > 0 || (architecture.endpoints || []).length > 0) ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {(architecture.modules || []).length > 0 ? (
            <div className="rounded-md border border-slate-800 bg-[#0B101B] p-3 space-y-2">
              <span className="text-xs font-semibold text-slate-300 block">
                Modules & Responsibilities ({architecture.modules!.length})
              </span>
              <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                {architecture.modules!.map((m) => (
                  <div key={m.name} className="rounded border border-slate-800/80 bg-[#090D16] px-2.5 py-1.5 text-xs">
                    <div className="font-mono text-sky-300">{m.name}</div>
                    <div className="text-slate-400 text-[11px]">{m.purpose}</div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {(architecture.endpoints || []).length > 0 ? (
            <div className="rounded-md border border-slate-800 bg-[#0B101B] p-3 space-y-2">
              <span className="text-xs font-semibold text-slate-300 block">
                API Contracts ({architecture.endpoints!.length})
              </span>
              <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                {architecture.endpoints!.map((ep) => (
                  <div key={`${ep.method}-${ep.path}`} className="rounded border border-slate-800/80 bg-[#090D16] px-2.5 py-1.5 text-xs flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono text-emerald-300 mr-2">{ep.method}</span>
                      <span className="font-mono text-slate-200">{ep.path}</span>
                    </div>
                    <span className="text-[11px] text-slate-400 truncate">{ep.purpose}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Mermaid Diagrams */}
      {selectedTab ? (
        <div className="rounded-md border border-slate-800 bg-[#0B101B] p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {diagramTabs.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveDiagram(tab.key)}
                  className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                    selectedTab.key === tab.key
                      ? 'bg-teal-500 text-slate-950 font-semibold'
                      : 'bg-[#090D16] text-slate-300 border border-slate-800 hover:border-slate-700'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void handleCopyDiagram()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-700 bg-slate-800/80 hover:bg-slate-700 text-[11px] text-slate-200"
            >
              {copiedDiagram ? <IconCheck className="w-3 h-3 text-emerald-400" /> : null}
              {copiedDiagram ? 'Copied' : 'Copy Mermaid'}
            </button>
          </div>
          <pre className="p-3 rounded bg-[#060911] border border-slate-800/90 text-[11px] font-mono text-slate-300 overflow-x-auto max-h-60 leading-relaxed">
            {selectedTab.code.replace(/^```mermaid\n?|```$/g, '').trim()}
          </pre>
        </div>
      ) : null}

      {/* Architecture Docs & Project Files */}
      <div className="space-y-2">
        {docFiles.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-slate-400 mr-1">Architecture Docs:</span>
            {docFiles.map((doc) => (
              <button
                key={doc}
                type="button"
                onClick={() => onOpenFile?.(doc)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-teal-500/10 hover:bg-teal-500/20 border border-teal-500/30 text-[11px] font-mono text-teal-300 transition-colors"
              >
                <IconFileText className="w-3 h-3" />
                {doc}
              </button>
            ))}
          </div>
        ) : null}

        {folderList.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-slate-400 mr-1 inline-flex items-center gap-1">
              <IconFolder className="w-3 h-3 text-sky-400" />
              Project Files:
            </span>
            {folderList.map((filePath) => (
              <button
                key={filePath}
                type="button"
                onClick={() => onOpenFile?.(filePath)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800/80 hover:bg-slate-700 border border-slate-700/80 text-[11px] font-mono text-slate-300 transition-colors"
              >
                <IconFileCode className="w-3 h-3 text-sky-400" />
                {filePath}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}
