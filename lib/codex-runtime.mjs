// Políticas locais são preservadas. Aprovações elegíveis são avaliadas pela IA,
// sem desativar sandbox ou carregar hooks/configuração globais do usuário.
export function codexPermissions(sandbox, platform = process.platform) {
  return ['--sandbox', sandbox, '-c', 'approval_policy="on-request"', '-c', 'approvals_reviewer="auto_review"',
    ...(platform === 'win32' ? ['-c', 'windows.sandbox="elevated"'] : []), '--ignore-user-config'];
}
export function independentAgentEnvironment(source = process.env) {
  const env = { ...source };
  // Referências IPC/identidade do Core pertencem à sessão pai, não ao novo agente.
  // Mantemos PATH, autenticação, CODEX_HOME e as opções de política/segurança.
  for (const key of ['CODEX_WINDOWS_REGISTERED_CORE', 'CODEX_WINDOWS_SANDBOX_PACKAGE_FAMILY', 'CODEX_APP_TOOLS_PIPE_PATH', 'CODEX_TASK_WORKSPACE_VERIFYING_IDENTITY', 'CODEX_SESSION_ID', 'CODEX_THREAD_ID', 'CODEX_TOOL_CALL_ID', 'CODEX_INTERNAL_ORIGINATOR_OVERRIDE']) delete env[key];
  return env;
}
export function specialistSandbox(role, consultation = false) { return !consultation && ['developer','qa'].includes(role) ? 'workspace-write' : 'read-only'; }
