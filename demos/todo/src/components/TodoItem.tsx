import { PencilIcon, TrashIcon } from '@heroicons/react/20/solid';
import { useSetAtom } from 'jotai';
import { useRef, useState } from 'react';
import { todosAtom } from '../states';
import type { Todo } from '../types';
import { TodoEditDialog } from './TodoEditDialog';

interface TodoItemProps {
  todo: Todo;
}

const actionClassName =
  'inline-flex items-center justify-center p-1.5 text-(--color-text) rounded cursor-pointer select-none opacity-0 group-hover:opacity-30 hover:opacity-100 focus-visible:opacity-100 transition-all';

export function TodoItem({ todo }: TodoItemProps) {
  const setTodos = useSetAtom(todosAtom);
  const [isEditing, setIsEditing] = useState(false);
  const editButtonRef = useRef<HTMLButtonElement>(null);

  const toggleComplete = () => {
    setTodos((prev) =>
      prev.map((t) =>
        t.id === todo.id
          ? {
              ...t,
              completed_at: t.completed_at ? null : new Date().toISOString(),
            }
          : t,
      ),
    );
  };

  const deleteTodo = () => {
    setTodos((prev) => prev.filter((t) => t.id !== todo.id));
  };

  const closeEditDialog = () => {
    setIsEditing(false);
    editButtonRef.current?.focus();
  };

  const isCompleted = !!todo.completed_at;

  return (
    <>
      <div
        className={`group bg-(--color-bg) border-2 border-(--color-border) rounded-lg p-4 flex items-center gap-4 transition-all ${isCompleted ? 'opacity-50' : 'hover:border-(--color-border-hover)'}`}
      >
        <input
          type="checkbox"
          checked={isCompleted}
          onChange={toggleComplete}
          aria-label={`Complete "${todo.title}"`}
          className={`checkbox-retro mt-0.5 shrink-0 ${isCompleted ? 'text-(--color-text)' : 'text-(--color-border-hover) group-hover:text-(--color-accent) hover:text-(--color-accent-hover)'}`}
        />

        <div className="flex-1 min-w-0">
          <div className="font-medium leading-tight text-(--color-text)">
            {todo.title}
          </div>
          {todo.description && (
            <div className="text-sm text-(--color-text-muted) mt-1 opacity-80">
              {todo.description}
            </div>
          )}
          {todo.due_at && (
            <div className="text-xs text-(--color-text-muted) mt-2 font-medium uppercase tracking-wide opacity-70">
              Due: {new Date(todo.due_at).toLocaleDateString()}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            ref={editButtonRef}
            type="button"
            onClick={() => setIsEditing(true)}
            className={`${actionClassName} hover:bg-(--color-accent-subtle)`}
            title="Edit todo"
            aria-label={`Edit "${todo.title}"`}
          >
            <PencilIcon className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={deleteTodo}
            className={`${actionClassName} hover:text-(--color-danger) hover:bg-(--color-danger-bg)`}
            title="Delete todo"
            aria-label={`Delete "${todo.title}"`}
          >
            <TrashIcon className="w-4 h-4" />
          </button>
        </div>
      </div>
      {/* Outside the card so the dialog doesn't take its opacity. */}
      {isEditing && <TodoEditDialog todo={todo} onClose={closeEditDialog} />}
    </>
  );
}
