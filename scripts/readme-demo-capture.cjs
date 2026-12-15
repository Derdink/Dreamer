const fs = require('node:fs/promises');
const path = require('node:path');
const colours = ['#8c6ce8','#43a9c4','#da7e62','#e2b84f','#ed6791','#61a98a'];
const forms = ['01','02','15','16','17','18'];
const names = [
  ['aster-studio','Aster Studio','Design systems'],
  ['field-notes','Fieldnotes','Collect the useful'],
  ['orbit-archive','Orbit Archive','Stories, in motion'],
  ['daybreak','Daybreak','Make mornings'],
  ['signal-house','Signal House','Sound for makers'],
  ['northstar','Northstar','Things worth making']
];
function records(projectRoot) {
  return names.map(([id,name,tagline],index)=>{
    const projectPath=path.join(projectRoot,id);
    const live={id:`${id}-live`,name:'Live',stage:'live',kind:'process',default:true,command:'node',args:['server.cjs'],cwd:projectPath,readiness:{type:'process',stableForMs:1000,timeoutMs:5000},shutdown:{mode:'process-tree',gracePeriodMs:1000},dreamerAccepted:true};
    const development={id:`${id}-development`,name:'Development',stage:'development',kind:'process',command:'node',args:['dev.cjs'],cwd:projectPath,readiness:{type:'process',stableForMs:1000,timeoutMs:5000},shutdown:{mode:'process-tree',gracePeriodMs:1000},dreamerAccepted:true};
    const manifest={manifestVersion:1,name,tagline,version:'1.0.0',brandColor:colours[index],defaultLauncherId:live.id,targets:[live,development]};
    return {id,path:projectPath,name,tagline,brandColor:colours[index],background:forms[index],version:'1.0.0',dependencies:index===0?{react:'^19.0.0',vite:'^6.0.0'}:{},devDependencies:{},targets:[live,development],defaultLauncherId:live.id,launcherDiscovery:{status:'launchable',source:'dreamer.json',manifestStatus:'valid',manifestVersion:1,manifest,targets:[live,development],ports:[],errors:[],problems:[],checkedAt:new Date().toISOString()},lastCheckedAt:new Date().toISOString()};
  });
}

async function prepare({root,userData,theme='dark'}) {
  const projectRoot=path.join(root,'fixtures','readme-demo','projects');
  await fs.mkdir(userData,{recursive:true});
  for(const [id,name,tagline] of names){
    const dir=path.join(projectRoot,id); await fs.mkdir(dir,{recursive:true});
    await fs.writeFile(path.join(dir,'package.json'),JSON.stringify({name,version:'1.0.0',description:tagline,dependencies:id==='aster-studio'?{react:'19.0.0'}:{},scripts:{start:'node server.cjs'}},null,2));
    await fs.writeFile(path.join(dir,'README.md'),`# ${name}\n\n${tagline}. Fictional documentation screenshot fixture.\n`);
    await fs.writeFile(path.join(dir,'server.cjs'),"require('node:http').createServer((_req,res)=>{res.end('demo fixture')}).listen(process.env.PORT||43117,'127.0.0.1');\n");
  }
  await fs.writeFile(path.join(userData,'applications.json'),JSON.stringify(records(projectRoot),null,2));
  await fs.writeFile(path.join(userData,'global-settings.json'),JSON.stringify({version:1,theme,reducedMotion:'never',atmosphere:'off',soundVolume:0,startupSoundEnabled:false,dreamReadySoundEnabled:false,restoreOnboarding:true},null,2));
  await fs.writeFile(path.join(userData,'runtime-logs.json'),'[]');
}

const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function capture(w,filename){
  const image=await w.webContents.capturePage();
  if(image.isEmpty())throw Error(`Empty Electron capture: ${filename}`);
  const target=path.join(process.cwd(),'docs','readme','assets',filename);
  await fs.mkdir(path.dirname(target),{recursive:true});
  await fs.writeFile(target,image.toJPEG(84));
  return {file:path.relative(process.cwd(),target).replace(/\\/g,'/'),width:image.getSize().width,height:image.getSize().height,bytes:(await fs.stat(target)).size};
}
async function captureScreens({w,app,root,theme='dark'}){
  await w.webContents.executeJavaScript('window.__dreamerStartup');
  await sleep(4300);
  const output=[];
  output.push(await capture(w,`library-${theme}.jpg`));
  w.webContents.send('runtime:status',{id:'aster-studio',status:'starting',ownership:'dreamer',targetName:'Live',sessionId:`readme-${theme}`});
  await sleep(550);
  output.push(await capture(w,`launching-${theme}.jpg`));
  w.webContents.send('runtime:status',{id:'aster-studio',status:'external-running',ownership:'external',targetName:'Live',sessionId:`readme-${theme}`});
  await sleep(800);
  output.push(await capture(w,`running-${theme}.jpg`));
  await w.webContents.executeJavaScript("document.querySelector('#apps [data-app-id=aster-studio] .scene').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2}))");
  await sleep(450);
  await w.webContents.executeJavaScript("document.querySelector('#apps [data-app-id=aster-studio] [data-open-settings]').click()");
  await sleep(650);
  await w.webContents.executeJavaScript("document.querySelector('[data-settings-tab=Identity]').click()");
  await sleep(250);
  output.push(await capture(w,`identity-${theme}.jpg`));
  await w.webContents.executeJavaScript("document.querySelector('[data-settings-tab=Maintenance]').click()");
  await sleep(400);
  output.push(await capture(w,`maintenance-${theme}.jpg`));
  await w.webContents.executeJavaScript("document.querySelector('#settings-close').click()");
  await sleep(650);
  await w.webContents.executeJavaScript("document.querySelector('#titlebar [data-destination=agents]').click()");
  await sleep(700);
  output.push(await capture(w,`agents-${theme}.jpg`));
  const manifest={theme,captureSource:'Actual Dreamer Electron window (offscreen capture)',fictionalProjects:true,projectProcessesStarted:false,states:{launching:'Injected Starting status through the same runtime-status IPC used by the application',running:'Injected external-running status through the same runtime-status IPC; no process was started'},screenshots:output};
  const manifestPath=path.join(root,'docs','readme','assets',`capture-${theme}.json`);
  await fs.writeFile(manifestPath,JSON.stringify(manifest,null,2));
  console.log('__DREAMER_README_CAPTURE__'+JSON.stringify(manifest));
  w.close();
}
module.exports={prepare,capture:captureScreens};

