#!/usr/bin/env node
// Builds files-win/StillHere.exe from win/*.cs with the C# compiler that comes with Windows (.NET Framework 4), so nothing
// has to be installed to build or run it. Runs inside win/ with relative paths, so no path from the building PC ends up in it.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const csc = join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');

if (process.platform !== 'win32') fail('The Windows app can only be built on Windows.');
if (!existsSync(csc)) fail(`The C# compiler was not found at ${csc}. It comes with the .NET Framework 4.x, which is part of Windows 10 and 11.`);

const sources = readdirSync(join(root, 'win')).filter((name) => name.endsWith('.cs')).sort();
mkdirSync(join(root, 'files-win'), { recursive: true });
const out = join(root, 'files-win', 'StillHere.exe');
const args = [
  '-nologo', '-target:winexe', '-optimize', '-debug-', '-codepage:65001', '-utf8output',
  '-r:System.Windows.Forms.dll', '-r:System.Drawing.dll', '-r:System.Web.Extensions.dll',
  `-out:${out}`, ...sources,
];
const result = spawnSync(csc, args, { cwd: join(root, 'win'), encoding: 'utf8' });
process.stdout.write(result.stdout || '');
process.stderr.write(result.stderr || '');
if (result.error) fail(`Could not run the C# compiler: ${result.error.message}`);
if (result.status !== 0) fail('The build failed.');
console.log(`Built ${out}`);

function fail(message) {
  console.error(message);
  process.exit(1);
}
