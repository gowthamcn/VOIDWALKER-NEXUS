import React, { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { API_PATHS, apiRequest, streamGlobalEvents } from '../services/api';
import { AGENT_MAP, getInitials, toList } from '../lib/backend-data';
import {
  IconBug,
  IconClock,
  IconCpu,
  IconDatabase,
  IconFolder,
  IconGrid,
  IconPlay,
  IconPlus,
  IconSettings,
  IconShieldCheck,
} from './Icons';

interface LayoutProps {
  children: React.ReactNode;
}

const NAV_ITEMS = [
  { to: '/', label: 'Overview', icon: IconGrid },
  { to: '/projects', label: 'Projects', icon: IconFolder },
  { to: '/tasks', label: 'Tasks', icon: IconPlay },
  { to: '/agents', label: 'Agents', icon: IconCpu },
  { to: '/timeline', label: 'Timeline', icon: IconClock },
  { to: '/approvals', label: 'Approvals', icon: IconShieldCheck, badgeKey: 'approvals' as const },
  { to: '/memory', label: 'Memory', icon: IconDatabase },
  { to: '/debugging', label: 'Issue Recovery', icon: IconBug },
  { to: '/settings', label: 'Settings', icon: IconSettings },
];

const ROUTE_TITLES: Record<string, string> = {
  '/': 'Overview',
  '/projects': 'Projects & Files',
  '/tasks': 'Tasks',
  '/agents': 'Agents',
  '/timeline': 'Timeline',
  '/approvals': 'Approvals',
  '/memory': 'Memory',
  '/debugging': 'Issue Recovery',
  '/settings': 'Settings',
};

export function Layout({ children }: LayoutProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [liveAgentId, setLiveAgentId] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const healthQuery = useQuery({
    queryKey: ['health'],
    queryFn: () => apiRequest<Record<string, unknown>>(API_PATHS.health),
    refetchInterval: 5000,
  });

  const approvalsQuery = useQuery({
    queryKey: ['approvals'],
    queryFn: () => apiRequest<{ pending?: unknown[] }>(API_PATHS.approvals),
    refetchInterval: 4000,
  });

  const profileQuery = useQuery({
    queryKey: ['profile'],
    queryFn: () => apiRequest<{ name?: string; role?: string }>(API_PATHS.profile),
  });

  useEffect(() => {
    const unsubscribe = streamGlobalEvents((evt) => {
      if (evt.type === 'agent_switch' && typeof evt.to_agent === 'string') {
        setLiveAgentId(evt.to_agent);
      } else if (evt.type === 'status_update' && ['completed', 'failed', 'cancelled'].includes(String(evt.status))) {
        setLiveAgentId(null);
      } else if (evt.type === 'connected') {
        setLiveAgentId(typeof evt.active_agent === 'string' ? evt.active_agent : null);
      }
      void queryClient.invalidateQueries({ queryKey: ['agents'] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      void queryClient.invalidateQueries({ queryKey: ['approvals'] });
      void queryClient.invalidateQueries({ queryKey: ['timeline'] });
      void queryClient.invalidateQueries({ queryKey: ['debugging'] });
      void queryClient.invalidateQueries({ queryKey: ['health'] });
    });
    return unsubscribe;
  }, [queryClient]);

  const activeAgent =
    liveAgentId ||
    (typeof healthQuery.data?.active_agent === 'string' ? healthQuery.data.active_agent : null);
  const activeAgentMeta = activeAgent ? AGENT_MAP[activeAgent] : null;
  const pendingApprovals = toList(approvalsQuery.data, 'pending').length;
  const currentTitle = ROUTE_TITLES[location.pathname] || 'Workspace';
  const profileName = profileQuery.data?.name || 'Profile';
  const profileInitials = getInitials(profileName);

  return (
    <div className="min-h-screen flex bg-[#090D16] text-slate-100">
      <aside
        className={`${
          mobileMenuOpen ? 'fixed inset-y-0 left-0 z-40 flex' : 'hidden'
        } lg:static lg:flex w-64 shrink-0 flex-col border-r border-slate-800/90 bg-[#0B101B]`}
      >
        <div className="h-14 px-4 flex items-center justify-between border-b border-slate-800/90">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-md bg-sky-500/15 border border-sky-400/30 flex items-center justify-center font-mono text-xs font-semibold text-sky-400">
              VW
            </div>
            <div>
              <p className="text-sm font-bold tracking-tight text-slate-100 whitespace-nowrap">VOIDWALKER</p>
              <p className="text-[11px] text-slate-400 whitespace-nowrap">Multi-Agent Platform</p>
            </div>
          </div>
          <button
            type="button"
            className="lg:hidden text-xs text-slate-400 hover:text-slate-200 px-2 py-1"
            onClick={() => setMobileMenuOpen(false)}
          >
            Close
          </button>
        </div>

        <nav className="flex-1 px-2.5 py-3 space-y-0.5 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const showBadge = item.badgeKey === 'approvals' && pendingApprovals > 0;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                onClick={() => setMobileMenuOpen(false)}
                className={({ isActive }) =>
                  `flex items-center justify-between gap-2.5 px-3 py-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-slate-800/80 text-white border border-slate-700/80'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/40 border border-transparent'
                  }`
                }
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {showBadge ? (
                  <span className="px-1.5 py-0.5 text-[11px] font-mono tabular-nums rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                    {pendingApprovals}
                  </span>
                ) : null}
              </NavLink>
            );
          })}
        </nav>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 px-4 sm:px-6 border-b border-slate-800/90 bg-[#0B101B]/85 backdrop-blur flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden px-2.5 py-1.5 rounded border border-slate-800 text-xs text-slate-300 hover:bg-slate-800"
            >
              Menu
            </button>
            <div className="flex items-center gap-2 text-xs sm:text-sm min-w-0">
              <span className="text-slate-500 hidden sm:inline whitespace-nowrap">VOIDWALKER</span>
              <span className="text-slate-600 hidden sm:inline">/</span>
              <h1 className="font-semibold text-slate-100 truncate">{currentTitle}</h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {activeAgentMeta ? (
              <div
                className="hidden sm:inline-flex items-center gap-2 px-2.5 py-1 rounded border text-xs font-medium whitespace-nowrap"
                style={{
                  color: activeAgentMeta.color,
                  borderColor: `${activeAgentMeta.color}40`,
                  backgroundColor: `${activeAgentMeta.color}12`,
                }}
              >
                <span className="w-1.5 h-1.5 rounded-sm shrink-0" style={{ backgroundColor: activeAgentMeta.color }} />
                Running: {activeAgentMeta.name}
              </div>
            ) : null}

            <button
              type="button"
              onClick={() => navigate('/tasks')}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs whitespace-nowrap shrink-0 transition-colors"
            >
              <IconPlus className="w-3.5 h-3.5" />
              New Task
            </button>

            <Link
              to="/settings#profile"
              title="Profile & Workspace Settings"
              className="hidden sm:inline-flex items-center gap-2 px-2.5 py-1 rounded-md border border-slate-800 bg-[#0F1623] hover:border-slate-700 text-xs text-slate-200 whitespace-nowrap shrink-0 transition-colors"
            >
              <span className="w-6 h-6 rounded-full bg-sky-500/15 border border-sky-400/30 text-sky-300 font-semibold text-[11px] flex items-center justify-center shrink-0">
                {profileInitials}
              </span>
              <span className="max-w-[130px] truncate font-medium">{profileName}</span>
            </Link>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
