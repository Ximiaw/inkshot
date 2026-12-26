import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import * as vscode from 'vscode';
import { readSelection } from './selection.ts';
import { defaults, isPng, isRecord, isStyle, type Capture, type FromHost } from './shared.ts';
import template from './webview/index.html';

export function activate(context: vscode.ExtensionContext) {
  let current: ReturnType<typeof openPanel> | undefined;
  function start(wholeFile: boolean) {
    const editor = vscode.window.activeTextEditor;
    const capture = readSelection(editor, wholeFile || editor?.selections.every(range => range.isEmpty));
    if ('error' in capture) {
      void vscode.window.showInformationMessage(capture.error);
      return;
    }
    if (current) current.reveal(capture);
    else current = openPanel(context, capture, () => { current = undefined; });
  }
  context.subscriptions.push(
    vscode.commands.registerCommand('inkshot.capture', () => start(false)),
    vscode.commands.registerCommand('inkshot.captureFile', () => start(true)),
    { dispose() { current?.dispose(); } },
  );
}

function openPanel(context: vscode.ExtensionContext, initial: Capture, closed: () => void) {
  const root = vscode.Uri.joinPath(context.extensionUri, 'dist', 'webview');
  const panel = vscode.window.createWebviewPanel(
    'inkshot.preview', 'Inkshot',
    { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
    { enableScripts: true, localResourceRoots: [root] },
  );
  panel.iconPath = vscode.Uri.joinPath(context.extensionUri, 'media', 'inkshot.png');
  const { webview } = panel;
  const previous = context.globalState.get('style');
  let style = isStyle(previous) ? previous : defaults;
  let latest = initial;
  let timer: NodeJS.Timeout | undefined;
  let saving = false;
  let disposed = false;

  function send(message: FromHost) {
    if (!disposed && panel.visible) void webview.postMessage(message);
  }

  function update(capture: Capture) {
    latest = capture;
    send({ type: 'capture', capture });
  }

  const selectionListener = vscode.window.onDidChangeTextEditorSelection(event => {
    if (event.textEditor !== vscode.window.activeTextEditor) return;
    clearTimeout(timer);
    if (!panel.visible || event.textEditor.selection.isEmpty) return;
    timer = setTimeout(() => {
      if (!disposed && panel.visible && event.textEditor === vscode.window.activeTextEditor)
        update(readSelection(event.textEditor));
    }, 16);
  });

  const messages = webview.onDidReceiveMessage(async (message: unknown) => {
    if (!isRecord(message)) return;
    if (message.type === 'ready') {
      send({ type: 'init', style, capture: latest });
    } else if (message.type === 'style' && isStyle(message.style)) {
      style = message.style;
      await context.globalState.update('style', style);
    } else if (message.type === 'save' && !saving) {
      if (!isPng(message.png)) {
        send({ type: 'saved', result: 'failure' });
        return;
      }
      saving = true;
      try {
        const uri = await vscode.window.showSaveDialog({
          defaultUri: vscode.Uri.joinPath(vscode.Uri.file(homedir()), 'inkshot.png'),
          filters: { PNG: ['png'] },
          title: '保存代码截图',
        });
        if (uri && !disposed) {
          if (!/\.png$/i.test(uri.path)) throw new Error('PNG required');
          await vscode.workspace.fs.writeFile(uri, new Uint8Array(message.png));
        }
        send({ type: 'saved', result: uri ? 'success' : 'cancel' });
      } catch {
        send({ type: 'saved', result: 'failure' });
      } finally {
        saving = false;
      }
    }
  });

  panel.onDidDispose(() => {
    disposed = true;
    clearTimeout(timer);
    selectionListener.dispose();
    messages.dispose();
    closed();
  });

  const nonce = randomBytes(18).toString('base64');
  const asset = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(root, name)).toString();
  webview.html = template.replaceAll('%NONCE%', nonce).replaceAll('%SOURCE%', webview.cspSource)
    .replace('%SCRIPT%', asset('main.js')).replace('%STYLE%', asset('main.css'));

  return {
    reveal(capture: Capture) {
      clearTimeout(timer);
      panel.reveal(panel.viewColumn, true);
      update(capture);
    },
    dispose() { panel.dispose(); },
  };
}
