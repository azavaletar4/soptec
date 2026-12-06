// Solo lectura: documenta el gate fallido; no construye, publica ni cambia servicios.
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const assert = require('node:assert/strict');
const base = 'deploy/onu-ui-20261205/';
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const failure = read('scripts/inventory-auth-lab/runtime/consolidation-release/frontend-consolidado-tr069-6898b0f-bdf4d414eb/prepare.json');
assert.equal(failure.reason, 'COMPOSE_MERGE_CROSS_CONTAMINATION_backend');
const python = String.raw`
import subprocess,json,pathlib,hashlib,datetime
stage=pathlib.Path('/opt/smartrayco-staging/frontend-consolidado-tr069-6898b0f-bdf4d414eb')
def run(args):return subprocess.check_output(args,stderr=subprocess.PIPE)
containers={s:json.loads(run(['docker','inspect','smartrayco-'+s+'-1']))[0]for s in ['frontend','backend','caddy','mongo','genieacs']}
services={s:{'id':c['Id'],'image':c['Image'],'tag':c['Config']['Image'],'started':c['State']['StartedAt'],'running':c['State']['Running']}for s,c in containers.items()}
files={p.name:{'bytes':p.stat().st_size,'sha256':hashlib.sha256(p.read_bytes()).hexdigest()}for p in stage.iterdir()if p.is_file()}
lists=[containers[s]['Config']['Labels']['com.docker.compose.project.config_files'].split(',')for s in ['backend','frontend']]
common=[]
for i in range(min(map(len,lists))):
 if all(l[i]==lists[0][i]for l in lists):common.append(lists[0][i])
 else:break
merged=list(dict.fromkeys(common+[f for l in lists for f in l[len(common):]]))
def config(files):return json.loads(run(['docker','compose','-p','smartrayco','--project-directory','/opt/smartrayco']+sum((['-f',f]for f in files),[])+['config','--format','json']))
def paths(a,b,p=''):
 if type(a)!=type(b):return[p]
 if isinstance(a,dict):return [v for k in sorted(a.keys()|b.keys()) for v in ([p+'/'+k]if k not in a or k not in b else paths(a[k],b[k],p+'/'+k))]
 if isinstance(a,list):return []if a==b else[p]
 return []if a==b else[p]
mergedConfig=config(merged)
diffs={s:paths(config(l)['services'][s],mergedConfig['services'][s])for s,l in zip(['backend','frontend'],lists)}
http=lambda route:run(['curl','--fail','--silent','--max-time','10','--resolve','panel.rayconetworks.com:443:127.0.0.1','https://panel.rayconetworks.com'+route])
manifest=json.loads(http('/release-manifest.json'))
print(json.dumps({'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'readOnly':True,'services':services,'stageFiles':files,'health':json.loads(http('/api/health'))['status'],'manifestCommit':manifest['commit'],'sourceFiles':manifest['sourceFiles'],'artifacts':manifest['artifacts'],'composeDifferencePaths':diffs,'composeChainFiles':{s:l for s,l in zip(['backend','frontend'],lists)},'mergedComposeChain':merged,'remoteWrites':0}))
`;
const result = JSON.parse(cp.execFileSync('ssh', ['-o','BatchMode=yes','-o','ConnectTimeout=10','-i',path.join(process.env.USERPROFILE,'.ssh','smartrayco-deploy'),'root@192.168.55.201','python3 -'], {input:python,encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:2*1024*1024,stdio:['pipe','pipe','pipe']}));
const baseline = read(base+'base-state.json');
const baselineServices = baseline.services || baseline;
const serviceComparison = Object.fromEntries(Object.entries(result.services).map(([name,state]) => [name, ['id','image','started','running'].every(k => state[k] === baselineServices[name][k])]));
assert.ok(Object.values(serviceComparison).every(Boolean), 'LIVE_SERVICE_DRIFT');
assert.equal(result.health, 'ok');
const manifest = read(base+'base-release-manifest.json');
assert.equal(result.manifestCommit, manifest.commit);
assert.deepEqual(result.sourceFiles, manifest.sourceFiles, 'LIVE_SOURCE_DRIFT');
assert.deepEqual(result.artifacts, manifest.artifacts, 'LIVE_ARTIFACT_DRIFT');
const packaged = read('scripts/inventory-auth-lab/runtime/consolidation-release/frontend-consolidado-tr069-6898b0f-bdf4d414eb/package.json');
for (const name of ['source.tar','input.json']) assert.equal(result.stageFiles[name].sha256, packaged.files[name], 'REMOTE_PACKAGE_DRIFT:'+name);
delete result.sourceFiles; delete result.artifacts;
const report = {status:'STOPPED_BEFORE_BUILD_AND_DEPLOY',candidateCommit:'6898b0f6290d4228519bf484dac37bdad1ef530e',deliveryCommit:'6e84068',failure,remote:result,serviceComparison,liveSourcesAndArtifactsMatchBaseline:true,backupsCreated:Object.keys(result.stageFiles).some(p=>p.endsWith('.image.tar')),rollbackPrepared:!!result.stageFiles['prepared.json'],remoteBuildExecuted:false,deploymentAttempted:false,pushExecuted:false,rollbackExecuted:false,productionViewOpeningVerified:false,priorFunctionalTests:'App/router/stores reales con transporte simulado; no verificación autenticada productiva'};
fs.writeFileSync(base+'publicacion-detenida.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({status:report.status,reason:failure.reason,servicesUnchanged:true,health:result.health,liveSourcesAndArtifactsMatchBaseline:true,composeDifferencePaths:result.composeDifferencePaths,stageFiles:Object.keys(result.stageFiles),backupsCreated:report.backupsCreated,rollbackPrepared:report.rollbackPrepared,remoteBuildExecuted:false,deploymentAttempted:false,pushExecuted:false}));
