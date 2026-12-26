import { useCallback } from 'react';
import { useApp } from '@/contexts/AppContext';
import type { Task } from '@/lib/data';
import { moveProblem, needsReason, taskRights, type ReasonStatus } from '@/lib/taskRights';

/** The one way a screen changes a task's status: checks who may, asks for a reason where one is needed, then saves. */
export function useTaskMove() {
  const { state, setTaskStatus, requestStopTimer, showNotice } = useApp();
  return useCallback((task: Task, to: Task['status']) => {
    if (task.status === to) return;
    const problem = moveProblem(task.status, to, taskRights(state, task));
    if (problem) return showNotice(problem);
    if (needsReason(task.status, to)) requestStopTimer(task.id, to as ReasonStatus);
    else void setTaskStatus(task.id, to);
  }, [state, setTaskStatus, requestStopTimer, showNotice]);
}
