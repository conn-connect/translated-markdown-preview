# Translated Markdown Preview

A small VS Code extension that opens an OpenRouter translation preview for the active Markdown or MDX editor.

This project is a fresh starter inspired by `iyulab/vscode-translate-panel`. It keeps the same basic workflow: open a preview panel, translate the active Markdown or MDX document, and refresh on save or while typing.

The preview streams tokens as they arrive, renders Markdown by default, and supports Mermaid diagrams in translated Markdown. Non-Markdown/MDX editors are ignored so source code files are never sent for translation.

## Development

```sh
npm install
npm run compile
```

Open this folder in VS Code and run **Run Extension** from the debug panel.

## Commands

- `Translated Markdown Preview: Open Preview`
- `Translated Markdown Preview: Refresh Preview`
- `Translated Markdown Preview: Set OpenRouter API Key`
- `Translated Markdown Preview: Clear OpenRouter API Key`
- `Translated Markdown Preview: Select OpenRouter Model`
- `Translated Markdown Preview: Refresh OpenRouter Models`
- `Translated Markdown Preview: Clear Translation Cache`

## Settings

- `translatedMarkdownPreview.targetLanguage`
- `translatedMarkdownPreview.openRouterModel`
- `translatedMarkdownPreview.updateMode`
- `translatedMarkdownPreview.debounceDelay`
- `translatedMarkdownPreview.maxCharacters`

The OpenRouter API key is stored in VS Code Secret Storage, not in settings.

Translations are cached by document content, target language, model, and preview length. Refresh Preview bypasses the cache, and Clear Translation Cache removes persisted cached translations.
