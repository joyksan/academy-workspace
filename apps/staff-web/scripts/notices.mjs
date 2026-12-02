import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const target = 'out/notices';
mkdirSync(target, { recursive: true });
for (const name of ['IBM-Plex-OFL', 'Nanum-Myeongjo-OFL', 'JetBrainsMonoHangul-OFL', 'D2Coding-OFL', 'JetBrains-Mono-OFL'])
  copyFileSync('theme/fonts/' + name + '.txt', target + '/' + name + '.txt');
const packages = [
  'react',
  'react-dom',
  'scheduler',
  'next',
  '@tanstack/react-table',
  '@tanstack/table-core',
  '@tanstack/react-query',
  '@tanstack/query-core',
  'lucide-react',
];
const parts = [];
const collected = new Set();
function include(dir, includeDependencies = false) {
  const metadataFile = path.resolve(dir, 'package.json');
  if (collected.has(metadataFile)) return;
  collected.add(metadataFile);
  const metadata = JSON.parse(readFileSync(metadataFile, 'utf8'));
  const license = readdirSync(dir).find((f) => /^licen[cs]e(\.md|\.txt)?$/i.test(f));
  let notice;
  if (license) notice = readFileSync(path.join(dir, license), 'utf8');
  else if (
    metadata.name === 'client-only' &&
    metadata.version === '0.0.1' &&
    metadata.license === 'MIT' &&
    metadata.exports?.['.']?.default === './index.js' &&
    readFileSync(path.join(dir, 'index.js')).length === 0 &&
    readFileSync('node_modules/next/dist/compiled/client-only/index.js').length === 0
  ) {
    // Next resolves this marker internally. Both default browser entries are empty.
    notice = 'MIT (package metadata). Client Component build marker, 0 bytes of browser implementation.';
  } else if (
    metadata.name === 'react-remove-scroll-bar' &&
    metadata.version === '2.3.8' &&
    metadata.license === 'MIT'
  ) {
    // This published tarball declares MIT in its README and has no separate LICENSE file.
    const mit = readFileSync('node_modules/react-remove-scroll/LICENSE', 'utf8');
    const start = mit.indexOf('Permission is hereby granted');
    if (start < 0 || !/# License\s+MIT\s*$/.test(readFileSync(path.join(dir, 'README.md'), 'utf8')))
      throw Error('MIT 고지 확인 필요 ' + metadata.name);
    notice = 'Author: ' + metadata.author + '\nMIT License\n\n' + mit.slice(start);
  } else throw Error('라이선스 고지 누락 ' + metadata.name);
  parts.push(metadata.name + ' ' + metadata.version + '\n' + notice);
  if (!includeDependencies) return;
  const resolve = createRequire(metadataFile).resolve;
  for (const name of Object.keys(metadata.dependencies ?? {})) {
    const nested = resolve
      .paths(name)
      .map((root) => path.join(root, name))
      .find((candidate) => existsSync(path.join(candidate, 'package.json')));
    if (!nested) throw Error('배포 의존성 누락 ' + name);
    include(nested, true);
  }
}
for (const name of packages) include(path.join('node_modules', name));
include('node_modules/@radix-ui/react-select', true);
include('node_modules/@floating-ui/dom', true);
include('node_modules/react-aria-components', true);
for (const compiled of ['react', 'react-dom', 'react-server-dom-webpack', 'scheduler']) {
  const license = path.join('node_modules/next/dist/compiled', compiled, 'LICENSE');
  parts.push('Next.js bundled ' + compiled + '\n' + readFileSync(license, 'utf8'));
}
writeFileSync(target + '/web.txt', parts.join('\n\n'));
const exportNotices = ['write-excel-file', 'fflate'].map(
  (name) => name + '\n' + readFileSync('node_modules/' + name + '/LICENSE', 'utf8'),
);
writeFileSync(target + '/consultation-export.txt', exportNotices.join('\n\n'));

// The pinned adapter ships the upstream MIT declaration in its README, without a LICENSE file.
const adapter = JSON.parse(readFileSync('node_modules/@pdf-lib/fontkit/package.json', 'utf8'));
const adapterReadme = readFileSync('node_modules/@pdf-lib/fontkit/README.md', 'utf8');
if (adapter.version !== '1.1.1' || adapter.license !== 'MIT' || !adapterReadme.includes('## License\n[MIT]'))
  throw Error('PDF 글꼴 어댑터의 배포 고지를 확인하세요.');
const mit = readFileSync('node_modules/pdf-lib/LICENSE.md', 'utf8');
const permission = mit.indexOf('Permission is hereby granted');
if (permission < 0) throw Error('PDF 라이선스 고지를 확인하세요.');
writeFileSync(target + '/learning-pdf.txt', [
  mit, adapter.name + ' ' + adapter.version, adapter.author, ...adapter.contributors,
  mit.slice(permission), readFileSync('node_modules/pako/LICENSE', 'utf8'),
].join('\n\n'));

// Bundle the supplier notices for the native image decoder actually installed on this platform.
const imageNotices = [readFileSync('node_modules/sharp/LICENSE', 'utf8')];
for (const name of readdirSync('node_modules/@img').sort()) {
  if (!name.startsWith('sharp-')) continue;
  const dir = path.join('node_modules', '@img', name);
  const metadata = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
  imageNotices.push(metadata.name + ' ' + metadata.version);
  if (name.startsWith('sharp-libvips-')) {
    imageNotices.push(readFileSync(path.join(dir, 'README.md'), 'utf8'));
    imageNotices.push(readFileSync(path.join(dir, 'versions.json'), 'utf8'));
  } else {
    const license = path.join(dir, 'LICENSE');
    if (existsSync(license)) imageNotices.push(readFileSync(license, 'utf8'));
  }
}
writeFileSync(target + '/evidence-images.txt', imageNotices.join('\n\n'));
