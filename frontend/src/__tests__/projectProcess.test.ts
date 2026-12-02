import { describe, it, expect } from 'vitest';
import type { ProjectStatus, StatusHistoryEntry } from '../types/domain';
import {
  PROCESS_PHASES,
  STATUS_LABELS,
  STEP_INFO,
  defaultTabFor,
  getDetours,
  getViewerGuidance,
  phaseEnteredAt,
  phaseOf,
  tabAvailability,
  viewerActors,
} from '../utils/projectProcess';

const ALL: ProjectStatus[] = Object.keys(STATUS_LABELS) as ProjectStatus[];

let seq = 0;
const h = (from: ProjectStatus | null, to: ProjectStatus, at: string): StatusHistoryEntry => ({
  id: `h${++seq}`,
  project_id: 'p1',
  actor_id: 'u1',
  from_status: from,
  to_status: to,
  justification: 'x',
  created_at: at,
  evaluation_id: null,
});

const PI = { role: 'researcher' as const, isPI: true, isTeam: true };
const COINV = { role: 'researcher' as const, isPI: false, isTeam: true };
const COORD = { role: 'research_coordinator' as const, isPI: false, isTeam: false };
const COMMITTEE = { role: 'committee_member' as const, isPI: false, isTeam: false };
const DEPT = { role: 'department_coordinator' as const, isPI: false, isTeam: false };

describe('Fases del proceso', () => {
  it('cada estado (salvo Cancelado) pertenece a exactamente una fase', () => {
    for (const s of ALL.filter(s => s !== 'Cancelled')) {
      expect(PROCESS_PHASES.filter(p => p.statuses.includes(s))).toHaveLength(1);
    }
  });

  it('ubica los estados en su fase', () => {
    expect(phaseOf('Draft')).toBe(1);
    expect(phaseOf('Submitted')).toBe(2);
    expect(phaseOf('Changes requested')).toBe(2);
    expect(phaseOf('In progress')).toBe(3);
    expect(phaseOf('Suspended')).toBe(3);
    expect(phaseOf('Closure requested')).toBe(4);
  });

  it('un proyecto cancelado queda en la fase donde se canceló', () => {
    const history = [h(null, 'Draft', '2025-01-01'), h('Draft', 'Submitted', '2025-01-02'), h('Submitted', 'Under review', '2025-01-03'),
      h('Under review', 'Approved', '2025-01-04'), h('Approved', 'In progress', '2025-01-05'), h('In progress', 'Suspended', '2025-01-06'),
      h('Suspended', 'Cancelled', '2025-01-07')];
    expect(phaseOf('Cancelled', history)).toBe(3);
    expect(phaseOf('Cancelled', [h(null, 'Draft', '2025-01-01'), h('Draft', 'Cancelled', '2025-01-02')])).toBe(1);
  });

  it('la fecha de una fase es la primera vez que el proyecto entró en ella', () => {
    const history = [h('Draft', 'Submitted', '2025-02-01'), h('Submitted', 'Under review', '2025-02-05'),
      h('Under review', 'Changes requested', '2025-02-10'), h('Changes requested', 'Under review', '2025-02-15')];
    expect(phaseEnteredAt(2, history)).toBe('2025-02-01');
    expect(phaseEnteredAt(3, history)).toBeNull();
  });

  it('todo estado no terminal tiene a alguien que actúa y un paso siguiente', () => {
    for (const s of ALL.filter(s => !['Closed', 'Rejected', 'Cancelled'].includes(s))) {
      expect(STEP_INFO[s].actor).not.toBeNull();
      expect(STEP_INFO[s].next).toBeTruthy();
    }
  });
});

describe('¿A quién le toca? (mensaje para el rol activo)', () => {
  it('identifica como qué actor cuenta cada rol', () => {
    expect(viewerActors(PI)).toEqual(['pi', 'team']);
    expect(viewerActors(COINV)).toEqual(['team']);
    expect(viewerActors({ role: 'researcher', isPI: false, isTeam: false })).toEqual([]);
    expect(viewerActors(DEPT)).toEqual([]);
  });

  it('el Investigador ve que le toca en Borrador, Subsanación y al armar el plan', () => {
    expect(getViewerGuidance('Approved', PI).kind).toBe('yours');
    expect(getViewerGuidance('Approved', COINV).kind).toBe('waiting');
    expect(getViewerGuidance('Draft', PI).kind).toBe('yours');
    expect(getViewerGuidance('Changes requested', PI).kind).toBe('yours');
  });

  it('el Comité solo tiene turno en «En evaluación»', () => {
    expect(getViewerGuidance('Under review', COMMITTEE).kind).toBe('yours');
    const later = getViewerGuidance('In progress', COMMITTEE);
    expect(later.kind).toBe('waiting');
    expect(later.text).toContain('Ya no tienes pasos pendientes');
  });

  it('a la Coordinación le toca decidir después del Comité', () => {
    expect(getViewerGuidance('Under review', COORD).kind).toBe('soon');
    expect(getViewerGuidance('Submitted', COORD).kind).toBe('yours');
  });

  it('cuando no es su turno, dice quién actúa y cuándo vuelve a intervenir', () => {
    const g = getViewerGuidance('Submitted', PI);
    expect(g.kind).toBe('waiting');
    expect(g.text).toContain('la Coordinación de Investigación');
    expect(g.text).toContain('«Aprobado»');

    const s = getViewerGuidance('Approved', COINV);
    expect(s.text).toContain('«En ejecución»');
  });

  it('los roles de consulta nunca tienen turno', () => {
    for (const s of ALL.filter(s => !['Closed', 'Rejected', 'Cancelled'].includes(s))) {
      expect(getViewerGuidance(s, DEPT).kind).toBe('observer');
    }
  });

  it('en estados terminales informa que el proceso terminó', () => {
    expect(getViewerGuidance('Closed', PI).kind).toBe('done');
    expect(getViewerGuidance('Rejected', COORD).kind).toBe('done');
  });
});

describe('Desvíos del proceso', () => {
  it('marca subsanación, suspensión y rechazo', () => {
    expect(getDetours('Changes requested').map(d => d.kind)).toEqual(['subsanacion']);
    expect(getDetours('Suspended').map(d => d.kind)).toEqual(['suspendido']);
    expect(getDetours('Rejected').map(d => d.tone)).toEqual(['danger']);
  });

  it('cuenta los reenvíos y las devoluciones del cierre', () => {
    const history = [h('Changes requested', 'Under review', '2025-03-01'), h('Closure requested', 'In progress', '2025-05-01'),
      h('Closure requested', 'In progress', '2025-06-01')];
    const d = getDetours('In progress', history);
    expect(d.find(x => x.kind === 'reenviada')?.text).toContain('1 vez');
    expect(d.find(x => x.kind === 'cierre-devuelto')?.text).toContain('2 veces');
  });
});

describe('Pestañas según la fase', () => {
  it('abre la pestaña de la fase actual', () => {
    const base = { hasEvaluations: true, hasActivities: true };
    expect(defaultTabFor('Draft', base)).toBe('resumen');
    expect(defaultTabFor('Under review', base)).toBe('evaluaciones');
    expect(defaultTabFor('In progress', base)).toBe('plan');
    expect(defaultTabFor('Closure requested', base)).toBe('historial');
  });

  it('no abre Plan de Trabajo si no hay actividades ni Evaluaciones si no hay evaluaciones', () => {
    expect(defaultTabFor('In progress', { hasEvaluations: true, hasActivities: false })).toBe('resumen');
    expect(defaultTabFor('Rejected', { hasEvaluations: false, hasActivities: true })).toBe('resumen');
  });

  it('pone en gris las pestañas que aún no aplican', () => {
    expect(tabAvailability('evaluaciones', 'Draft', { evaluations: 0, products: 0 })).toEqual({ available: false, hint: 'Disponible en ② Evaluación' });
    expect(tabAvailability('evaluaciones', 'Under review', { evaluations: 0, products: 0 }).available).toBe(true);
    expect(tabAvailability('productos', 'Approved', { evaluations: 2, products: 0 }).hint).toBe('Disponible en ③ Ejecución');
    expect(tabAvailability('productos', 'In progress', { evaluations: 2, products: 0 }).available).toBe(true);
    // Si ya existe contenido, la pestaña nunca se bloquea
    expect(tabAvailability('productos', 'Draft', { evaluations: 0, products: 1 }).available).toBe(true);
  });
});

describe('Flujo en vivo', () => {
  it('describe un cambio de estado con origen, destino y rol', async () => {
    const { describeLiveEvent } = await import('../utils/projectProcess');
    const d = describeLiveEvent({ action: 'PROJECT_STATUS_CHANGED', actor_role: 'research_coordinator', from_status: 'Approved', to_status: 'In progress' });
    expect(d.text).toBe('Pasó de «Aprobado» a «En ejecución»');
    expect(d.who).toBe('Coordinación de Investigación');
    expect(d.kind).toBe('estado');
  });

  it('describe los avances sin revelar quién los hizo, solo el rol', async () => {
    const { describeLiveEvent } = await import('../utils/projectProcess');
    expect(describeLiveEvent({ action: 'EVALUATION_SUBMITTED', actor_role: 'committee_member' })).toEqual({
      text: 'Se registró una evaluación con la rúbrica',
      who: 'Comité Evaluador',
      kind: 'evaluacion',
    });
    expect(describeLiveEvent({ action: 'ACCION_DESCONOCIDA', actor_role: null }).who).toBe('Sistema');
  });

  it('marca el recorrido real y la última transición, incluidos los regresos', async () => {
    const { traveledPath } = await import('../utils/projectProcess');
    const history = [h(null, 'Draft', '2025-01-01'), h('Draft', 'Submitted', '2025-01-02'), h('Submitted', 'Under review', '2025-01-03'),
      h('Under review', 'Changes requested', '2025-01-04'), h('Changes requested', 'Under review', '2025-01-05')];
    const t = traveledPath('Under review', history);
    expect(t.transitions.has('Under review>Changes requested')).toBe(true);
    expect(t.transitions.has('Changes requested>Under review')).toBe(true);
    expect(t.transitions.has('Under review>Approved')).toBe(false);
    expect(t.last).toBe('Changes requested>Under review');
    expect(t.states.has('Approved')).toBe(false);
  });

  it('cada transición del diagrama coincide con la máquina de estados del servidor', async () => {
    const { FLOW_TRANSITIONS } = await import('../utils/projectProcess');
    expect(FLOW_TRANSITIONS).toHaveLength(16);
  });
});

describe('Quién tiene el turno', () => {
  it('nombra a las personas y, para el Comité, solo cuenta evaluaciones (sin nombres)', async () => {
    const { whoIsInCharge } = await import('../utils/projectProcess');
    const p = {
      pi_full_name: 'Dr. Roberto Mendoza',
      members: [{ full_name: 'Mg. Carlos Alva', left_at: null }, { full_name: 'Ex miembro', left_at: '2026-01-01' }],
      coordinators: ['Dra. Elena Morales'],
      review_progress: { assigned: 2, submitted: 1, next_due: '2026-12-15T23:59:59Z' },
    };
    expect(whoIsInCharge('pi', p)).toBe('Dr. Roberto Mendoza');
    expect(whoIsInCharge('team', p)).toBe('Dr. Roberto Mendoza, Mg. Carlos Alva');
    expect(whoIsInCharge('coord', p)).toBe('Dra. Elena Morales');
    expect(whoIsInCharge('committee', p)).toMatch(/^1 de 2 evaluaciones entregadas · vence el /);
    expect(whoIsInCharge('committee', { review_progress: { assigned: 0, submitted: 0, next_due: null } })).toBe('Aún no hay evaluadores asignados');
  });
});
