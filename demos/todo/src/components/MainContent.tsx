import { TrashIcon } from '@heroicons/react/20/solid';
import { useAtomValue } from 'jotai';
import { useState } from 'react';
import { projectsAtom, statisticsAtom, viewAtom } from '../states';
import { DeleteProjectDialog } from './DeleteProjectDialog';
import { TodoList } from './TodoList';
import { Statistics } from './Statistics';

export function MainContent() {
  const view = useAtomValue(viewAtom);
  const statistics = useAtomValue(statisticsAtom);
  const projects = useAtomValue(projectsAtom);

  const [deletingProjectId, setDeletingProjectId] = useState<string | null>(
    null,
  );

  // Determine title and project based on view type
  const project = view.type === 'project' ? projects[view.id] : null;
  const title = view.type === 'inbox'
    ? 'Inbox'
    : view.type === 'statistics'
      ? 'Statistics'
      : project?.title || 'Project';

  return (
    <div className="flex-1 overflow-auto bg-transparent p-6">
      <div className="max-w-3xl mx-auto">
        <header className="flex items-center justify-between mb-8 group relative">
          <div>
            <div className="flex items-center gap-2">
              {project && (
                <div className={`w-8 h-8 rounded-full border-2 border-(--color-text) inset-ring-2 inset-ring-(--color-bg) ${project.pattern}`} />
              )}
              <h2 className="font-display text-3xl font-bold text-(--color-text) tracking-tight">
                {title}
              </h2>
            </div>
            {project?.description && (
              <p className="text-sm text-(--color-text-muted) mt-1">{project.description}</p>
            )}
          </div>
          {view.type === 'project' && (
            <button
              type="button"
              onClick={() => setDeletingProjectId(view.id)}
              className="inline-flex items-center justify-center p-1.5 text-(--color-text) hover:text-(--color-danger) rounded hover:bg-(--color-danger-bg) cursor-pointer select-none opacity-0 group-hover:opacity-30 hover:opacity-100 focus-visible:opacity-100 transition-all"
              title="Delete project"
              aria-label="Delete project"
            >
              <TrashIcon className="w-5 h-5" />
            </button>
          )}
          {deletingProjectId && (
            <DeleteProjectDialog
              projectId={deletingProjectId}
              onClose={() => setDeletingProjectId(null)}
            />
          )}
        </header>
        {view.type === 'statistics' ? <Statistics {...statistics} /> : <TodoList />}
      </div>
    </div>
  );
}
