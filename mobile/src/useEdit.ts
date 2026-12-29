import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { initialEdit, undoEdit } from './logic';
import type { Edit, Plan, Project } from './types';

/** Holds the edit, saves it as it changes, and keeps the cut list the computer sends back. */
export function useEdit(project: Project) {
  const [edit, setEdit] = useState(() => initialEdit(project)), [plan, setPlan] = useState<Plan>(project.plan);
  const [error, setError] = useState(''), [undos, setUndos] = useState(0);
  const now = useRef(edit), past = useRef<Edit[]>([]), dirty = useRef(false), chain = useRef<Promise<unknown>>(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined), alive = useRef(true);

  /** Resolves to the saved plan, or null if saving failed. */
  const flush = useCallback((): Promise<Plan | null> => {
    clearTimeout(timer.current);
    const run = chain.current.then(async () => {
      if (!dirty.current) return latest.current;
      dirty.current = false;
      try {
        const p = await api<Plan>('/projects/' + project.id, 'PUT', now.current);
        latest.current = p;
        if (alive.current && !dirty.current) { setPlan(p); setError(''); }
        return p;
      } catch (e: any) {
        dirty.current = true;
        if (alive.current) setError('Not saved. ' + e.message);
        return null;
      }
    });
    chain.current = run;
    return run;
  }, [project.id]);
  const latest = useRef<Plan>(project.plan);

  const apply = useCallback((next: Edit) => {
    now.current = next; dirty.current = true; setEdit(next);
    clearTimeout(timer.current); timer.current = setTimeout(flush, 80);
  }, [flush]);
  const change = useCallback((fn: (e: Edit) => Partial<Edit>) => {
    past.current.push(now.current); setUndos(past.current.length);
    apply({ ...now.current, ...fn(now.current) });
  }, [apply]);
  const undo = useCallback(() => {
    const before = past.current.pop(); setUndos(past.current.length);
    if (before) apply(undoEdit(now.current, before, project.words));
  }, [apply, project.words]);

  useEffect(() => { alive.current = true; return () => { alive.current = false; if (dirty.current) flush(); }; }, [flush]);
  return { edit, plan, change, undo, canUndo: undos > 0, flush, error };
}
