import React from 'react';
import { ProjectStatus, StatusHistoryEntry } from '../../types/domain';
import { FLOW_TRANSITIONS, STATUS_LABELS, traveledPath } from '../../utils/projectProcess';

/** Posición de cada estado en el diagrama (coordenadas del viewBox 1124 x 410). */
const NODES: Record<ProjectStatus, { x: number; y: number; h: number; sub: string }> = {
  Draft: { x: 30, y: 140, h: 70, sub: 'el IP la prepara' },
  Submitted: { x: 190, y: 140, h: 70, sub: 'espera admisión' },
  'Under review': { x: 350, y: 140, h: 70, sub: 'el Comité evalúa' },
  Approved: { x: 510, y: 140, h: 70, sub: 'resolución emitida' },
  'In progress': { x: 670, y: 140, h: 70, sub: 'el equipo ejecuta' },
  'Closure requested': { x: 830, y: 140, h: 70, sub: 'Coord. revisa' },
  Closed: { x: 990, y: 140, h: 70, sub: 'solo lectura' },
  Rejected: { x: 270, y: 24, h: 52, sub: 'fin del proceso' },
  'Changes requested': { x: 350, y: 300, h: 56, sub: 'el IP corrige' },
  Suspended: { x: 670, y: 300, h: 56, sub: 'en pausa' },
  Cancelled: { x: 190, y: 300, h: 56, sub: 'fin del proceso' },
};
const W = 118;

/** Trazo de cada transición y posición de su etiqueta. */
const EDGES: Record<string, { d: string; lx: number; ly: number; anchor?: 'start' | 'end' | 'middle' }> = {
  'Draft>Submitted': { d: 'M148 175H188', lx: 169, ly: 166 },
  'Submitted>Under review': { d: 'M308 175H348', lx: 329, ly: 166 },
  'Under review>Approved': { d: 'M468 175H508', lx: 489, ly: 166 },
  'Approved>In progress': { d: 'M628 175H668', lx: 649, ly: 166 },
  'In progress>Closure requested': { d: 'M788 175H828', lx: 809, ly: 166 },
  'Closure requested>Closed': { d: 'M948 175H988', lx: 969, ly: 166 },
  'Submitted>Rejected': { d: 'M262 140L298 78', lx: 268, ly: 112, anchor: 'end' },
  'Under review>Rejected': { d: 'M396 140L360 78', lx: 392, ly: 112, anchor: 'start' },
  'Under review>Changes requested': { d: 'M389 210V298', lx: 383, ly: 260, anchor: 'end' },
  'Changes requested>Under review': { d: 'M429 300V212', lx: 435, ly: 260, anchor: 'start' },
  'In progress>Suspended': { d: 'M709 210V298', lx: 703, ly: 260, anchor: 'end' },
  'Suspended>In progress': { d: 'M749 300V212', lx: 755, ly: 260, anchor: 'start' },
  'Closure requested>In progress': { d: 'M850 140C850 98 762 98 762 138', lx: 806, ly: 94 },
  'Draft>Cancelled': { d: 'M89 210V328H188', lx: 95, ly: 270, anchor: 'start' },
  'Changes requested>Cancelled': { d: 'M350 328H310', lx: 330, ly: 320 },
  'Suspended>Cancelled': { d: 'M709 356V392H249V358', lx: 480, ly: 386 },
};

interface Props {
  status: ProjectStatus;
  history: StatusHistoryEntry[];
}

/**
 * Máquina de estados del proyecto con su recorrido real resaltado:
 * estados visitados, transiciones usadas y el último paso animado.
 */
export const StateFlowDiagram: React.FC<Props> = ({ status, history }) => {
  const { states, transitions, last } = traveledPath(status, history);
  const stoppedBad = status === 'Rejected' || status === 'Cancelled';

  return (
    <svg viewBox="0 0 1124 410" className="w-full min-w-[860px] h-auto" role="img" aria-label={`Diagrama de estados. Estado actual: ${STATUS_LABELS[status]}`}>
      <defs>
        <marker id="flow-ah-off" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M0 0L10 5L0 10z" className="fill-slate-300" />
        </marker>
        <marker id="flow-ah-on" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M0 0L10 5L0 10z" className="fill-secondary" />
        </marker>
      </defs>

      {/* Transiciones */}
      {FLOW_TRANSITIONS.map(t => {
        const key = `${t.from}>${t.to}`;
        const e = EDGES[key];
        const used = transitions.has(key);
        const isLast = key === last;
        return (
          <g key={key}>
            <path
              d={e.d}
              fill="none"
              strokeWidth={used ? 2.5 : 1.5}
              strokeDasharray={used ? (isLast ? '6 4' : undefined) : '4 4'}
              className={`${used ? 'stroke-secondary' : 'stroke-slate-300'} ${isLast ? 'motion-safe:animate-flow-dash' : ''}`}
              markerEnd={`url(#flow-ah-${used ? 'on' : 'off'})`}
            />
            <text
              x={e.lx}
              y={e.ly}
              textAnchor={e.anchor ?? 'middle'}
              className={`text-[10.5px] font-semibold ${used ? 'fill-secondary' : 'fill-slate-400'}`}
            >
              {t.by === 'pi' ? 'IP' : 'Coord.'}
            </text>
          </g>
        );
      })}

      {/* Estados */}
      {(Object.keys(NODES) as ProjectStatus[]).map(s => {
        const n = NODES[s];
        const isCurrent = s === status;
        const visited = states.has(s);
        let rect = 'fill-white stroke-slate-300';
        let title = 'fill-slate-500';
        let sub = 'fill-slate-400';
        if (isCurrent && stoppedBad) {
          rect = 'fill-danger-action stroke-danger-action';
          title = 'fill-white';
          sub = 'fill-white/80';
        } else if (isCurrent) {
          rect = 'fill-secondary stroke-secondary';
          title = 'fill-white';
          sub = 'fill-white/80';
        } else if (visited) {
          rect = 'fill-secondary-light stroke-secondary';
          title = 'fill-primary';
          sub = 'fill-slate-500';
        }
        return (
          <g key={s}>
            {isCurrent && (
              <rect
                x={n.x - 5}
                y={n.y - 5}
                width={W + 10}
                height={n.h + 10}
                rx={15}
                fill="none"
                strokeWidth={3}
                className={`${stoppedBad ? 'stroke-danger-action' : 'stroke-secondary'} opacity-40 motion-safe:animate-pulse`}
              />
            )}
            <rect x={n.x} y={n.y} width={W} height={n.h} rx={12} strokeWidth={isCurrent || visited ? 2 : 1.3} className={rect} />
            <text x={n.x + W / 2} y={n.y + n.h / 2 - 3} textAnchor="middle" className={`text-[12.5px] font-bold ${title}`}>
              {STATUS_LABELS[s] === 'Requiere subsanación' ? 'Subsanación' : STATUS_LABELS[s]}
            </text>
            <text x={n.x + W / 2} y={n.y + n.h / 2 + 13} textAnchor="middle" className={`text-[10.5px] ${sub}`}>
              {isCurrent ? 'estado actual' : n.sub}
            </text>
          </g>
        );
      })}

      {/* Inicio */}
      <circle cx={12} cy={175} r={6} className="fill-primary" />
      <path d="M18 175H28" strokeWidth={2} className="stroke-primary" />

      {/* Leyenda */}
      <g className="text-[11px]">
        <rect x={826} y={300} width={22} height={14} rx={4} className="fill-secondary stroke-secondary" />
        <text x={856} y={311} className="fill-slate-600">Estado actual</text>
        <rect x={826} y={322} width={22} height={14} rx={4} strokeWidth={2} className="fill-secondary-light stroke-secondary" />
        <text x={856} y={333} className="fill-slate-600">Ya pasó por aquí</text>
        <path d="M826 352H846" strokeWidth={2.5} className="stroke-secondary" markerEnd="url(#flow-ah-on)" />
        <text x={856} y={356} className="fill-slate-600">Camino recorrido</text>
        <path d="M826 374H846" strokeWidth={1.5} strokeDasharray="4 4" className="stroke-slate-300" markerEnd="url(#flow-ah-off)" />
        <text x={856} y={378} className="fill-slate-600">Camino posible (IP / Coord. lo pueden mover)</text>
      </g>
    </svg>
  );
};
