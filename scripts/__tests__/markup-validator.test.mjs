import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  discoverMarkupFiles,
  extractStyleBlocks,
  validateCssFiles,
  validateHtmlFiles,
} from '../validate-markup.mjs';

const ROOT_DIR = path.resolve(import.meta.dirname, '..', '..');
const HTML_CONFIG = path.join(ROOT_DIR, '.htmlvalidate.json');
const CSS_CONFIG = path.join(ROOT_DIR, '.stylelintrc.json');

function makeTempProject(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sheepshead-markup-test-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

describe('extractStyleBlocks', () => {
  it('extracts multiple <style> blocks with accurate 1-indexed start lines', () => {
    const html = [
      '<!doctype html>',
      '<html lang="en">',
      '<head>',
      '<style>',
      'body { margin: 0; }',
      '</style>',
      '<style id="second">h1 { color: red; }</style>',
      '</head>',
      '<body></body>',
      '</html>',
    ].join('\n');

    const blocks = extractStyleBlocks(html);
    assert.equal(blocks.length, 2);
    assert.equal(blocks[0].startLine, 4);
    assert.match(blocks[0].css, /body \{ margin: 0; \}/);
    assert.equal(blocks[1].startLine, 7);
    assert.equal(blocks[1].css, 'h1 { color: red; }');
  });
});

describe('discoverMarkupFiles', () => {
  it('flags distMissing when requireDist is true and dist/index.html is absent', () => {
    const dir = makeTempProject({
      'public/index.html': '<!doctype html><html lang="en"><head><title>T</title></head><body></body></html>',
    });
    try {
      const res = discoverMarkupFiles(dir, { requireDist: true });
      assert.equal(res.distMissing, true);
      assert.deepEqual(res.htmlFiles, ['public/index.html']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('validateHtmlFiles', () => {
  it('passes for valid HTML5 document', async () => {
    const dir = makeTempProject({
      'public/index.html': [
        '<!doctype html>',
        '<html lang="en">',
        '  <head>',
        '    <meta charset="utf-8" />',
        '    <title>Valid Page</title>',
        '  </head>',
        '  <body><main><h1>Hello</h1></main></body>',
        '</html>',
      ].join('\n'),
    });
    try {
      const res = await validateHtmlFiles(['public/index.html'], {
        rootDir: dir,
        configFile: HTML_CONFIG,
      });
      assert.equal(res.passed, true);
      assert.equal(res.errorCount, 0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails for duplicate id, nested button, and missing html lang', async () => {
    const dir = makeTempProject({
      'public/bad.html': [
        '<!doctype html>',
        '<html>',
        '  <head><meta charset="utf-8" /><title>Bad</title></head>',
        '  <body>',
        '    <div id="dup"></div>',
        '    <div id="dup"></div>',
        '    <button type="button"><button type="button">Nested</button></button>',
        '  </body>',
        '</html>',
      ].join('\n'),
    });
    try {
      const res = await validateHtmlFiles(['public/bad.html'], {
        rootDir: dir,
        configFile: HTML_CONFIG,
      });
      assert.equal(res.passed, false);
      const rules = new Set(res.diagnostics.map((d) => d.ruleId));
      assert.ok(rules.has('no-dup-id'), `expected no-dup-id in ${[...rules]}`);
      assert.ok(rules.has('element-permitted-content'), `expected element-permitted-content in ${[...rules]}`);
      assert.ok(rules.has('element-required-attributes'), `expected element-required-attributes in ${[...rules]}`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('validateCssFiles', () => {
  it('passes for valid CSS and inline <style>', async () => {
    const dir = makeTempProject({
      'public/app.css': 'body { margin: 0; color: #161816; height: 100%; height: 100dvh; }\n',
      'public/index.html': [
        '<!doctype html>',
        '<html lang="en">',
        '  <head>',
        '    <title>Valid</title>',
        '    <style>',
        '      :root { --bg: #161816; }',
        '      body { background: var(--bg); }',
        '    </style>',
        '  </head>',
        '  <body></body>',
        '</html>',
      ].join('\n'),
    });
    try {
      const res = await validateCssFiles(
        { cssFiles: ['public/app.css'], htmlFiles: ['public/index.html'] },
        { rootDir: dir, configFile: CSS_CONFIG },
      );
      assert.equal(res.passed, true);
      assert.equal(res.errorCount, 0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails for unknown property, invalid hex, and duplicate selector with HTML line offsets', async () => {
    const dir = makeTempProject({
      'public/bad.css': 'body { colr: red; color: #zzzzzz; }\nbody { margin: 0; }\n',
      'public/index.html': [
        '<!doctype html>',
        '<html lang="en">',
        '  <head>',
        '    <title>Bad CSS</title>',
        '    <style>',
        '      body { color: #zzzzzz; }',
        '    </style>',
        '  </head>',
        '  <body></body>',
        '</html>',
      ].join('\n'),
    });
    try {
      const res = await validateCssFiles(
        { cssFiles: ['public/bad.css'], htmlFiles: ['public/index.html'] },
        { rootDir: dir, configFile: CSS_CONFIG },
      );
      assert.equal(res.passed, false);
      const cssRules = new Set(res.diagnostics.filter((d) => d.file === 'public/bad.css').map((d) => d.ruleId));
      assert.ok(cssRules.has('property-no-unknown'), `expected property-no-unknown in ${[...cssRules]}`);
      assert.ok(
        cssRules.has('color-no-invalid-hex') || cssRules.has('declaration-property-value-no-unknown'),
        `expected color-no-invalid-hex or declaration-property-value-no-unknown in ${[...cssRules]}`,
      );
      assert.ok(cssRules.has('no-duplicate-selectors'), `expected no-duplicate-selectors in ${[...cssRules]}`);

      const htmlDiag = res.diagnostics.find((d) => d.file === 'public/index.html');
      assert.ok(htmlDiag, 'expected diagnostic for inline <style> in public/index.html');
      assert.ok(
        htmlDiag.ruleId === 'color-no-invalid-hex' || htmlDiag.ruleId === 'declaration-property-value-no-unknown',
        `unexpected ruleId: ${htmlDiag.ruleId}`,
      );
      assert.equal(htmlDiag.line, 6);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
