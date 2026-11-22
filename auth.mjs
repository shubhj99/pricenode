import {randomBytes,randomUUID,createHash,scryptSync,timingSafeEqual} from 'node:crypto';
const TTL=8*3600000;
const roles=new Set(['operator','manager','executive']);
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status});};
const digest=token=>createHash('sha256').update(token).digest('hex');
const identity=row=>row&&({id:row.id,username:row.username,display_name:row.display_name,role:row.role,active:!!row.active});
const userName=value=>typeof value==='string'?value.trim().toLowerCase():'';
const marker='pn_session';
const demoPassword='123456';
const demoAccounts=[
  ['operator@demo','Demo Operator','operator'],
  ['manager@demo','Demo Manager','manager'],
  ['exec@demo','Demo Executive','executive']
];
export function createAuth(db,workspace,transaction,audit){
  db.exec(`
    CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, display_name TEXT NOT NULL,
      role TEXT NOT NULL, password_hash TEXT NOT NULL, password_salt TEXT NOT NULL, active INTEGER NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),
      workspace TEXT NOT NULL,expires_at INTEGER NOT NULL,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
    CREATE TABLE IF NOT EXISTS login_limit(id INTEGER PRIMARY KEY CHECK(id=1),failures INTEGER NOT NULL,until_ms INTEGER NOT NULL);
  `);
  function add(input,demoSeed=false){
    const username=userName(input.username), name=String(input.display_name??'').trim(),role=input.role;
    const password=input.password;
    if(!/^[a-z0-9._@+-]{3,64}$/.test(username)||!name||name.length>100||!roles.has(role))
      fail('Enter a username, display name and valid role.');
    if(!(workspace==='demo'&&demoSeed&&password===demoPassword)&&
      (typeof password!=='string'||password.length<12||Buffer.byteLength(password)>72||!/[A-Za-z]/.test(password)||!/[0-9]/.test(password)))
      fail('Use 12 or more characters with letters and numbers, up to 72 UTF-8 bytes.');
    if(db.prepare('SELECT 1 FROM users WHERE username=?').get(username))fail('Username already exists.',409);
    const id=randomUUID(),salt=randomBytes(16);
    const hash=scryptSync(password,salt,64);
    db.prepare('INSERT INTO users VALUES(?,?,?,?,?,?,1,?)').run(id,username,name,role,hash.toString('hex'),salt.toString('hex'),new Date().toISOString());
    return identity(db.prepare('SELECT * FROM users WHERE id=?').get(id));
  }
  const hasUsers=()=>!!db.prepare('SELECT 1 FROM users LIMIT 1').get();
  if(workspace==='demo'){
    db.exec('CREATE TABLE IF NOT EXISTS demo_credentials(version INTEGER PRIMARY KEY)');
    if(!db.prepare('SELECT 1 FROM demo_credentials WHERE version=1').get()){
      transaction(()=>{
        for(const [username,display_name,role] of demoAccounts){
          const existing=db.prepare('SELECT id FROM users WHERE username=?').get(username);
          if(!existing){
            add({username,display_name,role,password:demoPassword},true);
            continue;
          }
          const salt=randomBytes(16),hash=scryptSync(demoPassword,salt,64);
          db.prepare('UPDATE users SET display_name=?,role=?,password_hash=?,password_salt=?,active=1 WHERE id=?')
            .run(display_name,role,hash.toString('hex'),salt.toString('hex'),existing.id);
          db.prepare('DELETE FROM sessions WHERE user_id=?').run(existing.id);
        }
        db.exec('INSERT INTO demo_credentials VALUES(1)');
      });
    }
  }
  function issue(user,res,req){
    const now=Date.now(),token=randomBytes(32).toString('hex');
    db.prepare('DELETE FROM sessions WHERE expires_at<=?').run(now);
    const previous=readToken(req);
    if(previous)db.prepare('DELETE FROM sessions WHERE token_hash=?').run(digest(previous));
    db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?)').run(digest(token),user.id,workspace,now+TTL,now);
    res.setHeader('Set-Cookie',marker+'='+token+'; HttpOnly; SameSite=Strict; Path=/; Max-Age='+TTL/1000);
    return identity(user);
  }
  function readToken(req){
    return req.headers.cookie?.match(/(?:^|;\s*)pn_session=([a-f0-9]{64})(?:;|$)/)?.[1];
  }
  function session(req){
    const value=readToken(req);
    if(!value)return null;
    return identity(db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id
      WHERE s.token_hash=? AND s.workspace=? AND s.expires_at>? AND u.active=1`).get(digest(value),workspace,Date.now()));
  }
  function login(body,res,req){
    const now=Date.now();
    if(workspace==='demo'&&body.demo_role){
      const username=demoAccounts.find(account=>account[2]===body.demo_role)?.[0];
      const row=typeof username==='string'&&db.prepare('SELECT * FROM users WHERE username=? AND active=1').get(username);
      if(!row)fail('Demo account unavailable.',401);
      return issue(row,res,req);
    }
    const gate=db.prepare('SELECT * FROM login_limit WHERE id=1').get();
    if(gate&&gate.until_ms>now&&gate.failures>=5)fail('Too many attempts. Try again in one minute.',429);
    const password=body.password;
    const acceptable=typeof password==='string'&&Buffer.byteLength(password)<=72;
    const row=db.prepare('SELECT * FROM users WHERE username=?').get(userName(body.username));
    const hash=scryptSync(acceptable?password:'',row?Buffer.from(row.password_salt,'hex'):Buffer.alloc(16),64);
    if(!acceptable||!row?.active||!timingSafeEqual(hash,Buffer.from(row.password_hash,'hex'))){
      const failures=(gate&&gate.until_ms>now?gate.failures:0)+1;
      db.prepare('INSERT OR REPLACE INTO login_limit VALUES(1,?,?)').run(failures,now+60000);
      fail('Invalid username or password.',401);
    }
    db.exec('DELETE FROM login_limit');
    return issue(row,res,req);
  }
  return {
    workspace,session,login,
    bootstrap(body,res,req){
      if(workspace==='demo')fail('Setup is unavailable in Demo.',403);
      return transaction(()=>{
        if(hasUsers())fail('Manager setup is already complete.',409);
        const user=add({...body,role:'manager'});
        audit('Manager initialized',user.username,user);
        return issue(user,res,req);
      });
    },
    status(req){return {workspace,setup:!hasUsers(),user:session(req)};},
    logout(req,res){
      const token=readToken(req);
      if(token)db.prepare('DELETE FROM sessions WHERE token_hash=?').run(digest(token));
      res.setHeader('Set-Cookie',marker+'=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    },
    list(){return db.prepare('SELECT id,username,display_name,role,active FROM users ORDER BY username').all().map(identity);},
    save(body,actor){return transaction(()=>{
      if(workspace==='demo')fail('Demo role accounts are fixed.',403);
      if(!body.id){
        const user=add(body);
        audit('User added',user.username,actor);
        return user;
      }
      const row=db.prepare('SELECT * FROM users WHERE id=?').get(body.id);
      if(!row)fail('User does not exist.',404);
      if(actor.id===row.id)fail('Use a different manager to change this account.',409);
      const role=body.role??row.role, active=body.active??!!row.active;
      if(!roles.has(role)||typeof active!=='boolean')fail('Choose a valid role and account state.');
      if(row.role==='manager'&&row.active&&(!active||role!=='manager')&&
        db.prepare("SELECT COUNT(*) n FROM users WHERE role='manager' AND active=1").get().n<=1)fail('Keep at least one active Manager.',409);
      let hash=row.password_hash,salt=row.password_salt;
      if(body.password!==undefined){
        if(typeof body.password!=='string'||body.password.length<12||Buffer.byteLength(body.password)>72||
          !/[A-Za-z]/.test(body.password)||!/[0-9]/.test(body.password))fail('Use a strong replacement password.');
        const bytes=randomBytes(16);
        salt=bytes.toString('hex');
        hash=scryptSync(body.password,bytes,64).toString('hex');
      }
      db.prepare('UPDATE users SET role=?,active=?,password_hash=?,password_salt=? WHERE id=?').run(role,+active,hash,salt,row.id);
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(row.id);
      audit('User access updated',row.username,actor);
    });}
  };
}

