import DOMPurify from 'dompurify';
import { Brain, Check, Code2, Copy, Eye, KeyRound, RefreshCw } from 'lucide';
import { marked } from 'marked';
import mermaid from 'mermaid';

declare function acquireVsCodeApi(): {
  postMessage(message: unknown): void;
};

type RenderMode = 'markdown';
type ViewMode = 'rendered' | 'raw';
type IconNode = [tag: string, attrs: Record<string, string | number | undefined>][];

type ExtensionMessage =
  | { type: 'empty' }
  | {
      type: 'setDocument';
      fileName: string;
      languageId: string;
      targetLanguage: string;
      model: string;
    }
  | {
      type: 'unsupportedDocument';
      fileName: string;
      languageId: string;
      message: string;
    }
  | { type: 'translationStart'; model: string; targetLanguage: string }
  | { type: 'translationToken'; token: string }
  | {
      type: 'translationComplete';
      translatedText: string;
      strategy: string;
      truncated: boolean;
      segmentCount: number;
      renderMode: RenderMode;
    }
  | { type: 'translationError'; message: string }
  | { type: 'syncScroll'; percentage: number }
  | { type: 'copied' };

interface PanelState {
  fileName: string;
  languageId: string;
  translationText: string;
  targetLanguage: string;
  model: string;
  status: string;
  renderMode: RenderMode;
  viewMode: ViewMode;
  streaming: boolean;
}

const vscode = acquireVsCodeApi();
const fileTitle = mustGetElement<HTMLHeadingElement>('file-title');
const statusLine = mustGetElement<HTMLParagraphElement>('status-line');
const translationPane = mustGetElement<HTMLDivElement>('translation');
const apiKeyButton = mustGetElement<HTMLButtonElement>('api-key-button');
const modelButton = mustGetElement<HTMLButtonElement>('model-button');
const refreshButton = mustGetElement<HTMLButtonElement>('refresh-button');
const renderButton = mustGetElement<HTMLButtonElement>('render-button');
const rawButton = mustGetElement<HTMLButtonElement>('raw-button');
const copyButton = mustGetElement<HTMLButtonElement>('copy-button');
const copyIcon = mustGetElement<HTMLSpanElement>('copy-icon');
const copyLabel = mustGetElement<HTMLSpanElement>('copy-label');

let renderTimer: ReturnType<typeof setTimeout> | undefined;
let mermaidRenderId = 0;

const state: PanelState = {
  fileName: 'Translated Markdown Preview',
  languageId: '',
  translationText: '',
  targetLanguage: '',
  model: '',
  status: 'Open a file to start translation.',
  renderMode: 'markdown',
  viewMode: 'rendered',
  streaming: false
};

marked.use({
  gfm: true,
  breaks: false
});

mermaid.initialize({
  startOnLoad: false,
  securityLevel: 'strict',
  theme: document.body.classList.contains('vscode-light') ? 'default' : 'dark'
});

hydrateIcons();

apiKeyButton.addEventListener('click', () => vscode.postMessage({ type: 'setApiKey' }));
modelButton.addEventListener('click', () => vscode.postMessage({ type: 'selectModel' }));
refreshButton.addEventListener('click', () => vscode.postMessage({ type: 'refresh' }));
copyButton.addEventListener('click', () => vscode.postMessage({ type: 'copyTranslation' }));
renderButton.addEventListener('click', () => {
  state.viewMode = 'rendered';
  renderNow();
});
rawButton.addEventListener('click', () => {
  state.viewMode = 'raw';
  renderNow();
});

window.addEventListener('message', (event: MessageEvent<ExtensionMessage>) => {
  const message = event.data;

  switch (message.type) {
    case 'empty':
      resetState();
      renderNow();
      return;
    case 'setDocument':
      state.fileName = message.fileName;
      state.languageId = message.languageId;
      state.targetLanguage = message.targetLanguage;
      state.model = message.model;
      state.translationText = '';
      state.status = `${message.languageId || 'text'} to ${message.targetLanguage} · ${message.model}`;
      state.renderMode = 'markdown';
      state.viewMode = 'rendered';
      state.streaming = false;
      renderNow();
      return;
    case 'unsupportedDocument':
      state.fileName = message.fileName;
      state.languageId = message.languageId;
      state.translationText = '';
      state.status = `${message.languageId || 'unknown'} · Markdown or MDX file required`;
      state.renderMode = 'markdown';
      state.viewMode = 'rendered';
      state.streaming = false;
      renderNotice(message.message);
      return;
    case 'translationStart':
      state.model = message.model;
      state.targetLanguage = message.targetLanguage;
      state.translationText = '';
      state.status = `Streaming translation to ${message.targetLanguage} · ${message.model}`;
      state.renderMode = 'markdown';
      state.viewMode = 'rendered';
      state.streaming = true;
      renderNow();
      return;
    case 'translationToken':
      state.translationText += message.token;
      scheduleRender();
      return;
    case 'translationComplete':
      state.translationText = message.translatedText;
      state.renderMode = message.renderMode;
      state.status = `${message.strategy}${message.truncated ? ' · truncated' : ''}`;
      state.streaming = false;
      renderNow();
      return;
    case 'translationError':
      state.status = message.message;
      state.streaming = false;
      renderError(message.message);
      return;
    case 'syncScroll':
      syncScroll(message.percentage);
      return;
    case 'copied':
      showCopiedState();
      return;
  }
});

window.addEventListener('load', () => {
  vscode.postMessage({ type: 'ready' });
});

function resetState(): void {
  state.fileName = 'Translated Markdown Preview';
  state.languageId = '';
  state.translationText = '';
  state.targetLanguage = '';
  state.model = '';
  state.status = 'Open a file to start translation.';
  state.renderMode = 'markdown';
  state.viewMode = 'rendered';
  state.streaming = false;
}

function scheduleRender(): void {
  if (renderTimer) {
    clearTimeout(renderTimer);
  }

  renderTimer = setTimeout(() => {
    renderNow();
  }, state.streaming ? 90 : 0);
}

function renderNow(): void {
  if (renderTimer) {
    clearTimeout(renderTimer);
    renderTimer = undefined;
  }

  fileTitle.textContent = state.fileName;
  statusLine.textContent = state.status;
  updateModeButtons();

  if (!state.translationText) {
    translationPane.className = 'translation-pane markdown-content';
    translationPane.textContent = state.streaming ? 'Waiting for tokens...' : '';
    return;
  }

  if (state.viewMode === 'raw') {
    translationPane.className = 'translation-pane raw-output';
    translationPane.textContent = state.translationText;
    return;
  }

  translationPane.className = 'translation-pane markdown-content';

  const rendered = marked.parse(state.translationText, { async: false }) as string;
  translationPane.innerHTML = DOMPurify.sanitize(rendered, {
    ADD_TAGS: ['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'defs', 'marker'],
    ADD_ATTR: ['viewBox', 'd', 'x', 'y', 'x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'points', 'marker-end', 'transform', 'text-anchor']
  });

  void renderMermaidBlocks();
}

function renderError(message: string): void {
  fileTitle.textContent = state.fileName;
  statusLine.textContent = message;
  translationPane.className = 'translation-pane markdown-content';
  translationPane.innerHTML = `<p class="error-text">${escapeHtml(message)}</p>`;
}

function renderNotice(message: string): void {
  fileTitle.textContent = state.fileName;
  statusLine.textContent = state.status;
  updateModeButtons();
  translationPane.className = 'translation-pane markdown-content';
  translationPane.innerHTML = `<p class="notice-text">${escapeHtml(message)}</p>`;
}

async function renderMermaidBlocks(): Promise<void> {
  const currentRenderId = ++mermaidRenderId;
  const blocks = Array.from(translationPane.querySelectorAll('pre > code.language-mermaid'));

  for (let index = 0; index < blocks.length; index++) {
    if (currentRenderId !== mermaidRenderId) {
      return;
    }

    const code = blocks[index];
    const definition = code.textContent?.trim();
    const pre = code.parentElement;

    if (!definition || !pre) {
      continue;
    }

    try {
      const result = await mermaid.render(`translate-panel-mermaid-${Date.now()}-${index}`, definition);
      const wrapper = document.createElement('div');
      wrapper.className = 'mermaid-rendered';
      wrapper.innerHTML = DOMPurify.sanitize(result.svg, {
        ADD_TAGS: ['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'defs', 'marker'],
        ADD_ATTR: ['viewBox', 'd', 'x', 'y', 'x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'points', 'marker-end', 'transform', 'text-anchor']
      });
      pre.replaceWith(wrapper);
    } catch {
      pre.classList.add('mermaid-error');
    }
  }
}

function syncScroll(percentage: number): void {
  const ratio = Math.max(0, Math.min(1, percentage));
  translationPane.scrollTop = ratio * (translationPane.scrollHeight - translationPane.clientHeight);
}

function showCopiedState(): void {
  setIcon(copyIcon, Check);
  copyLabel.textContent = 'Copied';
  window.setTimeout(() => {
    setIcon(copyIcon, Copy);
    copyLabel.textContent = 'Copy';
  }, 1200);
}

function updateModeButtons(): void {
  renderButton.classList.toggle('active', state.viewMode === 'rendered');
  rawButton.classList.toggle('active', state.viewMode === 'raw');
  renderButton.setAttribute('aria-pressed', String(state.viewMode === 'rendered'));
  rawButton.setAttribute('aria-pressed', String(state.viewMode === 'raw'));
}

function hydrateIcons(): void {
  const icons: Record<string, IconNode> = {
    key: KeyRound,
    model: Brain,
    refresh: RefreshCw,
    render: Eye,
    raw: Code2,
    copy: Copy
  };

  for (const slot of Array.from(document.querySelectorAll<HTMLElement>('.icon-slot[data-icon]'))) {
    const icon = icons[slot.dataset.icon ?? ''];
    if (icon) {
      setIcon(slot, icon);
    }
  }
}

function setIcon(target: HTMLElement, icon: IconNode): void {
  target.replaceChildren(createSvg(icon));
}

function createSvg(icon: IconNode): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('lucide-icon');

  for (const [tag, attrs] of icon) {
    const child = document.createElementNS('http://www.w3.org/2000/svg', tag);

    for (const [name, value] of Object.entries(attrs)) {
      if (value !== undefined) {
        child.setAttribute(name, String(value));
      }
    }

    svg.appendChild(child);
  }

  return svg;
}

function mustGetElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing webview element: ${id}`);
  }

  return element as T;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
