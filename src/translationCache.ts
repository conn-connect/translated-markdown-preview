import * as crypto from 'crypto';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';

export interface TranslationCacheInput {
  uri: string;
  sourceText: string;
  targetLanguage: string;
  model: string;
  maxCharacters: number;
}

export interface TranslationCacheEntry {
  key: string;
  uri: string;
  targetLanguage: string;
  model: string;
  translatedText: string;
  strategy: string;
  truncated: boolean;
  segmentCount: number;
  createdAt: number;
  accessedAt: number;
}

interface CacheFile {
  version: 1;
  entries: TranslationCacheEntry[];
}

const maxEntries = 100;
const cacheFileName = 'translation-cache.json';
const memoryCache = new Map<string, TranslationCacheEntry>();
let loaded = false;

export async function getCachedTranslation(
  context: vscode.ExtensionContext,
  input: TranslationCacheInput
): Promise<TranslationCacheEntry | undefined> {
  await ensureLoaded(context);

  const key = createCacheKey(input);
  const entry = memoryCache.get(key);
  if (!entry) {
    return undefined;
  }

  entry.accessedAt = Date.now();
  memoryCache.set(key, entry);
  void persist(context).catch(() => undefined);
  return entry;
}

export async function setCachedTranslation(
  context: vscode.ExtensionContext,
  input: TranslationCacheInput,
  value: Omit<TranslationCacheEntry, 'key' | 'uri' | 'targetLanguage' | 'model' | 'createdAt' | 'accessedAt'>
): Promise<void> {
  await ensureLoaded(context);

  const now = Date.now();
  const key = createCacheKey(input);
  memoryCache.set(key, {
    key,
    uri: input.uri,
    targetLanguage: input.targetLanguage,
    model: input.model,
    translatedText: value.translatedText,
    strategy: value.strategy,
    truncated: value.truncated,
    segmentCount: value.segmentCount,
    createdAt: now,
    accessedAt: now
  });

  prune();
  await persist(context);
}

export async function clearTranslationCache(context: vscode.ExtensionContext): Promise<void> {
  memoryCache.clear();
  loaded = true;

  try {
    await fs.rm(getCachePath(context), { force: true });
  } catch {
    await persist(context);
  }
}

export function createCacheKey(input: TranslationCacheInput): string {
  const source = input.sourceText.length > input.maxCharacters
    ? input.sourceText.slice(0, input.maxCharacters)
    : input.sourceText;

  return crypto
    .createHash('sha256')
    .update([
      input.uri,
      source,
      input.targetLanguage,
      input.model,
      String(input.maxCharacters)
    ].join('\0'))
    .digest('hex');
}

async function ensureLoaded(context: vscode.ExtensionContext): Promise<void> {
  if (loaded) {
    return;
  }

  loaded = true;

  try {
    const raw = await fs.readFile(getCachePath(context), 'utf8');
    const parsed = JSON.parse(raw) as CacheFile;

    if (parsed.version !== 1 || !Array.isArray(parsed.entries)) {
      return;
    }

    for (const entry of parsed.entries) {
      if (isCacheEntry(entry)) {
        memoryCache.set(entry.key, entry);
      }
    }

    prune();
  } catch {
    memoryCache.clear();
  }
}

async function persist(context: vscode.ExtensionContext): Promise<void> {
  await fs.mkdir(context.globalStorageUri.fsPath, { recursive: true });

  const payload: CacheFile = {
    version: 1,
    entries: [...memoryCache.values()].sort((a, b) => b.accessedAt - a.accessedAt)
  };

  await fs.writeFile(getCachePath(context), `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

function prune(): void {
  const entries = [...memoryCache.values()].sort((a, b) => b.accessedAt - a.accessedAt);
  memoryCache.clear();

  for (const entry of entries.slice(0, maxEntries)) {
    memoryCache.set(entry.key, entry);
  }
}

function getCachePath(context: vscode.ExtensionContext): string {
  return path.join(context.globalStorageUri.fsPath, cacheFileName);
}

function isCacheEntry(value: unknown): value is TranslationCacheEntry {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const entry = value as TranslationCacheEntry;
  return typeof entry.key === 'string'
    && typeof entry.uri === 'string'
    && typeof entry.targetLanguage === 'string'
    && typeof entry.model === 'string'
    && typeof entry.translatedText === 'string'
    && typeof entry.strategy === 'string'
    && typeof entry.truncated === 'boolean'
    && typeof entry.segmentCount === 'number'
    && typeof entry.createdAt === 'number'
    && typeof entry.accessedAt === 'number';
}
