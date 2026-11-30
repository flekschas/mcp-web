import { useAtom } from 'jotai';
import { useState } from 'react';
import { DELETE_TODOS, MOVE_TODOS } from '../mcp-tools';
import { projectsAtom, todosAtom, viewAtom } from '../states';

interface DeleteProjectDialogProps {
  projectId: string;
  onClose: () => void;
  onDeleted?: () => void;
}

/**
 * Asks the user before deleting a project, with the same choices the AI's
 * `delete_projects` tool gives.
 */
export function DeleteProjectDialog({
  projectId,
  onClose,
  onDeleted,
}: DeleteProjectDialogProps) {
  const [projects, setProjects] = useAtom(projectsAtom);
  const [todos, setTodos] = useAtom(todosAtom);
  const [view, setView] = useAtom(viewAtom);

  // Read before the dialog's autofocus moves the focus, so it can be given
  // back to the button that opened the dialog.
  const [opener] = useState(() => document.activeElement);
  const close = () => {
    onClose();
    if (opener instanceof HTMLElement) opener.focus();
  };

  const project = projects[projectId];
  // The AI may have deleted it in the meantime.
  if (!project) return null;

  const count = todos.filter((todo) => todo.project_id === projectId).length;

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const deleteTodos =
      new FormData(e.currentTarget).get('choice') === DELETE_TODOS;
    setTodos((prev) =>
      deleteTodos
        ? prev.filter((todo) => todo.project_id !== projectId)
        : prev.map((todo) =>
            todo.project_id === projectId
              ? { ...todo, project_id: null }
              : todo,
          ),
    );
    setProjects(({ [projectId]: _, ...rest }) => rest);
    if (view.type === 'project' && view.id === projectId) {
      setView({ type: 'inbox' });
    }
    close();
    onDeleted?.();
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: backdrop
    <div
      className="fixed inset-0 bg-(--color-accent-subtle) dark:bg-[#666]/80 backdrop-blur-[2px] flex items-center justify-center z-50 p-4"
      onClick={close}
      onKeyDown={(e) => {
        if (e.key === 'Escape') close();
      }}
      role="presentation"
    >
      <form
        className="bg-white dark:bg-(--color-bg-alt) rounded-lg shadow-xl max-w-md w-full p-6 text-left"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-project-title"
        aria-describedby="delete-project-message"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') close();
        }}
        onSubmit={handleSubmit}
      >
        <h2
          id="delete-project-title"
          className="text-sm font-semibold uppercase tracking-wide opacity-60 mb-2"
        >
          Delete project
        </h2>
        <p
          id="delete-project-message"
          className="text-lg text-(--color-text) mb-4"
        >
          Delete the project "{project.title}"?
          {count > 0 &&
            ` ${count} ${count === 1 ? 'todo belongs' : 'todos belong'} to it.`}
        </p>
        {count > 0 && (
          <fieldset className="flex flex-col gap-2 mb-4">
            {[DELETE_TODOS, MOVE_TODOS].map((choice, i) => (
              <label
                key={choice}
                className="flex items-center gap-2 text-(--color-text) cursor-pointer"
              >
                <input
                  type="radio"
                  name="choice"
                  value={choice}
                  defaultChecked={i === 0}
                  className="accent-(--color-accent)"
                />
                {choice}
              </label>
            ))}
          </fieldset>
        )}
        <div className="flex justify-end gap-2 mt-6">
          <button
            type="button"
            // biome-ignore lint/a11y/noAutofocus: an alert dialog moves the focus into itself, onto the safest answer
            autoFocus
            onClick={close}
            className="inline-flex items-center justify-center py-1.5 px-3 font-semibold text-xs uppercase tracking-wide bg-(--color-accent-subtle) hover:bg-(--color-accent-subtle-hover) text-(--color-text) border-2 border-transparent rounded-md transition-all cursor-pointer select-none"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="inline-flex items-center justify-center pt-1.5 pb-1 px-3 font-semibold text-xs uppercase tracking-wide rounded-md bg-(--color-accent) text-(--color-bg) border-2 border-(--color-accent) shadow-[0_2px_0_var(--color-accent-dark)] btn-3d-press-sm hover:bg-(--color-accent-hover) hover:border-(--color-accent-hover) cursor-pointer select-none"
          >
            Delete
          </button>
        </div>
      </form>
    </div>
  );
}
