import type { TextEditor } from 'vscode';
import { maxCharacters, maxLines, type Capture } from './shared.ts';

export function readSelection(editor: TextEditor | undefined, wholeFile = false): Capture {
  if (!editor || editor.document.isClosed) return { error: '请先打开文件或选中代码。' };
  if (!wholeFile && editor.selections.length !== 1) return { error: '请只选择一段连续的代码。' };
  const { document, selection, options } = editor;
  if (!wholeFile && selection.isEmpty) return { error: '请先选中代码。' };
  const end = wholeFile ? document.lineAt(document.lineCount - 1).range.end : selection.end;
  const first = wholeFile ? 0 : selection.start.line;
  const length = document.offsetAt(end) - (wholeFile ? 0 : document.offsetAt(selection.start));
  if (end.line - first + Number(end.character > 0) > maxLines || length > maxCharacters)
    return { error: '内容太大，请选取 50,000 行、2,000,000 个字符以内的代码。' };
  const text = wholeFile ? document.getText() : document.getText(selection);
  if (!text.trim()) return { error: wholeFile ? '当前文件为空或只有空白。' : '选区只有空白，请选中包含代码的内容。' };
  const tabSize = options.tabSize;
  return {
    snippet: {
      text,
      file: document.uri.path.split('/').pop() || 'snippet',
      firstLine: first + 1,
      ...(wholeFile && { wholeFile: true }),
      language: document.languageId,
      tabSize: typeof tabSize === 'number' && Number.isInteger(tabSize) ? Math.min(32, Math.max(1, tabSize)) : 4,
    },
  };
}

// Avoid segmenting ordinary ASCII indentation. Wide CJK glyphs and emoji
// usually occupy two editor columns and combining marks share the base cell.
let segmenter: Intl.Segmenter | undefined;
function columns(text: string) {
  if (!/[^\x00-\x7f]/.test(text)) return text.length;
  segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  let width = 0;
  for (const { segment } of segmenter.segment(text)) {
    width += /[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\p{Emoji_Presentation}\u3000-\u303f\uff01-\uff60]/u.test(segment) ? 2 : 1;
  }
  return width;
}

// Keep blank lines inside a selection. A selection ending at column zero
// includes the preceding line break, but no content from the following line.
export function prepareLines(text: string, tabSize: number): string[] {
  const rows = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
  if (rows.length > maxLines) throw new Error('内容超过 50,000 行，请缩小选区。');
  let common = Infinity;
  let expanded = text.length;
  for (let i = 0; i < rows.length; i++) {
    let row = rows[i];
    if (row.includes('\t')) {
      let column = 0;
      const parts = row.split('\t');
      row = parts[0];
      for (let j = 1; j < parts.length; j++) {
        column += columns(parts[j - 1]);
        const spaces = tabSize - column % tabSize;
        expanded += spaces - 1;
        if (expanded > 4_000_000) throw new Error('展开制表符后的内容过大，请缩小选区。');
        row += ' '.repeat(spaces) + parts[j];
        column += spaces;
      }
    }
    const indent = row.search(/[^ ]/);
    if (indent !== -1) common = Math.min(common, indent);
    rows[i] = row;
  }
  return rows.map(line => line.slice(common));
}
