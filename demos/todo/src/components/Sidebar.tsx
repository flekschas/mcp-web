import {
  InboxIcon,
  PlusCircleIcon,
  ChartBarSquareIcon,
} from '@heroicons/react/20/solid';
import { useMCPWeb } from '@mcp-web/react';
import { useAtom, useAtomValue } from 'jotai';
import { useState } from 'react';
import config from '../../mcp-web.config';
import { ProjectSchema } from '../schemas';
import { inboxCountAtom, projectCountsAtom, projectsAtom, viewAtom } from '../states';
import { ConfigModal } from './ConfigModal';
import { DeleteProjectDialog } from './DeleteProjectDialog';
import { IdleCountdown } from './IdleCountdown';
import { ProjectForm } from './ProjectForm';
import { ProjectItem } from './ProjectItem';

export function Sidebar() {
  const { mcpWeb, isConnected, isConnecting } = useMCPWeb();
  const [view, setView] = useAtom(viewAtom);
  const [projects, setProjects] = useAtom(projectsAtom);
  const inboxCount = useAtomValue(inboxCountAtom);
  const projectCounts = useAtomValue(projectCountsAtom);
  const [showProjectForm, setShowProjectForm] = useState(false);
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [newProjectTitle, setNewProjectTitle] = useState('');
  const [newProjectPattern, setNewProjectPattern] = useState('pattern-dots');
  const [newProjectDescription, setNewProjectDescription] = useState('');
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [deletingProjectId, setDeletingProjectId] = useState<string | null>(
    null,
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProjectTitle.trim()) return;

    if (editingProjectId) {
      // Update existing project
      const existingProject = projects[editingProjectId];
      const updatedProject = {
        ...existingProject,
        title: newProjectTitle.trim(),
        pattern: newProjectPattern,
        description: newProjectDescription.trim() || null,
      };
      setProjects({ ...projects, [editingProjectId]: updatedProject });
    } else {
      // Create new project
      const newProject = ProjectSchema.parse({
        title: newProjectTitle.trim(),
        pattern: newProjectPattern,
        description: newProjectDescription.trim() || null,
      });
      setProjects(prev => ({ ...prev, [newProject.id]: newProject }));
    }

    resetForm();
  };

  const resetForm = () => {
    setShowProjectForm(false);
    setEditingProjectId(null);
    setNewProjectTitle('');
    setNewProjectPattern('pattern-dots');
    setNewProjectDescription('');
  };

  const toggleConfigModal = () => {
    setShowConfigModal(!showConfigModal);
  };

  return (
    <div className="w-64 border-r-2 border-(--color-border) pl-4 pr-4 pb-4 flex flex-col justify-between gap-2">
      <div className="flex flex-col gap-2">
        <div className="h-14 flex items-center justify-between border-b-2 border-(--color-border) mb-2 -ml-4 -mr-4 pl-4 pr-4">
          <h1 className="font-display text-xl font-bold text-(--color-text) tracking-tight">
            Todo App
          </h1>
          {/* In the chat, the app is already connected to AI. */}
          {!mcpWeb.isMCPApp && (
          <button
            type="button"
            className="flex items-center gap-1.5 rounded outline-2 outline-current/20 hover:outline-current/60 hover:bg-current/10 px-1.5 py-0.5 cursor-pointer text-xs"
            onClick={toggleConfigModal}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                isConnected
                  ? 'bg-(--color-accent)'
                  : isConnecting
                    ? 'bg-yellow-500'
                    : 'bg-zinc-500'
              }`}
            />
            MCP
            {config.idleTimeoutMs !== undefined && (
              <IdleCountdown
                mcpWeb={mcpWeb}
                idle={mcpWeb.idle}
                className="tabular-nums opacity-60"
              />
            )}
          </button>
          )}
        </div>

        {/* Inbox */}
        <button
          type="button"
          onClick={() => setView({ type: 'inbox' })}
          className={`flex items-center justify-between w-full py-1.5 px-2 font-medium text-sm border-2 border-transparent rounded-md cursor-pointer transition-all hover:bg-(--color-border) ${view.type === 'inbox' ? 'bg-(--color-text) text-(--color-bg) border-(--color-text) shadow-[0_2px_0_var(--color-dark)] dark:shadow-[0_2px_0_#000] hover:bg-(--color-text)' : 'text-(--color-text) bg-(--color-accent-subtle)'}`}
        >
          <span className="flex items-center gap-2">
            <InboxIcon className="w-4 h-4" />
            Inbox
          </span>
          <span className={`inline-flex items-center justify-center min-w-6 h-5 px-1.5 text-[0.625rem] font-bold tracking-wider rounded-full ${view.type === 'inbox' ? 'text-(--color-bg) bg-(--color-border-dark)' : 'text-(--color-text) bg-(--color-border)'}`}>
            {inboxCount}
          </span>
        </button>

        {/* Projects */}
        <div className="flex items-center justify-between mt-4 mb-2 mx-2">
          <h2 className="text-xs font-bold text-(--color-text-muted) uppercase tracking-wider">Projects</h2>
          <button
            type="button"
            onClick={() => {
              setShowProjectForm(!showProjectForm);
              setEditingProjectId(null);
              setNewProjectTitle('');
              setNewProjectPattern('pattern-dots');
              setNewProjectDescription('');
            }}
            className="inline-flex items-center justify-center size-9 text-(--color-border) hover:text-(--color-text) border-2 border-transparent rounded-md text-xs font-semibold transition-all cursor-pointer select-none w-6! h-6!"
            title="Add project"
          >
            <PlusCircleIcon className="w-4 h-4" />
          </button>
        </div>

        {showProjectForm && !editingProjectId && (
          <ProjectForm
            title={newProjectTitle}
            pattern={newProjectPattern}
            description={newProjectDescription}
            onTitleChange={setNewProjectTitle}
            onPatternChange={setNewProjectPattern}
            onDescriptionChange={setNewProjectDescription}
            onSubmit={handleSubmit}
            onCancel={resetForm}
            isEditing={false}
          />
        )}

        {Object.values(projects).map(project => {
          const count = projectCounts.find(c => c.id === project.id)?.count || 0;

          if (editingProjectId === project.id) {
            return (
              <ProjectForm
                key={project.id}
                title={newProjectTitle}
                pattern={newProjectPattern}
                description={newProjectDescription}
                onTitleChange={setNewProjectTitle}
                onPatternChange={setNewProjectPattern}
                onDescriptionChange={setNewProjectDescription}
                onSubmit={handleSubmit}
                onCancel={resetForm}
                onDelete={() => setDeletingProjectId(project.id)}
                isEditing={true}
              />
            );
          }

          return (
            <ProjectItem
              key={project.id}
              project={project}
              count={count}
              isActive={view.type === 'project' && view.id === project.id}
              onSelect={() => setView({ type: 'project', id: project.id })}
              onEdit={() => {
                setEditingProjectId(project.id);
                setShowProjectForm(true);
                setNewProjectTitle(project.title);
                setNewProjectPattern(project.pattern || 'pattern-dots');
                setNewProjectDescription(project.description ?? '');
              }}
            />
          );
        })}

        {deletingProjectId && (
          <DeleteProjectDialog
            projectId={deletingProjectId}
            onClose={() => setDeletingProjectId(null)}
            onDeleted={resetForm}
          />
        )}

        {/* MCP Configuration Modal */}
        <ConfigModal
          isOpen={showConfigModal}
          onClose={toggleConfigModal}
          mcpConnection={isConnected}
        />
      </div>
      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={() => setView({ type: 'statistics' })}
          className={`flex items-center justify-between w-full py-1.5 px-2 font-medium text-sm border-2 border-transparent rounded-md cursor-pointer transition-all hover:bg-(--color-border) ${view.type === 'statistics' ? 'bg-(--color-text) text-(--color-bg) border-(--color-text) shadow-[0_2px_0_var(--color-dark)] dark:shadow-[0_2px_0_#000] hover:bg-(--color-text)' : 'text-(--color-text) bg-(--color-accent-subtle)'}`}
        >
          <span className="flex items-center gap-2">
            <ChartBarSquareIcon className="w-4 h-4" />
            Statistics
          </span>
        </button>
      </div>
    </div>
  );
}
