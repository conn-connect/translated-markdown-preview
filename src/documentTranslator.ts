import { OpenRouterClient } from './openRouterClient';

export interface DocumentTranslationResult {
  translatedText: string;
  strategy: string;
  truncated: boolean;
  segmentCount: number;
  renderMode: 'markdown';
}

export interface DocumentTranslationOptions {
  text: string;
  targetLanguage: string;
  maxCharacters: number;
  apiKey: string;
  model: string;
  signal: AbortSignal;
  onToken: (token: string) => void;
}

export class DocumentTranslator {
  constructor(private readonly translationClient: OpenRouterClient) {}

  async translateMarkdownStream(options: DocumentTranslationOptions): Promise<DocumentTranslationResult> {
    const truncated = options.text.length > options.maxCharacters;
    const source = truncated ? options.text.slice(0, options.maxCharacters) : options.text;

    const translatedText = await this.translationClient.streamTranslation({
      apiKey: options.apiKey,
      model: options.model,
      targetLanguage: options.targetLanguage,
      text: source,
      signal: options.signal,
      onToken: options.onToken
    });

    return {
      translatedText,
      strategy: 'streamed markdown translation',
      truncated,
      segmentCount: 1,
      renderMode: 'markdown'
    };
  }
}
