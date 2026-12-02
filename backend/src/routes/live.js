/**
 * Flujo en vivo de un proyecto (Server-Sent Events).
 *
 * - GET /projects/:id/timeline → últimos eventos del proyecto (para pintar la página al abrirla).
 * - GET /projects/:id/live     → canal SSE: avisa cada avance en el momento en que ocurre.
 *
 * Seguridad: solo se conecta quien puede LEER el proyecto (mismas reglas que el resto de la API,
 * IDOR → 404). Los eventos no llevan nombres ni metadatos: solo la acción, la fecha y el rol que
 * la hizo, para no romper la evaluación ciega. Los datos actualizados el cliente los vuelve a
 * pedir por los endpoints normales, que aplican la autorización completa.
 */
import express from 'express';
import { config } from '../config.js';
import { all, get, fromJson } from '../db.js';
import { requireAuth } from '../auth.js';
import { liveBus } from '../lib.js';
import { loadProject, canRead } from '../repo.js';

export const router = express.Router();

/** Acciones que forman parte del avance de un proyecto (se omiten descargas y consultas). */
export const LIVE_ACTIONS = new Set([
  'PROJECT_CREATED',
  'PROJECT_UPDATED',
  'PROJECT_STATUS_CHANGED', 'PROJECT_MEMBER_ADDED', 'PROJECT_MEMBER_REMOVED', 'ACTIVITY_CREATED',
  'REVIEWERS_ASSIGNED',
  'CONFLICT_OF_INTEREST_DECLARED',
  'EVALUATION_SUBMITTED',
  'OBSERVATION_CREATED',
  'OBSERVATION_UPDATED',
  'ACTIVITY_PROGRESS_UPDATED',
  'DELIVERABLE_SUBMITTED',
  'DELIVERABLE_REVIEWED',
  'DOCUMENT_VERSION_UPLOADED',
  'DOCUMENT_MARKED_OBSOLETE',
  'PRODUCT_REGISTERED',
  'PRODUCT_VALIDATED',
]);

/** Proyecto al que pertenece un evento de la bitácora (o null si no es de un proyecto). */
export function projectIdOf(e) {
  if (e.entity_type === 'project') return e.entity_id;
  if (e.entity_type === 'committee_session') {
    return get('SELECT project_id FROM committee_sessions WHERE id = ?', [e.entity_id])?.project_id ?? null;
  }
  return fromJson(e.metadata, {})?.project_id ?? null;
}

/** Vista pública de un evento: sin nombres ni metadatos, salvo los estados (que el lector ya puede ver). */
const toPublic = e => {
  const out = { id: e.id, action: e.action, at: e.at, actor_role: e.actor_role ?? null };
  if (e.action === 'PROJECT_STATUS_CHANGED') {
    const m = fromJson(e.metadata, {});
    out.from_status = m.from_status ?? null;
    out.to_status = m.to_status ?? null;
  }
  return out;
};

/**
 * Canal en vivo del usuario: avisa de cualquier avance en los proyectos que puede ver
 * (un solo EventSource por pestaña, aunque tenga muchos proyectos asignados).
 */
router.get('/live', requireAuth, (req, res) => {
  const session = req.session;
  res.set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write('retry: 3000\n\n');
  res.write('event: ready\ndata: {}\n\n');

  const close = () => {
    liveBus.off('audit', onAudit);
    clearInterval(ping);
    res.end();
  };
  function onAudit(e) {
    if (!LIVE_ACTIONS.has(e.action)) return;
    const pid = projectIdOf(e);
    if (!pid) return;
    const row = get('SELECT active_role, last_seen_at FROM sessions WHERE id = ?', [session.id]);
    if (!row || Date.now() - Date.parse(row.last_seen_at) > config.idleTimeoutMinutes * 60_000) {
      res.write('event: expired\ndata: {}\n\n');
      return close();
    }
    if (!get('SELECT 1 AS x FROM audit_events WHERE id = ?', [e.id])) return; // transacción revertida
    const p = get('SELECT * FROM projects WHERE id = ?', [pid]);
    if (!p || !canRead({ ...session, role: row.active_role }, p)) return; // el rol activo puede haber cambiado
    res.write(`event: progress\ndata: ${JSON.stringify({ ...toPublic(e), project_id: pid })}\n\n`);
  }
  liveBus.on('audit', onAudit);
  const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
  req.on('close', close);
});

router.get('/projects/:id/timeline', requireAuth, (req, res) => {
  const p = loadProject(req.session, req.params.id);
  const rows = all(
    `SELECT id, action, at, actor_role, entity_type, entity_id, metadata FROM audit_events
     WHERE (entity_type = 'project' AND entity_id = ?)
        OR metadata LIKE ?
        OR (entity_type = 'committee_session' AND entity_id IN (SELECT id FROM committee_sessions WHERE project_id = ?))
     ORDER BY seq DESC LIMIT 80`,
    [p.id, `%"project_id":"${p.id}"%`, p.id]
  );
  res.json({ data: rows.filter(r => LIVE_ACTIONS.has(r.action) && projectIdOf(r) === p.id).map(toPublic) });
});

router.get('/projects/:id/live', requireAuth, (req, res) => {
  const session = req.session;
  const p = loadProject(session, req.params.id); // 404 si no puede verlo

  res.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  res.write('retry: 3000\n\n');
  res.write(`event: ready\ndata: ${JSON.stringify({ project_id: p.id })}\n\n`);

  const close = () => {
    liveBus.off('audit', onAudit);
    clearInterval(ping);
    res.end();
  };

  /** La sesión sigue vigente y el usuario todavía puede ver el proyecto. */
  const stillAllowed = () => {
    const s = get('SELECT last_seen_at FROM sessions WHERE id = ?', [session.id]);
    if (!s || Date.now() - Date.parse(s.last_seen_at) > config.idleTimeoutMinutes * 60_000) return false;
    try {
      loadProject(session, p.id);
      return true;
    } catch {
      return false;
    }
  };

  function onAudit(e) {
    if (!LIVE_ACTIONS.has(e.action)) return;
    if (!get('SELECT 1 AS x FROM audit_events WHERE id = ?', [e.id])) return; // transacción revertida
    if (projectIdOf(e) !== p.id) return;
    if (!stillAllowed()) {
      res.write('event: expired\ndata: {}\n\n');
      return close();
    }
    res.write(`event: progress\ndata: ${JSON.stringify(toPublic(e))}\n\n`);
  }

  liveBus.on('audit', onAudit);
  const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
  req.on('close', close);
});
