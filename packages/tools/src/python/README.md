# Python Tool

The Python tool lets AI analyze your app's data with Python. It runs scripts in
the browser with [Pyodide](https://pyodide.org), in a Web Worker so the page
stays responsive.

> [!WARNING]
> The Python tool is experimental. Its options and behavior may change.

## Usage

Pass a function that returns the data scripts can use, keyed by the variable
name each value gets in Python:

```typescript
import { PythonTool } from '@mcp-web/tools/python';

const pythonTool = new PythonTool(
  () => ({ todos: store.app.todos }),
  {
    name: 'analyze_todos',
    description: 'Analyze the todos with Python',
  },
);

mcp.addTool(pythonTool);
```

The function is called for every script, so scripts always see the current
data. The tool returns the value of the script's last expression as a string.
Packages a script imports, such as `pandas`, are loaded automatically.

When you no longer need the tool, stop its worker:

```typescript
mcp.removeTool('analyze_todos');
pythonTool.destroy();
```

## Options

| Option | Default | Description |
|---|---|---|
| `name` | `'python'` | The tool name. |
| `description` | `'Run Python code'` | The tool description. |
| `defaultPackages` | | Packages to load when the tool is created, such as `['numpy', 'pandas']`. |

## Things to Know

- Scripts time out after 30 seconds.
- The worker loads Pyodide from jsDelivr, so your page's content security
  policy has to allow it. A script that arrives before Pyodide has loaded
  fails, and AI has to try again.
- Scripts only see a copy of the data, so they can't change your app. To let
  AI change state with a program, use the [code tool](../code/README.md).

## Learn More

See the [Python tool guide](https://mcp-web.dev/tools/python).
