/**
 * Allowlisted environment variables safe to pass to child processes.
 * Prevents leaking host secrets (API keys, tokens, session secrets).
 */
const ALLOWED_ENV_VARS = [
  'PATH',
  'HOME',
  'USERPROFILE',
  'TEMP',
  'TMP',
  'SystemRoot',
  'ComSpec',
  'PATHEXT',
  'LANG',
  'NODE_ENV',
];

export function getScrubbedEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: process.env.NODE_ENV || 'test',
  };

  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && ALLOWED_ENV_VARS.some((allowed) => allowed.toUpperCase() === key.toUpperCase())) {
      env[key] = value;
    }
  }

  return env;
}
