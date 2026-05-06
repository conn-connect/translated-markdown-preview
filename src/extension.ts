import * as vscode from 'vscode';
import { TranslatePanel } from './translatePanel';
import { getSettings } from './settings';
import { clearOpenRouterApiKey, setOpenRouterApiKey } from './openRouterConfig';
import { refreshOpenRouterModels, selectOpenRouterModel } from './openRouterModels';
import { clearTranslationCache } from './translationCache';

export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('translatedMarkdownPreview.openPreview', () => {
      TranslatePanel.createOrShow(context);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('translatedMarkdownPreview.refreshPreview', () => {
      if (TranslatePanel.currentPanel) {
        TranslatePanel.currentPanel.refresh({ bypassCache: true });
        return;
      }

      TranslatePanel.createOrShow(context, { bypassCache: true });
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('translatedMarkdownPreview.setOpenRouterApiKey', async () => {
      const changed = await setOpenRouterApiKey(context);
      if (changed) {
        TranslatePanel.currentPanel?.refresh();
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('translatedMarkdownPreview.clearOpenRouterApiKey', async () => {
      await clearOpenRouterApiKey(context);
      TranslatePanel.currentPanel?.refresh();
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('translatedMarkdownPreview.selectOpenRouterModel', async () => {
      const model = await selectOpenRouterModel(context);
      if (model) {
        TranslatePanel.currentPanel?.refresh();
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('translatedMarkdownPreview.refreshOpenRouterModels', async () => {
      await refreshOpenRouterModels(context);
      const model = await selectOpenRouterModel(context);
      if (model) {
        TranslatePanel.currentPanel?.refresh();
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('translatedMarkdownPreview.clearTranslationCache', async () => {
      await clearTranslationCache(context);
      vscode.window.showInformationMessage('Translated Markdown Preview cache cleared.');
      TranslatePanel.currentPanel?.refresh({ bypassCache: true });
    })
  );

  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (editor && TranslatePanel.currentPanel) {
        TranslatePanel.currentPanel.updateContent(editor.document);
      }
    })
  );

  context.subscriptions.push(
    vscode.window.onDidChangeTextEditorVisibleRanges((event) => {
      const panel = TranslatePanel.currentPanel;
      const activeEditor = vscode.window.activeTextEditor;

      if (!panel || !activeEditor || activeEditor !== event.textEditor || event.visibleRanges.length === 0) {
        return;
      }

      const firstVisibleLine = event.visibleRanges[0].start.line;
      const lastVisibleLine = event.visibleRanges[0].end.line;
      const visibleLineCount = Math.max(1, lastVisibleLine - firstVisibleLine);
      const scrollableLines = Math.max(1, activeEditor.document.lineCount - visibleLineCount);

      panel.syncScroll(Math.min(1, firstVisibleLine / scrollableLines));
    })
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument((event) => {
      const panel = TranslatePanel.currentPanel;
      const activeEditor = vscode.window.activeTextEditor;
      const settings = getSettings();

      if (!panel || settings.updateMode !== 'onType' || !activeEditor || activeEditor.document !== event.document) {
        return;
      }

      panel.updateContentDebounced(event.document);
    })
  );

  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument((document) => {
      const panel = TranslatePanel.currentPanel;
      const activeEditor = vscode.window.activeTextEditor;
      const settings = getSettings();

      if (!panel || settings.updateMode !== 'onSave' || !activeEditor || activeEditor.document !== document) {
        return;
      }

      panel.updateContent(document, true);
    })
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('translatedMarkdownPreview') && TranslatePanel.currentPanel) {
        TranslatePanel.currentPanel.refresh();
      }
    })
  );
}

export function deactivate(): void {
  TranslatePanel.currentPanel?.dispose();
}
