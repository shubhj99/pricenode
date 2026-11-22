const q=s=>document.querySelector(s);
let setup=false,busy=false;
async function sign(body,path){
  if(busy)return;
  busy=true;
  const buttons=[...document.querySelectorAll('button')];
  buttons.forEach(b=>b.disabled=true);
  q('#sign-status').textContent='Signing in…';
  try{
    const response=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const result=await response.json();
    if(!response.ok)throw Error(result.error);
    location.replace('/');
  }catch(error){q('#sign-status').textContent=error.message;}
  finally{busy=false;buttons.forEach(b=>b.disabled=false);}
}
fetch('/api/auth').then(r=>r.json()).then(state=>{
  if(state.user){location.replace('/');return;}
  setup=state.setup;
  q('#sign-mode').textContent=state.workspace==='demo'?'Demo workspace · synthetic data':'Live Store · local retailer data';
  q('#demo-pick').hidden=state.workspace!=='demo';
  q('#sign-form').hidden=false;
  if(state.workspace==='demo')q('#sign-title').textContent='Sign in to Demo';
  q('#name-label').hidden=!setup;
  q('#name-label input').required=setup;
  q('#password-help').hidden=!setup;
  if(setup){q('#sign-title').textContent='Set up the first Manager';q('#sign-submit').textContent='Create Manager';q('[name=password]').autocomplete='new-password';}
}).catch(()=>q('#sign-status').textContent='Workspace connection failed. Reload to retry.');
q('#demo-pick').addEventListener('click',event=>{
  const button=event.target.closest('[data-role]');
  if(!button)return;
  const form=q('#sign-form');
  form.elements.username.value=button.dataset.username;
  form.elements.password.value='';
  form.elements.password.focus();
  for(const choice of q('#demo-pick').querySelectorAll('[data-role]'))
    choice.setAttribute('aria-pressed',String(choice===button));
});
q('#sign-form').addEventListener('submit',event=>{
  event.preventDefault();
  const body=Object.fromEntries(new FormData(event.currentTarget));
  event.currentTarget.elements.password.value='';
  sign(body,setup?'/api/auth/setup':'/api/auth/login');
});
