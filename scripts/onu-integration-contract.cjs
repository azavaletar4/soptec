// Ejecuta el contrato EXISTENTE en Python de laboratorio, sin red y con montajes de solo lectura.
const cp=require('node:child_process'),fs=require('node:fs'),path=require('node:path');
const dist=process.env.ONU_RELEASE_DIST||'dist-onu-integrated';
if(!/^dist-[a-z0-9-]+$/.test(dist))throw Error('INVALID_DIST');
const program=String.raw`
import pathlib,json,base64,hashlib,collections,sys
root=pathlib.Path('/work');ns={};exec(compile((root/'scripts/consolidation-release-contract.py').read_text(),'consolidation-release-contract.py','exec'),ns)
try:
 capture=json.loads(pathlib.Path('/baseline/live-frontend.json').read_text())
 before={p:base64.b64decode(b)for p,b in capture['frontendFiles'].items()}
 old_manifest=json.loads(before['release-manifest.json'])
 folder=root/sys.argv[1];after=dict(before)
 for p in folder.rglob('*'):
  if p.is_file():after[p.relative_to(folder).as_posix()]=p.read_bytes()
 new_manifest=json.loads(after['release-manifest.json'])
 assert new_manifest['configurationHashes']==old_manifest['configurationHashes'],'PUBLIC_CONFIGURATION_CHANGED'
 old_reach,new_reach=[ns['reachable'](f)for f in [before,after]]
 old_groups,new_groups=[{}for _ in range(2)]
 for p in old_reach:old_groups.setdefault(ns['stripname'](p),set()).add(p)
 for p in new_reach:new_groups.setdefault(ns['stripname'](p),set()).add(p)
 pinned=set()
 for name in set(old_groups)|set(new_groups):
  if max(len(old_groups.get(name,())),len(new_groups.get(name,())))>1:
   assert old_groups.get(name)==new_groups.get(name),'AMBIGUOUS_GROUP_CHANGED'
   assert all(before[p]==after[p]for p in old_groups[name]),'AMBIGUOUS_CONTENT_CHANGED'
   pinned.update(old_groups[name])
 old_meta,new_meta=[ns['validate_vite_manifest'](f,pinned)for f in [before,after]]
 digest=lambda x:hashlib.sha256(json.dumps(x,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()).hexdigest()
 content=lambda paths:{ns['stripname'](p)for p in paths}
 added=sorted(content(new_reach)-content(old_reach));removed=sorted(content(old_reach)-content(new_reach))
 manifest_added=sorted(set(new_meta)-set(old_meta));manifest_removed=sorted(set(old_meta)-set(new_meta))
 pinned_names={p.split('/')[-1]for p in pinned}
 normalized=lambda files,paths:{('physical',p)if p in pinned else('logical',ns['stripname'](p)):hashlib.sha256(ns['normcontent'](files[p],pinned_names)).hexdigest()for p in paths}
 old_norm,new_norm=normalized(before,old_reach),normalized(after,new_reach)
 changed=sorted(k[1]for k in ns['differences'](old_norm,new_norm))
 if ns['normcontent'](before['index.html'],pinned_names)!=ns['normcontent'](after['index.html'],pinned_names):changed.append('index.html')
 sources=sorted(ns['differences'](old_manifest['sourceFiles'],new_manifest['sourceFiles']))
 expected=sorted(['src/lib/__tests__/ontDetailPresentation.test.ts','src/lib/ontDetailPresentation.ts','src/views/olt/OntDetailIcon.vue','src/views/olt/OntDetailModal.vue','src/views/olt/OntZoneEditModal.vue'])
 assert sources==expected,'UNEXPECTED_SOURCE_SCOPE:'+','.join(sources)
 assert set(changed)<=set(['assets/OltDetailView.js','assets/OltDetailView.css','assets/index.js','assets/index.css']),'UNEXPECTED_COMPILED_SCOPE:'+','.join(changed)
 scope={'version':1,'sourceCommit':new_manifest['commit'],'backendSources':[],'frontendSources':sources,'frontendAssets':changed}
 if added or removed or manifest_added or manifest_removed:scope['frontendGraphTransition']={'before':digest(old_meta),'after':digest(new_meta),'contentAdded':added,'contentRemoved':removed,'manifestAdded':manifest_added,'manifestRemoved':manifest_removed}
 ns['validate_scope'](scope);ns['validate_frontend_sources'](old_manifest['sourceFiles'],new_manifest['sourceFiles'],scope)
 actual=ns['validate_frontend'](before,after,scope)
 print(json.dumps({'result':'PASS','existingContract':True,'baseCommit':old_manifest['commit'],'candidateCommit':new_manifest['commit'],'sourceFiles':sources,'compiledChanges':actual,'historicalFiles':len(before),'candidateArtifacts':len(new_manifest['artifacts']),'unrelatedSourceChanges':0,'unrelatedAssetChanges':0,'remoteWrites':0,'scope':scope}))
except AssertionError as e:
 print(json.dumps({'result':'FAIL','reason':str(e),'existingContract':True,'remoteWrites':0}));sys.exit(1)
`;
const run=cp.spawnSync('docker',['run','--rm','--network','none','--read-only','--pull','never','--env','PYTHONDONTWRITEBYTECODE=1','--mount','type=bind,source='+process.cwd()+',target=/work,readonly','--mount','type=bind,source='+path.resolve('../onu-integration-preflight')+',target=/baseline,readonly','--workdir','/work','--entrypoint','python3','smartrayco-backup-lab:phase1','-c',program,dist],{encoding:'utf8',maxBuffer:4*1024*1024,windowsHide:true});
if(run.stdout){const report=JSON.parse(run.stdout);fs.mkdirSync('deploy/onu-ui-20261205',{recursive:true});fs.writeFileSync('deploy/onu-ui-20261205/contract-validation.json',JSON.stringify(report,null,2)+'\n');if(report.result==='PASS')fs.writeFileSync('deploy/onu-ui-20261205/scope.json',JSON.stringify(report.scope,null,2)+'\n');console.log(JSON.stringify(report));}
else console.error(String(run.stderr||run.error));
if(run.status!==0)process.exitCode=1;
