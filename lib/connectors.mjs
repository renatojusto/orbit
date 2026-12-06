import { githubStatus, syncIssues, publishTask } from './github.mjs';
import { AzureConnector } from './azure.mjs';

const github = {
  async connect(state) { state.connection = { ...await githubStatus(state), provider: 'github' }; return state.connection; },
  async sync(state) { const count = await syncIssues(state); state.connection = { ...state.github, provider: 'github' }; return count; },
  publish: publishTask
};
const azure = new AzureConnector();
export function connectorFor(settings) {
  if ((settings.connector || 'github') === 'github') { return github; }
  if (settings.connector === 'azure-devops') { return azure; }
  throw new Error('Conector não suportado.');
}
