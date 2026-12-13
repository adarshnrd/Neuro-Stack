import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { spawn } from 'child_process';
import { getWorkspaceSession } from '../services/workspaceContext.js';
import { classifyCommand, needsApproval } from '../services/commandPolicy.js';
import { getScrubbedEnv } from '../utils/envUtil.js';
import { createChildLogger } from '../logger/index.js';

const log = createChildLogger('shellTools');

const DEFAULT_TIMEOUT_MS = 120_000;
const KILL_GRACE_MS = 5_000;
const OUTPUT_MAX_CHARS = 12_000;
const IS_WINDOWS = process.platform === 'win32';

interface ShellResult {
  code: number | null;
  output: string;
  timedOut: boolean;
}

/**
 * Runs a shell command scoped to the active folder-agent workspace.
 *
 * Permission model:
 * - Requires an active workspace session (folder-agent mode); refuses otherwise.
 * - cwd is locked to the session's rootDir.
 * - The command is classified; whether it needs approval depends on the
 *   permission mode (AUTO: only high-risk; MANUAL: everything). When approval
 *   is required, the session's broker is consulted — no broker means the
 *   command is not run and the agent is told approval is needed.
 */
export const runCommandTool = tool(
  async ({ command }, runnableConfig) => {
    const session = getWorkspaceSession();
    if (!session) {
      return 'run_command is only available in a folder-agent session. No active workspace.';
    }

    const { risk, reason } = classifyCommand(command);
    log.info('Tool requested: Run Command', {
      source: 'shellTools#runCommandTool',
      command,
      risk,
      mode: session.permissionMode,
    });

    if (needsApproval(risk, session.permissionMode)) {
      if (!session.approvalBroker) {
        return `Command requires approval (${reason}) but no approver is available. Not run: \`${command}\``;
      }
      const approved = await session.approvalBroker({ kind: 'command', command, risk, reason });
      if (!approved) {
        log.info('Command denied by user', { source: 'shellTools#runCommandTool', command });
        return `User denied the command: \`${command}\`. Do not retry it; choose another approach.`;
      }
    }

    const signal = runnableConfig?.signal;
    const result = await runShell(command, session.rootDir, DEFAULT_TIMEOUT_MS, signal);
    log.info('Command finished', {
      source: 'shellTools#runCommandTool',
      command,
      code: result.code,
      timedOut: result.timedOut,
    });

    const status = result.timedOut ? 'TIMED OUT' : `exit ${result.code}`;
    return `$ ${command}\n[${status}]\n${result.output || '(no output)'}`;
  },
  {
    name: 'run_command',
    description:
      'Run a shell command in the project folder (install deps, build, run tests, etc.) and get ' +
      'its combined stdout/stderr and exit code. Runs in the workspace root. Use this to verify ' +
      'your work and iterate on failures. High-risk commands may require user approval.',
    schema: z.object({
      command: z.string().describe('The shell command to run, e.g. "npm test"'),
    }),
  },
);

/** Kills the command and everything it spawned (npm → node → …). */
function killProcessTree(pid: number): void {
  if (IS_WINDOWS) {
    // Negative PIDs (process groups) don't exist on Windows — taskkill /T walks the tree.
    spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }).on('error', () => { /* already gone */ });
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch { /* already gone */ }
}

/** Executes a command (in its own process group on POSIX) so the whole tree is killed on timeout. */
function runShell(command: string, cwd: string, timeoutMs: number = DEFAULT_TIMEOUT_MS, signal?: AbortSignal): Promise<ShellResult> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({ code: null, output: 'Command aborted', timedOut: false });
      return;
    }

    // detached on Windows would open a new console window; process groups are POSIX-only anyway
    const child = spawn(command, {
      cwd,
      shell: true,
      detached: !IS_WINDOWS,
      windowsHide: true,
      env: getScrubbedEnv(),
    });
    const HEAD_MAX_CHARS = 2_500;
    const TAIL_MAX_CHARS = OUTPUT_MAX_CHARS - HEAD_MAX_CHARS;
    let head = '';
    let tail = '';
    let buffer = '';
    let totalChars = 0;
    let timedOut = false;
    let settled = false;

    const onAbort = () => {
      if (child.pid) killProcessTree(child.pid);
      finish(null);
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const capture = (chunk: Buffer) => {
      const text = chunk.toString();
      totalChars += text.length;

      if (buffer.length <= OUTPUT_MAX_CHARS) {
        buffer += text;
      }
      if (head.length < HEAD_MAX_CHARS) {
        const needed = HEAD_MAX_CHARS - head.length;
        head += text.slice(0, needed);
      }
      tail = (tail + text).slice(-TAIL_MAX_CHARS);
    };
    child.stdout?.on('data', capture);
    child.stderr?.on('data', capture);

    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }

      let trimmed: string;
      if (totalChars > OUTPUT_MAX_CHARS) {
        // Head-and-tail preservation: keep startup logs at top and failure/test summaries at bottom
        const truncatedCount = totalChars - (head.length + tail.length);
        trimmed = `${head}\n\n… [truncated ${truncatedCount} characters of intermediate logs] …\n\n${tail}`;
      } else {
        trimmed = buffer;
      }

      resolve({ code, output: trimmed.trim(), timedOut });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid) killProcessTree(child.pid);
      // If a grandchild keeps the pipes open, 'close' may never fire — don't hang the agent.
      setTimeout(() => finish(null), KILL_GRACE_MS).unref();
    }, timeoutMs);

    child.on('close', finish);
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code: null, output: `Failed to start command: ${err.message}`, timedOut });
    });
  });
}
