import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Radio, RefreshCw, WifiOff, Lock, ExternalLink, Activity as ActivityIcon, Sparkles } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../api/client';
import { Card } from '../../components/ui/Card';
import { Badge } from '../../components/ui/Badge';
import { ProjectProcessBar } from '../../components/project/ProjectProcessBar';
import { StateFlowDiagram } from '../../components/project/StateFlowDiagram';
import {
  Activity,
  LiveProjectEvent,
  ObservationSubsanationItem,
  Project,
  ProjectClosureChecklist,
  ProjectStatus,
  ResearchProduct,
  ReviewAssignment,
} from '../../types/domain';
import { getHashQueryParam, lastProjectId, rememberProject } from '../../utils/routing';
import { STATUS_LABELS, describeLiveEvent, LiveEventKind } from '../../utils/projectProcess';

type Connection = 'conectando' | 'en-vivo' | 'reconectando' | 'sin-acceso' | 'expirada';

const CONNECTION_UI: Record<Connection, { label: string; cls: string; icon: React.ReactNode }> = {
  conectando: { label: 'Conectando…', cls: 'bg-slate-100 text-slate-600 border-slate-200', icon: <RefreshCw className="w-3.5 h-3.5 motion-safe:animate-spin" /> },
  'en-vivo': { label: 'En vivo', cls: 'bg-success-bg text-success-text border-success-border', icon: <Radio className="w-3.5 h-3.5 motion-safe:animate-pulse" /> },
  reconectando: { label: 'Reconectando…', cls: 'bg-warning-bg text-warning-text border-warning-border', icon: <RefreshCw className="w-3.5 h-3.5 motion-safe:animate-spin" /> },
  'sin-acceso': { label: 'Sin conexión', cls: 'bg-danger-bg text-danger-text border-danger-border', icon: <WifiOff className="w-3.5 h-3.5" /> },
  expirada: { label: 'Sesión expirada', cls: 'bg-danger-bg text-danger-text border-danger-border', icon: <Lock className="w-3.5 h-3.5" /> },
};

const KIND_DOT: Record<LiveEventKind, string> = {
  estado: 'bg-secondary',
  evaluacion: 'bg-violet-500',
  ejecucion: 'bg-emerald-500',
  documento: 'bg-slate-400',
  propuesta: 'bg-sky-400',
};

function timeAgo(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 10) return 'ahora';
  if (s < 60) return `hace ${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `hace ${h} h`;
  return new Date(iso).toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' });
}

/**
 * Flujo en vivo de una investigación: se elige el proyecto y la página se actualiza sola
 * cada vez que alguien registra un avance (canal SSE /projects/:id/live).
 */
export const LiveFlowView: React.FC = () => {
  const { user, activeRole } = useAuth();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [products, setProducts] = useState<ResearchProduct[]>([]);
  const [evaluations, setEvaluations] = useState<ReviewAssignment[]>([]);
  const [observations, setObservations] = useState<ObservationSubsanationItem[]>([]);
  const [checklist, setChecklist] = useState<ProjectClosureChecklist | null>(null);
  const [events, setEvents] = useState<LiveProjectEvent[]>([]);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [connection, setConnection] = useState<Connection>('conectando');
  const [lastUpdate, setLastUpdate] = useState<number | null>(null);
  const [statusFlash, setStatusFlash] = useState<{ from: ProjectStatus; to: ProjectStatus } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  const prevStatus = useRef<{ id: string; status: ProjectStatus } | null>(null);
  const refreshTimer = useRef<number | null>(null);

  // Reloj para los «hace X s»
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 10_000);
    return () => window.clearInterval(t);
  }, []);

  // Lista de investigaciones visibles para el rol y selección inicial
  useEffect(() => {
    api
      .getProjects()
      .then(list => {
        setProjects(list);
        const wanted = getHashQueryParam('proyecto') || lastProjectId();
        const pick = list.find(p => p.id === wanted) || list[0];
        setSelectedId(pick ? pick.id : null);
      })
      .catch(err => setError(err.message));
  }, [activeRole, user?.id]);

  /** Vuelve a pedir los datos del proyecto por la API normal (que aplica todos los permisos). */
  const refresh = useCallback(async (id: string) => {
    try {
      const p = await api.getProjectById(id);
      const [acts, prods, evals, obs, check] = await Promise.all([
        api.getActivities(id).catch(() => []),
        api.getProducts(id).catch(() => []),
        api.getProjectEvaluations(id).catch(() => []),
        api.getObservations(id).catch(() => []),
        api.getClosureChecklist(id).catch(() => null),
      ]);
      const prev = prevStatus.current;
      if (prev && prev.id === p.id && prev.status !== p.status) {
        setStatusFlash({ from: prev.status, to: p.status });
        window.setTimeout(() => setStatusFlash(null), 8000);
      }
      prevStatus.current = { id: p.id, status: p.status };
      setProject(p);
      setActivities(acts);
      setProducts(prods);
      setEvaluations(evals);
      setObservations(obs);
      setChecklist(check);
      setLastUpdate(Date.now());
      setError(null);
    } catch (err: any) {
      setError(err.message);
    }
  }, []);

  const scheduleRefresh = useCallback(
    (id: string) => {
      if (refreshTimer.current) window.clearTimeout(refreshTimer.current);
      refreshTimer.current = window.setTimeout(() => refresh(id), 250);
    },
    [refresh]
  );

  // Carga del proyecto elegido + canal en vivo
  useEffect(() => {
    if (!selectedId) return;
    rememberProject(selectedId);
    window.history.replaceState(null, '', `#/flujo?proyecto=${encodeURIComponent(selectedId)}`);
    prevStatus.current = null;
    setProject(null);
    setEvents([]);
    setFresh(new Set());
    setStatusFlash(null);
    setConnection('conectando');

    refresh(selectedId);
    const loadTimeline = () =>
      api
        .getProjectTimeline(selectedId)
        .then(list => setEvents(prev => mergeEvents(prev, list)))
        .catch(() => undefined);
    loadTimeline();

    const es = new EventSource(api.liveUrl(selectedId));
    let opened = false;
    es.onopen = () => {
      setConnection('en-vivo');
      // Tras una reconexión se recupera lo que pudo pasar mientras estaba caído
      if (opened) {
        refresh(selectedId);
        loadTimeline();
      }
      opened = true;
    };
    es.addEventListener('progress', (msg: MessageEvent) => {
      try {
        const e = JSON.parse(msg.data) as LiveProjectEvent;
        setEvents(prev => mergeEvents(prev, [e]));
        setFresh(prev => new Set(prev).add(e.id));
        window.setTimeout(
          () =>
            setFresh(prev => {
              const next = new Set(prev);
              next.delete(e.id);
              return next;
            }),
          12_000
        );
        scheduleRefresh(selectedId);
      } catch {
        /* evento mal formado: se ignora */
      }
    });
    es.addEventListener('expired', () => {
      es.close();
      setConnection('expirada');
    });
    es.onerror = () => setConnection(es.readyState === EventSource.CLOSED ? 'sin-acceso' : 'reconectando');

    return () => {
      es.close();
      if (refreshTimer.current) window.clearTimeout(refreshTimer.current);
    };
  }, [selectedId, refresh, scheduleRefresh]);

  const isPI = Boolean(project && user && project.pi_user_id === user.id);
  const isTeam = isPI || Boolean(project?.members?.some(m => m.user_id === user?.id && !m.left_at));

  const deliverables = activities.flatMap(a => a.deliverables || []);
  const deliveredCount = deliverables.filter(d => d.status === 'Submitted' || d.status === 'Approved').length;
  const doneActivities = activities.filter(a => a.progress >= 100).length;
  const validatedProducts = products.filter(p => p.validated_at).length;
  const conn = CONNECTION_UI[connection];

  return (
    <div className="space-y-6">
      {/* Encabezado */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-primary tracking-tight">Flujo en vivo</h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Elige una investigación y mira cómo avanza. La página se actualiza sola cada vez que alguien registra un avance.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {lastUpdate && <span className="text-[11px] text-slate-400 font-mono tabular-nums">Actualizado {timeAgo(new Date(lastUpdate).toISOString(), now)}</span>}
          <span role="status" className={`inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1 rounded-full border ${conn.cls}`}>
            {conn.icon}
            {conn.label}
          </span>
        </div>
      </div>

      {/* Selector de investigación */}
      <Card padding="p-4" className="flex flex-col md:flex-row md:items-center gap-3">
        <label htmlFor="flujo-proyecto" className="text-xs font-semibold text-slate-500 uppercase tracking-wider shrink-0">
          Investigación
        </label>
        <select
          id="flujo-proyecto"
          className="flex-1 min-w-0 rounded-component border border-slate-300 bg-white px-3 py-2 text-sm text-primary focus:outline-none focus:ring-2 focus:ring-secondary"
          value={selectedId ?? ''}
          onChange={e => setSelectedId(e.target.value || null)}
          disabled={!projects?.length}
        >
          {!projects && <option value="">Cargando investigaciones…</option>}
          {projects?.length === 0 && <option value="">No tienes investigaciones visibles</option>}
          {projects?.map(p => (
            <option key={p.id} value={p.id}>
              {p.code} · {p.title.length > 80 ? `${p.title.slice(0, 80)}…` : p.title} — {STATUS_LABELS[p.status]}
            </option>
          ))}
        </select>
        {project && (
          <a
            href={`#/proyectos/${encodeURIComponent(project.id)}`}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-secondary hover:underline shrink-0"
          >
            Abrir expediente <ExternalLink className="w-3.5 h-3.5" />
          </a>
        )}
      </Card>

      {error && (
        <div role="alert" className="text-xs text-danger-text bg-danger-bg border border-danger-border rounded-component p-3">
          {error}
        </div>
      )}
      {connection === 'expirada' && (
        <div role="alert" className="text-xs text-danger-text bg-danger-bg border border-danger-border rounded-component p-3">
          Tu sesión expiró por inactividad. Vuelve a iniciar sesión para seguir viendo el flujo en vivo.
        </div>
      )}

      {projects?.length === 0 && (
        <Card padding="p-8" className="text-center text-sm text-slate-500">
          Tu rol no tiene investigaciones visibles. Cuando participes en una, aparecerá aquí.
        </Card>
      )}

      {selectedId && !project && !error && <div className="py-12 text-center text-sm text-slate-500">Cargando el flujo…</div>}

      {project && (
        <>
          {/* Título del proyecto */}
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-mono text-xs font-bold text-secondary">{project.code}</span>
            <Badge status={project.status} />
            <h2 className="text-base sm:text-lg font-bold text-primary tracking-tight w-full">{project.title}</h2>
          </div>

          {statusFlash && (
            <div role="status" className="flex items-center gap-2 rounded-component border border-secondary/40 bg-secondary-light px-4 py-3 text-sm text-primary motion-safe:animate-flow-in">
              <Sparkles className="w-4 h-4 text-secondary shrink-0" />
              <span>
                El proyecto acaba de pasar de <strong>«{STATUS_LABELS[statusFlash.from]}»</strong> a <strong>«{STATUS_LABELS[statusFlash.to]}»</strong>.
              </span>
            </div>
          )}

          <ProjectProcessBar
            project={project}
            activeRole={activeRole}
            isPI={isPI}
            isTeam={isTeam}
            evaluations={evaluations}
            observations={observations}
            closureChecklist={checklist}
          />

          <Card padding="p-4" className="space-y-3">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <h2 className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Recorrido del proyecto</h2>
              <span className="text-[11px] text-slate-400">En azul, el camino que ya siguió. Punteado, los caminos posibles.</span>
            </div>
            <div className="overflow-x-auto -mx-1 px-1" tabIndex={0} aria-label="Diagrama de estados, desplazable">
              <StateFlowDiagram status={project.status} history={project.status_history || []} />
            </div>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Avance */}
            <div className="lg:col-span-2 space-y-4">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <Kpi label="Avance ponderado" value={`${project.overall_progress ?? 0}%`}>
                  <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden mt-2">
                    <div className="bg-secondary h-1.5 rounded-full transition-all duration-700" style={{ width: `${project.overall_progress ?? 0}%` }} />
                  </div>
                </Kpi>
                <Kpi label="Actividades completas" value={`${doneActivities} / ${activities.length}`} />
                <Kpi label="Entregables enviados" value={`${deliveredCount} / ${deliverables.length}`} />
                <Kpi label="Productos validados" value={`${validatedProducts} / ${products.length}`} />
              </div>

              <Card padding="p-4" className="space-y-3">
                <h2 className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Avance por actividad</h2>
                {activities.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    {project.status === 'In progress' ? 'El plan de trabajo aún no tiene actividades.' : 'Las actividades se siguen en la fase de ejecución.'}
                  </p>
                ) : (
                  <ul className="space-y-3">
                    {activities.map(a => (
                      <li key={a.id} className="space-y-1">
                        <div className="flex items-center justify-between gap-3 text-xs">
                          <span className="font-semibold text-primary min-w-0 truncate">{a.name}</span>
                          <span className={`font-mono font-bold tabular-nums shrink-0 ${a.is_overdue ? 'text-danger-action' : 'text-secondary'}`}>
                            {a.progress}%{a.is_overdue ? ' · vencida' : ''}
                          </span>
                        </div>
                        <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                          <div
                            className={`h-2 rounded-full transition-all duration-700 ${a.progress >= 100 ? 'bg-success-icon' : 'bg-secondary'}`}
                            style={{ width: `${a.progress}%` }}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>

            {/* Actividad en vivo */}
            <Card padding="p-4" className="space-y-3 self-start">
              <div className="flex items-center gap-2">
                <ActivityIcon className="w-4 h-4 text-secondary" />
                <h2 className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Actividad en vivo</h2>
              </div>
              {events.length === 0 ? (
                <p className="text-xs text-slate-500">Todavía no hay movimientos registrados. Cuando alguien haga un avance, aparecerá aquí al instante.</p>
              ) : (
                <ol className="space-y-2 max-h-[560px] overflow-y-auto pr-1" aria-live="polite">
                  {events.map(e => {
                    const d = describeLiveEvent(e);
                    const isNew = fresh.has(e.id);
                    return (
                      <li
                        key={e.id}
                        className={`flex gap-3 rounded-component p-2 ${isNew ? 'bg-secondary-light motion-safe:animate-flow-in' : ''}`}
                      >
                        <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${KIND_DOT[d.kind]}`} />
                        <div className="min-w-0">
                          <p className={`text-xs text-primary ${d.kind === 'estado' ? 'font-bold' : 'font-medium'}`}>
                            {d.text}
                            {isNew && <span className="ml-1.5 text-[10px] font-bold text-secondary uppercase">nuevo</span>}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {d.who} · <time dateTime={e.at}>{timeAgo(e.at, now)}</time>
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
};

const Kpi: React.FC<{ label: string; value: string; children?: React.ReactNode }> = ({ label, value, children }) => (
  <Card padding="p-4">
    <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider block">{label}</span>
    <span className="text-xl font-bold text-primary font-mono tabular-nums block mt-1 transition-all">{value}</span>
    {children}
  </Card>
);

/** Une eventos sin duplicados, del más reciente al más antiguo. */
function mergeEvents(prev: LiveProjectEvent[], incoming: LiveProjectEvent[]): LiveProjectEvent[] {
  const byId = new Map(prev.map(e => [e.id, e]));
  for (const e of incoming) byId.set(e.id, e);
  return [...byId.values()].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 100);
}
