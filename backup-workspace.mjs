import {DatabaseSync,backup} from 'node:sqlite';
import {mkdir,realpath} from 'node:fs/promises';
import {basename,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

export async function copyWorkspace(source,destination){
  const input=await realpath(source);
  if(basename(input).toLowerCase()!=='store.sqlite')throw Error('Select the workspace store.sqlite file.');
  const db=new DatabaseSync(input,{readOnly:true});
  try{
    for(const table of ['products','proposals','audit']){
      if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))throw Error('Not a PriceNode workspace.');
    }
    await mkdir(destination);
    const output=join(destination,'store.sqlite');
    await backup(db,output);
    const restored=new DatabaseSync(output,{readOnly:true});
    try{
      if(restored.prepare('PRAGMA integrity_check').get().integrity_check!=='ok'||restored.prepare('PRAGMA foreign_key_check').get())
        throw Error('Copy failed integrity checks. Do not use it.');
    }finally{restored.close();}
    return output;
  }finally{db.close();}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [source,destination]=process.argv.slice(2);
  if(!source||!destination)throw Error('Usage: node backup-workspace.mjs <store.sqlite> <new backup or recovery directory>');
  console.log('Verified workspace copy',await copyWorkspace(source,destination));
}
