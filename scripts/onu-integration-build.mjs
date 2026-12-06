// Reutiliza frontend-release-build.mjs en la disposición /build/source -> /app/node_modules
// del publicador. No cambia código, lockfile, configuración pública ni metadata a mano.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
const root = process.cwd(), require = createRequire(import.meta.url);
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const commit = git('rev-parse', 'HEAD'), hash = bytes => createHash('sha256').update(bytes).digest('hex');
const lab = path.resolve(root, '../onu-release-lab', commit);
fs.mkdirSync(lab, { recursive: true });
const snapshotPath = path.join(lab, 'release-source.json');
execFileSync(process.execPath, ['scripts/frontend-release-build.mjs', '--export-snapshot', '--snapshot-output', snapshotPath], { cwd: root, stdio: 'pipe' });
const snapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
const live = JSON.parse(fs.readFileSync(path.resolve(root, '../onu-integration-preflight/live-frontend.json'), 'utf8'));
const viteManifest = JSON.parse(Buffer.from(live.frontendFiles['.vite/manifest.json'], 'base64'));
const dependencyEntries = [...new Set(Object.values(viteManifest).map(entry => entry.src || '').filter(src => src.includes('/node_modules/')).map(src => {
  const parts = src.split('/node_modules/').at(-1).split('/'); return parts[0].startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}))].sort();
const dependencySources = dependencyEntries.map(name => {
  const file = require.resolve.paths(name).map(dir => path.join(dir, name, 'package.json')).find(p => fs.existsSync(p));
  if (!file) throw Error('MISSING_BUILD_DEPENDENCY:' + name);
  return { name, source: fs.realpathSync(path.dirname(file)) };
});
const builds = [];
for (const name of ['canonical', 'repro']) {
  const parent = path.join(lab, name), source = path.join(parent, 'build/source'), modules = path.join(parent, 'app/node_modules');
  if (fs.existsSync(source)) throw Error('EXISTING_IMMUTABLE_BUILD:' + source);
  fs.mkdirSync(source, { recursive: true }); fs.mkdirSync(modules, { recursive: true });
  // Reproduce las entradas externas que ya constan en el manifiesto productivo.
  // Copia bytes instalados, sin editar librerías ni metadata; el resto se resuelve
  // desde node_modules del workspace y el compilador verifica sus versiones.
  for (const dependency of dependencySources) fs.cpSync(dependency.source, path.join(modules, dependency.name), { recursive: true });
  fs.symlinkSync(modules, path.join(source, 'node_modules'), 'junction');
  for (const file of Object.keys(snapshot.files)) {
    const to = path.join(source, file); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(path.join(root, file), to);
  }
  fs.copyFileSync(snapshotPath, path.join(source, 'release-source.json'));
  fs.copyFileSync(path.join(root, '.env.production.local'), path.join(source, '.env.production.local'));
  const args = ['scripts/frontend-release-build.mjs', '--snapshot', 'release-source.json'];
  if (name === 'repro') args.push('--compare', path.join(lab, 'canonical/build/source/dist'));
  const log = fs.openSync(path.join(parent, 'build.log'), 'w');
  try { execFileSync(process.execPath, args, { cwd: source, stdio: ['ignore', log, log], windowsHide: true }); }
  finally { fs.closeSync(log); }
  const dist = path.join(source, 'dist'), manifest = JSON.parse(fs.readFileSync(path.join(dist, 'release-manifest.json'), 'utf8'));
  if (manifest.commit !== commit) throw Error('BUILD_COMMIT_MISMATCH');
  builds.push({ name, manifestSha256: hash(fs.readFileSync(path.join(dist, 'release-manifest.json'))), artifacts: Object.keys(manifest.artifacts).length });
  console.log(JSON.stringify({ build: name, result: 'PASS', commit, artifacts: builds.at(-1).artifacts }));
}
if (builds[0].manifestSha256 !== builds[1].manifestSha256) throw Error('NON_REPRODUCIBLE_RELEASE');
const output = 'dist-onu-' + commit.slice(0, 7);
if (fs.existsSync(output)) throw Error('EXISTING_CANDIDATE_OUTPUT');
fs.cpSync(path.join(lab, 'canonical/build/source/dist'), path.join(root, output), { recursive: true });
fs.mkdirSync('deploy/onu-ui-20261205', { recursive: true });
const report = { result: 'PASS', commit, sourceSnapshotSha256: hash(fs.readFileSync(snapshotPath)), output, snapshot: snapshotPath, builds, reproducible: true, publicConfigurationChanged: false, dependencyLayout: '../../app/node_modules', dependencyEntries, remoteWrites: 0 };
fs.writeFileSync('deploy/onu-ui-20261205/local-builds.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
