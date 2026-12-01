import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function browserSession(run, { width = 1440, height = 900, reducedMotion = 'reduce' } = {}) {
  const modulePath = process.argv.find((arg) => arg.startsWith('--playwright='))?.slice(13);
  const { chromium } = await import(modulePath ? pathToFileURL(resolve(modulePath)).href : 'playwright');
  const executablePath = process.argv.find((arg) => arg.startsWith('--chrome='))?.slice(9);
  const site = process.argv.find((arg) => arg.startsWith('--site='))?.slice(7);
  const root = site ? pathToFileURL(resolve(site) + '/') : new URL('../', import.meta.url);
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname.replace(/^\/glass-garden\//, '');
    if (
      !req.url.startsWith('/glass-garden/') || req.method !== 'GET' ||
      !/^(?:index\.html|src\/(?:cherry\/[\w-]+\.webp|[\w.-]+)|plants\/index\.json|thumbs\/[\w-]+\.svg|)$/.test(path)
    ) {
      res.writeHead(404).end();
      return;
    }
    try {
      const file = path || 'index.html';
      const body = await readFile(new URL(file, root));
      const types = {
        html: 'text/html',
        js: 'text/javascript',
        css: 'text/css',
        json: 'application/json',
        svg: 'image/svg+xml',
        jpg: 'image/jpeg',
        webp: 'image/webp',
      };
      res.writeHead(200, { 'content-type': types[file.split('.').pop()] || 'application/octet-stream' }).end(
        body,
      );
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      executablePath,
      args: process.argv.includes('--single-process')
        ? ['--single-process', '--no-zygote', '--disable-gpu']
        : [],
    });
    const page = await browser.newPage({
      viewport: { width, height },
      reducedMotion,
      serviceWorkers: 'block',
    });
    page.setDefaultTimeout(60000);
    await page.route(/^https:\/\//, (route) => route.abort());
    const url = 'http://127.0.0.1:' + server.address().port + '/glass-garden/';
    await run(page, url);
  } finally {
    await browser?.close();
    await new Promise((ok) => server.close(ok));
  }
}
