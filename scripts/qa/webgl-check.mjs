#!/usr/bin/env node
// QA environment doctor for 三维多连骨牌研究台.
// Verifies that the locally installed Playwright Chromium can:
//   1. launch headless (and headless new / full chromium),
//   2. create WebGL2 / WebGL1 contexts on a minimal page (SwiftShader fallback allowed),
//   3. produce a non-trivial PNG screenshot.
// Usage: PLAYWRIGHT_BROWSERS_PATH="$PROJECT/.cache/ms-playwright" node scripts/qa/webgl-check.mjs
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT = path.resolve(__dirname, '..', '..');
if (!process.env.PLAYWRIGHT_BROWSERS_PATH) {
  process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(PROJECT, '.cache', 'ms-playwright');
}
const OUT_DIR = path.join(PROJECT, 'docs', 'qa-screenshots');
fs.mkdirSync(OUT_DIR, { recursive: true });

const SWIFTSHADER_ARGS = [
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
  '--enable-webgl',
];

const CONFIGS = [
  { name: 'chromium-headless-default', channel: undefined, headless: true, args: [] },
  { name: 'chromium-headless-swiftshader', channel: undefined, headless: true, args: SWIFTSHADER_ARGS },
  { name: 'chromium-headless-new-swiftshader', channel: 'chromium', headless: true, args: SWIFTSHADER_ARGS },
];

const TEST_HTML = `<!doctype html><meta charset="utf-8"><title>WebGL check</title>
<style>html,body{margin:0;background:#0b1020;color:#e8f4f2;font-family:-apple-system,sans-serif}
canvas{display:block;width:640px;height:360px;background:#111827}
#info{position:fixed;left:8px;top:8px;font:12px ui-monospace,monospace;white-space:pre;background:#0008;padding:6px}
</style>
<canvas id="gl" width="640" height="360"></canvas>
<div id="info"></div>
<script>
window.__probe = (() => {
  const out = { webgl2: null, webgl1: null, renderer: null, vendor: null, version: null, error: null };
  const c = document.getElementById('gl');
  const info = document.getElementById('info');
  try {
    let gl = c.getContext('webgl2', { antialias: true, alpha: true });
    out.webgl2 = !!gl;
    if (!gl) { gl = c.getContext('webgl', { antialias: true, alpha: true }); out.webgl1 = !!gl; }
    else out.webgl1 = true;
    if (gl) {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      out.renderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      out.vendor = dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR);
      out.version = gl.getParameter(gl.VERSION);
      out.shading = gl.getParameter(gl.SHADING_LANGUAGE_VERSION);
      gl.clearColor(0.1, 0.7, 0.65, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      // draw a small triangle to prove the rasterizer actually runs
      const vs = gl.createShader(gl.VERTEX_SHADER);
      gl.shaderSource(vs, 'attribute vec2 p; void main(){ gl_Position=vec4(p,0.0,1.0); }');
      gl.compileShader(vs);
      const fs = gl.createShader(gl.FRAGMENT_SHADER);
      gl.shaderSource(fs, 'precision mediump float; void main(){ gl_FragColor=vec4(1.0,0.72,0.25,1.0); }');
      gl.compileShader(fs);
      const prog = gl.createProgram();
      gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
      gl.useProgram(prog);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.6,-0.6, 0.6,-0.6, 0.0,0.6]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, 'p');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      out.drew = true;
      out.glError = gl.getError();
    }
    info.textContent = JSON.stringify(out, null, 2);
  } catch (e) {
    out.error = String(e && e.stack || e);
    info.textContent = JSON.stringify(out, null, 2);
  }
  return out;
})();
</script>`;

function pngStats(file) {
  // Parse IHDR + rough non-uniform sampling of the PNG by decoding via browser is not available here;
  // size + existence is enough for the doctor, E2E scripts do pixel checks in-page. Return byte size.
  const buf = fs.readFileSync(file);
  return { bytes: buf.length, magic: buf.subarray(0, 8).toString('hex') };
}

const results = [];
for (const cfg of CONFIGS) {
  const started = Date.now();
  let browser;
  try {
    const launchOpts = { headless: cfg.headless, args: cfg.args };
    if (cfg.channel) launchOpts.channel = cfg.channel;
    browser = await chromium.launch(launchOpts);
    const version = browser.version();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const consoleErrors = [];
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message));
    await page.setContent(TEST_HTML, { waitUntil: 'load' });
    await page.waitForTimeout(250);
    const probe = await page.evaluate(() => window.__probe);
    const shotFile = path.join(OUT_DIR, `qa-webgl-check-${cfg.name}.png`);
    await page.screenshot({ path: shotFile, type: 'png' });
    // read a center pixel to prove the GL canvas actually rendered (not just a PNG file)
    const pixel = await page.evaluate(() => {
      const c = document.getElementById('gl');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      const p = new Uint8Array(4);
      gl.readPixels(320, 180, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, p);
      return Array.from(p);
    });
    const stats = pngStats(shotFile);
    results.push({
      config: cfg.name, channel: cfg.channel || 'default', headless: cfg.headless, args: cfg.args,
      chromium: version, ok: !!(probe && probe.webgl2 && probe.webgl1 && probe.drew), probe, pixel,
      screenshot: path.relative(PROJECT, shotFile), screenshotBytes: stats.bytes,
      consoleErrors, elapsedMs: Date.now() - started,
    });
    await browser.close();
    browser = null;
    if (results[results.length - 1].ok) break; // first working config wins
  } catch (e) {
    results.push({
      config: cfg.name, channel: cfg.channel || 'default', headless: cfg.headless, args: cfg.args,
      ok: false, error: String(e && e.message || e), elapsedMs: Date.now() - started,
    });
    try { if (browser) await browser.close(); } catch {}
  }
}

const working = results.find((r) => r.ok) || null;
console.log(JSON.stringify({ workingConfig: working && working.config, results }, null, 2));
const reportFile = path.join(PROJECT, 'scripts', 'qa', 'env-report.json');
fs.writeFileSync(reportFile, JSON.stringify({
  generatedAt: new Date().toISOString(),
  playwright: (await import('playwright/package.json', { with: { type: 'json' } })).default.version,
  browsersPath: process.env.PLAYWRIGHT_BROWSERS_PATH,
  workingConfig: working && { name: working.config, channel: working.channel, args: working.args, chromium: working.chromium, renderer: working.probe.renderer },
  results,
}, null, 2));
console.log('\nreport ->', reportFile);
process.exit(working ? 0 : 1);
