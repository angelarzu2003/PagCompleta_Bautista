import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Radio, ExternalLink, FolderKanban, Search, ChevronLeft, ChevronRight } from 'lucide-react';
import { Card } from '../ui/Card';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { LiveProjectEvent, Project } from '../../types/domain';
import {
  ACTOR_LABELS,
  PROCESS_PHASES,
  STATUS_LABELS,
  STEP_INFO,
  describeLiveEvent,
  getViewerGuidance,
  isTerminalStatus,
  phaseOf,
  whoIsInCharge,
} from '../../utils/projectProcess';

type Conn = 'connecting' | 'live' | 'retrying' | 'expired';
type Filter = 'activos' | 'mios' | 'recientes' | 'terminados' | 'todos';

interface LastEvent {
  text: string;
  who: string;
  at: string;
}

const PAGE_SIZE = 10;
const RECENT_MS = 15 * 60 * 1000; // «con movimiento reciente» = últimos 15 minutos

const CONN_LABEL: Record<Conn, string> = {
  connecting: 'Conectando…',
  live: 'En vivo',
  retrying: 'Reconectando…',
  expired: 'Sesión expirada',
};

function ago(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'hace unos segundos';
  if (s < 3600) return `hace ${Math.round(s / 60)} min`;
  if (s < 86400) return `hace ${Math.round(s / 3600)} h`;
  return new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });
}

/** Barra de 4 fases; la actual parpadea suavemente. */
const PhaseBar: React.FC<{ p: Project; labels?: boolean }> = ({ p, labels }) => {
  const current = phaseOf(p.status, p.status_history || []);
  const ended = isTerminalStatus(p.status);
  const stopped = p.status === 'Rejected' || p.status === 'Cancelled';
  return (
    <div className="grid grid-cols-4 gap-1" aria-label={`Fase ${current} de 4`}>
      {PROCESS_PHASES.map(ph => {
        const done = ph.n < current || p.status === 'Closed';
        const isNow = ph.n === current && !ended;
        return (
          <div key={ph.n} className="space-y-1">
            <div
              className={`h-1.5 rounded-full ${
                done ? 'bg-emerald-500' : isNow ? 'bg-secondary animate-soft-pulse' : stopped && ph.n === current ? 'bg-red-500' : 'bg-slate-200'
              }`}
            />
            {labels && <p className={`text-[10px] truncate ${isNow ? 'font-bold text-primary' : 'text-slate-400'}`}>{ph.title}</p>}
          </div>
        );
      })}
    </div>
  );
};

const statusPill = (p: Project) =>
  p.status === 'Rejected' || p.status === 'Cancelled'
    ? 'bg-red-50 text-red-700'
    : p.status === 'Closed'
      ? 'bg-emerald-50 text-emerald-700'
      : 'bg-secondary-light text-secondary';

/**
 * Avance en vivo de los proyectos asignados al usuario (cualquier rol).
 * Lista compacta con búsqueda, filtros y páginas (pensada para decenas de proyectos)
 * y el detalle del proyecto elegido. Un solo canal SSE por pestaña; cada aviso vuelve a
 * pedir ese proyecto por la API normal, que aplica los permisos del rol activo.
 */
export const LiveProjectsBoard: React.FC = () => {
  const { user, activeRole } = useAuth();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [conn, setConn] = useState<Conn>('connecting');
  const [last, setLast] = useState<Record<string, LastEvent>>({});
  const [flash, setFlash] = useState<Record<string, number>>({});
  const [now, setNow] = useState(Date.now());
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('activos');
  const [page, setPage] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const known = useRef<Set<string>>(new Set());

  const loadAll = useCallback(async () => {
    try {
      const list = await api.getProjects();
      known.current = new Set(list.map(p => p.id));
      setProjects(list);
    } catch {
      setProjects(prev => prev ?? []);
    }
  }, []);

  const refreshOne = useCallback(
    async (id: string) => {
      if (!known.current.has(id)) return loadAll(); // un proyecto nuevo para este usuario
      try {
        const p = await api.getProjectById(id);
        setProjects(prev => (prev ? prev.map(x => (x.id === id ? p : x)) : prev));
      } catch {
        loadAll(); // perdió el acceso o cambió de rol
      }
    },
    [loadAll]
  );

  useEffect(() => {
    loadAll();
    let es: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const open = () => {
      if (stopped) return;
      es = new EventSource(api.globalLiveUrl());
      es.addEventListener('ready', () => {
        setConn('live');
        loadAll(); // recupera lo que pasó mientras no hubo conexión
      });
      es.addEventListener('progress', (msg: MessageEvent) => {
        setConn('live');
        const e = JSON.parse(msg.data) as LiveProjectEvent & { project_id: string };
        const d = describeLiveEvent(e);
        setLast(prev => ({ ...prev, [e.project_id]: { text: d.text, who: d.who, at: e.at } }));
        setFlash(prev => ({ ...prev, [e.project_id]: Date.now() }));
        refreshOne(e.project_id);
      });
      es.addEventListener('expired', () => {
        es?.close();
        setConn('expired');
      });
      es.onerror = () => {
        setConn('retrying');
        if (es && es.readyState === EventSource.CLOSED) retry = setTimeout(open, 4000);
      };
    };
    open();
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      stopped = true;
      es?.close();
      clearTimeout(retry);
      clearInterval(tick);
    };
  }, [loadAll, refreshOne, activeRole]);

  const isMine = useCallback(
    (p: Project) => {
      const isPI = p.pi_user_id === user?.id;
      const isTeam = isPI || Boolean(p.members?.some(m => m.user_id === user?.id && !m.left_at));
      return getViewerGuidance(p.status, { role: activeRole, isPI, isTeam }).kind === 'yours';
    },
    [user?.id, activeRole]
  );
  const isRecent = useCallback((p: Project) => Boolean(flash[p.id] && now - flash[p.id] < RECENT_MS), [flash, now]);

  const all = projects || [];
  const counts: Record<Filter, number> = useMemo(
    () => ({
      activos: all.filter(p => !isTerminalStatus(p.status)).length,
      mios: all.filter(isMine).length,
      recientes: all.filter(isRecent).length,
      terminados: all.filter(p => isTerminalStatus(p.status)).length,
      todos: all.length,
    }),
    [all, isMine, isRecent]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all
      .filter(p => {
        if (filter === 'activos' && isTerminalStatus(p.status)) return false;
        if (filter === 'terminados' && !isTerminalStatus(p.status)) return false;
        if (filter === 'mios' && !isMine(p)) return false;
        if (filter === 'recientes' && !isRecent(p)) return false;
        if (!q) return true;
        return [p.code, p.title, p.pi_full_name, STATUS_LABELS[p.status]].some(v => (v || '').toLowerCase().includes(q));
      })
      .sort((a, b) => (flash[b.id] || 0) - (flash[a.id] || 0) || (b.updated_at || '').localeCompare(a.updated_at || ''));
  }, [all, filter, query, isMine, isRecent, flash]);

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pages - 1);
  const visible = filtered.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);
  const selected = all.find(p => p.id === selectedId) || filtered[0] || null;

  useEffect(() => setPage(0), [filter, query]);

  const FILTERS: { key: Filter; label: string }[] = [
    { key: 'activos', label: 'En curso' },
    { key: 'mios', label: 'Me toca a mí' },
    { key: 'recientes', label: 'Con movimiento' },
    { key: 'terminados', label: 'Terminados' },
    { key: 'todos', label: 'Todos' },
  ];

  return (
    <div className="space-y-4">
      {/* Barra superior: estado del canal, búsqueda y filtros */}
      <Card padding="p-4" className="space-y-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Buscar por código, título, investigador o estado…"
              aria-label="Buscar proyecto"
              className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-component bg-surface-sunken"
            />
          </div>
          <span
            className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-full border ${
              conn === 'live' ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : conn === 'expired' ? 'border-red-200 bg-red-50 text-red-700' : 'border-slate-200 bg-slate-50 text-slate-600'
            }`}
            role="status"
          >
            <span className={`w-2 h-2 rounded-full ${conn === 'live' ? 'bg-emerald-500 animate-soft-pulse' : conn === 'expired' ? 'bg-red-500' : 'bg-slate-400'}`} />
            {CONN_LABEL[conn]}
          </span>
        </div>
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filtrar proyectos">
          {FILTERS.map(f => (
            <button
              key={f.key}
              type="button"
              role="tab"
              aria-selected={filter === f.key}
              onClick={() => setFilter(f.key)}
              className={`text-[11px] font-semibold px-3 py-1.5 rounded-full border transition-colors ${
                filter === f.key ? 'bg-primary text-white border-primary' : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
              }`}
            >
              {f.label} <span className="opacity-70 font-mono">{counts[f.key]}</span>
            </button>
          ))}
        </div>
      </Card>

      {projects === null ? (
        <p className="text-xs text-slate-400 py-6 text-center">Cargando proyectos…</p>
      ) : all.length === 0 ? (
        <Card padding="p-6">
          <div className="flex items-center gap-3 text-xs text-slate-500">
            <FolderKanban className="w-5 h-5 text-slate-400" />
            No tienes proyectos asignados. Cuando te vinculen a uno, aparecerá aquí con su avance en vivo.
          </div>
        </Card>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_380px] gap-4 items-start">
          {/* Lista compacta: una fila por proyecto */}
          <div className="bg-white rounded-card border border-slate-200/90 shadow-soft overflow-hidden">
            {visible.length === 0 ? (
              <p className="text-xs text-slate-400 p-6 text-center">Ningún proyecto coincide con el filtro.</p>
            ) : (
              <ul className="divide-y divide-slate-100" aria-live="polite">
                {visible.map(p => {
                  const isSel = selected?.id === p.id;
                  const recent = isRecent(p);
                  return (
                    <li key={`${p.id}-${flash[p.id] || 0}`}>
                      <button
                        type="button"
                        onClick={() => setSelectedId(p.id)}
                        aria-current={isSel ? 'true' : undefined}
                        className={`w-full text-left px-4 py-3 grid grid-cols-[minmax(0,1fr)_120px_56px] sm:grid-cols-[minmax(0,1fr)_150px_120px_56px] gap-3 items-center transition-colors ${
                          isSel ? 'bg-secondary-light' : 'hover:bg-slate-50'
                        } ${recent ? 'animate-live-flash' : ''}`}
                      >
                        <span className="min-w-0">
                          <span className="flex items-center gap-1.5">
                            {recent && <span className="w-1.5 h-1.5 rounded-full bg-secondary animate-soft-pulse shrink-0" aria-label="Con movimiento reciente" />}
                            <span className="text-[10px] font-mono text-slate-400">{p.code}</span>
                          </span>
                          <span className="block text-xs font-bold text-primary truncate">{p.title}</span>
                        </span>
                        <span className="hidden sm:block">
                          <PhaseBar p={p} />
                        </span>
                        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full text-center truncate ${statusPill(p)}`}>{STATUS_LABELS[p.status]}</span>
                        <span className="text-[11px] font-mono font-bold text-primary tabular-nums text-right">{p.overall_progress ?? 0}%</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {filtered.length > PAGE_SIZE && (
              <div className="flex items-center justify-between px-4 py-2.5 border-t border-slate-100 text-[11px] text-slate-500">
                <span>
                  {safePage * PAGE_SIZE + 1}–{Math.min(filtered.length, (safePage + 1) * PAGE_SIZE)} de {filtered.length}
                </span>
                <span className="flex items-center gap-1">
                  <button type="button" disabled={safePage === 0} onClick={() => setPage(safePage - 1)} className="p-1 rounded hover:bg-slate-100 disabled:opacity-40" aria-label="Página anterior">
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="font-mono">
                    {safePage + 1} / {pages}
                  </span>
                  <button type="button" disabled={safePage >= pages - 1} onClick={() => setPage(safePage + 1)} className="p-1 rounded hover:bg-slate-100 disabled:opacity-40" aria-label="Página siguiente">
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </span>
              </div>
            )}
          </div>

          {/* Detalle del proyecto elegido */}
          {selected && <ProjectDetailCard key={`${selected.id}-${flash[selected.id] || 0}`} p={selected} ev={last[selected.id]} now={now} flashed={Boolean(flash[selected.id])} />}
        </div>
      )}
    </div>
  );
};

const ProjectDetailCard: React.FC<{ p: Project; ev?: LastEvent; now: number; flashed: boolean }> = ({ p, ev, now, flashed }) => {
  const ended = isTerminalStatus(p.status);
  const step = STEP_INFO[p.status];
  const who = step.actor ? whoIsInCharge(step.actor, p) : '';
  return (
    <Card padding="p-6" className={`space-y-4 xl:sticky xl:top-24 ${flashed ? 'animate-live-flash' : ''}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[10px] font-mono text-slate-400">{p.code}</p>
          <h2 className="text-sm font-bold text-primary leading-snug">{p.title}</h2>
          {p.pi_full_name && <p className="text-[11px] text-slate-500 mt-0.5">{p.pi_full_name}</p>}
        </div>
        <span className={`shrink-0 text-[11px] font-semibold px-2 py-0.5 rounded-full ${statusPill(p)}`}>{STATUS_LABELS[p.status]}</span>
      </div>

      <PhaseBar p={p} labels />

      {(p.status === 'In progress' || p.status === 'Closure requested' || p.status === 'Closed') && (
        <div className="space-y-1">
          <div className="flex justify-between text-[11px] text-slate-500">
            <span>Avance ponderado</span>
            <span className="font-mono font-bold text-primary">{p.overall_progress ?? 0}%</span>
          </div>
          <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
            <div className="h-full bg-secondary transition-all duration-700" style={{ width: `${p.overall_progress ?? 0}%` }} />
          </div>
        </div>
      )}

      {!ended && step.actor && (
        <div className="rounded-component border border-slate-200 p-3 space-y-0.5">
          <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">Ahora le toca a</p>
          <p className="text-xs font-bold text-primary">{ACTOR_LABELS[step.actor]}</p>
          {who && <p className="text-xs text-secondary font-semibold">{who}</p>}
          <p className="text-[11px] text-slate-600">{step.action}</p>
        </div>
      )}

      <p className="text-[11px] text-slate-500 flex items-start gap-1.5">
        <Radio className="w-3.5 h-3.5 text-secondary shrink-0 mt-px" />
        {ev ? `${ev.text} · ${ev.who} · ${ago(ev.at, now)}` : `Última actualización ${ago(p.updated_at || p.created_at || new Date().toISOString(), now)}`}
      </p>

      <div className="flex items-center gap-4 pt-1 text-xs">
        <a href={`#/proyectos/${p.id}`} className="font-semibold text-secondary hover:underline">Abrir expediente</a>
        <a href={`/monitor.html?proyecto=${encodeURIComponent(p.id)}`} target="_blank" rel="noopener" className="inline-flex items-center gap-1 font-semibold text-secondary hover:underline">
          Monitor <ExternalLink className="w-3 h-3" />
        </a>
      </div>
    </Card>
  );
};
