// Development only. Render the real viewer and encode its frames using local tools.
import { execFileSync } from 'node:child_process';
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { browserSession } from './headless-garden.mjs';

const shots = fileURLToPath(new URL('../shots/', import.meta.url));
const dir = await mkdtemp(join(shots, '.replay-'));
try {
  await browserSession(async (page, url) => {
    // Only the public history read is enabled. Rendering never joins presence.
    await page.route(
      'https://loopfunder.com/api/desk?action=timeline&project=glass-garden',
      async (route) => {
        try {
          const response = await fetch(route.request().url(), {
            credentials: 'omit',
            signal: AbortSignal.timeout(8000),
          });
          if (!response.ok) throw Error('History unavailable');
          await route.fulfill({ json: await response.json() });
        } catch {
          await route.abort();
        }
      },
    );
    await page.goto(url + '?replay=1');
    await page.waitForFunction(() => Number(document.querySelector('#history-step')?.max) > 0);
    if (await page.locator('#conservatory-message').isVisible()) {
      throw Error('Build the published index before recording.');
    }
    const source = await page.locator('#history-source').textContent();
    console.log(source || 'Public timeline');
    const range = page.locator('#history-step');
    const steps = Number(await range.getAttribute('max'));
    const duration = Math.min(40, steps * .25);
    const frames = Math.min(steps, Math.ceil(duration * 12));
    const concat = [];
    for (let i = 0; i <= frames; i++) {
      await range.evaluate((input, step) => {
        input.value = String(step);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }, Math.round(i * steps / frames));
      await page.locator('.bed-thumb img').evaluateAll(async (images) => {
        await Promise.all(images.map((image) => {
          image.loading = 'eager';
          return image.decode().catch(() => {});
        }));
      });
      const name = 'frame-' + i + '.png';
      await page.screenshot({ path: join(dir, name) });
      concat.push(
        "file '" + name + "'",
        'duration ' + (i === frames ? 1.5 : i === 0 ? .65 : duration / frames),
      );
    }
    concat.push("file 'frame-" + frames + ".png'");
    await writeFile(join(dir, 'frames.txt'), concat.join('\n') + '\n');
    await page.screenshot({ path: join(dir, 'garden-history.jpg'), type: 'jpeg', quality: 88 });
    execFileSync('ffmpeg', [
      '-nostdin',
      '-loglevel',
      'error',
      '-f',
      'concat',
      '-safe',
      '1',
      '-i',
      'frames.txt',
      '-vf',
      'fps=24',
      '-pix_fmt',
      'yuv420p',
      '-c:v',
      'libvpx-vp9',
      '-b:v',
      '0',
      '-crf',
      '33',
      '-an',
      'garden-history.webm',
    ], { cwd: dir });
  }, { width: 1080, height: 1080 });
  for (const name of ['garden-history.webm', 'garden-history.jpg']) await rename(join(dir, name), join(shots, name));
  console.log('Wrote shots/garden-history.webm and shots/garden-history.jpg');
} finally {
  await rm(dir, { recursive: true, force: true });
}
