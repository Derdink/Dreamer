import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const require=createRequire(import.meta.url),registry=require('../desktop/port-registry.cjs');
const folder=await fs.mkdtemp(path.join(root,'fixtures','acceptance','port-registry-'));
const target=path.join(folder,'ports.json'),originalRename=fs.rename;
let attempts=0;
try{
  await fs.writeFile(target,JSON.stringify({version:1,applications:[{id:'old'}]}));
  fs.rename=async(...args)=>{attempts++;if(attempts<3){const error=Error('fixture transient Windows replacement lock');error.code='EPERM';throw error}return originalRename(...args)};
  await registry.write(target,{version:1,applications:[{id:'new',services:[]}]});
  const saved=await registry.read(target);
  assert.equal(attempts,3,'bounded retry should recover after two transient Windows sharing violations');
  assert.equal(saved.applications[0].id,'new','replaced registry data should be complete');
  assert.deepEqual((await fs.readdir(folder)).sort(),['ports.json'],'temporary file should be removed after successful replacement');
  console.log(JSON.stringify({name:'port registry retries transient Windows replacement locks',status:'PASS',attempts}));
}catch(error){
  console.error(JSON.stringify({name:'port registry retries transient Windows replacement locks',status:'FAIL',attempts,error:error.stack||String(error)}));
  process.exitCode=1;
}finally{
  fs.rename=originalRename;
  await fs.rm(folder,{recursive:true,force:true});
}
