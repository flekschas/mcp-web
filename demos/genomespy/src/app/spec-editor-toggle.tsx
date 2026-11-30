const HIDDEN_KEY = 'mcp-web-demo:specEditorHidden';

/** Whether the spec editor was hidden last time, as remembered by the browser. */
export function readSpecEditorHidden(): boolean {
  try {
    return localStorage.getItem(HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
}

function rememberSpecEditorHidden(hidden: boolean): void {
  try {
    localStorage.setItem(HIDDEN_KEY, hidden ? '1' : '0');
  } catch {
    // The choice then lasts only until the page reloads.
  }
}

/** Hides or shows the spec editor, so the chart can take the whole width. */
export function SpecEditorToggle({
  hidden,
  onChange,
  controls,
}: {
  hidden: boolean;
  onChange: (hidden: boolean) => void;
  /** The id of the element that holds the spec editor. */
  controls: string;
}) {
  return (
    <button
      type="button"
      aria-expanded={!hidden}
      aria-controls={controls}
      onClick={() => {
        rememberSpecEditorHidden(!hidden);
        onChange(!hidden);
      }}
      title={hidden ? 'Show the spec editor' : 'Give the chart the whole width'}
      className="flex items-center gap-2 p-2 border border-zinc-800 rounded whitespace-nowrap hover:bg-zinc-800 hover:text-white transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-white focus-visible:outline-offset-0"
    >
      {hidden ? 'Show editor' : 'Hide editor'}
    </button>
  );
}
