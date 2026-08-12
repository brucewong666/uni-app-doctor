import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';

import { scanProject } from '../src/index.js';

const execFileAsync = promisify(execFile);
const cliFile = path.resolve('src/cli.js');

async function writeFixture(files) {
  const fixtureParent = path.resolve('test/.tmp');
  await fs.mkdir(fixtureParent, { recursive: true });
  const root = await fs.mkdtemp(path.join(fixtureParent, 'fixture-'));
  for (const [relative, content] of Object.entries(files)) {
    const target = path.join(root, relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, typeof content === 'string' ? content : JSON.stringify(content, null, 2));
  }
  return root;
}

function healthyCli(overrides = {}) {
  return {
    'package.json': {
      name: 'fixture',
      private: true,
      scripts: { 'build:h5': 'uni build -p h5', 'build:app': 'uni build -p app' },
      dependencies: {
        vue: '^3.4.0',
        sass: '^1.77.0',
        '@dcloudio/uni-app': '3.0.0-4070620250821001',
        '@dcloudio/uni-h5': '3.0.0-4070620250821001'
      }
    },
    'src/manifest.json': { vueVersion: '3' },
    'src/pages.json': {
      pages: [{ path: 'pages/home/index', style: { enablePullDownRefresh: true } }],
      subPackages: [{ root: 'feature', pages: [{ path: 'detail/index' }] }],
      tabBar: { list: [{ pagePath: 'pages/home/index', text: 'Home' }] }
    },
    'src/pages/home/index.vue': '<script setup>function onPullDownRefresh() {}</script><style lang="scss"></style>',
    'src/feature/detail/index.vue': '<template><view /></template>',
    '.gitignore': 'node_modules/\ndist/\nunpackage/\n',
    ...overrides
  };
}

function codes(report) {
  return new Set(report.diagnostics.map((diagnostic) => diagnostic.code));
}

test('healthy CLI fixture covers routes, subpackages, tabBar and pull-down lifecycle', async (t) => {
  const root = await writeFixture(healthyCli());
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const report = await scanProject(root);
  assert.equal(report.layout, 'cli');
  assert.equal(report.summary.error, 0);
  assert.equal(report.summary.warning, 0);
  assert.deepEqual([...codes(report)], ['LAYOUT_CLI']);
  assert.equal(report.root, '.');
});

test('Vue 3 missing and mismatched manifest versions have distinct severities', async (t) => {
  const missing = await writeFixture(healthyCli({ 'src/manifest.json': {} }));
  const mismatch = await writeFixture(healthyCli({ 'src/manifest.json': { vueVersion: '2' } }));
  t.after(() => Promise.all([
    fs.rm(missing, { recursive: true, force: true }),
    fs.rm(mismatch, { recursive: true, force: true })
  ]));

  const missingReport = await scanProject(missing);
  const mismatchReport = await scanProject(mismatch);
  assert.ok(codes(missingReport).has('VUE3_MANIFEST_VERSION_MISSING'));
  assert.ok(missingReport.diagnostics.some((item) => item.code === 'VUE3_MANIFEST_VERSION_MISSING' && item.severity === 'warning'));
  assert.ok(codes(mismatchReport).has('VUE3_MANIFEST_VERSION_MISMATCH'));
  assert.ok(mismatchReport.diagnostics.some((item) => item.code === 'VUE3_MANIFEST_VERSION_MISMATCH' && item.severity === 'error'));
});

test('dependency suffix, build script and Sass checks report actionable warnings', async (t) => {
  const packageJson = healthyCli()['package.json'];
  packageJson.scripts = {};
  delete packageJson.dependencies.sass;
  packageJson.dependencies['@dcloudio/uni-h5'] = '3.0.0-4060120250520001';
  const root = await writeFixture(healthyCli({ 'package.json': packageJson }));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const reportCodes = codes(await scanProject(root));
  assert.ok(reportCodes.has('DCLOUD_RELEASE_SUFFIX_MISMATCH'));
  assert.ok(reportCodes.has('BUILD_H5_SCRIPT_MISSING'));
  assert.ok(reportCodes.has('BUILD_APP_SCRIPT_MISSING'));
  assert.ok(reportCodes.has('SASS_DEPENDENCY_MISSING'));
});

test('missing route, unknown tabBar route and absent pull-down handler are distinguished', async (t) => {
  const pages = {
    globalStyle: { enablePullDownRefresh: true },
    pages: [
      { path: 'pages/home/index' },
      { path: 'pages/missing/index' }
    ],
    tabBar: { list: [{ pagePath: 'pages/not-configured/index' }] }
  };
  const root = await writeFixture(healthyCli({
    'src/pages.json': pages,
    'src/pages/home/index.vue': '<template><view /></template>'
  }));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const report = await scanProject(root);
  assert.ok(codes(report).has('ROUTE_FILE_MISSING'));
  assert.ok(codes(report).has('TABBAR_ROUTE_UNKNOWN'));
  assert.ok(codes(report).has('PULL_DOWN_HANDLER_MISSING'));
});

test('HBuilderX root layout does not require package build scripts', async (t) => {
  const root = await writeFixture({
    'manifest.json': { name: 'fixture' },
    'pages.json': { pages: [{ path: 'pages/index/index' }] },
    'pages/index/index.vue': '<template><view /></template>',
    '.gitignore': 'unpackage/\n'
  });
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const report = await scanProject(root);
  assert.equal(report.layout, 'hbuilderx');
  assert.equal(report.summary.error, 0);
  assert.ok(!codes(report).has('BUILD_H5_SCRIPT_MISSING'));
  assert.ok(!codes(report).has('BUILD_APP_SCRIPT_MISSING'));
});

test('bundled HBuilderX fixture is a clean CLI smoke target', async () => {
  const report = await scanProject(path.resolve('test/fixtures/hbuilderx-basic'));
  assert.equal(report.layout, 'hbuilderx');
  assert.equal(report.summary.error, 0);
  assert.equal(report.summary.warning, 0);
});

test('src-only scans explain the project-root limitation', async (t) => {
  const root = await writeFixture(healthyCli());
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const report = await scanProject(path.join(root, 'src'));
  assert.equal(report.layout, 'src-only');
  assert.ok(codes(report).has('SRC_ONLY_SCAN'));
});

test('invalid JSON and incomplete gitignore never expose file contents', async (t) => {
  const secretMarker = 'SECRET_DO_NOT_PRINT';
  const root = await writeFixture({
    'manifest.json': '{ invalid "token": "SECRET_DO_NOT_PRINT"',
    'pages.json': { pages: [{ path: 'pages/index/index' }] },
    'pages/index/index.vue': '<template><view /></template>',
    'package.json': { scripts: {}, dependencies: {} },
    '.gitignore': '# intentionally incomplete\n'
  });
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const report = await scanProject(root);
  const serialized = JSON.stringify(report);
  assert.ok(codes(report).has('MANIFEST_JSON_INVALID'));
  assert.ok(codes(report).has('GITIGNORE_ARTIFACTS_MISSING'));
  assert.ok(!serialized.includes(secretMarker));
  assert.ok(!serialized.includes(root));
});

test('CLI supports JSON, strict, help, version and safe relative paths', async (t) => {
  const root = await writeFixture(healthyCli({ '.gitignore': 'node_modules/\n' }));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const jsonRun = await execFileAsync(process.execPath, [cliFile, root, '--json']);
  const parsed = JSON.parse(jsonRun.stdout);
  assert.equal(parsed.root, '.');
  assert.ok(!jsonRun.stdout.includes(root));

  await assert.rejects(
    execFileAsync(process.execPath, [cliFile, root, '--strict']),
    (error) => error.code === 1 && error.stdout.includes('GITIGNORE_ARTIFACTS_MISSING')
  );

  const help = await execFileAsync(process.execPath, [cliFile, '--help']);
  const version = await execFileAsync(process.execPath, [cliFile, '--version']);
  assert.match(help.stdout, /Usage:/);
  assert.equal(version.stdout.trim(), '0.1.0');
});
