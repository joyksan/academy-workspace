import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import ts from 'typescript';

const app = fileURLToPath(new URL('../', import.meta.url));
const dateTypes = new Set(['date', 'month', 'time', 'datetime-local']);
const counts = new Map();
const directSelect = [];

async function scan(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      await scan(path);
    } else if (entry.isFile() && path.endsWith('.tsx')) {
      const file = ts.createSourceFile(path, await readFile(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const logical = relative(app, path).replaceAll('\\', '/');
      function inspect(node) {
        if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
          const position = logical + ':' + (file.getLineAndCharacterOfPosition(node.getStart()).line + 1);
          if (node.tagName.getText(file) === 'select' && logical !== 'src/StaffSelect.tsx') {
            directSelect.push(position);
          }
          for (const item of node.attributes.properties) {
            if (!ts.isJsxAttribute(item) || item.name.getText(file) !== 'type' || !item.initializer) continue;
            if (ts.isStringLiteral(item.initializer) && dateTypes.has(item.initializer.text)) {
              counts.set(item.initializer.text, (counts.get(item.initializer.text) ?? 0) + 1);
            } else if (ts.isJsxExpression(item.initializer) && item.initializer.expression &&
                       /(?:'|")(?:date|month|time|datetime-local)(?:'|")/.test(item.initializer.expression.getText(file))) {
              counts.set('dynamic', (counts.get('dynamic') ?? 0) + 1);
            }
          }
        }
        ts.forEachChild(node, inspect);
      }
      inspect(file);
    }
  }
}
for (const folder of ['src', 'app']) await scan(join(app, folder));
if (directSelect.length) {
  throw new Error('공용 StaffSelect가 아닌 HTML 선택기: ' + directSelect.sort().join(', '));
}
console.log('PASS 공용 StaffSelect 밖 직접 HTML 선택기 0 · 날짜·시간 선언 ' +
  [...counts].sort().map(([key, count]) => key + '=' + count).join(', '));
