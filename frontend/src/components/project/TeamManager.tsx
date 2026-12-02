import React, { useEffect, useState } from 'react';
import { UserPlus, UserMinus } from 'lucide-react';
import { Button } from '../ui/Button';
import { api, MemberCandidate } from '../../api/client';
import { Project } from '../../types/domain';

type ProjectRole = 'co_investigator' | 'collaborator';

const ROLE_OPTIONS: { value: ProjectRole; label: string; needs: string }[] = [
  { value: 'co_investigator', label: 'Coinvestigador(a)', needs: 'researcher' },
  { value: 'collaborator', label: 'Colaborador(a)', needs: 'researcher' },
];

/** Alta y baja de coinvestigadores (FR-011). Solo la ve el Investigador Principal. */
export const TeamManager: React.FC<{ project: Project; onChanged: () => void }> = ({ project, onChanged }) => {
  const [candidates, setCandidates] = useState<MemberCandidate[]>([]);
  const [role, setRole] = useState<ProjectRole>('co_investigator');
  const [userId, setUserId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.getMemberCandidates(project.id).then(setCandidates).catch(() => setCandidates([]));
  }, [project.id, project.members?.length, project.row_version]);

  const need = ROLE_OPTIONS.find(r => r.value === role)!.needs;
  const options = candidates.filter(c => c.roles.includes(need));

  const add = async () => {
    if (!userId) return;
    setBusy(true);
    setError(null);
    try {
      await api.addMember(project.id, userId, role);
      setUserId('');
      onChanged();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-component border border-dashed border-slate-300 p-4 space-y-3">
      <p className="text-xs font-bold text-primary">Agregar integrante al equipo</p>
      <p className="text-[11px] text-slate-500">
        Opcional. Los coinvestigadores que sumes podrán registrar el avance y subir la evidencia solo de las actividades que les asignes; todo lo demás lo haces tú.
      </p>
      <div className="flex flex-col sm:flex-row gap-2">
        <select
          className="text-xs border border-slate-300 rounded-component px-2 py-2"
          value={role}
          onChange={e => {
            setRole(e.target.value as ProjectRole);
            setUserId('');
          }}
          aria-label="Rol en el proyecto"
        >
          {ROLE_OPTIONS.map(r => (
            <option key={r.value} value={r.value}>{r.label}</option>
          ))}
        </select>
        <select
          className="flex-1 text-xs border border-slate-300 rounded-component px-2 py-2"
          value={userId}
          onChange={e => setUserId(e.target.value)}
          aria-label="Persona"
        >
          <option value="">{options.length ? 'Selecciona a la persona…' : 'No hay personas disponibles con ese rol'}</option>
          {options.map(c => (
            <option key={c.id} value={c.id}>{c.full_name}</option>
          ))}
        </select>
        <Button type="button" variant="outline" onClick={add} disabled={!userId || busy} icon={<UserPlus className="w-4 h-4" />}>
          Agregar
        </Button>
      </div>
      {error && <p className="text-[11px] text-danger-text">{error}</p>}
    </div>
  );
};

/** Botón para retirar a un miembro (se conserva en el historial con fecha de salida). */
export const RemoveMemberButton: React.FC<{ projectId: string; userId: string; name: string; onChanged: () => void }> = ({ projectId, userId, name, onChanged }) => {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      className="inline-flex items-center gap-1 text-[11px] font-semibold text-danger-text hover:underline disabled:opacity-50"
      onClick={async () => {
        if (!window.confirm(`¿Retirar a ${name} del equipo? Quedará en el historial.`)) return;
        setBusy(true);
        try {
          await api.removeMember(projectId, userId);
          onChanged();
        } catch (e: any) {
          window.alert(e.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <UserMinus className="w-3.5 h-3.5" /> Retirar
    </button>
  );
};
