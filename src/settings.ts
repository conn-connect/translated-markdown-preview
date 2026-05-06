import * as vscode from 'vscode';

export type UpdateMode = 'onSave' | 'onType';

export interface TranslateSettings {
  targetLanguage: string;
  openRouterModel: string;
  updateMode: UpdateMode;
  debounceDelay: number;
  maxCharacters: number;
}

export function getSettings(): TranslateSettings {
  const config = vscode.workspace.getConfiguration('translatedMarkdownPreview');

  return {
    targetLanguage: normalizeTargetLanguage(config.get<string>('targetLanguage', 'ko')),
    openRouterModel: config.get<string>('openRouterModel', '').trim(),
    updateMode: config.get<UpdateMode>('updateMode', 'onSave'),
    debounceDelay: clamp(config.get<number>('debounceDelay', 700), 100, 10000),
    maxCharacters: clamp(config.get<number>('maxCharacters', 12000), 1000, 100000)
  };
}

function normalizeTargetLanguage(language: string): string {
  const normalized = language.trim();
  return normalized.length > 0 ? normalized : 'ko';
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
