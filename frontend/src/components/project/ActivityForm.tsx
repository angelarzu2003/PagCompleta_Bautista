import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '../ui/Button';
import { api } from '../../api/client';
import { Activity, Project } from '../../types/domain';

/** Formulario del plan de trabajo (FR-020): lo usa el Investigador Principal. */
export const ActivityForm: React.FC<{ project: Project; activities: Activity[]; onCreated: () => void }> = ({ project, activities, onCreated }) => {
  const used = activities.reduce((s, a) => s + Number(a.weight || 0), 0);
  const free = Math.max(0, 100 - used);
  const people = [
    { id: project.pi_user_id, name: `${project.pi_full_name} (Investigador Principal)` },
    ...(project.members || []).filter(m => !m.left_at).map(m => ({ id: m.user_id, name: m.full_name })),
  ];
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [responsible, setResponsible] = useState(project.pi_user_id);
  const [start, setStart] = useState(project.start_date);
  const [due, setDue] = useState(project.end_date);
  const [weight, setWeight] = useState<number>(Math.min(free, 25) || free);
  const [deliverable, setDeliverable] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.createActivity(project.id, {
        name,
        description,
        responsible_user_id: responsible,
        start_date: start,
        due_date: due,
        weight: Number(weight),
        deliverables: deliverable.trim() ? [{ name: deliverable.trim(), due_date: due }] : [],
      });
      setName('');
      setDescription('');
      setDeliverable('');
      onCreated();
    } catch (err: any) {
      setError(err.fields?.map((f: any) => f.message).join(' ') || err.message);
    } finally {
      setBusy(false);
    }
  };

  if (free <= 0) {
    return <p className="text-[11px] text-slate-500">El plan suma 100 % de peso. Para agregar otra actividad, el total de pesos debe quedar en 100.</p>;
  }

  const input = 'w-full text-xs border border-slate-300 rounded-component px-2 py-2';
  return (
    <form onSubmit={submit} className="rounded-component border border-dashed border-slate-300 p-4 space-y-3">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-xs font-bold text-primary">Agregar actividad al plan de trabajo</p>
        <span className="text-[11px] font-mono text-slate-500">Peso disponible: {free} de 100</span>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <label className="space-y-1 text-[11px] text-slate-600">
          Actividad
          <input className={input} value={name} onChange={e => setName(e.target.value)} required minLength={3} placeholder="Ej. Trabajo de campo" />
        </label>
        <label className="space-y-1 text-[11px] text-slate-600">
          Responsable
          <select className={input} value={responsible} onChange={e => setResponsible(e.target.value)}>
            {people.map(p => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-[11px] text-slate-600 md:col-span-2">
          Descripción
          <input className={input} value={description} onChange={e => setDescription(e.target.value)} placeholder="Qué se hará y cómo se comprobará" />
        </label>
        <label className="space-y-1 text-[11px] text-slate-600">
          Inicio
          <input type="date" className={input} value={start} onChange={e => setStart(e.target.value)} required />
        </label>
        <label className="space-y-1 text-[11px] text-slate-600">
          Fecha límite
          <input type="date" className={input} value={due} onChange={e => setDue(e.target.value)} required />
        </label>
        <label className="space-y-1 text-[11px] text-slate-600">
          Peso en el avance (%)
          <input type="number" min={1} max={free} className={input} value={weight} onChange={e => setWeight(Number(e.target.value))} required />
        </label>
        <label className="space-y-1 text-[11px] text-slate-600">
          Entregable (opcional)
          <input className={input} value={deliverable} onChange={e => setDeliverable(e.target.value)} placeholder="Ej. Informe de campo" />
        </label>
      </div>
      {error && <p className="text-[11px] text-danger-text">{error}</p>}
      <Button type="submit" variant="outline" disabled={busy} icon={<Plus className="w-4 h-4" />}>
        Agregar actividad
      </Button>
    </form>
  );
};
