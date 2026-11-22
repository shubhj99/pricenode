import {DatabaseSync,backup} from 'node:sqlite';
import {createHash,randomUUID,timingSafeEqual} from 'node:crypto';
import {mkdtemp,readFile,writeFile,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const hash=data=>createHash('sha256').update(data).digest();
const invalid=message=>{throw Object.assign(Error(message),{status:400});};
export const restoreLimit=64*1024*1024;
export function markWorkspace(db,mode){
  db.exec('CREATE TABLE IF NOT EXISTS workspace_identity(id INTEGER PRIMARY KEY CHECK(id=1),mode TEXT NOT NULL)');
  db.prepare('INSERT OR IGNORE INTO workspace_identity VALUES(1,?)').run(mode);
  if(db.prepare('SELECT mode FROM workspace_identity').get().mode!==mode)throw Error('Workspace database mode mismatch');
}
export async function workspaceSnapshot(db,mode){
  const tmp=await mkdtemp(join(tmpdir(),'pn-snapshot-'));
  try{
    const file=join(tmp,'store.sqlite');
    await backup(db,file);
    // Session cookies must not become reusable after a recovery.
    const copy=new DatabaseSync(file);
    try{copy.exec('DELETE FROM sessions; PRAGMA journal_mode=DELETE');}finally{copy.close();}
    const bytes=await readFile(file);
    return {format:'pricenode-sqlite-1',workspace:mode,sha256:hash(bytes).toString('hex'),database:bytes.toString('base64')};
  }finally{await rm(tmp,{recursive:true,force:true});}
}
export async function stageWorkspace(snapshot,db,mode,root){
  if(snapshot?.format!=='pricenode-sqlite-1'||snapshot.workspace!==mode||
    typeof snapshot.database!=='string'||snapshot.database.length>restoreLimit||
    typeof snapshot.sha256!=='string'||!/^[a-f0-9]{64}$/.test(snapshot.sha256))invalid('Choose a snapshot from the same workspace type.');
  const bytes=Buffer.from(snapshot.database,'base64');
  if(!timingSafeEqual(hash(bytes),Buffer.from(snapshot.sha256,'hex')))invalid('Snapshot SHA-256 did not match.');
  const tmp=await mkdtemp(join(tmpdir(),'pn-restore-'));
  try{
    const file=join(tmp,'store.sqlite');
    await writeFile(file,bytes,{flag:'wx'});
    let copy;
    let counts;
    try{
      copy=new DatabaseSync(file,{readOnly:true});
      if(copy.prepare('PRAGMA integrity_check').get().integrity_check!=='ok'||copy.prepare('PRAGMA foreign_key_check').get()||
        copy.prepare('SELECT mode FROM workspace_identity').get()?.mode!==mode||
        !copy.prepare("SELECT id FROM users WHERE role='manager' AND active=1 LIMIT 1").get())throw Error('Workspace validation failed');
      const names=['products','proposals','audit','users','sku_batches','actual_sales','market_observations','demo_sales'];
      counts=Object.fromEntries(names.filter(table=>copy.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))
        .map(table=>[table,copy.prepare('SELECT COUNT(*) n FROM '+table).get().n]));
    }catch{invalid('Snapshot failed workspace integrity or manager-access checks.');}finally{copy?.close();}
    await mkdir(root,{recursive:true});
    const id=randomUUID(),folder=join(root,'restore-'+id);
    await mkdir(folder);
    const rollback=await workspaceSnapshot(db,mode);
    await writeFile(join(folder,'rollback.pnbackup'),JSON.stringify(rollback),{flag:'wx'});
    await writeFile(join(folder,'store.sqlite'),bytes,{flag:'wx'});
    return {id,sha256:snapshot.sha256,counts};
  }finally{await rm(tmp,{recursive:true,force:true});}
}
