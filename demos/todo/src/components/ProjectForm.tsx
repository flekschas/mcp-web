import { CheckIcon, TrashIcon, XMarkIcon } from '@heroicons/react/20/solid';
import { PatternPicker } from './PatternPicker';

interface ProjectFormProps {
  title: string;
  pattern: string;
  description: string;
  onTitleChange: (title: string) => void;
  onPatternChange: (pattern: string) => void;
  onDescriptionChange: (description: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  onCancel: () => void;
  /** Shown only for an existing project. */
  onDelete?: () => void;
  isEditing: boolean;
}

const iconButtonClassName =
  'inline-flex items-center justify-center p-1.5 border-2 border-transparent rounded-md transition-all cursor-pointer select-none';

export function ProjectForm({
  title,
  pattern,
  description,
  onTitleChange,
  onPatternChange,
  onDescriptionChange,
  onSubmit,
  onCancel,
  onDelete,
  isEditing,
}: ProjectFormProps) {
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onCancel();
    }
  };

  return (
    <form
      onSubmit={onSubmit}
      onKeyDown={handleKeyDown}
      className="mb-2 p-3 bg-(--color-bg) border-2 border-(--color-border) rounded-lg"
    >
      <input
        type="text"
        value={title}
        onChange={(e) => onTitleChange(e.target.value)}
        aria-label="Project name"
        placeholder="Project name"
        className="w-full px-4 text-base bg-(--color-bg) text-(--color-text) border-2 border-(--color-border) rounded-md shadow-[inset_0_2px_4px_rgba(0,0,0,0.05)] transition-[border-color] placeholder:text-(--color-text-muted) placeholder:opacity-60 focus:outline-none focus:border-(--color-text) mb-3 py-2!"
        autoFocus
      />
      <textarea
        value={description}
        onChange={(e) => onDescriptionChange(e.target.value)}
        placeholder="Description"
        aria-label="Project description"
        rows={2}
        className="w-full px-4 py-2 text-sm bg-(--color-bg) text-(--color-text) border-2 border-(--color-border) rounded-md shadow-[inset_0_2px_4px_rgba(0,0,0,0.05)] transition-[border-color] placeholder:text-(--color-text-muted) placeholder:opacity-60 focus:outline-none focus:border-(--color-text) mb-3 resize-y"
      />
      <div className="flex gap-2 items-start justify-between">
        <PatternPicker value={pattern} onChange={onPatternChange} />
        <div className="flex gap-1 items-start">
          {onDelete && (
            <button
              type="button"
              onClick={onDelete}
              className={`${iconButtonClassName} text-(--color-text) hover:text-(--color-danger) hover:bg-(--color-danger-bg)`}
              title="Delete project"
              aria-label="Delete project"
            >
              <TrashIcon className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onCancel}
            className={`${iconButtonClassName} bg-(--color-accent-subtle) hover:bg-(--color-accent-subtle-hover) text-(--color-text)`}
            title="Cancel"
            aria-label="Cancel"
          >
            <XMarkIcon className="w-4 h-4" />
          </button>
          <button
            type="submit"
            className={`${iconButtonClassName} bg-(--color-accent) text-(--color-bg) border-(--color-accent) shadow-[0_2px_0_var(--color-accent-dark)] btn-3d-press-sm hover:bg-(--color-accent-hover) hover:border-(--color-accent-hover)`}
            title={isEditing ? 'Update project' : 'Create project'}
            aria-label={isEditing ? 'Update project' : 'Create project'}
          >
            <CheckIcon className="w-4 h-4" />
          </button>
        </div>
      </div>
    </form>
  );
}
