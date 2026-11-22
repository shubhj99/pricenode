import {app,BrowserWindow,Menu,dialog,session} from 'electron';
import {join,resolve,sep} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdirSync,mkdtempSync,appendFileSync,writeFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {createApp,createStore} from '../server.mjs';

const smoke=process.argv.includes('--smoke-test');
if(smoke)app.disableHardwareAcceleration();
const custom=process.argv.find(x=>x.startsWith('--test-data-dir='));
if(smoke||custom&&!app.isPackaged){
  const normal=resolve(app.getPath('userData')).toLowerCase();
  const target=custom?resolve(custom.slice('--test-data-dir='.length)):mkdtempSync(join(tmpdir(),'pn-smoke-'));
  const normalized=target.toLowerCase();
  if(smoke&&(normalized===normal||normalized.startsWith(normal+sep)))throw Error('Smoke-test data must be outside the active PriceNode workspace.');
  mkdirSync(target,{recursive:true});
  app.setPath('userData',target);
}
const locked=app.requestSingleInstanceLock();
if(!locked)app.quit();
let window,server,store,closing=false;
app.on('second-instance',()=>{if(window){if(window.isMinimized())window.restore();window.focus();}});
app.on('window-all-closed',()=>app.quit());
app.on('before-quit',()=>{if(closing)return;closing=true;server?.close();try{store?.close();}catch{}});
if(locked)app.whenReady().then(async()=>{
  const dataDir=app.getPath('userData');mkdirSync(dataDir,{recursive:true});
  const log=message=>appendFileSync(join(dataDir,'desktop.log'),new Date().toISOString()+' '+message+'\n');
  process.on('uncaughtException',e=>{log(e.stack||String(e));dialog.showErrorBox('PriceNode error','An unexpected error occurred. Close and restart PriceNode. See desktop.log in the application data folder.');app.exit(1);});
  try{
    const choice=smoke?0:(await dialog.showMessageBox({type:'question',title:'PriceNode · internal test',message:'Choose your workspace',detail:'Demo contains synthetic data. Live Store opens your separate local retailer database. Price changes are applied manually in the store.',buttons:['Demo workspace','Live Store','Cancel'],defaultId:0,cancelId:2})).response;
    if(choice===2){app.quit();return;}
    const mode=choice===0?'demo':'live';
    store=createStore(join(dataDir,mode,'store.sqlite'),{live:mode==='live',demo:mode==='demo',pilot:true});
    if(mode==='demo'){const empty=!store.all().length;store.seedDemo();if(empty)store.evaluate('Synthetic demo opening inventory');}
    const token=randomBytes(32).toString('hex');
    server=createApp(store,0,{token,live:mode==='live',workspace:mode,recoveryRoot:join(dataDir,'recovery',mode)});
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
    const origin=`http://127.0.0.1:${server.address().port}`;
    const partition='pricenode-'+mode;
    const desktopSession=session.fromPartition(partition);
    desktopSession.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
    desktopSession.webRequest.onBeforeSendHeaders((details,callback)=>{if(new URL(details.url).origin===origin)details.requestHeaders['X-PriceNode-Token']=token;callback({requestHeaders:details.requestHeaders});});
    desktopSession.webRequest.onBeforeRequest((details,callback)=>callback({cancel:new URL(details.url).origin!==origin&&!details.url.startsWith('devtools:')}));
    desktopSession.on('will-download',(_event,item)=>{item.setSaveDialogOptions({title:'Save PriceNode export',defaultPath:join(app.getPath('downloads'),item.getFilename())});});
    Menu.setApplicationMenu(Menu.buildFromTemplate([{label:'PriceNode',submenu:[{label:'Switch workspace',click:()=>{app.relaunch();app.quit();}},{label:'About this internal build',click:()=>dialog.showMessageBox(window,{message:'PriceNode '+app.getVersion()+' · '+mode.toUpperCase(),detail:'Unsigned internal test. Store data: '+join(dataDir,mode)+'\nObserved POS CSV is supported in Live Store. Device execution remains manual.'})},{type:'separator'},{role:'quit'}]},{label:'Edit',submenu:[{role:'undo'},{role:'redo'},{type:'separator'},{role:'cut'},{role:'copy'},{role:'paste'},{role:'selectAll'}]},{label:'View',submenu:[{role:'reload'},{role:'resetZoom'},{role:'zoomIn'},{role:'zoomOut'},{role:'togglefullscreen'}]}]));
    window=new BrowserWindow({width:1440,height:1000,minWidth:840,minHeight:640,show:!smoke,title:`PriceNode · ${mode==='demo'?'DEMO':'LIVE STORE'} · Internal test`,webPreferences:{partition,backgroundThrottling:!smoke,nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true}});
    window.on('page-title-updated',e=>e.preventDefault());
    window.webContents.setWindowOpenHandler(({url})=>{if(url===origin+'/original-demo.html')window.loadURL(url);return {action:'deny'};});
    window.webContents.on('will-navigate',(event,url)=>{if(new URL(url).origin!==origin)event.preventDefault();});
    window.webContents.on('render-process-gone',(_e,details)=>{log('Renderer exited: '+details.reason);if(!closing)dialog.showErrorBox('PriceNode stopped','Restart the application. Saved records remain in the workspace database.');});
    await window.loadURL(origin);
    window.setTitle(`PriceNode · ${mode==='demo'?'DEMO':'LIVE STORE'} · Internal test`);
    log('Started '+mode+' workspace, version '+app.getVersion());
    if(smoke){
      // Internal build validation runs in an isolated test-data directory, never a store database.
      const response=await fetch(origin+'/api/state');if(response.status!==403)throw Error('Unauthenticated desktop API was accessible');
      const headers={'X-PriceNode-Token':token,'Content-Type':'application/json'};
      const unauthenticated=await fetch(origin+'/api/state',{headers});
      if(unauthenticated.status!==401)throw Error('Desktop role session required');
      const switchRole=async(role,selector)=>{
        const timeout=Date.now()+15000;
        let result=false;
        while(!result&&Date.now()<timeout){
          result=await window.webContents.executeJavaScript('!!document.querySelector('+JSON.stringify(selector)+')');
          if(!result)await new Promise(r=>setTimeout(r,100));
        }
        if(!result)throw Error('Role control unavailable for '+role);
        const navigation=new Promise(resolve=>window.webContents.once('did-finish-load',resolve));
        await window.webContents.executeJavaScript('document.querySelector('+JSON.stringify(selector)+').click(); void 0;');
        let timer;
        try{await Promise.race([navigation,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Role switch timed out')),15000);})]);}
        finally{clearTimeout(timer);}
      };
      const sessionCookie=async()=>{
        const cookies=await desktopSession.cookies.get({url:origin+'/api/state',name:'pn_session'});
        if(!cookies[0]?.httpOnly)throw Error('Expected HttpOnly workspace cookie');
        return 'pn_session='+cookies[0].value;
      };
      const checkRole=async role=>{
        headers.Cookie=await sessionCookie();
        const profile=await(await fetch(origin+'/api/auth',{headers})).json();
        if(profile.user?.role!==role)throw Error('Role switch returned incorrect role');
      };
      await window.webContents.executeJavaScript(`(async()=>{
        const deadline=Date.now()+10000;
        while(document.querySelector('#demo-pick').hidden&&Date.now()<deadline)await new Promise(r=>setTimeout(r,50));
        const button=document.querySelector('#demo-pick [data-role=operator]');
        button.click();
        const form=document.querySelector('#sign-form');
        if(form.hidden||form.elements.username.value!=='operator@demo')throw Error('Demo credential picker unavailable');
        form.elements.password.value='123456';
      })()`);
      await switchRole('operator','#sign-submit');
      await checkRole('operator');
      const operatorDenied=await fetch(origin+'/api/decide',{method:'POST',headers,body:'{}'});
      if(operatorDenied.status!==403)throw Error('Operator approval was not denied');
      await switchRole('executive','#demo-switch [data-role=executive]');
      await checkRole('executive');
      const executiveDenied=await fetch(origin+'/api/export',{headers});
      if(executiveDenied.status!==403)throw Error('Executive operational export was not denied');
      await switchRole('manager','#demo-switch [data-role=manager]');
      await checkRole('manager');

      const analytics=await(await fetch(origin+'/api/analytics',{headers})).json();
      if(analytics.scopes.all.sku_count<500)throw Error('Unexpected isolated demo product count');
      const planning=await(await fetch(origin+'/api/planning',{headers})).json();
      if(planning.timezone!=='Asia/Kolkata'||planning.integration.live_execution!==false)throw Error('Planning safety contract failed');
      const preview=await(await fetch(origin+'/api/plans/preview',{headers})).json();if(preview.rows.length!==analytics.scopes.all.sku_count)throw Error('Planning preview failed');
      const synthetic=await(await fetch(origin+'/api/synthetic?seed=42&days=28',{headers})).json();if(!synthetic.provenance.synthetic||synthetic.observations.length!==34*28)throw Error('Synthetic lab failed');
      await window.webContents.executeJavaScript("new Promise((resolve,reject)=>{const started=Date.now();const poll=()=>{if(document.querySelector('#analytics-content')?.textContent.includes('SKU signals'))return resolve(true);if(Date.now()-started>15000)return reject(Error('Analytics did not render'));setTimeout(poll,100);};poll();})");
      const strategyRendered=await window.webContents.executeJavaScript(`(async()=>{
        const waitFor=async selector=>{
          const end=Date.now()+12000;
          while(Date.now()<end){const el=document.querySelector(selector);if(el)return el;await new Promise(r=>setTimeout(r,50));}
          throw Error('Strategy Studio control unavailable: '+selector);
        };
        await waitFor('#mc-trends:not([hidden]) #mc-chart polyline');
        const period=await waitFor('#mc-period');
        period.value='0';
        period.dispatchEvent(new Event('change'));
        if(document.querySelectorAll('#mc-days tr').length!==180||document.querySelectorAll('#mc-chart polyline').length!==3)throw Error('Expected 180 daily totals and three sales trends');
        const sample=await waitFor('#mc-example:not([hidden])');
        sample.click();
        if(document.querySelector('#mc-sku').value!=='DEMO-PERISHABLE-C01-1'||!document.querySelector('#mc-url').value.startsWith('https://bbnow.bigbasket.com/pd/'))throw Error('Market demo listing unavailable');
        const run=await waitFor('#strategy-run:not([disabled])');
        document.querySelector('nav [data-view=analytics]').click();
        document.querySelector('#strategy-add').click();
        const rule=await waitFor('.strategy-rule');
        rule.querySelector('[name=variable]').value='stock_units';
        rule.querySelector('[name=variable]').dispatchEvent(new Event('change'));
        rule.querySelector('[name=threshold]').value='0';
        const t=new Date(Date.now()+19800000-86400000).toISOString().slice(0,10);
        const sku=document.querySelector('#strategy-sku').options[1].value;
        document.querySelector('#strategy-sku').value=sku;
        const file=new DataTransfer();
        file.items.add(new File([JSON.stringify([{sku,date:t,units:2,price_paise:10000}])],'sales.json'));
        document.querySelector('#strategy-history').files=file.files;
        run.click();
        await waitFor('#strategy-result:not([hidden])');
        const text=document.querySelector('.strategy-cards').textContent;
        if(!text.includes('1/1 SKUs recorded')||!text.includes('projected revenue'))throw Error('Strategy time-series comparison missing');
        const canvas=document.querySelector('.strategy canvas');
        if(!canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data.some(x=>x>0))throw Error('Strategy chart blank');
        return true;
      })()`);
      const marketStates=await window.webContents.executeJavaScript(`(async()=>{
        const $=selector=>document.querySelector(selector);
        $('nav [data-view=decisions]').click();
        $('#mc-example').click();
        const original=window.fetch;
        const quote={id:1,sku:$('#mc-sku').value,url:$('#mc-url').value,retailer:'BB Now',
          title:'Amul Unsalted Butter 100 g Carton',price_paise:4800,recommended_paise:2100,
          observed_at:new Date(Date.now()-899000).toISOString(),expires_at:new Date(Date.now()+1000).toISOString(),
          advice_state:'current',reason:'Demo fixture'};
        let failure;
        window.fetch=(path,...args)=>{
          if(path==='/api/market/scan')return Promise.resolve(failure?
            Response.json({code:failure,error:'Fixture failure'},{status:failure==='MARKET_PARSE'?422:502}):
            Response.json({observation:quote}));
          if(path==='/api/market')return Promise.resolve(Response.json({observations:[quote],sources:[]}));
          return original(path,...args);
        };
        const submit=async()=>{
          $('#mc-match').checked=true;
          $('#mc-scan').requestSubmit();
          const end=Date.now()+4000;
          while($('#mc-scan').hasAttribute('aria-busy')&&Date.now()<end)await new Promise(r=>setTimeout(r,25));
          if($('#mc-scan').hasAttribute('aria-busy'))throw Error('Market fixture scan did not finish');
        };
        try{
          await submit();
          if($('#mc-feedback').dataset.status!=='current'||!$('#mc-offer').textContent.includes('Suggested price'))throw Error('Missing active market advice');
          await new Promise(r=>setTimeout(r,1125));
          if($('#mc-feedback').dataset.status!=='expired'||$('#mc-offer').textContent.includes('Suggested price')||!$('#mc-quotes').textContent.includes('Advice expired'))throw Error('Expired market advice remained visible');
          quote.expires_at=new Date(Date.now()+900000).toISOString();
          $('#mc-url').value=quote.url.replace('bbnow.bigbasket.com','BBNOW.BIGBASKET.COM:443');
          for(const [code,message] of [['MARKET_BLOCKED','HTTP 403'],['MARKET_NETWORK','connection failed'],['MARKET_PARSE','could not be verified']]){
            failure=code;
            await submit();
            if(!$('#mc-scan-status').textContent.includes(message)||!$('#mc-offer').hidden||!$('#mc-quotes').textContent.includes('Advice unavailable'))throw Error('Market failure state missing for '+code);
          }
          return true;
        }finally{window.fetch=original;}
      })()`);
      const layoutChecks=[];
      for(const [width,height] of [[1440,900],[1280,800],[390,844]]){
        window.setMinimumSize(1,1);
        window.setContentSize(width,height);
        const layout=await window.webContents.executeJavaScript(`(async()=>{
          const $=selector=>document.querySelector(selector);
          await document.fonts.ready;
          for(const name of ['overview','inventory','decisions','activity','analytics','planner']){
            $('nav [data-view='+name+']').click();
            if($('#'+name).hidden||!$('nav [data-view='+name+'][aria-current=page]'))throw Error('View did not open: '+name);
            if(document.documentElement.scrollWidth>innerWidth+1){
              const overflow=[...document.querySelectorAll('#'+name+' *')].filter(e=>e.getBoundingClientRect().right>innerWidth+1&&!e.closest('.table-wrap')).slice(0,4).map(e=>e.tagName+'.'+e.className);
              throw Error('Page overflow in '+name+' at '+innerWidth+' ('+overflow.join(', ')+')');
            }
          }
          $('nav [data-view=overview]').click();
          $('#category-cards [data-category=apparel]').click();
          if($('#category-filter').value!=='apparel'||$('#category-segments [aria-pressed=true]').dataset.category!=='apparel')throw Error('Category controls diverged');
          if(!$('#products').textContent.includes('DEMO-APPAREL')||$('#products').textContent.includes('DEMO-PHARMA'))throw Error('Inventory filter diverged');
          if($('#analytics-content').textContent.includes('DEMO-PHARMA'))throw Error('Analytics filter diverged');
          if(!$('#decisions a[download]').getAttribute('href').endsWith('category=apparel'))throw Error('Price export scope diverged');
          if(!$('#execution-scope').textContent.includes('Apparel')||!$('#workspace-mode').textContent.includes('DEMO WORKSPACE'))throw Error('Price handoff scope or demo identity missing');
          $('#category-segments [data-category=all]').click();
          if(!document.fonts.check('14px Inter')||!document.fonts.check('30px "Instrument Serif"')||!document.fonts.check('14px "IBM Plex Mono"'))throw Error('A bundled font failed to load');
          window.scrollTo(0,0);
          const fold=$('.engine-card').getBoundingClientRect().bottom;
          const worklist=$('.attention').getBoundingClientRect().bottom;
          if(innerWidth>=1200&&Math.max(fold,worklist)>innerHeight)throw Error('Overview worklist below fold at '+innerWidth);
          return {width:innerWidth,height:innerHeight,engine_bottom:Math.round(fold),worklist_bottom:Math.round(worklist)};
        })()`);
        layoutChecks.push(layout);
        if(width>=1200){
          const picture=await window.webContents.capturePage();
          writeFileSync(join(dataDir,'overview-'+width+'.png'),picture.toPNG());
        }
      }
      const isolation=await window.webContents.executeJavaScript("typeof require === 'undefined' && typeof process === 'undefined'");
      if(!isolation)throw Error('Renderer has Node access');
      const result={ok:true,electron:process.versions.electron,node:process.versions.node,sqlite:process.versions.sqlite,sku_count:analytics.scopes.all.sku_count,renderer_isolated:isolation,api_requires_token:true,role_switching:true,calendar_preview_rows:preview.rows.length,layout_checks:layoutChecks,strategy_comparison_rendered:strategyRendered,market_states:marketStates,synthetic_rows:synthetic.observations.length,live_hardware_execution:false,userData:dataDir,packaged:app.isPackaged};
      writeFileSync(join(dataDir,'smoke-result.json'),JSON.stringify(result,null,2));
      log('Smoke test passed');app.quit();
    }
  }catch(e){log(e.stack||String(e));if(smoke){writeFileSync(join(dataDir,'smoke-error.txt'),e.stack||String(e));app.exit(1);}else{dialog.showErrorBox('PriceNode could not start',e.message);app.quit();}}
});
