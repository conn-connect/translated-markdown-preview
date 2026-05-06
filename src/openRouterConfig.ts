import * as vscode from 'vscode';

const apiKeySecretKey = 'translatedMarkdownPreview.openRouterApiKey';
const configSection = 'translatedMarkdownPreview';
const modelConfigKey = 'openRouterModel';

export async function getOpenRouterApiKey(context: vscode.ExtensionContext): Promise<string> {
  return (await context.secrets.get(apiKeySecretKey)) ?? '';
}

export async function setOpenRouterApiKey(context: vscode.ExtensionContext): Promise<boolean> {
  const value = await vscode.window.showInputBox({
    title: 'Set OpenRouter API Key',
    prompt: 'Enter your OpenRouter API key. It will be stored in VS Code Secret Storage.',
    password: true,
    ignoreFocusOut: true,
    validateInput: (input) => input.trim().length === 0 ? 'API key is required.' : undefined
  });

  if (value === undefined) {
    return false;
  }

  await context.secrets.store(apiKeySecretKey, value.trim());
  vscode.window.showInformationMessage('OpenRouter API key saved.');
  return true;
}

export async function clearOpenRouterApiKey(context: vscode.ExtensionContext): Promise<void> {
  await context.secrets.delete(apiKeySecretKey);
  vscode.window.showInformationMessage('OpenRouter API key cleared.');
}

export function getSelectedOpenRouterModel(): string {
  return vscode.workspace
    .getConfiguration(configSection)
    .get<string>(modelConfigKey, '')
    .trim();
}

export async function setSelectedOpenRouterModel(modelId: string): Promise<void> {
  await vscode.workspace
    .getConfiguration(configSection)
    .update(modelConfigKey, modelId, vscode.ConfigurationTarget.Global);
}
