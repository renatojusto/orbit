export function createSpecialistsUI({ apiFetch, escape, toast, projectId }) {
  let container, alive = false, data, dialog;
  async function request(path = '', input) {
    const response = await apiFetch('/api/specialists' + path, { headers: { 'X-Project-Id': projectId, ...(input ? { 'Content-Type': 'application/json', 'X-Gestor-Request': '1' } : {}) }, ...(input ? { method: 'POST', body: JSON.stringify(input) } : {}) });
    const value = await response.json(); if (!response.ok) throw new Error(value.error || 'Não foi possível configurar os especialistas.'); return value;
  }
  function render() {
    if (!alive) return;
    const disabled = data.canEdit ? '' : 'disabled';
    container.innerHTML = `<div class="page-heading"><div><span class="eyebrow">ESPECIALIZAÇÃO POR PROJETO</span><h1>Seu time conhece o projeto.</h1><p>Contexto e instruções usados nas consultas e em cada etapa do fluxo. Alterações valem para as próximas execuções; os subagentes em andamento mantêm o contexto recebido.</p></div></div><section class="content-card specialist-context"><h2>Contexto técnico · ${escape(data.projectName)}</h2><form data-expertise-form><label>Linguagem principal<input name="primaryLanguage" maxlength="100" value="${escape(data.primaryLanguage)}" placeholder="Ex.: Java" ${disabled}></label><label>Tecnologias e frameworks<input name="techStack" maxlength="1000" value="${escape(data.techStack)}" placeholder="Ex.: Spring Boot, Angular, PostgreSQL" ${disabled}></label><label>Sobre o projeto<textarea name="projectDescription" rows="3" maxlength="5000" ${disabled}>${escape(data.projectDescription)}</textarea></label><label>Como conduzir o trabalho<select name="autonomy" ${disabled}><option value="coordinator" ${data.autonomy === 'coordinator' ? 'selected' : ''}>Coordenadora resolve etapas e dúvidas com o time</option><option value="manual" ${data.autonomy === 'manual' ? 'selected' : ''}>Eu aprovo cada etapa</option></select></label><p class="form-note">No modo coordenado, dúvidas técnicas são discutidas entre os especialistas. Você recebe apenas decisões de negócio que continuarem em aberto, com pergunta e opções. Impedimentos técnicos ficam identificados no card.</p><button class="button primary" ${disabled}>Salvar contexto deste projeto</button></form><details><summary>Instruções e skills reaproveitadas do repositório</summary><pre class="specialist-repository">${escape(data.repositoryInstructions || "Nenhuma instrução local encontrada.")}</pre></details></section><div class="specialist-profiles">${data.profiles.map(profile => `<section class="content-card"><h2>${escape(profile.name)}</h2><span class="tag">${profile.customized ? 'Personalizado neste projeto' : 'Perfil padrão'}</span><p class="specialist-excerpt">${escape(profile.instructions.split('\n').filter(line => line.trim() && !line.startsWith('#'))[0] || '')}</p><button type="button" class="button secondary" data-specialist="${profile.id}">${data.canEdit ? 'Ver e editar instruções' : 'Ver instruções'}</button></section>`).join('')}</div>`;
  }
  function openProfile(id) {
    const profile = data.profiles.find(item => item.id === id); if (!profile) return;
    dialog?.close(); dialog = document.createElement('dialog'); dialog.className = 'modal specialist-dialog'; dialog.setAttribute('aria-label', profile.name);
    dialog.innerHTML = `<form data-profile-form data-role="${profile.id}"><div class="modal-heading"><span class="eyebrow">${escape(data.projectName)}</span><button type="button" class="icon-button" data-profile-close aria-label="Fechar">×</button></div><h2>${escape(profile.name)}</h2><label>Instruções do especialista<textarea name="instructions" rows="16" maxlength="16000" required ${data.canEdit ? '' : 'readonly'}>${escape(profile.instructions)}</textarea></label><p class="form-note">Estas instruções definem domínio, linguagem e forma de trabalhar neste projeto. Permissões do ambiente e gates de qualidade continuam definidos pelo sistema.</p><details><summary>Consultar perfil padrão</summary><pre>${escape(profile.defaultText)}</pre></details><div class="modal-actions">${data.canEdit ? `<button type="button" class="button secondary" data-profile-reset="${profile.id}">Restaurar padrão</button><button class="button primary">Salvar neste projeto</button>` : ''}<button type="button" class="button secondary" data-profile-close>Fechar</button></div><p data-profile-error role="alert"></p></form>`;
    const openedDialog = dialog; openedDialog.addEventListener('close', () => openedDialog.remove()); dialog.addEventListener('click', click); dialog.addEventListener('submit', submit); document.body.append(dialog); dialog.showModal();
  }
  async function save(path, input) {
    try { await request(path, input); if (!alive) return; data = await request(); dialog?.close(); render(); toast('Configuração salva para este projeto.'); }
    catch (error) { toast(error.message, true); }
  }
  function click(event) {
    const button = event.target.closest('[data-specialist],[data-profile-close],[data-profile-reset]'); if (!button) return;
    event.preventDefault(); event.stopPropagation();
    if (button.dataset.specialist) openProfile(button.dataset.specialist);
    if (button.hasAttribute('data-profile-close')) dialog?.close();
    if (button.dataset.profileReset) void save('/' + button.dataset.profileReset, { reset: true });
  }
  function submit(event) {
    if (!event.target.matches('[data-expertise-form],[data-profile-form]')) return;
    event.preventDefault(); event.stopPropagation();
    void save(event.target.matches('[data-profile-form]') ? '/' + event.target.dataset.role : '/context', Object.fromEntries(new FormData(event.target)));
  }
  return { projectId, async mount(target) { container = target; alive = true; container.innerHTML = '<p>Carregando especialistas…</p>'; container.addEventListener('click', click); container.addEventListener('submit', submit); try { data = await request(); render(); } catch(error) { if (alive) container.textContent = error.message; } }, destroy() { alive = false; container?.removeEventListener('click', click); container?.removeEventListener('submit', submit); dialog?.close(); } };
}
