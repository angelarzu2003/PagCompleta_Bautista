import React from 'react';
import { LiveProjectsBoard } from '../../components/project/LiveProjectsBoard';

/** Apartado «Avance de Proyectos»: el progreso en vivo de los proyectos asignados, para todos los roles. */
export const ProjectsProgressView: React.FC = () => (
  <div className="space-y-6">
    <div className="border-b border-slate-200 pb-4">
      <h1 className="text-2xl font-bold text-primary tracking-tight">Avance de Proyectos</h1>
      <p className="text-xs text-slate-500 mt-1">
        Cómo va cada proyecto que tienes asignado: fase, a quién le toca y último movimiento. Se actualiza solo.
      </p>
    </div>
    <LiveProjectsBoard />
  </div>
);
