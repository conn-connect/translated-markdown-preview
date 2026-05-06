import * as vscode from 'vscode';
import { getOpenRouterApiKey, setSelectedOpenRouterModel } from './openRouterConfig';

interface OpenRouterModelsResponse {
  data: OpenRouterModel[];
}

interface OpenRouterModel {
  id: string;
  name?: string;
  description?: string;
  context_length?: number;
  pricing?: {
    prompt?: string;
    completion?: string;
  };
  architecture?: {
    output_modalities?: string[];
  };
}

interface ModelPickItem extends vscode.QuickPickItem {
  model: OpenRouterModel;
}

let modelCache: OpenRouterModel[] | undefined;

const refreshButton: vscode.QuickInputButton = {
  iconPath: new vscode.ThemeIcon('refresh'),
  tooltip: 'Refresh OpenRouter models'
};

export async function refreshOpenRouterModels(context: vscode.ExtensionContext): Promise<OpenRouterModel[]> {
  const apiKey = await getOpenRouterApiKey(context);
  modelCache = await fetchOpenRouterModels(apiKey);
  return modelCache;
}

export async function selectOpenRouterModel(
  context: vscode.ExtensionContext,
  forceRefresh = false
): Promise<string | undefined> {
  const quickPick = vscode.window.createQuickPick<ModelPickItem>();
  quickPick.title = 'Select OpenRouter Model';
  quickPick.placeholder = 'Search text-capable OpenRouter models';
  quickPick.matchOnDescription = true;
  quickPick.matchOnDetail = true;
  quickPick.buttons = [refreshButton];

  let resolved = false;

  const loadItems = async (refresh: boolean): Promise<void> => {
    quickPick.busy = true;
    quickPick.placeholder = refresh ? 'Refreshing OpenRouter models...' : 'Loading OpenRouter models...';

    try {
      const models = refresh || !modelCache ? await refreshOpenRouterModels(context) : modelCache;
      quickPick.items = models.map(toPickItem);
      quickPick.placeholder = 'Search by model name, id, context length, or price';
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to load OpenRouter models';
      vscode.window.showErrorMessage(message);
      quickPick.placeholder = message;
    } finally {
      quickPick.busy = false;
    }
  };

  const selection = await new Promise<string | undefined>((resolve) => {
    quickPick.onDidAccept(async () => {
      const item = quickPick.selectedItems[0];
      if (!item) {
        return;
      }

      resolved = true;
      await setSelectedOpenRouterModel(item.model.id);
      vscode.window.showInformationMessage(`OpenRouter model selected: ${item.model.id}`);
      resolve(item.model.id);
      quickPick.hide();
    });

    quickPick.onDidTriggerButton((button) => {
      if (button === refreshButton) {
        void loadItems(true);
      }
    });

    quickPick.onDidHide(() => {
      quickPick.dispose();
      if (!resolved) {
        resolve(undefined);
      }
    });

    quickPick.show();
    void loadItems(forceRefresh);
  });

  return selection;
}

async function fetchOpenRouterModels(apiKey: string): Promise<OpenRouterModel[]> {
  const headers: Record<string, string> = {
    accept: 'application/json'
  };

  if (apiKey) {
    headers.authorization = `Bearer ${apiKey}`;
  }

  const response = await fetch('https://openrouter.ai/api/v1/models?output_modalities=text', {
    headers
  });

  if (!response.ok) {
    throw new Error(`OpenRouter models request failed with HTTP ${response.status}`);
  }

  const payload = await response.json() as OpenRouterModelsResponse;
  return payload.data
    .filter((model) => model.id)
    .filter((model) => model.architecture?.output_modalities?.includes('text') ?? true)
    .sort((a, b) => displayName(a).localeCompare(displayName(b)));
}

function toPickItem(model: OpenRouterModel): ModelPickItem {
  const contextLength = model.context_length ? `${model.context_length.toLocaleString()} ctx` : 'context unknown';
  const price = formatPrice(model);

  return {
    label: displayName(model),
    description: model.id,
    detail: [contextLength, price, model.description].filter(Boolean).join(' · '),
    model
  };
}

function displayName(model: OpenRouterModel): string {
  return model.name?.trim() || model.id;
}

function formatPrice(model: OpenRouterModel): string {
  const prompt = model.pricing?.prompt;
  const completion = model.pricing?.completion;

  if (!prompt && !completion) {
    return '';
  }

  return `prompt ${formatUsd(prompt)} / completion ${formatUsd(completion)}`;
}

function formatUsd(value: string | undefined): string {
  if (!value) {
    return '?';
  }

  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return value;
  }

  return `$${numeric.toExponential(2)}`;
}
