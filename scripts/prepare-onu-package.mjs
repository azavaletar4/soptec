// Preparación LOCAL usando el publicador existente. Nunca ejecuta prepare remoto,
// build remoto, deploy, verify ni rollback.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
const folder = 'deploy/onu-ui-20261205';
const builds = JSON.parse(fs.readFileSync(folder + '/local-builds.json', 'utf8'));
const scope = JSON.parse(fs.readFileSync(folder + '/scope.json', 'utf8'));
const contract = JSON.parse(fs.readFileSync(folder + '/contract-validation.json', 'utf8'));
if (contract.result !== 'PASS' || !builds.reproducible || scope.sourceCommit !== builds.commit || scope.backendSources.length) throw Error('PREPARATION_GATES_NOT_MET');
const snapshot = folder + '/release-source.json';
fs.copyFileSync(builds.snapshot, snapshot);
const runtime = 'scripts/inventory-auth-lab/runtime';
fs.mkdirSync(runtime, { recursive: true });
if (!fs.existsSync(runtime + '/.gitignore')) fs.writeFileSync(runtime + '/.gitignore', '*\n');
const args = ['--scope', folder + '/scope.json', '--snapshot', snapshot];
const invoke = action => JSON.parse(execFileSync(process.execPath, ['scripts/frontend-consolidation-release.cjs', ...action, ...args], { encoding: 'utf8', maxBuffer:4*1024*1024, windowsHide: true }));
const packaged = invoke(['package']);
const preparedLocal = invoke(['prepare', '--local']);
const packageManifest = JSON.parse(fs.readFileSync(packaged.package, 'utf8'));
const receipt = { result: 'PASS', candidateCommit: builds.commit, localOnly: true, package: path.relative(process.cwd(), packaged.package).replaceAll('\\', '/'), packageManifestSha256: createHash('sha256').update(fs.readFileSync(packaged.package)).digest('hex'), toolHash: packageManifest.toolHash, stage: packageManifest.stage, files: packageManifest.files, localPrepareVerified: preparedLocal.prepared === true && preparedLocal.localOnly === true, productionPrepareExecuted: false, productionBuildExecuted: false, backupsCreated: false, rollbackExecuted: false, remoteWrites: 0 };
fs.writeFileSync(folder + '/package-preparation.json', JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify(receipt));
