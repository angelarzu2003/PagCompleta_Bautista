/**
 * Modelo del proceso de un proyecto, visto desde la interfaz.
 *
 * Es un espejo de la máquina de estados del servidor (backend/src/routes/projects.js, TRANSITIONS):
 * agrupa los estados en 4 fases, dice a quién le toca actuar en cada estado y qué debe ver
 * cada rol. No concede permisos: el servidor sigue siendo quien autoriza cada acción.
 */
import type { ProjectStatus, StatusHistoryEntry, SystemRoleCode } from '../types/domain';

export const STATUS_LABELS: Record<ProjectStatus, string> = {
  Draft: 'Borrador',
  Submitted: 'Enviado',
  'Under review': 'En evaluación',
  Approved: 'Aprobado',
  Rejected: 'Rechazado',
  'Changes requested': 'Requiere subsanación',
  'In progress': 'En ejecución',
  Suspended: 'Suspendido',
  'Closure requested': 'Cierre solicitado',
  Closed: 'Cerrado',
  Cancelled: 'Cancelado',
};

export type ProcessPhase = 1 | 2 | 3 | 4;

export interface PhaseDefinition {
  readonly n: ProcessPhase;
  readonly title: string;
  readonly statuses: readonly ProjectStatus[];
}

export const PROCESS_PHASES: readonly PhaseDefinition[] = [
  { n: 1, title: 'Propuesta', statuses: ['Draft'] },
  { n: 2, title: 'Evaluación y dictamen', statuses: ['Submitted', 'Under review', 'Changes requested', 'Rejected'] },
  { n: 3, title: 'Ejecución', statuses: ['Approved', 'In progress', 'Suspended'] },
  { n: 4, title: 'Cierre', statuses: ['Closure requested', 'Closed'] },
];

const TERMINAL: readonly ProjectStatus[] = ['Rejected', 'Cancelled', 'Closed'];
export const isTerminalStatus = (s: ProjectStatus) => TERMINAL.includes(s);

/** Fase de un estado. «Cancelado» toma la fase en la que estaba el proyecto al cancelarse. */
export function phaseOf(status: ProjectStatus, history: readonly StatusHistoryEntry[] = []): ProcessPhase {
  if (status === 'Cancelled') {
    const cancel = [...history].reverse().find(h => h.to_status === 'Cancelled');
    return cancel?.from_status && cancel.from_status !== 'Cancelled' ? phaseOf(cancel.from_status, history) : 1;
  }
  return PROCESS_PHASES.find(p => p.statuses.includes(status))?.n ?? 1;
}

/** Fecha (ISO) en que el proyecto entró por primera vez a una fase, según el historial. */
export function phaseEnteredAt(phase: ProcessPhase, history: readonly StatusHistoryEntry[] = []): string | null {
  const def = PROCESS_PHASES[phase - 1];
  const dates = history
    .filter(h => def.statuses.includes(h.to_status) || (phase === 1 && h.from_status === null))
    .map(h => h.created_at)
    .sort();
  return dates[0] ?? null;
}

// ---------------------------------------------------------------------------
// ¿A quién le toca?
// ---------------------------------------------------------------------------

/** Quién actúa en un estado: el dueño del proyecto, el equipo, la Coordinación o el Comité. */
export type ProcessActor = 'pi' | 'team' | 'coord' | 'committee';

export const ACTOR_LABELS: Record<ProcessActor, string> = {
  pi: 'Investigador Principal',
  team: 'Equipo del proyecto (Investigador y coinvestigadores)',
  coord: 'Coordinación de Investigación',
  committee: 'Comité Evaluador',
};

const ACTOR_WITH_ARTICLE: Record<ProcessActor, string> = {
  pi: 'el Investigador Principal',
  team: 'el equipo del proyecto',
  coord: 'la Coordinación de Investigación',
  committee: 'el Comité Evaluador',
};

export interface StepInfo {
  /** Rol que debe actuar ahora; null si el proceso terminó. */
  readonly actor: ProcessActor | null;
  /** Qué tiene que hacer (o, si terminó, qué pasó). */
  readonly action: string;
  /** Qué ocurre después. */
  readonly next: string | null;
}

export const STEP_INFO: Record<ProjectStatus, StepInfo> = {
  Draft: {
    actor: 'pi',
    action: 'Completar la propuesta y enviarla a la convocatoria.',
    next: 'La Coordinación de Investigación la admite y asigna evaluadores.',
  },
  Submitted: {
    actor: 'coord',
    action: 'Admitir la propuesta y asignar evaluadores, o rechazarla.',
    next: 'Cada evaluador asignado del Comité la califica a ciegas.',
  },
  'Under review': {
    actor: 'committee',
    action: 'Cada evaluador asignado registra su evaluación con la rúbrica 35/35/30 y su recomendación.',
    next: 'La Coordinación decide: aprobar, pedir subsanación o rechazar.',
  },
  'Changes requested': {
    actor: 'pi',
    action: 'Corregir las observaciones y reenviar la propuesta.',
    next: 'La propuesta vuelve a evaluación.',
  },
  Approved: {
    actor: 'pi',
    action: 'Vincular a su equipo (estudiantes) y definir el plan de trabajo con responsables y pesos.',
    next: 'La Coordinación revisa el plan e inicia la ejecución.',
  },
  'In progress': {
    actor: 'team',
    action: 'Registrar avances, entregar entregables con evidencia y registrar productos.',
    next: 'Con el checklist completo, el Investigador Principal solicita el cierre.',
  },
  Suspended: {
    actor: 'coord',
    action: 'Reanudar la ejecución o cancelar el proyecto.',
    next: 'Si se reanuda, el equipo continúa con el plan de trabajo.',
  },
  'Closure requested': {
    actor: 'coord',
    action: 'Revisar el checklist y aprobar el cierre, o devolver el proyecto a ejecución.',
    next: 'Al aprobarse, el expediente queda cerrado y en solo lectura.',
  },
  Closed: { actor: null, action: 'El proyecto terminó. El expediente es de solo lectura.', next: null },
  Rejected: { actor: null, action: 'La propuesta fue rechazada. El proceso terminó aquí.', next: null },
  Cancelled: { actor: null, action: 'El proyecto fue cancelado. El proceso terminó aquí.', next: null },
};

/** Estados en los que cada tipo de actor tiene algo que hacer (principal o secundario). */
const ACTS_IN: Record<ProcessActor, readonly ProjectStatus[]> = {
  pi: ['Draft', 'Changes requested', 'Approved', 'In progress'],
  team: ['In progress'],
  coord: ['Submitted', 'Under review', 'Approved', 'In progress', 'Suspended', 'Closure requested'],
  committee: ['Under review'],
};

/** Camino normal, sin desvíos, para calcular «tu próximo paso». */
const MAIN_PATH: readonly ProjectStatus[] = ['Draft', 'Submitted', 'Under review', 'Approved', 'In progress', 'Closure requested', 'Closed'];

export interface ViewerContext {
  readonly role: SystemRoleCode | null | undefined;
  /** El usuario es el Investigador Principal de ESTE proyecto. */
  readonly isPI: boolean;
  /** El usuario es IP o miembro activo del equipo de ESTE proyecto. */
  readonly isTeam: boolean;
}

/** Como qué actor(es) cuenta el usuario en este proyecto. Vacío = solo consulta. */
export function viewerActors({ role, isPI, isTeam }: ViewerContext): ProcessActor[] {
  switch (role) {
    case 'researcher':
      return isPI ? ['pi', 'team'] : isTeam ? ['team'] : [];
    case 'research_coordinator':
      return ['coord'];
    case 'committee_member':
      return ['committee'];
    default:
      return [];
  }
}

export type GuidanceKind = 'yours' | 'soon' | 'waiting' | 'observer' | 'done';

export interface ViewerGuidance {
  readonly kind: GuidanceKind;
  readonly title: string;
  readonly text: string;
}

const YOUR_TURN: Partial<Record<ProjectStatus, Partial<Record<ProcessActor, string>>>> = {
  Draft: { pi: 'Completa la propuesta y pulsa «Enviar Propuesta».' },
  Submitted: { coord: 'Admite la propuesta y asigna evaluadores, o recházala con «Dictamen de Coordinación».' },
  'Under review': { committee: 'Registra tu evaluación con la rúbrica desde la Bandeja de Revisión. El autor es anónimo para ti.' },
  'Changes requested': { pi: 'Corrige las observaciones y reenvía la propuesta con «Subsanar Observaciones».' },
  Approved: {
    pi: 'Agrega a tu equipo en «Equipo» y define el plan de trabajo en «Plan de Trabajo», asignando cada actividad a un responsable.',
    coord: 'Cuando el Investigador tenga listo el plan de trabajo, inicia la ejecución con «Dictamen de Coordinación».',
  },
  'In progress': {
    pi: 'Registra avances, entrega los entregables con evidencia y registra productos. Con el checklist completo, pulsa «Solicitar Cierre».',
    team: 'Registra el avance de las actividades que tienes asignadas y entrega sus entregables con evidencia.',
    coord: 'El equipo está ejecutando. Te toca revisar los entregables y validar los productos a medida que lleguen.',
  },
  Suspended: { coord: 'Reanuda la ejecución o cancela el proyecto con «Dictamen de Coordinación».' },
  'Closure requested': { coord: 'Revisa el checklist en «Historial y Cierre» y aprueba el cierre, o devuelve el proyecto a ejecución.' },
};

const ACTOR_PRIORITY: readonly ProcessActor[] = ['pi', 'team', 'coord', 'committee'];

/** Quién concretamente tiene el turno (nombres o, para el Comité, el conteo anónimo). */
export function whoIsInCharge(actor: ProcessActor, project: {
  pi_full_name?: string;
  members?: { full_name: string; left_at?: string | null }[];
  coordinators?: string[];
  review_progress?: { assigned: number; submitted: number; next_due: string | null };
}): string {
  switch (actor) {
    case 'pi':
      return project.pi_full_name || 'Investigador Principal';
    case 'team': {
      const names = [project.pi_full_name, ...(project.members || []).filter(m => !m.left_at).map(m => m.full_name)].filter(Boolean);
      return names.join(', ');
    }
    case 'coord':
      return (project.coordinators || []).join(', ');
    case 'committee': {
      const r = project.review_progress;
      if (!r || r.assigned === 0) return 'Aún no hay evaluadores asignados';
      const due = r.next_due && r.submitted < r.assigned ? ` · vence el ${new Date(r.next_due).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })}` : '';
      return `${r.submitted} de ${r.assigned} evaluaciones entregadas${due}`;
    }
  }
}

/** Mensaje para el usuario actual: si le toca, cuándo le tocará o si solo consulta. */
export function getViewerGuidance(status: ProjectStatus, ctx: ViewerContext): ViewerGuidance {
  const step = STEP_INFO[status];
  if (isTerminalStatus(status)) {
    return { kind: 'done', title: 'Proceso terminado', text: step.action };
  }

  const mine = viewerActors(ctx);
  if (!mine.length) {
    return {
      kind: 'observer',
      title: 'Solo consulta',
      text: 'Tu rol puede ver este expediente, pero no interviene en el trámite. Ningún paso depende de ti.',
    };
  }

  // La Coordinación decide después de que el Comité termine de evaluar.
  if (status === 'Under review' && mine.includes('coord')) {
    return {
      kind: 'soon',
      title: 'Pronto te toca',
      text: 'El Comité está evaluando. Cuando termine, decides el resultado con «Dictamen de Coordinación»: aprobar, pedir subsanación o rechazar.',
    };
  }

  const own = ACTOR_PRIORITY.filter(a => mine.includes(a)).map(a => YOUR_TURN[status]?.[a]).find(Boolean);
  if (own) return { kind: 'yours', title: 'Te toca a ti', text: own };

  let text = `Este paso lo realiza ${step.actor ? ACTOR_WITH_ARTICLE[step.actor] : 'otro rol'}.`;

  if (status === 'Under review' && mine.includes('pi')) {
    text += ' La evaluación es ciega: los evaluadores no ven tu nombre. Si piden cambios, te tocará subsanar.';
  }

  const pos = MAIN_PATH.indexOf(status === 'Changes requested' ? 'Under review' : status === 'Suspended' ? 'In progress' : status);
  const nextMine = MAIN_PATH.slice(pos + 1).find(s => mine.some(a => ACTS_IN[a].includes(s)));
  text += nextMine
    ? ` Tu próximo paso llega cuando el proyecto esté «${STATUS_LABELS[nextMine]}».`
    : ' Ya no tienes pasos pendientes en este proyecto.';

  return { kind: 'waiting', title: 'No es tu turno', text };
}

// ---------------------------------------------------------------------------
// Desvíos: lo que muestra que el proceso no es una línea recta
// ---------------------------------------------------------------------------

export type DetourKind = 'subsanacion' | 'suspendido' | 'rechazado' | 'cancelado' | 'reenviada' | 'cierre-devuelto';

export interface Detour {
  readonly kind: DetourKind;
  readonly tone: 'warning' | 'danger' | 'info';
  readonly text: string;
}

const veces = (n: number) => (n === 1 ? '1 vez' : `${n} veces`);

export function getDetours(status: ProjectStatus, history: readonly StatusHistoryEntry[] = []): Detour[] {
  const out: Detour[] = [];
  if (status === 'Changes requested') {
    out.push({ kind: 'subsanacion', tone: 'warning', text: 'Volvió al Investigador Principal para subsanar observaciones. Después regresa a evaluación.' });
  }
  if (status === 'Suspended') {
    out.push({ kind: 'suspendido', tone: 'warning', text: 'La ejecución está en pausa por decisión de la Coordinación.' });
  }
  if (status === 'Rejected') out.push({ kind: 'rechazado', tone: 'danger', text: 'La propuesta fue rechazada y no continúa a las siguientes fases.' });
  if (status === 'Cancelled') out.push({ kind: 'cancelado', tone: 'danger', text: 'El proyecto fue cancelado y no continúa a las siguientes fases.' });

  const resubmits = history.filter(h => h.from_status === 'Changes requested' && h.to_status === 'Under review').length;
  if (resubmits && status !== 'Changes requested') {
    out.push({ kind: 'reenviada', tone: 'info', text: `La propuesta se subsanó y reenvió ${veces(resubmits)}.` });
  }
  const returned = history.filter(h => h.from_status === 'Closure requested' && h.to_status === 'In progress').length;
  if (returned) {
    out.push({ kind: 'cierre-devuelto', tone: 'info', text: `La Coordinación devolvió el cierre a ejecución ${veces(returned)}.` });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Pestañas del expediente según la fase
// ---------------------------------------------------------------------------

export type ProjectTab = 'resumen' | 'equipo' | 'evaluaciones' | 'plan' | 'archivos' | 'productos' | 'historial';

/** Pestaña que conviene abrir según el estado del proyecto. */
export function defaultTabFor(status: ProjectStatus, opts: { hasEvaluations: boolean; hasActivities: boolean }): ProjectTab {
  switch (status) {
    case 'Under review':
      return 'evaluaciones';
    case 'Rejected':
      return opts.hasEvaluations ? 'evaluaciones' : 'resumen';
    case 'Approved':
      return 'plan'; // el PI arma el equipo y el plan de trabajo (FR-011, FR-020)
    case 'In progress':
    case 'Suspended':
      return opts.hasActivities ? 'plan' : 'resumen';
    case 'Closure requested':
    case 'Closed':
    case 'Cancelled':
      return 'historial';
    default:
      return 'resumen'; // Borrador, Enviado, Requiere subsanación
  }
}

export interface TabAvailability {
  readonly available: boolean;
  /** Cuándo estará disponible, si todavía no lo está. */
  readonly hint?: string;
}

const BEFORE_EXECUTION: readonly ProjectStatus[] = ['Draft', 'Submitted', 'Under review', 'Changes requested', 'Rejected', 'Approved'];

/** Las pestañas sin contenido posible en la fase actual se muestran en gris. */
export function tabAvailability(
  tab: ProjectTab,
  status: ProjectStatus,
  counts: { evaluations: number; products: number }
): TabAvailability {
  if (tab === 'evaluaciones' && counts.evaluations === 0 && (status === 'Draft' || status === 'Submitted')) {
    return { available: false, hint: 'Disponible en ② Evaluación' };
  }
  if (tab === 'productos' && counts.products === 0 && BEFORE_EXECUTION.includes(status)) {
    return { available: false, hint: 'Disponible en ③ Ejecución' };
  }
  return { available: true };
}

// ---------------------------------------------------------------------------
// Flujo en vivo: textos de los eventos y diagrama de estados
// ---------------------------------------------------------------------------

export const ROLE_LABELS: Record<SystemRoleCode, string> = {
  researcher: 'Investigador Principal',
  research_coordinator: 'Coordinación de Investigación',
  committee_member: 'Comité Evaluador',
  department_coordinator: 'Coordinación de Departamento',
  university_authority: 'Autoridad Universitaria',
  administrator: 'Administración',
};

export type LiveEventKind = 'estado' | 'evaluacion' | 'ejecucion' | 'documento' | 'propuesta';

const EVENT_TEXT: Record<string, { text: string; kind: LiveEventKind }> = {
  PROJECT_CREATED: { text: 'Se creó la propuesta', kind: 'propuesta' },
  PROJECT_UPDATED: { text: 'Se editaron datos de la propuesta', kind: 'propuesta' },
  REVIEWERS_ASSIGNED: { text: 'Se asignó un evaluador', kind: 'evaluacion' },
  CONFLICT_OF_INTEREST_DECLARED: { text: 'Un evaluador declaró conflicto de interés', kind: 'evaluacion' },
  EVALUATION_SUBMITTED: { text: 'Se registró una evaluación con la rúbrica', kind: 'evaluacion' },
  PROJECT_MEMBER_ADDED: { text: 'Se sumó un integrante al equipo', kind: 'propuesta' },
  PROJECT_MEMBER_REMOVED: { text: 'Se retiró un integrante del equipo', kind: 'propuesta' },
  ACTIVITY_CREATED: { text: 'Se agregó una actividad al plan de trabajo', kind: 'ejecucion' },
  OBSERVATION_CREATED: { text: 'Se registró una observación para subsanar', kind: 'evaluacion' },
  OBSERVATION_UPDATED: { text: 'Se actualizó la subsanación de una observación', kind: 'evaluacion' },
  ACTIVITY_PROGRESS_UPDATED: { text: 'Se actualizó el avance de una actividad', kind: 'ejecucion' },
  DELIVERABLE_SUBMITTED: { text: 'Se entregó un entregable con evidencia', kind: 'ejecucion' },
  DELIVERABLE_REVIEWED: { text: 'Se revisó un entregable', kind: 'ejecucion' },
  DOCUMENT_VERSION_UPLOADED: { text: 'Se subió una versión de un documento', kind: 'documento' },
  DOCUMENT_MARKED_OBSOLETE: { text: 'Se marcó un documento como obsoleto', kind: 'documento' },
  PRODUCT_REGISTERED: { text: 'Se registró un producto científico', kind: 'ejecucion' },
  PRODUCT_VALIDATED: { text: 'Se validó un producto científico', kind: 'ejecucion' },
};

/** Texto legible de un evento del flujo en vivo. */
export function describeLiveEvent(e: {
  action: string;
  actor_role: SystemRoleCode | null;
  from_status?: ProjectStatus | null;
  to_status?: ProjectStatus | null;
}): { text: string; who: string; kind: LiveEventKind } {
  const who = e.actor_role ? ROLE_LABELS[e.actor_role] ?? e.actor_role : 'Sistema';
  if (e.action === 'PROJECT_STATUS_CHANGED' && e.to_status) {
    const text = e.from_status
      ? `Pasó de «${STATUS_LABELS[e.from_status]}» a «${STATUS_LABELS[e.to_status]}»`
      : `Quedó en «${STATUS_LABELS[e.to_status]}»`;
    return { text, who, kind: 'estado' };
  }
  const d = EVENT_TEXT[e.action];
  return { text: d?.text ?? 'Se registró un avance', who, kind: d?.kind ?? 'propuesta' };
}

/** Transiciones permitidas por el servidor y quién puede hacerlas (espejo de TRANSITIONS). */
export const FLOW_TRANSITIONS: readonly { from: ProjectStatus; to: ProjectStatus; by: 'pi' | 'coord' }[] = [
  { from: 'Draft', to: 'Submitted', by: 'pi' },
  { from: 'Draft', to: 'Cancelled', by: 'pi' },
  { from: 'Submitted', to: 'Under review', by: 'coord' },
  { from: 'Submitted', to: 'Rejected', by: 'coord' },
  { from: 'Under review', to: 'Approved', by: 'coord' },
  { from: 'Under review', to: 'Rejected', by: 'coord' },
  { from: 'Under review', to: 'Changes requested', by: 'coord' },
  { from: 'Changes requested', to: 'Under review', by: 'pi' },
  { from: 'Changes requested', to: 'Cancelled', by: 'pi' },
  { from: 'Approved', to: 'In progress', by: 'coord' },
  { from: 'In progress', to: 'Closure requested', by: 'pi' },
  { from: 'In progress', to: 'Suspended', by: 'coord' },
  { from: 'Suspended', to: 'In progress', by: 'coord' },
  { from: 'Suspended', to: 'Cancelled', by: 'coord' },
  { from: 'Closure requested', to: 'Closed', by: 'coord' },
  { from: 'Closure requested', to: 'In progress', by: 'coord' },
];

/** Recorrido real del proyecto: estados visitados, transiciones usadas y la última. */
export function traveledPath(status: ProjectStatus, history: readonly StatusHistoryEntry[] = []) {
  const ordered = [...history].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const states = new Set<ProjectStatus>([status]);
  const transitions = new Set<string>();
  for (const h of ordered) {
    states.add(h.to_status);
    if (h.from_status) {
      states.add(h.from_status);
      transitions.add(`${h.from_status}>${h.to_status}`);
    }
  }
  const last = [...ordered].reverse().find(h => h.from_status);
  return { states, transitions, last: last ? `${last.from_status}>${last.to_status}` : null };
}
