// Recorre el proceso completo de un proyecto por la API, paso a paso, para verlo en el monitor.
// Uso: node src/demo-flujo.js [segundos_entre_pasos]   (con el servidor encendido)
import { buildPdf } from './pdf.js';

const BASE = process.env.URPMP_URL || 'http://localhost:4000';
const API = `${BASE}/api/v1`;
const PAUSE = Number(process.argv[2] ?? 4) * 1000;
const wait = () => new Promise(r => setTimeout(r, PAUSE));

function client(label) {
  let cookie = '';
  let csrf = '';
  const call = async (method, url, body, form) => {
    const h = {};
    if (cookie) h.Cookie = cookie;
    if (method !== 'GET' && csrf) h['X-CSRF-Token'] = csrf;
    let payload;
    if (form) payload = form;
    else if (body !== undefined) {
      h['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await fetch(API + url, { method, headers: h, body: payload });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : null;
    if (!res.ok) throw new Error(`${label}: ${method} ${url} → ${res.status} ${JSON.stringify(data?.error ?? data)}`);
    return data;
  };
  return {
    get: url => call('GET', url),
    post: (url, body) => call('POST', url, body ?? {}),
    patch: (url, body) => call('PATCH', url, body ?? {}),
    upload: (url, form) => call('POST', url, undefined, form),
    async login(email) {
      const r = await call('POST', '/auth/login', { provider: 'entra', email });
      csrf = r.csrf_token;
    },
  };
}

const pdf = (title, lines) => new Blob([buildPdf(title, lines)], { type: 'application/pdf' });
const fileForm = (fields, name, blob) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  f.append(name, blob.blob, blob.filename);
  return f;
};

let n = 0;
const step = async (text, fn) => {
  n += 1;
  process.stdout.write(`${String(n).padStart(2, ' ')}. ${text} … `);
  const r = await fn();
  console.log('listo');
  await wait();
  return r;
};

const pi = client('Investigador');
const coord = client('Coordinación');
const rev1 = client('Evaluadora 1');
const rev2 = client('Evaluador 2');
await pi.login('roberto.mendoza@urpmp.edu.pe');
await coord.login('elena.morales@urpmp.edu.pe');
await rev1.login('carmen.valdivia@urpmp.edu.pe');
await rev2.login('fernando.cardenas@urpmp.edu.pe');

const year = new Date().getFullYear() + 1;
const project = await pi.post('/projects', {
  title: 'Monitoreo de calidad del agua del río Tunal con sensores de bajo costo',
  department_id: 'dept-ingenieria',
  area_id: 'area-ambiente',
  line_id: 'line-cuencas',
  type_id: 'type-fondos-internos',
  start_date: `${year}-01-15`,
  end_date: `${year}-12-15`,
  requested_funding: 425000,
  confidential: false,
  current_version: {
    summary: 'Red de sensores de bajo costo para medir pH, turbidez y temperatura del agua del río Tunal y publicar los datos.',
    general_objective: 'Medir de forma continua la calidad del agua del río Tunal en tres puntos.',
    specific_objectives: ['Diseñar y calibrar los nodos de medición.', 'Instalar los nodos en tres puntos del río.', 'Analizar y publicar seis meses de datos.'],
    justification: 'Hoy solo hay muestreos manuales trimestrales; no se detectan eventos de contaminación a tiempo.',
    methodology: 'Diseño de nodos, calibración en laboratorio, instalación en campo y análisis estadístico.',
  },
});
const id = project.id;
console.log(`\nProyecto creado: ${project.code} (${id})`);
console.log(`Ábrelo en el monitor: ${BASE}/monitor.html?proyecto=${id}\n`);
await wait();
await wait();

// ① Propuesta
await step('Investigador envía la propuesta', () => pi.post(`/projects/${id}/submit`, {}));

// ② Evaluación y dictamen
const due = new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10);
await step('Coordinación asigna dos evaluadores', async () => {
  await coord.post(`/projects/${id}/review-assignments`, { reviewer_id: 'u-committee-004', due_at: due });
  await coord.post(`/projects/${id}/review-assignments`, { reviewer_id: 'u-committee-011', due_at: due });
});
await step('Coordinación admite la propuesta → En evaluación', () =>
  coord.post(`/projects/${id}/transitions`, { to_status: 'Under review', justification: 'Propuesta completa; pasa a evaluación por pares.' }));

const evaluate = async (c, scores, rec, comments) => {
  const mine = (await c.get('/reviews/assignments')).find(a => a.project_id === id);
  await c.post(`/reviews/assignments/${mine.id}/evaluation`, {
    recommendation: rec,
    comments,
    rubric_scores: ['crit-01', 'crit-02', 'crit-03'].map((cid, i) => ({ criterion_id: cid, score: scores[i], qualitative_justification: 'Ver comentario general.' })),
  });
};
await step('Evaluadora 1 califica a ciegas', () => evaluate(rev1, [30, 31, 22], 'request_changes', 'Buena propuesta; falta detallar el plan de calibración y el presupuesto de la fase de campo.'));
await step('Evaluador 2 califica a ciegas', () => evaluate(rev2, [31, 30, 25], 'approve', 'Metodología sólida y de alto impacto local.'));

await step('Coordinación pide subsanación', async () => {
  await coord.post(`/projects/${id}/observations`, { section_name: 'Metodología', original_text_v1: 'Diseño de nodos, calibración en laboratorio, instalación en campo y análisis estadístico.' });
  await coord.post(`/projects/${id}/transitions`, { to_status: 'Changes requested', justification: 'Precisar el plan de calibración antes de aprobar.' });
});
await step('Investigador corrige la observación y reenvía', async () => {
  const [obs] = await pi.get(`/projects/${id}/observations`);
  await pi.patch(`/observations/${obs.id}`, {
    corrected_text_v2: 'Calibración en laboratorio contra equipo de referencia cada 30 días, con registro de deriva por sensor.',
    researcher_justification: 'Se agregó la frecuencia y el método de calibración solicitados.',
    resolved: true,
  });
  await pi.post(`/projects/${id}/submit`, {});
});
await step('Coordinación aprueba el proyecto', () =>
  coord.post(`/projects/${id}/transitions`, { to_status: 'Approved', justification: 'Observaciones subsanadas y evaluaciones favorables.' }));

// ③ Ejecución
const acts = await step('Investigador define el plan de trabajo', async () => {
  const a1 = await pi.post(`/projects/${id}/activities`, {
    name: 'Diseño y calibración de nodos', description: 'Armar 3 nodos y calibrarlos en laboratorio.',
    start_date: `${year}-01-15`, due_date: `${year}-04-30`, weight: 40, deliverables: [{ name: 'Informe de calibración' }],
  });
  const a2 = await pi.post(`/projects/${id}/activities`, {
    name: 'Instalación y medición en campo', description: 'Instalar los nodos y recolectar datos.',
    start_date: `${year}-05-01`, due_date: `${year}-11-30`, weight: 60, deliverables: [{ name: 'Bitácora de campo' }],
  });
  return [a1, a2];
});
await step('Coordinación inicia la ejecución', () =>
  coord.post(`/projects/${id}/transitions`, { to_status: 'In progress', justification: 'Plan de trabajo completo, con pesos y entregables.' }));

await step('Investigador registra 100 % en la calibración', () => pi.patch(`/activities/${acts[0].id}/progress`, { progress: 100, comment: 'Nodos calibrados.' }));
await step('Investigador entrega el informe de calibración con evidencia', async () => {
  const doc = await pi.upload(`/projects/${id}/documents`, fileForm({ type: 'technical_report' }, 'file',
    { blob: pdf('Informe de calibracion', ['Tres nodos calibrados contra equipo de referencia.']), filename: 'informe-calibracion.pdf' }));
  await pi.post(`/deliverables/${acts[0].deliverables[0].id}/submit`, { evidence_document_ids: [doc.id] });
});
await step('Investigador registra 50 % en el trabajo de campo', () => pi.patch(`/activities/${acts[1].id}/progress`, { progress: 50, comment: 'Nodos instalados en dos de tres puntos.' }));
await step('Investigador registra 100 % en el trabajo de campo', () => pi.patch(`/activities/${acts[1].id}/progress`, { progress: 100, comment: 'Seis meses de datos recolectados.' }));
await step('Investigador sube la bitácora de campo como evidencia', async () => {
  const doc = await pi.upload(`/projects/${id}/documents`, fileForm({ type: 'evidence' }, 'file',
    { blob: pdf('Bitacora de campo', ['Registro de visitas e incidencias en los tres puntos.']), filename: 'bitacora-campo.pdf' }));
  await pi.post(`/deliverables/${acts[1].deliverables[0].id}/submit`, { evidence_document_ids: [doc.id] });
});
await step('Coordinación aprueba los entregables', async () => {
  for (const a of acts) await coord.post(`/deliverables/${a.deliverables[0].id}/review`, { status: 'Approved' });
});
const product = await step('Investigador registra un artículo científico', () =>
  pi.upload('/products', fileForm({ project_id: id, type: 'journal_article', title: 'Red de sensores de bajo costo para el río Tunal', authors: 'R. Mendoza', status: 'submitted' }, 'evidence',
    { blob: pdf('Articulo enviado', ['Manuscrito enviado a revista indexada.']), filename: 'articulo.pdf' })));
await step('Coordinación valida el producto', () => coord.post(`/products/${product.id}/validate`, {}));

// ④ Cierre
await step('Investigador sube el informe final', () =>
  pi.upload(`/projects/${id}/documents`, fileForm({ type: 'final_report' }, 'file',
    { blob: pdf('Informe final', ['Resultados del monitoreo de seis meses.']), filename: 'informe-final.pdf' })));
await step('Investigador solicita el cierre', () =>
  pi.post(`/projects/${id}/transitions`, { to_status: 'Closure requested', justification: 'Checklist de cierre completo.' }));
await step('Coordinación aprueba el cierre → Cerrado', () =>
  coord.post(`/projects/${id}/transitions`, { to_status: 'Closed', justification: 'Informe final, entregables y productos verificados.' }));

console.log('\n✔ Proceso completo. El proyecto quedó Cerrado.');
