import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
async function loadFont() {
  try {
    return await readFile(resolve('report-fonts', 'JetBrainsMonoHangul-Regular.ttf'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return readFile(
      resolve('theme/fonts/JetBrainsMonoHangul-Regular.ttf'),
    );
  }
}
let fontBytes: Promise<Buffer> | undefined;
export const reportFontBytes=()=>fontBytes??=loadFont();
