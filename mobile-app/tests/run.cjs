/* Portable runner: recreate the historical harness layout in an isolated temp workspace. */
'use strict';
const fs=require('fs'),path=require('path'),os=require('os'),crypto=require('crypto'),{spawnSync}=require('child_process');
const tests=__dirname,app=path.resolve(tests,'..'),suite=require('./suites.json');
function argument(name,fallback){const index=process.argv.indexOf('--'+name);return index<0?fallback:process.argv[index+1];}
const group=argument('group','all');if(!['all','web','native'].includes(group))throw Error('Use --group all|web|native');
const date=argument('date',new Date().toISOString().slice(0,10));if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('Use --date YYYY-MM-DD');
const output=path.resolve(argument('out',path.join(tests,'results',new Date().toISOString().replace(/[:.]/g,'-'))));fs.mkdirSync(output,{recursive:true});
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'r6calls-tests-')),work=path.join(scratch,'work');fs.mkdirSync(work);
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const env={...process.env,NODE_PATH:path.join(tests,'node_modules')};
const jdk=argument('jdk',process.env.JAVA_HOME||''),jsonJar=argument('json-jar',process.env.R6_TEST_JSON_JAR||'');
if(group!=='web'){
 if(!jdk||!fs.existsSync(path.join(jdk,'bin','javac.exe')))throw Error('Pass --jdk <JDK directory> or JAVA_HOME');
 if(!jsonJar||!fs.existsSync(jsonJar))throw Error('Pass --json-jar <JSON-java 20240303.jar>');
 env.R6_TEST_JDK_BIN=path.join(jdk,'bin');
}
for(const packageName of ['jsdom','fake-indexeddb','sharp'])require.resolve(packageName,{paths:[tests]});
fs.cpSync(path.join(tests,'fixtures','work'),work,{recursive:true});
for(const file of fs.readdirSync(path.join(tests,'web')))if(file.endsWith('.cjs'))fs.copyFileSync(path.join(tests,'web',file),path.join(work,file));
const mobile=path.join(scratch,'mobile-app');fs.mkdirSync(mobile);
for(const name of ['web','README.md','ARCHITECTURE.md','DEVELOPMENT-GUIDE.md','CHANGELOG.md'])fs.cpSync(path.join(app,name),path.join(mobile,name),{recursive:true});
fs.mkdirSync(path.join(mobile,'tools'));
for(const file of fs.readdirSync(path.join(app,'tools'),{withFileTypes:true}))if(file.isFile())fs.copyFileSync(path.join(app,'tools',file.name),path.join(mobile,'tools',file.name));
fs.mkdirSync(path.join(mobile,'android'),{recursive:true});fs.cpSync(path.join(app,'android','src'),path.join(mobile,'android','src'),{recursive:true});fs.cpSync(path.join(app,'android','res'),path.join(mobile,'android','res'),{recursive:true});fs.copyFileSync(path.join(app,'android','AndroidManifest.xml'),path.join(mobile,'android','AndroidManifest.xml'));
if(group!=='web'){
 for(const [name,destination]of [['maps','mobile-update-java-tests'],['export','mobile-export-java-tests'],['catalog','mobile-v15-catalog-java-tests'],['backup','mobile-v17-backup-java-tests'],['orientation','mobile-v18-orientation-java-tests'],['settings','mobile-global-settings-java-tests']])fs.cpSync(path.join(tests,'native',name),path.join(work,destination),{recursive:true});
 const lib=path.join(work,'mobile-update-java-tests','lib');fs.mkdirSync(lib,{recursive:true});fs.copyFileSync(jsonJar,path.join(lib,'json-20240303.jar'));
}
const sources={};function files(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?files(path.join(dir,entry.name)):[path.join(dir,entry.name)]);}
for(const file of files(path.join(app,'web')).concat(files(path.join(app,'android','src')),files(path.join(app,'android','res')),[path.join(app,'android','AndroidManifest.xml')]))sources[path.relative(app,file).replaceAll('\\','/')]=sha(file);
const rows=[];let failure=null;
function execute(command,args,report,label){
 const started=Date.now(),run=spawnSync(command,args,{cwd:scratch,env,encoding:'utf8',maxBuffer:12*1024*1024});
 fs.writeFileSync(path.join(output,label+'.log'),(run.stdout||'')+(run.stderr||''));
 const file=path.join(work,report),fresh=fs.existsSync(file)&&fs.statSync(file).mtimeMs>=started-1000;
 let evidence=null;if(fresh)evidence=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
 const count=evidence&&(Array.isArray(evidence.cases)?evidence.cases.length:evidence.cases||evidence.caseCount);
 const pass=run.status===0&&fresh&&!!(evidence.pass||evidence.passed)&&Number.isInteger(count)&&count>0;
 if(fresh)fs.copyFileSync(file,path.join(output,report));
 rows.push({label,report,pass,cases:count||0,fresh,exitCode:run.status,elapsedMs:Date.now()-started,sha256:fresh?sha(file):null});
 if(!pass)throw Error(label+' failed: '+(run.stderr||run.stdout||run.error));
 console.log('PASS '+label+': '+count);
}
try{
 if(group!=='native')for(const step of suite.web)execute(process.execPath,['--expose-gc',path.join(work,step.script)],step.report,step.script.replace('.cjs',''));
 if(group!=='web')for(const step of suite.native){
  if(step.script)execute(process.execPath,[path.join(work,step.script)],step.report,step.script.replace('.cjs',''));
  else{const args=['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(work,{maps:'mobile-update-java-tests',export:'mobile-export-java-tests',catalog:'mobile-v15-catalog-java-tests',backup:'mobile-v17-backup-java-tests',orientation:'mobile-v18-orientation-java-tests',settings:'mobile-global-settings-java-tests'}[step.folder],'run.ps1')];if(step.main)args.push('-Main',step.main);execute('powershell.exe',args,step.report,step.main?step.main.split('.').pop():step.folder+'-native');}
 }
 if(group!=='web'){
  let androidJar=argument('android-json-jar','');
  if(!androidJar){
   const directory=path.join(scratch,'android-json'),classes=path.join(directory,'classes');fs.mkdirSync(classes,{recursive:true});
   const sourceDirectory=path.join(tests,'third-party','aosp-json');
   const javaFiles=files(sourceDirectory).filter(file=>file.endsWith('.java')&&!file.includes('api35'));
   if(javaFiles.length!==6)throw Error('Expected six archived API24 AOSP JSON sources');
   let run=spawnSync(path.join(jdk,'bin','javac.exe'),['-encoding','UTF-8','--release','8','-d',classes,...javaFiles],{encoding:'utf8'});if(run.status!==0)throw Error(String(run.error||run.stderr));
   androidJar=path.join(directory,'android-json.jar');
   const literal=value=>"'"+value.replaceAll("'","''")+"'";
   const zipScript="$ErrorActionPreference='Stop'\nAdd-Type -AssemblyName System.IO.Compression\nAdd-Type -AssemblyName System.IO.Compression.FileSystem\n$sourceRoot="+literal(classes)+'\n$archive=[IO.Compression.ZipFile]::Open('+literal(androidJar)+',[IO.Compression.ZipArchiveMode]::Create)\ntry { Get-ChildItem -LiteralPath $sourceRoot -Filter *.class -Recurse -File | ForEach-Object { $relative=$_.FullName.Substring($sourceRoot.Length).TrimStart('+literal('\\')+','+literal('/')+').Replace('+literal('\\')+','+literal('/')+'); [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive,$_.FullName,$relative) | Out-Null } } finally { $archive.Dispose() }';
   run=spawnSync('powershell.exe',['-NoProfile','-Command',zipScript],{encoding:'utf8'});if(run.status!==0)throw Error(String(run.error||run.stderr));
  }
  for(const [flavor,jar]of [['Android',androidJar],['JSON-java',jsonJar]]){
   const filename='mobile-v17-baseline-'+flavor.toLowerCase()+'-regression.json',file=path.join(work,filename);
   const run=spawnSync('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(tests,'catalog-baseline','run.ps1'),'-JdkPath',jdk,'-JsonJarPath',jar,'-Flavor',flavor,'-OutputPath',file],{encoding:'utf8',env,maxBuffer:4*1024*1024});
   fs.writeFileSync(path.join(output,'baseline-'+flavor+'.log'),(run.stdout||'')+(run.stderr||''));if(run.status)throw Error(run.stdout+run.stderr);
   const data=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));if(!data.pass)throw Error('baseline failed '+flavor);fs.copyFileSync(file,path.join(output,filename));rows.push({label:'baseline-'+flavor,report:filename,pass:true,cases:data.cases.length,sha256:sha(file)});console.log('PASS baseline-'+flavor+': '+data.cases.length);
  }
 }
 for(const [file,hash]of Object.entries(sources))if(sha(path.join(app,file))!==hash)throw Error('Production source changed during tests: '+file);
}catch(error){failure=error.message;console.error(error.stack||error);}
const summary={pass:!failure,date,group,cases:rows.reduce((sum,row)=>sum+row.cases,0),suites:rows,sourceHashes:sources,environment:{node:process.version,jdk:env.R6_TEST_JDK_BIN||null,jsonJarSha256:jsonJar?sha(jsonJar):null},scope:'Isolated replay of shipped production code using locked Node dependencies, JVM/Android/HTTP doubles and captured website fixtures. No live website, real browser, Android device or gallery claim.',failure,scratch:failure?scratch:null};
fs.writeFileSync(path.join(output,'execution.json'),JSON.stringify(summary,null,2));
if(!failure){
 const absolute=path.resolve(scratch),temporaryRoot=path.resolve(os.tmpdir())+path.sep;
 if(!absolute.startsWith(temporaryRoot)||!path.basename(absolute).startsWith('r6calls-tests-'))throw Error('Refusing cleanup outside the test temp directory');
 fs.rmSync(absolute,{recursive:true,force:true});
}
console.log((summary.pass?'ALL PASS ':'FAILED ')+summary.cases+' checks; '+output);if(failure)process.exitCode=1;
