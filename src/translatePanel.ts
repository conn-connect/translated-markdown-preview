import * as vscode from 'vscode';
import { DocumentTranslator } from './documentTranslator';
import { OpenRouterClient } from './openRouterClient';
import { getSettings } from './settings';
import { getCachedTranslation, setCachedTranslation, TranslationCacheEntry } from './translationCache';
import { getOpenRouterApiKey, getSelectedOpenRouterModel, setOpenRouterApiKey } from './openRouterConfig';
import { selectOpenRouterModel } from './openRouterModels';

export class TranslatePanel {
  public static currentPanel: TranslatePanel | undefined;
  public static readonly viewType = 'translatedMarkdownPreview.preview';

  private readonly panel: vscode.WebviewPanel;
  private readonly context: vscode.ExtensionContext;
  private readonly translator = new DocumentTranslator(new OpenRouterClient());
  private readonly disposables: vscode.Disposable[] = [];
  private readonly queuedMessages: unknown[] = [];
  private debounceTimer: ReturnType<typeof setTimeout> | undefined;
  private activeAbortController: AbortController | undefined;
  private requestId = 0;
  private readonly initialRefreshOptions: { bypassCache?: boolean };
  private lastDocumentUri = '';
  private lastDocumentVersion = -1;
  private lastTranslation = '';
  private webviewReady = false;

  private constructor(
    panel: vscode.WebviewPanel,
    context: vscode.ExtensionContext,
    initialRefreshOptions: { bypassCache?: boolean }
  ) {
    this.panel = panel;
    this.context = context;
    this.initialRefreshOptions = initialRefreshOptions;
    this.panel.webview.html = this.renderAppHtml();

    this.panel.onDidDispose(() => this.dispose(), null, this.disposables);
    this.panel.webview.onDidReceiveMessage((message: WebviewMessage) => {
      void this.handleWebviewMessage(message);
    }, null, this.disposables);
  }

  public static createOrShow(context: vscode.ExtensionContext, options: { bypassCache?: boolean } = {}): void {
    const column = vscode.window.activeTextEditor ? vscode.ViewColumn.Beside : vscode.ViewColumn.One;

    if (TranslatePanel.currentPanel) {
      TranslatePanel.currentPanel.panel.reveal(column);
      TranslatePanel.currentPanel.refresh(options);
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      TranslatePanel.viewType,
      'Translated Markdown Preview',
      column,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          vscode.Uri.joinPath(context.extensionUri, 'out')
        ]
      }
    );

    TranslatePanel.currentPanel = new TranslatePanel(panel, context, options);
  }

  public refresh(options: { bypassCache?: boolean } = {}): void {
    const activeEditor = vscode.window.activeTextEditor;

    if (!activeEditor) {
      this.lastDocumentUri = '';
      this.lastDocumentVersion = -1;
      this.abortActiveRequest();
      this.postMessage({ type: 'empty' });
      return;
    }

    void this.updateContent(activeEditor.document, true, options);
  }

  public updateContentDebounced(document: vscode.TextDocument): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }

    const settings = getSettings();
    this.debounceTimer = setTimeout(() => {
      void this.updateContent(document, true);
    }, settings.debounceDelay);
  }

  public async updateContent(
    document: vscode.TextDocument,
    force = false,
    options: { bypassCache?: boolean } = {}
  ): Promise<void> {
    if (!this.webviewReady) {
      return;
    }

    const documentUri = document.uri.toString();
    const fileName = basename(document.fileName);
    const languageId = document.languageId;

    if (!force && documentUri === this.lastDocumentUri && document.version === this.lastDocumentVersion) {
      return;
    }

    if (!isMarkdownDocument(document)) {
      this.abortActiveRequest();
      this.lastDocumentUri = documentUri;
      this.lastDocumentVersion = document.version;
      this.lastTranslation = '';
      this.postMessage({
        type: 'unsupportedDocument',
        fileName,
        languageId,
        message: 'Translated Markdown Preview only translates Markdown and MDX files.'
      });
      return;
    }

    let model = getSelectedOpenRouterModel();
    if (!model) {
      const selected = await selectOpenRouterModel(this.context);
      if (!selected) {
        this.postMessage({
          type: 'translationError',
          message: 'OpenRouter model selection is required.'
        });
        return;
      }

      model = selected;
    }

    const settings = getSettings();
    const sourceText = document.getText();
    const cacheInput = {
      uri: documentUri,
      sourceText,
      targetLanguage: settings.targetLanguage,
      model,
      maxCharacters: settings.maxCharacters
    };

    this.postMessage({
      type: 'setDocument',
      fileName,
      languageId,
      targetLanguage: settings.targetLanguage,
      model
    });

    if (!options.bypassCache) {
      const cached = await getCachedTranslation(this.context, cacheInput);

      if (cached) {
        this.abortActiveRequest();
        this.lastDocumentUri = documentUri;
        this.lastDocumentVersion = document.version;
        this.lastTranslation = cached.translatedText;
        this.postCachedTranslation(cached);
        return;
      }
    }

    let apiKey = await getOpenRouterApiKey(this.context);
    if (!apiKey) {
      this.postMessage({
        type: 'translationError',
        message: 'OpenRouter API key is required.'
      });

      const keyWasSet = await setOpenRouterApiKey(this.context);
      if (!keyWasSet) {
        return;
      }

      apiKey = await getOpenRouterApiKey(this.context);
      if (!apiKey) {
        return;
      }
    }

    this.abortActiveRequest();

    const controller = new AbortController();
    const requestId = ++this.requestId;

    this.activeAbortController = controller;
    this.lastDocumentUri = documentUri;
    this.lastDocumentVersion = document.version;
    this.lastTranslation = '';

    this.postMessage({
      type: 'translationStart',
      model,
      targetLanguage: settings.targetLanguage
    });

    try {
      const result = await this.translator.translateMarkdownStream({
        text: sourceText,
        targetLanguage: settings.targetLanguage,
        maxCharacters: settings.maxCharacters,
        apiKey,
        model,
        signal: controller.signal,
        onToken: (token) => {
          if (requestId === this.requestId && !controller.signal.aborted) {
            this.postMessage({ type: 'translationToken', token });
          }
        }
      });

      if (requestId !== this.requestId || controller.signal.aborted) {
        return;
      }

      this.lastTranslation = result.translatedText;
      await setCachedTranslation(this.context, cacheInput, {
        translatedText: result.translatedText,
        strategy: result.strategy,
        truncated: result.truncated,
        segmentCount: result.segmentCount
      });

      this.postMessage({
        type: 'translationComplete',
        translatedText: result.translatedText,
        strategy: result.strategy,
        truncated: result.truncated,
        segmentCount: result.segmentCount,
        renderMode: result.renderMode
      });
    } catch (error) {
      if (requestId !== this.requestId || isAbortError(error)) {
        return;
      }

      const message = error instanceof Error ? error.message : 'Unknown translation error';
      this.postMessage({ type: 'translationError', message });
    } finally {
      if (this.activeAbortController === controller) {
        this.activeAbortController = undefined;
      }
    }
  }

  public syncScroll(percentage: number): void {
    this.postMessage({
      type: 'syncScroll',
      percentage
    });
  }

  public dispose(): void {
    TranslatePanel.currentPanel = undefined;
    this.abortActiveRequest();

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }

    while (this.disposables.length > 0) {
      const disposable = this.disposables.pop();
      disposable?.dispose();
    }
  }

  private async handleWebviewMessage(message: WebviewMessage): Promise<void> {
    switch (message.type) {
      case 'ready':
        this.webviewReady = true;
        this.flushQueuedMessages();
        this.refresh(this.initialRefreshOptions);
        return;
      case 'copyTranslation':
        await this.copyTranslation();
        return;
      case 'refresh':
        this.refresh({ bypassCache: true });
        return;
      case 'selectModel': {
        const model = await selectOpenRouterModel(this.context);
        if (model) {
          this.refresh();
        }
        return;
      }
      case 'setApiKey': {
        const changed = await setOpenRouterApiKey(this.context);
        if (changed) {
          this.refresh();
        }
        return;
      }
    }
  }

  private async copyTranslation(): Promise<void> {
    if (this.lastTranslation.length === 0) {
      return;
    }

    await vscode.env.clipboard.writeText(this.lastTranslation);
    this.postMessage({ type: 'copied' });
  }

  private postCachedTranslation(entry: TranslationCacheEntry): void {
    this.postMessage({
      type: 'translationComplete',
      translatedText: entry.translatedText,
      strategy: `${entry.strategy} · cached`,
      truncated: entry.truncated,
      segmentCount: entry.segmentCount,
      renderMode: 'markdown'
    });
  }

  private postMessage(message: unknown): void {
    if (!this.webviewReady) {
      this.queuedMessages.push(message);
      return;
    }

    void this.panel.webview.postMessage(message);
  }

  private flushQueuedMessages(): void {
    while (this.queuedMessages.length > 0) {
      const message = this.queuedMessages.shift();
      void this.panel.webview.postMessage(message);
    }
  }

  private abortActiveRequest(): void {
    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = undefined;
    }
  }

  private renderAppHtml(): string {
    const nonce = getNonce();
    const scriptUri = this.panel.webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'out', 'webview.js'));

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta
    http-equiv="Content-Security-Policy"
    content="default-src 'none'; img-src ${this.panel.webview.cspSource} data:; style-src ${this.panel.webview.cspSource} 'unsafe-inline'; script-src ${this.panel.webview.cspSource} 'nonce-${nonce}';"
  >
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Translated Markdown Preview</title>
  <style>${styles()}</style>
</head>
<body>
  <header class="toolbar">
    <div class="title-block">
      <h1 id="file-title">Translated Markdown Preview</h1>
      <p id="status-line">Open a file to start translation.</p>
    </div>
    <div class="actions">
      <button id="api-key-button" class="tool-button icon-button" type="button" title="Set OpenRouter API key" aria-label="Set OpenRouter API key">
        <span class="icon-slot" data-icon="key"></span>
      </button>
      <button id="model-button" class="tool-button text-button" type="button" title="Select OpenRouter model">
        <span class="icon-slot" data-icon="model"></span>
        <span>Model</span>
      </button>
      <button id="refresh-button" class="tool-button icon-button" type="button" title="Refresh translation" aria-label="Refresh translation">
        <span class="icon-slot" data-icon="refresh"></span>
      </button>
      <div class="segmented-control" aria-label="Translation display mode">
        <button id="render-button" class="segment-button active" type="button" title="Render markdown translation" aria-pressed="true">
          <span class="icon-slot" data-icon="render"></span>
          <span>Render</span>
        </button>
        <button id="raw-button" class="segment-button" type="button" title="Show raw translation" aria-pressed="false">
          <span class="icon-slot" data-icon="raw"></span>
          <span>Raw</span>
        </button>
      </div>
      <button id="copy-button" class="tool-button text-button" type="button" title="Copy translation">
        <span id="copy-icon" class="icon-slot" data-icon="copy"></span>
        <span id="copy-label">Copy</span>
      </button>
    </div>
  </header>
  <main class="split">
    <section>
      <h2>Translation</h2>
      <div id="translation" class="translation-pane markdown-content"></div>
    </section>
  </main>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}

type WebviewMessage =
  | { type: 'ready' }
  | { type: 'copyTranslation' }
  | { type: 'refresh' }
  | { type: 'selectModel' }
  | { type: 'setApiKey' };

function basename(fileName: string): string {
  return fileName.split(/[\\/]/).pop() || 'Untitled';
}

function isMarkdownDocument(document: vscode.TextDocument): boolean {
  const fileName = document.fileName.toLowerCase();
  return document.languageId === 'markdown' || document.languageId === 'mdx' || /\.(md|markdown|mdx)$/.test(fileName);
}

function getNonce(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let nonce = '';

  for (let index = 0; index < 32; index++) {
    nonce += alphabet.charAt(Math.floor(Math.random() * alphabet.length));
  }

  return nonce;
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

function styles(): string {
  return `
    :root {
      color-scheme: light dark;
    }

    * {
      box-sizing: border-box;
    }

    body {
      margin: 0;
      color: var(--vscode-editor-foreground);
      background: var(--vscode-editor-background);
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
    }

    .toolbar {
      position: sticky;
      top: 0;
      z-index: 2;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
      min-height: 58px;
      padding: 10px 12px 10px 14px;
      border-bottom: 1px solid var(--vscode-panel-border);
      background: var(--vscode-editor-background);
    }

    .title-block {
      flex: 1 1 auto;
      min-width: 0;
    }

    h1,
    h2,
    p {
      margin: 0;
    }

    h1 {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: 14px;
      font-weight: 600;
    }

    h2 {
      padding: 8px 10px;
      border-bottom: 1px solid var(--vscode-panel-border);
      color: var(--vscode-descriptionForeground);
      font-size: 12px;
      font-weight: 600;
      text-transform: uppercase;
    }

    p {
      margin-top: 3px;
      color: var(--vscode-descriptionForeground);
      font-size: 12px;
    }

    .actions {
      display: flex;
      flex: 0 0 auto;
      align-items: center;
      gap: 6px;
    }

    button {
      border: 0;
      font: inherit;
      cursor: pointer;
    }

    .tool-button,
    .segment-button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      height: 30px;
      border: 1px solid var(--vscode-input-border, var(--vscode-panel-border));
      color: var(--vscode-foreground);
      background: var(--vscode-input-background);
      font-size: 12px;
      font-weight: 500;
      line-height: 1;
      transition:
        background-color 120ms ease,
        border-color 120ms ease,
        color 120ms ease;
    }

    .tool-button {
      border-radius: 6px;
      padding: 0 10px;
    }

    .icon-button {
      width: 30px;
      padding: 0;
    }

    .text-button {
      min-width: 0;
    }

    .tool-button:hover,
    .segment-button:hover {
      border-color: var(--vscode-focusBorder);
      background: var(--vscode-toolbar-hoverBackground, var(--vscode-list-hoverBackground));
    }

    .tool-button:focus-visible,
    .segment-button:focus-visible {
      outline: 1px solid var(--vscode-focusBorder);
      outline-offset: 2px;
    }

    .segmented-control {
      display: inline-flex;
      align-items: center;
      height: 30px;
      padding: 2px;
      border: 1px solid var(--vscode-input-border, var(--vscode-panel-border));
      border-radius: 7px;
      background: var(--vscode-editorWidget-background, var(--vscode-input-background));
    }

    .segment-button {
      height: 24px;
      border: 0;
      border-radius: 5px;
      padding: 0 8px;
      color: var(--vscode-descriptionForeground);
      background: transparent;
    }

    .segment-button.active {
      color: var(--vscode-foreground);
      background: var(--vscode-button-secondaryBackground, var(--vscode-list-activeSelectionBackground));
      box-shadow: 0 1px 1px rgb(0 0 0 / 0.12);
    }

    .icon-slot,
    .lucide-icon {
      display: inline-flex;
      width: 15px;
      height: 15px;
      flex: 0 0 auto;
    }

    .lucide-icon {
      stroke-width: 2;
    }

    .split {
      min-height: calc(100vh - 56px);
    }

    section {
      min-width: 0;
    }

    .translation-pane {
      height: calc(100vh - 92px);
      margin: 0;
      padding: 12px 14px;
      overflow: auto;
      font-family: var(--vscode-editor-font-family);
      font-size: var(--vscode-editor-font-size);
      line-height: 1.55;
    }

    .raw-output {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }

    .markdown-content {
      font-family: var(--vscode-font-family);
    }

    .markdown-content h1,
    .markdown-content h2,
    .markdown-content h3 {
      margin: 18px 0 10px;
      border: 0;
      padding: 0;
      color: var(--vscode-editor-foreground);
      text-transform: none;
    }

    .markdown-content p,
    .markdown-content ul,
    .markdown-content ol,
    .markdown-content table,
    .markdown-content pre {
      margin: 0 0 12px;
    }

    .markdown-content pre {
      padding: 10px;
      overflow: auto;
      border-radius: 4px;
      background: var(--vscode-textCodeBlock-background);
      font-family: var(--vscode-editor-font-family);
      white-space: pre;
    }

    .markdown-content code {
      font-family: var(--vscode-editor-font-family);
    }

    .markdown-content table {
      width: 100%;
      border-collapse: collapse;
    }

    .markdown-content th,
    .markdown-content td {
      border: 1px solid var(--vscode-panel-border);
      padding: 4px 6px;
    }

    .mermaid-rendered {
      overflow: auto;
      padding: 10px;
      border-radius: 4px;
      background: var(--vscode-editor-background);
    }

    .error-text {
      color: var(--vscode-errorForeground);
    }

    .notice-text {
      color: var(--vscode-descriptionForeground);
    }

    @media (max-width: 840px) {
      .toolbar {
        align-items: flex-start;
        flex-direction: column;
      }

      .actions {
        flex-wrap: wrap;
      }

      .split {
        grid-template-columns: 1fr;
      }

      section {
        border-bottom: 0;
      }
    }
  `;
}
