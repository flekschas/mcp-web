import { XMarkIcon } from '@heroicons/react/20/solid';
import { useAtomValue, useSetAtom } from 'jotai';
import { useState } from 'react';
import { projectsAtom, todosAtom } from '../states';
import type { Todo } from '../types';

interface TodoEditDialogProps {
  todo: Todo;
  onClose: () => void;
}

const fieldClassName =
  'w-full py-2 px-3 text-base bg-(--color-bg) text-(--color-text) border-2 border-(--color-border) hover:border-(--color-border-hover) rounded-md transition-[border-color] placeholder:text-(--color-text-muted) placeholder:opacity-60 focus:outline-none focus:border-(--color-text)';
const labelClassName =
  'block text-xs font-bold text-(--color-text-muted) uppercase tracking-wider mb-1';

const pad = (n: number) => String(n).padStart(2, '0');

/** `YYYY-MM-DD` of a timestamp in local time, as `<input type="date">` uses. */
function toDateInput(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** `YYYY-MM-DDTHH:mm` in local time, as `<input type="datetime-local">` uses. */
function toDateTimeInput(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${toDateInput(iso)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Date inputs give local times. `Date` parses a date without a time as UTC, so
 * a due date gets local midnight.
 */
function toIso(value: string) {
  return value
    ? new Date(value.length === 10 ? `${value}T00:00` : value).toISOString()
    : null;
}

type Form = {
  title: string;
  description: string;
  due: string;
  completed: string;
  project: string;
};

function toForm(todo: Todo): Form {
  return {
    title: todo.title,
    description: todo.description ?? '',
    due: toDateInput(todo.due_at),
    completed: toDateTimeInput(todo.completed_at),
    project: todo.project_id ?? '',
  };
}

/** Edits every field of a todo that the AI's `set_todos` tool can change. */
export function TodoEditDialog({ todo, onClose }: TodoEditDialogProps) {
  const setTodos = useSetAtom(todosAtom);
  const projects = useAtomValue(projectsAtom);
  const [initial] = useState(() => toForm(todo));
  const [form, setForm] = useState(initial);

  const update =
    (field: keyof Form) =>
    (
      e: React.ChangeEvent<
        HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
      >,
    ) =>
      setForm((prev) => ({ ...prev, [field]: e.target.value }));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim()) return;

    // Only fields the user changed are written, so changes the AI made to
    // other fields while the dialog was open are kept.
    const changes: Partial<Todo> = {};
    if (form.title !== initial.title) changes.title = form.title.trim();
    if (form.description !== initial.description) {
      changes.description = form.description.trim() || null;
    }
    if (form.due !== initial.due) changes.due_at = toIso(form.due);
    if (form.completed !== initial.completed) {
      changes.completed_at = toIso(form.completed);
    }
    if (form.project !== initial.project)
      changes.project_id = form.project || null;

    setTodos((prev) =>
      prev.map((t) => (t.id === todo.id ? { ...t, ...changes } : t)),
    );
    onClose();
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: backdrop
    <div
      className="fixed inset-0 bg-(--color-accent-subtle) dark:bg-[#666]/80 backdrop-blur-[2px] flex items-center justify-center z-50 p-4"
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
      role="presentation"
    >
      <form
        className="bg-white dark:bg-(--color-bg-alt) rounded-lg shadow-xl max-w-md w-full p-6 text-left flex flex-col gap-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="todo-edit-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') onClose();
        }}
        onSubmit={handleSubmit}
      >
        <div className="flex justify-between items-center">
          <h2
            id="todo-edit-title"
            className="font-display text-2xl font-bold text-(--color-text) tracking-tight"
          >
            Edit todo
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="text-(--color-text) bg-(--color-accent-subtle) hover:bg-(--color-accent-subtle-hover) rounded p-1 cursor-pointer"
            aria-label="Close"
          >
            <XMarkIcon className="w-4 h-4" />
          </button>
        </div>

        <label>
          <span className={labelClassName}>Title</span>
          <input
            type="text"
            value={form.title}
            onChange={update('title')}
            required
            // biome-ignore lint/a11y/noAutofocus: the dialog moves the focus into itself
            autoFocus
            className={fieldClassName}
          />
        </label>

        <label>
          <span className={labelClassName}>Description</span>
          <textarea
            value={form.description}
            onChange={update('description')}
            rows={3}
            placeholder="Add notes..."
            className={`${fieldClassName} resize-y`}
          />
        </label>

        <div className="grid grid-cols-2 gap-3">
          <label>
            <span className={labelClassName}>Due</span>
            <input
              type="date"
              value={form.due}
              onChange={update('due')}
              className={fieldClassName}
            />
          </label>
          <label>
            <span className={labelClassName}>Completed</span>
            <input
              type="datetime-local"
              value={form.completed}
              onChange={update('completed')}
              className={fieldClassName}
            />
          </label>
        </div>

        <label>
          <span className={labelClassName}>Project</span>
          <select
            value={form.project}
            onChange={update('project')}
            className={fieldClassName}
          >
            <option value="">Inbox</option>
            {Object.values(projects).map((project) => (
              <option key={project.id} value={project.id}>
                {project.title}
              </option>
            ))}
          </select>
        </label>

        <div className="flex justify-end gap-2 mt-2">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center py-1.5 px-3 font-semibold text-xs uppercase tracking-wide bg-(--color-accent-subtle) hover:bg-(--color-accent-subtle-hover) text-(--color-text) border-2 border-transparent rounded-md transition-all cursor-pointer select-none"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!form.title.trim()}
            className="inline-flex items-center justify-center pt-1.5 pb-1 px-3 font-semibold text-xs uppercase tracking-wide rounded-md bg-(--color-accent) text-(--color-bg) border-2 border-(--color-accent) shadow-[0_2px_0_var(--color-accent-dark)] btn-3d-press-sm hover:bg-(--color-accent-hover) hover:border-(--color-accent-hover) cursor-pointer select-none disabled:opacity-50 disabled:cursor-default"
          >
            Save
          </button>
        </div>
      </form>
    </div>
  );
}
