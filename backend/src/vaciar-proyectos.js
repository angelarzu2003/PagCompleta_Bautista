// Deja la plataforma sin proyectos: conserva usuarios, catálogos, normativa y parámetros.
// Uso: node src/vaciar-proyectos.js   (con el servidor detenido)
import fs from 'node:fs';
import { config } from './config.js';
import { openDatabase, run, transaction, saveNow, closeDatabase } from './db.js';
import { audit } from './lib.js';

const TABLES = [
  'committee_votes', 'committee_sessions', 'evaluations', 'review_assignments', 'observations',
  'progress_updates', 'deliverables', 'activities', 'products', 'document_versions', 'documents',
  'status_history', 'project_members', 'project_versions', 'projects',
  'notifications', 'ai_interactions', 'sessions', 'audit_events',
];

await openDatabase();
transaction(() => {
  for (const t of TABLES) run(`DELETE FROM ${t}`);
  // La bitácora vuelve a empezar su cadena de hashes con este evento
  audit({ userId: 'system', fullName: 'Sistema', role: 'administrator' }, 'PROJECTS_PURGED', 'system', 'all', { tables: TABLES.length });
});
saveNow();
closeDatabase();
fs.rmSync(config.uploadsDir, { recursive: true, force: true });
console.log('✔ Proyectos eliminados. Se conservaron usuarios, catálogos, normativa y parámetros.');
