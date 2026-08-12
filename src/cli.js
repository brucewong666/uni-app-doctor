#!/usr/bin/env node

import process from 'node:process';
import { scanProject } from './index.js';

const VERSION = '0.1.0';
const HELP = `uni-app-doctor v${VERSION}

Usage:
  uni-app-doctor [path] [--json] [--strict]
  uni-app-doctor --help
  uni-app-doctor --version

Options:
  --json      Print a machine-readable report
  --strict    Exit non-zero when warnings are found
  -h, --help  Show this help
  -v, --version  Show the version

The scan is read-only. Reports use paths relative to the scan target and never
include file contents or credential values.
`;

function parseArguments(argumentsList) {
  const options = { json: false, strict: false, help: false, version: false, target: null };
  for (const argument of argumentsList) {
    if (argument === '--json') options.json = true;
    else if (argument === '--strict') options.strict = true;
    else if (argument === '--help' || argument === '-h') options.help = true;
    else if (argument === '--version' || argument === '-v') options.version = true;
    else if (argument.startsWith('-')) throw new Error(`Unknown option: ${argument}`);
    else if (options.target) throw new Error('Only one scan path may be provided.');
    else options.target = argument;
  }
  return options;
}

function printText(report) {
  process.stdout.write(`uni-app-doctor ${report.version}\n`);
  process.stdout.write(`Layout: ${report.layout} | Root: ${report.root}\n`);
  if (report.diagnostics.length === 0) process.stdout.write('No findings.\n');
  for (const diagnostic of report.diagnostics) {
    const location = diagnostic.path ? ` (${diagnostic.path})` : '';
    process.stdout.write(`${diagnostic.severity.toUpperCase()} ${diagnostic.code}${location}: ${diagnostic.message}\n`);
  }
  process.stdout.write(
    `Summary: ${report.summary.error} error(s), ${report.summary.warning} warning(s), ${report.summary.info} info.\n`
  );
}

async function main() {
  let options;
  try {
    options = parseArguments(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\nRun uni-app-doctor --help for usage.\n`);
    process.exitCode = 2;
    return;
  }

  if (options.help) {
    process.stdout.write(HELP);
    return;
  }
  if (options.version) {
    process.stdout.write(`${VERSION}\n`);
    return;
  }

  const report = await scanProject(options.target ?? process.cwd());
  if (options.json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  else printText(report);

  if (report.summary.error > 0 || (options.strict && report.summary.warning > 0)) {
    process.exitCode = 1;
  }
}

main().catch(() => {
  process.stderr.write('uni-app-doctor failed safely before completing the scan.\n');
  process.exitCode = 2;
});
