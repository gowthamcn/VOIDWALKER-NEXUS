import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router-dom';
import { API_PATHS, apiRequest } from '../services/api';
import { isUnreachableLoopbackOverride, setApiBaseUrl, useApiBaseUrl } from '../lib/api-config';
import { formatDateTime, getInitials, toList } from '../lib/backend-data';
import { EmptyState, ErrorBanner } from '../components/SharedUi';
import { IconRotateCcw, IconTrash } from '../components/Icons';

interface UserProfile {
  user_id: string;
  name: string;
  email: string;
  role: string;
  organization: string;
  bio: string;
  updated_at?: number;
}

interface RuntimeConfig {
  provider: string;
  model: string;
  embedding_model?: string;
  temperature: number;
  max_retries: number;
  rag_top_k: number;
}

interface TrashProjectItem {
  project_id: string;
  label: string;
  description?: string;
  deleted_at?: number;
  file_count?: number;
}

export function SettingsPage() {
  const location = useLocation();
  const queryClient = useQueryClient();
  const currentBase = useApiBaseUrl();

  const [urlInput, setUrlInput] = useState(currentBase);
  const [connectionStatus, setConnectionStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [testingConn, setTestingConn] = useState(false);

  const [profileDraft, setProfileDraft] = useState<Partial<UserProfile> | null>(null);
  const [profileNotice, setProfileNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const [configDraft, setConfigDraft] = useState<Partial<RuntimeConfig> | null>(null);
  const [configNotice, setConfigNotice] = useState<string | null>(null);

  const [confirmPermanentDeleteId, setConfirmPermanentDeleteId] = useState<string | null>(null);
  const [trashActionNotice, setTrashActionNotice] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  useEffect(() => {
    if (!location.hash) return;
    const id = location.hash.replace(/^#/, '');
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [location.hash]);

  const profileQuery = useQuery({
    queryKey: ['profile'],
    queryFn: () => apiRequest<UserProfile>(API_PATHS.profile),
  });

  const configQuery = useQuery({
    queryKey: ['config'],
    queryFn: () => apiRequest<RuntimeConfig>(API_PATHS.config),
  });

  const trashQuery = useQuery({
    queryKey: ['projects-trash'],
    queryFn: () => apiRequest<TrashProjectItem[]>(API_PATHS.projectsTrash),
  });

  const profileForm: UserProfile = {
    user_id: profileQuery.data?.user_id || 'user_1',
    name: profileDraft?.name ?? profileQuery.data?.name ?? 'Dhruva Devaiah',
    email: profileDraft?.email ?? profileQuery.data?.email ?? 'dhruvadevaiahpm@gmail.com',
    role: profileDraft?.role ?? profileQuery.data?.role ?? 'Project Lead',
    organization: profileDraft?.organization ?? profileQuery.data?.organization ?? 'VOIDWALKER Studio',
    bio: profileDraft?.bio ?? profileQuery.data?.bio ?? '',
    updated_at: profileQuery.data?.updated_at,
  };

  const configForm: RuntimeConfig = {
    provider: configDraft?.provider ?? configQuery.data?.provider ?? 'ollama',
    model: configDraft?.model ?? configQuery.data?.model ?? 'qwen3:4b',
    embedding_model: configDraft?.embedding_model ?? configQuery.data?.embedding_model ?? 'nomic-embed-text',
    temperature: configDraft?.temperature ?? configQuery.data?.temperature ?? 0.2,
    max_retries: configDraft?.max_retries ?? configQuery.data?.max_retries ?? 2,
    rag_top_k: configDraft?.rag_top_k ?? configQuery.data?.rag_top_k ?? 4,
  };

  const updateProfileMutation = useMutation({
    mutationFn: (payload: Partial<UserProfile>) =>
      apiRequest<UserProfile>(API_PATHS.profile, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    onSuccess: (updated) => {
      setProfileDraft(null);
      setProfileNotice({ ok: true, text: 'Profile details saved.' });
      queryClient.setQueryData(['profile'], updated);
    },
    onError: (err) => {
      setProfileNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to save profile details.',
      });
    },
  });

  const updateConfigMutation = useMutation({
    mutationFn: (payload: Partial<RuntimeConfig>) =>
      apiRequest(API_PATHS.config, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      setConfigDraft(null);
      setConfigNotice('Preferences updated.');
      void queryClient.invalidateQueries({ queryKey: ['config'] });
      void queryClient.invalidateQueries({ queryKey: ['health'] });
    },
  });

  const restoreMutation = useMutation({
    mutationFn: (projectId: string) =>
      apiRequest(API_PATHS.projectRestore(projectId), { method: 'POST' }),
    onSuccess: () => {
      setTrashActionNotice('Project restored to Active Projects.');
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      void queryClient.invalidateQueries({ queryKey: ['projects-trash'] });
    },
  });

  const permanentDeleteMutation = useMutation({
    mutationFn: (projectId: string) =>
      apiRequest(API_PATHS.projectPermanentDelete(projectId), { method: 'DELETE' }),
    onSuccess: () => {
      setConfirmPermanentDeleteId(null);
      setTrashActionNotice('Project and its workspace files were permanently removed.');
      void queryClient.invalidateQueries({ queryKey: ['projects-trash'] });
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
  });

  const resetMutation = useMutation({
    mutationFn: () => apiRequest(API_PATHS.systemReset, { method: 'POST' }),
    onSuccess: () => {
      setConfirmReset(false);
      setProfileDraft(null);
      setConfigDraft(null);
      setTrashActionNotice('Workspace reset to the 2 starter working projects.');
      void queryClient.invalidateQueries();
    },
  });

  const handleSaveAndTestConnection = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = urlInput.trim().replace(/\/+$/, '');
    if (target && isUnreachableLoopbackOverride(target)) {
      setConnectionStatus({
        ok: false,
        text: 'Cannot reach http://localhost or 127.0.0.1 from a remote browser preview. Enter an HTTPS URL or leave blank for default.',
      });
      return;
    }

    setTestingConn(true);
    setConnectionStatus(null);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(`${target}${API_PATHS.health}`, { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const contentType = res.headers.get('content-type') || '';
      if (contentType && !contentType.includes('application/json')) {
        throw new Error(`Expected JSON response, received ${contentType}`);
      }
      await res.json();
      setApiBaseUrl(target);
      setConnectionStatus({ ok: true, text: 'Workspace service connected and saved.' });
      void queryClient.invalidateQueries();
    } catch (err) {
      const msg =
        err instanceof DOMException && err.name === 'AbortError'
          ? 'Connection timed out after 8s'
          : err instanceof Error
            ? err.message
            : 'Unable to reach URL';
      setConnectionStatus({
        ok: false,
        text: `Connection failed (previous setting kept): ${msg}`,
      });
    } finally {
      window.clearTimeout(timer);
      setTestingConn(false);
    }
  };

  const trashed = toList<TrashProjectItem>(trashQuery.data);

  return (
    <div className="space-y-6 max-w-6xl">
      {/* 1. Profile Details */}
      <section id="profile" className="rounded-lg border border-slate-800/90 bg-[#0F1623] p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-4">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-full bg-sky-500/15 border border-sky-400/35 text-sky-300 font-bold text-sm flex items-center justify-center shrink-0">
              {getInitials(profileForm.name)}
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-100">Profile Details</h2>
              <p className="text-xs text-slate-400">
                Manage your operator identity displayed across workspaces and approval records.
              </p>
            </div>
          </div>
          {profileForm.updated_at ? (
            <span className="text-[11px] font-mono tabular-nums text-slate-500">
              Updated {formatDateTime(profileForm.updated_at)}
            </span>
          ) : null}
        </div>

        {profileQuery.isError ? (
          <ErrorBanner
            title="Unable to load profile details"
            message={profileQuery.error instanceof Error ? profileQuery.error.message : 'Profile service unreachable'}
            onRetry={() => void profileQuery.refetch()}
          />
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!profileForm.name.trim()) {
                setProfileNotice({ ok: false, text: 'Full name is required.' });
                return;
              }
              updateProfileMutation.mutate({
                name: profileForm.name.trim(),
                email: profileForm.email.trim(),
                role: profileForm.role.trim(),
                organization: profileForm.organization.trim(),
                bio: profileForm.bio.trim(),
              });
            }}
            className="space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Full Name</label>
                <input
                  type="text"
                  value={profileForm.name}
                  onChange={(e) => setProfileDraft((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="Enter your full name"
                  className="w-full rounded-md bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Email Address</label>
                <input
                  type="email"
                  value={profileForm.email}
                  onChange={(e) => setProfileDraft((prev) => ({ ...prev, email: e.target.value }))}
                  placeholder="you@example.com"
                  className="w-full rounded-md bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Role</label>
                <input
                  type="text"
                  value={profileForm.role}
                  onChange={(e) => setProfileDraft((prev) => ({ ...prev, role: e.target.value }))}
                  placeholder="e.g. Project Lead"
                  className="w-full rounded-md bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Organization / Team</label>
                <input
                  type="text"
                  value={profileForm.organization}
                  onChange={(e) => setProfileDraft((prev) => ({ ...prev, organization: e.target.value }))}
                  placeholder="e.g. Engineering Department"
                  className="w-full rounded-md bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Bio / Focus</label>
              <textarea
                rows={2}
                value={profileForm.bio}
                onChange={(e) => setProfileDraft((prev) => ({ ...prev, bio: e.target.value }))}
                placeholder="Brief summary of your workspace goals or focus areas…"
                className="w-full rounded-md bg-[#090D16] border border-slate-800 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="submit"
                disabled={updateProfileMutation.isPending}
                className="px-4 py-2 rounded-md bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-semibold text-xs transition-colors"
              >
                {updateProfileMutation.isPending ? 'Saving…' : 'Save Profile'}
              </button>
              {profileNotice ? (
                <span className={`text-xs ${profileNotice.ok ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {profileNotice.text}
                </span>
              ) : null}
            </div>
          </form>
        )}
      </section>

      {/* 2. Project Trash (Restore or Permanently Delete) */}
      <section id="trash" className="rounded-lg border border-slate-800/90 bg-[#0F1623] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Trash — Deleted Projects</h2>
            <p className="text-xs text-slate-400">
              Deleted projects stay here until you restore them or remove them permanently.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Link
              to="/projects"
              className="px-3 py-1.5 rounded-md border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-xs text-slate-200"
            >
              Open Projects
            </Link>
            <button
              type="button"
              onClick={() => void trashQuery.refetch()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-xs text-slate-200"
            >
              <IconRotateCcw className={`w-3.5 h-3.5 ${trashQuery.isFetching ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {trashActionNotice ? (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-200">
            <span>{trashActionNotice}</span>
            <Link to="/projects" className="text-sky-300 hover:underline font-medium">
              Go to Projects
            </Link>
          </div>
        ) : null}

        {trashQuery.isError ? (
          <ErrorBanner
            title="Unable to load Trash"
            message={trashQuery.error instanceof Error ? trashQuery.error.message : 'Trash API error'}
            onRetry={() => void trashQuery.refetch()}
          />
        ) : trashQuery.isLoading ? (
          <div className="h-20 rounded bg-slate-800/40 animate-pulse" />
        ) : trashed.length === 0 ? (
          <EmptyState
            title="Trash is empty"
            description="Projects deleted from the Projects page appear here so you can restore or permanently delete them."
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {trashed.map((p) => {
              const isConfirmingPermanent = confirmPermanentDeleteId === p.project_id;
              return (
                <div
                  key={p.project_id}
                  className="rounded-md border border-slate-800 bg-[#0B101B] p-4 flex flex-col justify-between gap-3"
                >
                  <div>
                    <p className="text-sm font-semibold text-slate-100">{p.label}</p>
                    {p.description ? (
                      <p className="text-xs text-slate-400 mt-1.5">{p.description}</p>
                    ) : null}
                    <p className="text-[11px] font-mono tabular-nums text-slate-500 mt-2">
                      Deleted {formatDateTime(p.deleted_at)} · {p.file_count ?? 0} files
                    </p>
                  </div>

                  <div className="pt-2.5 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <button
                      type="button"
                      disabled={restoreMutation.isPending}
                      onClick={() => restoreMutation.mutate(p.project_id)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25"
                    >
                      <IconRotateCcw className="w-3.5 h-3.5" />
                      Restore
                    </button>

                    {isConfirmingPermanent ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={permanentDeleteMutation.isPending}
                          onClick={() => permanentDeleteMutation.mutate(p.project_id)}
                          className="px-2 py-1 rounded text-[11px] font-semibold bg-rose-500/25 text-rose-200 border border-rose-500/50 hover:bg-rose-500/35"
                        >
                          Confirm Forever
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmPermanentDeleteId(null)}
                          className="px-2 py-1 rounded text-[11px] text-slate-400 hover:text-slate-200"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmPermanentDeleteId(p.project_id)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded text-rose-300 hover:bg-rose-500/10"
                      >
                        <IconTrash className="w-3.5 h-3.5" />
                        Delete Permanently
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 3. Clean Workspace Reset */}
      <section className="rounded-lg border border-slate-800/90 bg-[#0F1623] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">Reset Workspace Data</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Restore the 2 starter working projects, task history, and saved project notes.
          </p>
        </div>
        <div className="shrink-0">
          {confirmReset ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={resetMutation.isPending}
                onClick={() => resetMutation.mutate()}
                className="px-3 py-2 rounded-md bg-rose-500/20 text-rose-200 border border-rose-500/40 hover:bg-rose-500/30 text-xs font-semibold"
              >
                {resetMutation.isPending ? 'Resetting…' : 'Confirm Reset'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="px-2.5 py-2 rounded-md text-xs text-slate-400 hover:text-slate-200"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-slate-200 font-medium text-xs"
            >
              <IconRotateCcw className="w-3.5 h-3.5 text-amber-400" />
              Reset Workspace
            </button>
          )}
        </div>
      </section>

      {/* 4. Advanced Model & Connection Preferences (Collapsed by default) */}
      <section className="rounded-lg border border-slate-800/90 bg-[#0F1623] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Advanced Preferences</h2>
            <p className="text-xs text-slate-400">
              Optional AI model parameters and custom server endpoint settings.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="px-3 py-1.5 rounded-md border border-slate-700 bg-slate-800/70 hover:bg-slate-800 text-xs text-slate-200 whitespace-nowrap"
          >
            {showAdvanced ? 'Hide Advanced Settings' : 'Show Advanced Settings'}
          </button>
        </div>

        {showAdvanced ? (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 pt-3 border-t border-slate-800/80">
            <div className="xl:col-span-6 space-y-4">
              <div>
                <h3 className="text-xs font-semibold text-slate-200">Model & Execution Parameters</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Adjust model selection, temperature, retry count, and note retrieval limit.
                </p>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  updateConfigMutation.mutate(configForm);
                }}
                className="space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Provider</label>
                    <input
                      type="text"
                      value={configForm.provider}
                      onChange={(e) => setConfigDraft((prev) => ({ ...prev, provider: e.target.value }))}
                      className="w-full rounded-md bg-[#090D16] border border-slate-800 px-3 py-2 text-xs font-mono text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Reasoning Model</label>
                    <input
                      type="text"
                      value={configForm.model}
                      onChange={(e) => setConfigDraft((prev) => ({ ...prev, model: e.target.value }))}
                      className="w-full rounded-md bg-[#090D16] border border-slate-800 px-3 py-2 text-xs font-mono text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Embedding Model</label>
                    <input
                      type="text"
                      value={configForm.embedding_model || ''}
                      onChange={(e) => setConfigDraft((prev) => ({ ...prev, embedding_model: e.target.value }))}
                      className="w-full rounded-md bg-[#090D16] border border-slate-800 px-3 py-2 text-xs font-mono text-slate-100"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Temperature</label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      max="2"
                      value={configForm.temperature}
                      onChange={(e) => setConfigDraft((prev) => ({ ...prev, temperature: Number(e.target.value) }))}
                      className="w-full rounded-md bg-[#090D16] border border-slate-800 px-3 py-2 text-xs font-mono text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Max Retries</label>
                    <input
                      type="number"
                      min="0"
                      max="5"
                      value={configForm.max_retries}
                      onChange={(e) => setConfigDraft((prev) => ({ ...prev, max_retries: Number(e.target.value) }))}
                      className="w-full rounded-md bg-[#090D16] border border-slate-800 px-3 py-2 text-xs font-mono text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Notes Limit</label>
                    <input
                      type="number"
                      min="1"
                      max="12"
                      value={configForm.rag_top_k}
                      onChange={(e) => setConfigDraft((prev) => ({ ...prev, rag_top_k: Number(e.target.value) }))}
                      className="w-full rounded-md bg-[#090D16] border border-slate-800 px-3 py-2 text-xs font-mono text-slate-100"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="submit"
                    disabled={updateConfigMutation.isPending}
                    className="px-3.5 py-2 rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs"
                  >
                    {updateConfigMutation.isPending ? 'Saving…' : 'Save Preferences'}
                  </button>
                  {configNotice ? <span className="text-xs text-emerald-400">{configNotice}</span> : null}
                </div>
              </form>
            </div>

            <div className="xl:col-span-6 space-y-4">
              <div>
                <h3 className="text-xs font-semibold text-slate-200">Custom Service Endpoint</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Leave blank to use the built-in workspace service, or enter a custom HTTPS endpoint.
                </p>
              </div>

              <form onSubmit={handleSaveAndTestConnection} className="space-y-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Service Base URL</label>
                  <input
                    type="text"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="Blank = default (same-origin)"
                    className="w-full rounded-md bg-[#090D16] border border-slate-800 px-3 py-2 text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="submit"
                    disabled={testingConn}
                    className="px-3.5 py-2 rounded-md bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-semibold text-xs"
                  >
                    {testingConn ? 'Testing…' : 'Save & Test Connection'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUrlInput('');
                      setApiBaseUrl('');
                      setConnectionStatus({ ok: true, text: 'Restored default workspace connection.' });
                      void queryClient.invalidateQueries();
                    }}
                    className="px-3.5 py-2 rounded-md border border-slate-700 bg-slate-800/60 hover:bg-slate-800 text-xs text-slate-200"
                  >
                    Use Default
                  </button>
                </div>

                {connectionStatus ? (
                  <p className={`text-xs ${connectionStatus.ok ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {connectionStatus.text}
                  </p>
                ) : null}
              </form>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
