export type Role = 'text' | 'keyword' | 'string' | 'number' | 'call' | 'type' | 'operator' | 'comment' | 'property';
export interface Token { text: string; role: Role }

const keywords = new Set((
  'abstract alias and as async await begin break case catch class const continue def default defer delete derive do ' +
  'elif else elseif end enum except export extends extern false final finally fn for foreach from func function go if ' +
  'impl implements import in include inline instanceof interface internal is lambda let local loop match mod module ' +
  'mut namespace new nil none not null of or override package panic pass private protected pub public raise readonly ' +
  'require return self static struct super switch synchronized template then this throw throws trait true try type ' +
  'typedef typeof undefined union unsafe use using val var virtual void when where while with yield keyof satisfies'
).split(' '));
const sqlKeywords = new Set((
  'select distinct insert into values update set table create alter drop order by group join inner on having limit ' +
  'left right outer desc asc like unique primary key references index count exists between'
).split(' '));
const primitives = new Set((
  'any bigint bool boolean byte char double float float32 float64 int int32 int64 long never number object short ' +
  'string str uint uint32 uint64 unknown i32 i64 u32 u64 usize f32 f64 dynamic auto'
).split(' '));
const hashComments = new Set(['python', 'ruby', 'shellscript', 'yaml', 'toml', 'powershell', 'r', 'perl', 'julia', 'php']);
const dashComments = new Set(['sql', 'lua', 'haskell', 'plsql']);
const markup = new Set(['html', 'xml', 'svg', 'vue', 'svelte', 'markdown']);
const identifier = /[\p{L}_$][\p{L}\p{N}\p{M}_$]*/uy;
const number = /(?:0[xX][\da-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.\d+)?(?:[eE][-+]?\d+)?n?)/y;
const spaces = / +/y;
const symbols = /[+*=!%:?.&|<>~^-]/;

// A single forward pass. Only block comments and multiline quotes carry state across rows.
export function highlight(lines: string[], language: string): Token[][] {
  const plain = ['plaintext', 'log', 'csv'].includes(language);
  const hash = hashComments.has(language);
  const dash = dashComments.has(language);
  const tag = markup.has(language);
  const sql = language === 'sql' || language === 'plsql';
  const slash = (!hash && !dash && !tag) || language === 'php';
  const block = language === 'haskell' ? ['{-', '-}'] : language === 'lua' ? ['--[[', ']]'] :
    tag ? ['<!--', '-->'] : slash || sql ? ['/*', '*/'] : undefined;
  let closing = '';
  let mode: Role = 'text';

  return lines.map(line => {
    if (plain) return [{ text: line, role: 'text' as const }];
    const tokens: Token[] = [];
    let i = 0;
    function emit(end: number, role: Role) {
      const text = line.slice(i, end);
      const last = tokens.at(-1);
      if (last && last.role === role) last.text += text;
      else tokens.push({ text, role });
      i = end;
    }

    while (i < line.length) {
      const ch = line[i];
      let start = i;
      if (!closing) {
        if (ch === ' ') {
          spaces.lastIndex = i;
          spaces.test(line);
          emit(spaces.lastIndex, 'text');
          continue;
        }
        if (block && line.startsWith(block[0], i)) {
          mode = 'comment';
          closing = block[1];
          start += block[0].length;
        } else if ((hash && ch === '#') || (dash && line.startsWith('--', i)) ||
          (slash && line.startsWith('//', i))) {
          emit(line.length, 'comment');
          continue;
        } else if (ch === '"' || ch === "'" || ch === '`') {
          mode = 'string';
          closing = language === 'python' && line.startsWith(ch.repeat(3), i) ? ch.repeat(3) : ch;
          start += closing.length;
        }
      }
      if (closing) {
        let end = start;
        while (end < line.length && !line.startsWith(closing, end)) {
          end += mode === 'string' && line[end] === '\\' ? 2 : 1;
        }
        if (end < line.length) {
          end += closing.length;
          closing = '';
        } else if (closing === '"' || closing === "'") closing = '';
        emit(end, mode === 'string' && line[end] === ':' ? 'property' : mode);
        continue;
      }
      identifier.lastIndex = i;
      const word = identifier.exec(line)?.[0];
      if (word) {
        const end = i + word.length;
        const next = line[end];
        const lower = sql || language === 'python' ? word.toLowerCase() : word;
        const keyword = keywords.has(lower) || (sql && sqlKeywords.has(lower)) ||
          (language === 'haskell' && word === 'data');
        const role = keyword && line[i - 1] !== '.' ? 'keyword' :
          next === '(' ? 'call' :
          tag && (line[i - 1] === '<' || line[i - 1] === '/') ? 'keyword' :
          next === ':' || (tag && next === '=') ? 'property' :
          primitives.has(word) || /^[A-Z]/.test(word) ? 'type' : 'text';
        emit(end, role);
        continue;
      }
      number.lastIndex = i;
      if (number.test(line)) emit(number.lastIndex, 'number');
      else emit(i + 1, symbols.test(ch) ? 'operator' : 'text');
    }
    return tokens;
  });
}
