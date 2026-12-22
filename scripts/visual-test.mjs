// Renders docs/examples/visual-test.md in the release binary and writes
// light.png, dark.png and print-a4.pdf to tmp/visual-test/.
// Pass --skip-build to reuse an existing `tauri build --no-bundle` binary.
import { spawn } from 'node:child_process';
import { mkdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

const root = path.resolve(import.meta.dirname, '..');
const outputDir = path.join(root, 'tmp', 'visual-test');
const fixture = path.join(root, 'docs', 'examples', 'visual-test.md');
const binary = path.join(root, 'src-tauri', 'target', 'release', 'mdview-rs');

function run(command, args, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, env, stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', (code) => resolve(code ?? 1));
  });
}

if (!process.argv.includes('--skip-build')) {
  const buildCode = await run('npx', ['tauri', 'build', '--no-bundle']);
  if (buildCode !== 0) process.exit(buildCode);
}

await rm(outputDir, { recursive: true, force: true });
// The webview's saved layout (localStorage) lives in a store of its own, named by
// the 16 bytes in state.rs. Delete it so every run is a first launch; WebKit
// saves lazily, so the app can't reliably clean up after itself.
const storeId = Buffer.from('mdview-vtest-001').toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
await rm(path.join(os.homedir(), 'Library', 'WebKit', 'mdview-rs', 'WebsiteDataStore', storeId), { recursive: true, force: true });
await mkdir(outputDir, { recursive: true });

const exitCode = await run(binary, [fixture], { ...process.env, MDVIEWER_VISUAL_TEST_DIR: outputDir });
if (exitCode !== 0) process.exit(exitCode);
await Promise.all(['light.png', 'dark.png', 'print-a4.pdf', 'print-a4-dark.pdf'].map((name) => stat(path.join(outputDir, name))));
console.log(`Visual test artifacts: ${path.relative(root, outputDir)}`);
