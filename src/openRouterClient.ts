export interface OpenRouterStreamOptions {
  apiKey: string;
  model: string;
  targetLanguage: string;
  text: string;
  signal: AbortSignal;
  onToken: (token: string) => void;
}

interface OpenRouterChunk {
  error?: {
    message?: string;
    code?: string | number;
  };
  choices?: Array<{
    delta?: {
      content?: string;
    };
    finish_reason?: string | null;
  }>;
}

export class OpenRouterClient {
  private readonly endpoint = 'https://openrouter.ai/api/v1/chat/completions';

  async streamTranslation(options: OpenRouterStreamOptions): Promise<string> {
    if (options.text.trim().length === 0) {
      return options.text;
    }

    const response = await fetch(this.endpoint, {
      method: 'POST',
      signal: options.signal,
      headers: {
        authorization: `Bearer ${options.apiKey}`,
        'content-type': 'application/json',
        'x-title': 'Translated Markdown Preview'
      },
      body: JSON.stringify({
        model: options.model,
        temperature: 0,
        stream: true,
        messages: [
          {
            role: 'system',
            content: buildSystemPrompt()
          },
          {
            role: 'user',
            content: `Target language: ${options.targetLanguage}\n\n${options.text}`
          }
        ]
      })
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`OpenRouter request failed with HTTP ${response.status}${body ? `: ${body}` : ''}`);
    }

    if (!response.body) {
      throw new Error('OpenRouter response did not include a stream body');
    }

    return this.readStream(response.body, options.onToken, options.signal);
  }

  private async readStream(
    body: ReadableStream<Uint8Array>,
    onToken: (token: string) => void,
    signal: AbortSignal
  ): Promise<string> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let result = '';

    try {
      while (true) {
        if (signal.aborted) {
          throw new DOMException('The OpenRouter request was aborted.', 'AbortError');
        }

        const { value, done } = await reader.read();
        if (done) {
          break;
        }

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          const token = parseSseLine(line);

          if (token === undefined) {
            continue;
          }

          if (token.done) {
            return result;
          }

          if (token.error) {
            throw new Error(token.error);
          }

          if (token.content) {
            result += token.content;
            onToken(token.content);
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    return result;
  }
}

function parseSseLine(line: string): { content?: string; done?: boolean; error?: string } | undefined {
  const trimmed = line.trim();
  if (!trimmed.startsWith('data:')) {
    return undefined;
  }

  const data = trimmed.slice('data:'.length).trim();
  if (!data) {
    return undefined;
  }

  if (data === '[DONE]') {
    return { done: true };
  }

  let chunk: OpenRouterChunk;
  try {
    chunk = JSON.parse(data) as OpenRouterChunk;
  } catch {
    return undefined;
  }

  if (chunk.error) {
    return { error: chunk.error.message || `OpenRouter stream error: ${chunk.error.code ?? 'unknown'}` };
  }

  return {
    content: chunk.choices?.[0]?.delta?.content ?? ''
  };
}

function buildSystemPrompt(): string {
  return [
    'You are a precise translation engine.',
    'Translate the user-provided document into the target language.',
    'Preserve Markdown and MDX structure, code fences, Mermaid fences, tables, links, placeholders, and line breaks.',
    'In MDX, preserve JSX tags, component names, prop names, import/export statements, and JavaScript expressions exactly.',
    'Translate prose text only; do not translate source code, identifiers, paths, URLs, component APIs, or fenced code contents.',
    'Do not add explanations, prefaces, or surrounding quotes.',
    'Return only the translated document.'
  ].join(' ');
}
