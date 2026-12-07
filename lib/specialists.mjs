import { readFile } from 'node:fs/promises';
import { roles } from './store.mjs';

export const specialistRoles = [{ id: 'coordinator', name: 'Orbit IA · Coordenadora' }, ...roles];
export const defaultProfiles = Object.fromEntries(await Promise.all(specialistRoles.map(async role => [role.id, await readFile(new URL(`../agents/${role.id}.md`, import.meta.url), 'utf8')])));
export function specialistProfile(settings, role) { return settings.agentProfiles?.[role] || defaultProfiles[role]; }
export function projectExpertise(settings) {
  return `Projeto: ${settings.projectName}\nLinguagem principal: ${settings.primaryLanguage || 'Identificar no repositório'}\nTecnologias: ${settings.techStack || 'Identificar no repositório'}\nContexto: ${settings.projectDescription || 'Usar o contexto da demanda e o código real.'}\nA stack deste projeto prevalece sobre exemplos genéricos de linguagem do perfil. Não migre a linguagem ou o framework como efeito de uma demanda pequena.`;
}
export function specialistSettings(settings) {
  return { primaryLanguage: settings.primaryLanguage || '', techStack: settings.techStack || '', projectDescription: settings.projectDescription || '', autonomy: settings.autonomy !== 'manual' ? 'coordinator' : 'manual',
    profiles: specialistRoles.map(role => ({ id: role.id, name: role.name, defaultText: defaultProfiles[role.id], instructions: specialistProfile(settings, role.id), customized: Boolean(settings.agentProfiles?.[role.id]) })) };
}
export function saveExpertise(settings, input) {
  for (const [key, limit] of [['primaryLanguage', 100], ['techStack', 1000], ['projectDescription', 5000]]) {
    if (typeof input[key] !== 'string' || input[key].length > limit) throw new Error('Confira os campos de contexto do projeto.');
  }
  if (!['coordinator', 'manual'].includes(input.autonomy)) throw new Error('Modo de coordenação inválido.');
  for (const key of ['primaryLanguage', 'techStack', 'projectDescription', 'autonomy']) settings[key] = input[key].trim();
}
export function saveProfile(settings, role, input) {
  if (!specialistRoles.some(item => item.id === role)) throw new Error('Especialista inválido.');
  settings.agentProfiles ||= {};
  if (input.reset === true) { delete settings.agentProfiles[role]; return; }
  const text = String(input.instructions || '').trim();
  if (!text || text.length > 16000) throw new Error('Informe instruções com até 16 mil caracteres.');
  settings.agentProfiles[role] = text;
}
