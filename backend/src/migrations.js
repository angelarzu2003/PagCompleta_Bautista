// Migraciones idempotentes que se aplican al arrancar el servidor.
import { all, run, fromJson, toJson } from './db.js';

/** El rol "Estudiante Investigador" se eliminó: sus cuentas pasan a investigador y sus membresías a coinvestigador. */
export function migrateStudentRole() {
  let changed = 0;
  for (const u of all(`SELECT id, roles FROM users WHERE roles LIKE '%"student_researcher"%'`)) {
    const roles = [...new Set(fromJson(u.roles, []).map(r => (r === 'student_researcher' ? 'researcher' : r)))];
    run('UPDATE users SET roles = ? WHERE id = ?', [toJson(roles), u.id]);
    changed += 1;
  }
  run(`UPDATE project_members SET project_role = 'co_investigator' WHERE project_role = 'student_researcher'`);
  run(`DELETE FROM sessions WHERE active_role = 'student_researcher'`);
  return changed;
}

/** La normativa de ejemplo se sembró en soles; sus montos pasan a pesos mexicanos (1 PEN ≈ 5 MXN). */
export function migrateRegulationsToMxn() {
  const rows = all("SELECT id, text FROM regulation_sections WHERE text LIKE '%S/ %'");
  for (const r of rows) {
    const text = r.text.replace(/S\/\s?([\d,]+(?:\.\d+)?)/g, (_, n) => {
      const v = Number(n.replace(/,/g, '')) * 5;
      return `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MXN`;
    });
    run('UPDATE regulation_sections SET text = ? WHERE id = ?', [text, r.id]);
  }
  return rows.length;
}
