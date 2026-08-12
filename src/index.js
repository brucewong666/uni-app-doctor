import { promises as fs } from 'node:fs';
import path from 'node:path';

const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 };
const IGNORED_DIRECTORIES = new Set([
  '.git',
  '.hbuilderx',
  'dist',
  'node_modules',
  'unpackage'
]);
const COMPONENT_EXTENSIONS = ['.vue', '.nvue', '.uvue'];

function toPosix(value) {
  return value.split(path.sep).join('/');
}

function relativePath(root, file) {
  const relative = path.relative(root, file);
  return relative ? toPosix(relative) : '.';
}

function makeDiagnostic(severity, code, message, file) {
  const diagnostic = { severity, code, message };
  if (file) diagnostic.path = file;
  return diagnostic;
}

async function isFile(file) {
  try {
    return (await fs.stat(file)).isFile();
  } catch {
    return false;
  }
}

async function isDirectory(directory) {
  try {
    return (await fs.stat(directory)).isDirectory();
  } catch {
    return false;
  }
}

function stripJsonComments(input) {
  let output = '';
  let inString = false;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;

  for (let index = 0; index < input.length; index += 1) {
    const current = input[index];
    const next = input[index + 1];

    if (lineComment) {
      if (current === '\n' || current === '\r') {
        lineComment = false;
        output += current;
      } else {
        output += ' ';
      }
      continue;
    }

    if (blockComment) {
      if (current === '*' && next === '/') {
        output += '  ';
        blockComment = false;
        index += 1;
      } else {
        output += current === '\n' || current === '\r' ? current : ' ';
      }
      continue;
    }

    if (inString) {
      output += current;
      if (escaped) {
        escaped = false;
      } else if (current === '\\') {
        escaped = true;
      } else if (current === '"') {
        inString = false;
      }
      continue;
    }

    if (current === '"') {
      inString = true;
      output += current;
    } else if (current === '/' && next === '/') {
      lineComment = true;
      output += '  ';
      index += 1;
    } else if (current === '/' && next === '*') {
      blockComment = true;
      output += '  ';
      index += 1;
    } else {
      output += current;
    }
  }

  return output;
}

async function readJson(file, { comments = false } = {}) {
  const text = await fs.readFile(file, 'utf8');
  return JSON.parse(comments ? stripJsonComments(text) : text);
}

function dependencyMap(packageJson) {
  return {
    ...(packageJson?.dependencies ?? {}),
    ...(packageJson?.devDependencies ?? {}),
    ...(packageJson?.optionalDependencies ?? {})
  };
}

function semverMajor(specifier) {
  if (typeof specifier !== 'string') return null;
  const match = specifier.match(/(?:^|[^0-9])(\d+)\.(?:\d+)\.(?:\d+)/);
  return match ? Number(match[1]) : null;
}

function dcloudReleaseSuffix(specifier) {
  if (typeof specifier !== 'string') return null;
  const match = specifier.trim().match(/^[~^<>=\s]*(?:\d+)\.(?:\d+)\.(?:\d+)-([0-9A-Za-z][0-9A-Za-z.-]*)$/);
  return match?.[1] ?? null;
}

async function findComponent(layoutRoot, routePath) {
  const normalized = routePath.replaceAll('\\', '/');
  if (
    normalized.startsWith('/') ||
    normalized.split('/').includes('..') ||
    /^[A-Za-z]:/.test(normalized)
  ) {
    return { unsafe: true, file: null };
  }

  const base = path.resolve(layoutRoot, ...normalized.split('/'));
  const relative = path.relative(layoutRoot, base);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    return { unsafe: true, file: null };
  }

  const candidates = [];
  if (COMPONENT_EXTENSIONS.some((extension) => base.endsWith(extension))) {
    candidates.push(base);
  } else {
    for (const extension of COMPONENT_EXTENSIONS) candidates.push(`${base}${extension}`);
    for (const extension of COMPONENT_EXTENSIONS) candidates.push(path.join(base, `index${extension}`));
  }

  for (const candidate of candidates) {
    if (await isFile(candidate)) return { unsafe: false, file: candidate };
  }
  return { unsafe: false, file: null };
}

function collectRoutes(pagesJson) {
  const routes = [];
  const topPages = Array.isArray(pagesJson?.pages) ? pagesJson.pages : [];
  for (const page of topPages) {
    routes.push({
      path: typeof page?.path === 'string' ? page.path : null,
      style: page?.style && typeof page.style === 'object' ? page.style : {}
    });
  }

  const subPackages = Array.isArray(pagesJson?.subPackages)
    ? pagesJson.subPackages
    : Array.isArray(pagesJson?.subpackages)
      ? pagesJson.subpackages
      : [];
  for (const subPackage of subPackages) {
    const root = typeof subPackage?.root === 'string' ? subPackage.root.replace(/\/$/, '') : null;
    const pages = Array.isArray(subPackage?.pages) ? subPackage.pages : [];
    for (const page of pages) {
      const childPath = typeof page?.path === 'string' ? page.path.replace(/^\//, '') : null;
      routes.push({
        path: root && childPath ? `${root}/${childPath}` : null,
        style: page?.style && typeof page.style === 'object' ? page.style : {}
      });
    }
  }
  return routes;
}

async function scanScssUsage(layoutRoot) {
  const stack = [layoutRoot];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries;
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (!IGNORED_DIRECTORIES.has(entry.name)) stack.push(fullPath);
      } else if (entry.isFile()) {
        if (entry.name.endsWith('.scss')) return true;
        if (entry.name.endsWith('.vue') || entry.name.endsWith('.nvue') || entry.name.endsWith('.uvue')) {
          let stat;
          try {
            stat = await fs.stat(fullPath);
          } catch {
            continue;
          }
          if (stat.size > 1024 * 1024) continue;
          const text = await fs.readFile(fullPath, 'utf8');
          if (/<style\b[^>]*\blang\s*=\s*["']scss["']/i.test(text)) return true;
        }
      }
    }
  }
  return false;
}

function gitignoreCovers(lines, target) {
  const normalized = lines
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#') && !line.startsWith('!'))
    .map((line) => line.replace(/^\//, '').replace(/\/$/, ''));
  return normalized.some((line) => line === target || line === `**/${target}` || line === `${target}/**`);
}

function addParseError(diagnostics, code, label, root, file) {
  diagnostics.push(makeDiagnostic(
    'error',
    code,
    `${label} could not be parsed as JSON.`,
    relativePath(root, file)
  ));
}

/**
 * Scan a uni-app project without modifying it.
 * The returned report contains only relative paths and fixed diagnostic text.
 */
export async function scanProject(target = process.cwd()) {
  const root = path.resolve(target);
  const diagnostics = [];

  if (!(await isDirectory(root))) {
    diagnostics.push(makeDiagnostic('error', 'PROJECT_NOT_FOUND', 'The scan target is not a directory.', '.'));
    return finalizeReport('unknown', diagnostics);
  }

  const rootManifest = path.join(root, 'manifest.json');
  const rootPages = path.join(root, 'pages.json');
  const srcDirectory = path.join(root, 'src');
  const srcManifest = path.join(srcDirectory, 'manifest.json');
  const srcPages = path.join(srcDirectory, 'pages.json');
  const packageFile = path.join(root, 'package.json');

  const rootLayoutPresent = (await isFile(rootManifest)) || (await isFile(rootPages));
  const srcLayoutPresent = (await isFile(srcManifest)) || (await isFile(srcPages));
  const scanningSrcDirectory = path.basename(root).toLowerCase() === 'src' &&
    await isFile(path.join(path.dirname(root), 'package.json'));

  let layout = 'unknown';
  let layoutRoot = root;
  if (scanningSrcDirectory) {
    layout = 'src-only';
    diagnostics.push(makeDiagnostic(
      'warning',
      'SRC_ONLY_SCAN',
      'This looks like a CLI src directory. Scan its parent project root for package and script checks.',
      '.'
    ));
  } else if (srcLayoutPresent) {
    layout = 'cli';
    layoutRoot = srcDirectory;
    diagnostics.push(makeDiagnostic('info', 'LAYOUT_CLI', 'Detected a uni-app CLI layout.', 'src'));
    if (rootLayoutPresent) {
      diagnostics.push(makeDiagnostic(
        'warning',
        'MULTIPLE_LAYOUTS',
        'Both root-level and src-level uni-app configuration files were found; src is being checked.',
        '.'
      ));
    }
  } else if (rootLayoutPresent) {
    layout = await isFile(packageFile) ? 'root' : 'hbuilderx';
    diagnostics.push(makeDiagnostic(
      'info',
      layout === 'hbuilderx' ? 'LAYOUT_HBUILDERX' : 'LAYOUT_ROOT',
      layout === 'hbuilderx' ? 'Detected an HBuilderX-style root layout.' : 'Detected a root-level uni-app layout.',
      '.'
    ));
  } else {
    diagnostics.push(makeDiagnostic(
      'error',
      'PROJECT_LAYOUT_MISSING',
      'No root-level or src-level manifest.json/pages.json layout was found.',
      '.'
    ));
  }

  const manifestFile = path.join(layoutRoot, 'manifest.json');
  const pagesFile = path.join(layoutRoot, 'pages.json');
  let packageJson = null;
  let manifestJson = null;
  let pagesJson = null;

  if (await isFile(packageFile)) {
    try {
      packageJson = await readJson(packageFile);
    } catch {
      addParseError(diagnostics, 'PACKAGE_JSON_INVALID', 'package.json', root, packageFile);
    }
  } else if (layout === 'cli') {
    diagnostics.push(makeDiagnostic('error', 'PACKAGE_JSON_MISSING', 'CLI layout requires a root package.json.', 'package.json'));
  }

  if (await isFile(manifestFile)) {
    try {
      manifestJson = await readJson(manifestFile, { comments: true });
    } catch {
      addParseError(diagnostics, 'MANIFEST_JSON_INVALID', 'manifest.json', root, manifestFile);
    }
  } else if (layout !== 'unknown') {
    diagnostics.push(makeDiagnostic('error', 'MANIFEST_JSON_MISSING', 'manifest.json is missing.', relativePath(root, manifestFile)));
  }

  if (await isFile(pagesFile)) {
    try {
      pagesJson = await readJson(pagesFile, { comments: true });
    } catch {
      addParseError(diagnostics, 'PAGES_JSON_INVALID', 'pages.json', root, pagesFile);
    }
  } else if (layout !== 'unknown') {
    diagnostics.push(makeDiagnostic('error', 'PAGES_JSON_MISSING', 'pages.json is missing.', relativePath(root, pagesFile)));
  }

  const dependencies = dependencyMap(packageJson);
  const vueMajor = semverMajor(dependencies.vue);
  if (vueMajor === 3 && manifestJson) {
    if (manifestJson.vueVersion === undefined || manifestJson.vueVersion === null || manifestJson.vueVersion === '') {
      diagnostics.push(makeDiagnostic(
        'warning',
        'VUE3_MANIFEST_VERSION_MISSING',
        'Vue 3 is declared in package.json but manifest.json has no vueVersion.',
        relativePath(root, manifestFile)
      ));
    } else if (String(manifestJson.vueVersion) !== '3') {
      diagnostics.push(makeDiagnostic(
        'error',
        'VUE3_MANIFEST_VERSION_MISMATCH',
        'Vue 3 is declared in package.json but manifest.json vueVersion is not 3.',
        relativePath(root, manifestFile)
      ));
    }
  }

  const dcloudSuffixes = new Map();
  for (const [name, specifier] of Object.entries(dependencies)) {
    if (!name.startsWith('@dcloudio/')) continue;
    const suffix = dcloudReleaseSuffix(specifier);
    if (suffix) dcloudSuffixes.set(name, suffix);
  }
  if (new Set(dcloudSuffixes.values()).size > 1) {
    diagnostics.push(makeDiagnostic(
      'warning',
      'DCLOUD_RELEASE_SUFFIX_MISMATCH',
      '@dcloudio packages use different explicit release suffixes; align them unless this is intentional.',
      'package.json'
    ));
  }

  if (packageJson && layout === 'cli') {
    const scripts = packageJson.scripts && typeof packageJson.scripts === 'object' ? packageJson.scripts : {};
    if (typeof scripts['build:h5'] !== 'string') {
      diagnostics.push(makeDiagnostic('warning', 'BUILD_H5_SCRIPT_MISSING', 'CLI project has no build:h5 script.', 'package.json'));
    }
    if (typeof scripts['build:app'] !== 'string' && typeof scripts['build:app-plus'] !== 'string') {
      diagnostics.push(makeDiagnostic(
        'warning',
        'BUILD_APP_SCRIPT_MISSING',
        'CLI project has no build:app or build:app-plus script.',
        'package.json'
      ));
    }
  }

  if (layout !== 'unknown' && await scanScssUsage(layoutRoot)) {
    if (!dependencies.sass && !dependencies['node-sass']) {
      diagnostics.push(makeDiagnostic(
        'warning',
        'SASS_DEPENDENCY_MISSING',
        'SCSS usage was detected but no sass or node-sass dependency is declared.',
        packageJson ? 'package.json' : relativePath(root, layoutRoot)
      ));
    }
  }

  if (pagesJson) {
    if (!Array.isArray(pagesJson.pages) || pagesJson.pages.length === 0) {
      diagnostics.push(makeDiagnostic('error', 'PAGES_EMPTY', 'pages.json must declare at least one top-level page.', relativePath(root, pagesFile)));
    }

    const routes = collectRoutes(pagesJson);
    const configuredRoutes = new Set(routes.map((route) => route.path).filter(Boolean));
    const globalPullDown = pagesJson.globalStyle?.enablePullDownRefresh === true;

    for (const route of routes) {
      if (!route.path) {
        diagnostics.push(makeDiagnostic('error', 'ROUTE_PATH_INVALID', 'A page or subpackage entry has no usable path.', relativePath(root, pagesFile)));
        continue;
      }

      const component = await findComponent(layoutRoot, route.path);
      if (component.unsafe) {
        diagnostics.push(makeDiagnostic('error', 'ROUTE_PATH_UNSAFE', 'A route path escapes the project layout.', relativePath(root, pagesFile)));
        continue;
      }
      if (!component.file) {
        diagnostics.push(makeDiagnostic(
          'error',
          'ROUTE_FILE_MISSING',
          'A configured page route has no matching Vue component.',
          relativePath(root, pagesFile)
        ));
        continue;
      }

      const pullDownEnabled = route.style.enablePullDownRefresh === true ||
        (globalPullDown && route.style.enablePullDownRefresh !== false);
      if (pullDownEnabled) {
        const componentText = await fs.readFile(component.file, 'utf8');
        if (!/\bonPullDownRefresh\b/.test(componentText)) {
          diagnostics.push(makeDiagnostic(
            'warning',
            'PULL_DOWN_HANDLER_MISSING',
            'Pull-down refresh is enabled, but the page has no visible onPullDownRefresh lifecycle handler.',
            relativePath(root, component.file)
          ));
        }
      }
    }

    const tabBarItems = Array.isArray(pagesJson.tabBar?.list) ? pagesJson.tabBar.list : [];
    for (const item of tabBarItems) {
      if (typeof item?.pagePath !== 'string' || !configuredRoutes.has(item.pagePath)) {
        diagnostics.push(makeDiagnostic(
          'error',
          'TABBAR_ROUTE_UNKNOWN',
          'A tabBar item does not reference a configured page route.',
          relativePath(root, pagesFile)
        ));
      }
    }
  }

  const gitignoreFile = path.join(root, '.gitignore');
  if (!(await isFile(gitignoreFile))) {
    diagnostics.push(makeDiagnostic(
      'warning',
      'GITIGNORE_MISSING',
      '.gitignore is missing; generated artifacts could be committed accidentally.',
      '.gitignore'
    ));
  } else {
    const lines = (await fs.readFile(gitignoreFile, 'utf8')).split(/\r?\n/);
    const expected = new Set(['unpackage']);
    if (packageJson) {
      expected.add('node_modules');
      expected.add('dist');
    }
    const missing = [...expected].filter((entry) => !gitignoreCovers(lines, entry));
    if (missing.length > 0) {
      diagnostics.push(makeDiagnostic(
        'warning',
        'GITIGNORE_ARTIFACTS_MISSING',
        `Common generated artifact entries are missing: ${missing.join(', ')}.`,
        '.gitignore'
      ));
    }
  }

  return finalizeReport(layout, diagnostics);
}

function finalizeReport(layout, diagnostics) {
  diagnostics.sort((left, right) => {
    const severityDifference = SEVERITY_ORDER[left.severity] - SEVERITY_ORDER[right.severity];
    if (severityDifference !== 0) return severityDifference;
    const codeDifference = left.code.localeCompare(right.code);
    if (codeDifference !== 0) return codeDifference;
    return (left.path ?? '').localeCompare(right.path ?? '');
  });

  const summary = { error: 0, warning: 0, info: 0 };
  for (const diagnostic of diagnostics) summary[diagnostic.severity] += 1;
  return {
    tool: 'uni-app-doctor',
    version: '0.1.0',
    root: '.',
    layout,
    summary,
    diagnostics
  };
}
