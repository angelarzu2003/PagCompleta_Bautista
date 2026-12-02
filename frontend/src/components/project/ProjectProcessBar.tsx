import React from 'react';
import {
  CheckCircle2,
  Hourglass,
  UserCheck,
  Eye,
  RotateCcw,
  PauseCircle,
  XCircle,
  Info,
  Flag,
  ArrowRight,
  Clock,
  Radio,
} from 'lucide-react';
import { Card } from '../ui/Card';
import {
  ObservationSubsanationItem,
  Project,
  ProjectClosureChecklist,
  ReviewAssignment,
  SystemRoleCode,
} from '../../types/domain';
import { formatDate } from '../../utils/formatters';
import {
  ACTOR_LABELS,
  Detour,
  GuidanceKind,
  PROCESS_PHASES,
  STATUS_LABELS,
  STEP_INFO,
  getDetours,
  getViewerGuidance,
  whoIsInCharge,
  isTerminalStatus,
  phaseEnteredAt,
  phaseOf,
} from '../../utils/projectProcess';

interface ProjectProcessBarProps {
  project: Project;
  activeRole: SystemRoleCode | null | undefined;
  isPI: boolean;
  isTeam: boolean;
  evaluations: ReviewAssignment[];
  observations: ObservationSubsanationItem[];
  closureChecklist: ProjectClosureChecklist | null;
  /** Si se indica, muestra un enlace a la página de flujo en vivo del proyecto. */
  liveHref?: string;
}

const GUIDANCE_STYLE: Record<GuidanceKind, { box: string; icon: React.ReactNode }> = {
  yours: { box: 'bg-secondary-light border-secondary/40 text-primary', icon: <UserCheck className="w-5 h-5 text-secondary" /> },
  soon: { box: 'bg-blue-50 border-blue-200 text-primary', icon: <Clock className="w-5 h-5 text-secondary" /> },
  waiting: { box: 'bg-slate-50 border-slate-200 text-slate-700', icon: <Hourglass className="w-5 h-5 text-slate-500" /> },
  observer: { box: 'bg-slate-50 border-slate-200 text-slate-700', icon: <Eye className="w-5 h-5 text-slate-500" /> },
  done: { box: 'bg-slate-50 border-slate-200 text-slate-700', icon: <Flag className="w-5 h-5 text-slate-500" /> },
};

const DETOUR_STYLE: Record<Detour['tone'], string> = {
  warning: 'bg-warning-bg border-warning-border text-warning-text',
  danger: 'bg-danger-bg border-danger-border text-danger-text',
  info: 'bg-slate-50 border-slate-200 text-slate-600',
};

const DETOUR_ICON: Record<Detour['kind'], React.ReactNode> = {
  subsanacion: <RotateCcw className="w-3.5 h-3.5 shrink-0" />,
  suspendido: <PauseCircle className="w-3.5 h-3.5 shrink-0" />,
  rechazado: <XCircle className="w-3.5 h-3.5 shrink-0" />,
  cancelado: <XCircle className="w-3.5 h-3.5 shrink-0" />,
  reenviada: <RotateCcw className="w-3.5 h-3.5 shrink-0" />,
  'cierre-devuelto': <RotateCcw className="w-3.5 h-3.5 shrink-0" />,
};

/**
 * Barra de proceso del expediente: en qué fase está el proyecto, a quién le toca ahora,
 * qué sigue y qué le corresponde al usuario actual según su rol.
 */
export const ProjectProcessBar: React.FC<ProjectProcessBarProps> = ({
  project,
  activeRole,
  isPI,
  isTeam,
  evaluations,
  observations,
  closureChecklist,
  liveHref,
}) => {
  const status = project.status;
  const history = project.status_history || [];
  const current = phaseOf(status, history);
  const ended = isTerminalStatus(status);
  const stoppedEarly = status === 'Rejected' || status === 'Cancelled';
  const step = STEP_INFO[status];
  const guidance = getViewerGuidance(status, { role: activeRole, isPI, isTeam });
  const detours = getDetours(status, history);
  const gStyle = GUIDANCE_STYLE[guidance.kind];

  // Indicadores del paso actual (solo con datos que el rol ya puede ver)
  const metrics: string[] = [];
  if (status === 'Under review' && evaluations.length) {
    const active = evaluations.filter(e => !e.has_conflict_of_interest);
    metrics.push(`${active.filter(e => e.evaluation).length} de ${active.length} evaluaciones registradas`);
  }
  if (status === 'Changes requested' && observations.length) {
    metrics.push(`${observations.filter(o => o.resolved).length} de ${observations.length} observaciones subsanadas`);
  }
  if (status === 'In progress') metrics.push(`Avance ponderado: ${project.overall_progress ?? 0}%`);
  if ((status === 'In progress' || status === 'Closure requested') && closureChecklist) {
    metrics.push(`Checklist de cierre: ${closureChecklist.can_approve_closure ? 'completo' : 'incompleto'}`);
  }

  return (
    <Card padding="p-4" className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h2 className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">Proceso del proyecto</h2>
        <span className="flex items-center gap-3 text-[11px] text-slate-400">
          <span>
            Estado actual: <span className="font-semibold text-primary">{STATUS_LABELS[status]}</span>
          </span>
          {liveHref && (
            <a href={liveHref} className="inline-flex items-center gap-1 font-semibold text-secondary hover:underline">
              <Radio className="w-3.5 h-3.5" /> Ver flujo en vivo
            </a>
          )}
          <a
            href={`/monitor.html?proyecto=${encodeURIComponent(project.id)}`}
            target="_blank"
            rel="noopener"
            className="inline-flex items-center gap-1 font-semibold text-secondary hover:underline"
          >
            <ArrowRight className="w-3.5 h-3.5" /> Abrir monitor en otra ventana
          </a>
        </span>
      </div>

      {/* Fases ① a ④ */}
      <ol className="grid grid-cols-2 md:grid-cols-4 gap-2" aria-label="Fases del proyecto">
        {PROCESS_PHASES.map(ph => {
          const isDone = ph.n < current || (status === 'Closed' && ph.n === 4);
          const isCurrent = ph.n === current && !(status === 'Closed');
          const skipped = stoppedEarly && ph.n > current;
          const entered = phaseEnteredAt(ph.n, history);

          let box = 'border-slate-200 bg-white';
          let numCls = 'bg-slate-100 text-slate-500';
          let sub = 'Pendiente';
          if (isDone) {
            box = 'border-success-border bg-success-bg';
            numCls = 'bg-success-icon text-white';
            sub = entered ? `Completada · desde ${formatDate(entered)}` : 'Completada';
          } else if (isCurrent && stoppedEarly) {
            box = 'border-danger-border bg-danger-bg';
            numCls = 'bg-danger-action text-white';
            sub = STATUS_LABELS[status];
          } else if (isCurrent) {
            box = 'border-secondary bg-secondary-light';
            numCls = 'bg-secondary text-white';
            sub = entered ? `${STATUS_LABELS[status]} · desde ${formatDate(entered)}` : STATUS_LABELS[status];
          } else if (skipped) {
            box = 'border-dashed border-slate-200 bg-white opacity-60';
            sub = 'No se realizará';
          }

          return (
            <li
              key={ph.n}
              aria-current={isCurrent ? 'step' : undefined}
              className={`flex items-start gap-2.5 rounded-component border p-2.5 min-w-0 ${box}`}
            >
              <span className={`w-6 h-6 shrink-0 rounded-full flex items-center justify-center text-[11px] font-bold font-mono ${numCls}`}>
                {isDone ? <CheckCircle2 className="w-4 h-4" /> : ph.n}
              </span>
              <span className="min-w-0">
                <span className={`block text-xs font-bold ${isCurrent ? 'text-primary' : 'text-slate-700'}`}>{ph.title}</span>
                <span className="block text-[11px] text-slate-500 leading-snug">{sub}</span>
              </span>
            </li>
          );
        })}
      </ol>

      {/* Desvíos: subsanación, suspensión, rechazo, devoluciones */}
      {detours.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {detours.map(d => (
            <li key={d.kind} className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-full border ${DETOUR_STYLE[d.tone]}`}>
              {DETOUR_ICON[d.kind]}
              {d.text}
            </li>
          ))}
        </ul>
      )}

      {/* Ahora / Después */}
      {!ended && step.actor && (
        <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] gap-3 items-stretch">
          <div className="rounded-component border border-slate-200 p-3 space-y-1 min-w-0">
            <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider block">Ahora le toca a</span>
            <span className="text-sm font-bold text-primary block">{ACTOR_LABELS[step.actor]}</span>
            {whoIsInCharge(step.actor, project) && (
              <span className="text-xs font-semibold text-secondary block">{whoIsInCharge(step.actor, project)}</span>
            )}
            <p className="text-xs text-slate-600">{step.action}</p>
            {metrics.length > 0 && (
              <p className="text-[11px] text-slate-500 font-mono tabular-nums pt-0.5">{metrics.join(' · ')}</p>
            )}
          </div>
          <div className="hidden md:flex items-center text-slate-300" aria-hidden="true">
            <ArrowRight className="w-5 h-5" />
          </div>
          {step.next && (
            <div className="rounded-component border border-dashed border-slate-200 p-3 space-y-1 min-w-0">
              <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider block">Después</span>
              <p className="text-xs text-slate-600">{step.next}</p>
            </div>
          )}
        </div>
      )}

      {/* Mensaje para el rol actual */}
      <div role="status" className={`flex items-start gap-3 rounded-component border p-3 ${gStyle.box}`}>
        <span className="shrink-0 mt-0.5">{gStyle.icon}</span>
        <div className="min-w-0">
          <p className="text-xs font-bold">{guidance.title}</p>
          <p className="text-xs">{guidance.text}</p>
        </div>
      </div>

      {!ended && (
        <p className="flex items-start gap-1.5 text-[11px] text-slate-400">
          <Info className="w-3.5 h-3.5 shrink-0 mt-px" />
          El proyecto no pasa de persona en persona: cambia de estado, y en cada estado solo ciertos roles pueden moverlo.
        </p>
      )}
    </Card>
  );
};
