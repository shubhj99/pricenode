// Run with the local Electron binary. Uses only an in-memory workspace.
const assert = require('node:assert/strict');
const {mkdtempSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {app, BrowserWindow} = require('electron');

app.setPath('userData', mkdtempSync(join(tmpdir(), 'pricenode-planner-check-')));
app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  const {createStore, createApp} = await import('./server.mjs');
  const store = createStore(':memory:', {demo:true});
  store.seedDemo();
  store.upsert({
    sku:'CAL', name:'Calibration test SKU', category:'general', stock:100,
    velocity:10, target_velocity:10, base_paise:10000, cost_paise:4000, mrp_paise:12000
  });
  const plan = {
    name:'Overnight plan', sku:'CAL', category:'general', start_date:'2026-11-21',
    end_date:'2026-11-21', start_time:'22:00', end_time:'03:00', weekdays:[6],
    adjustment_pct:-5, priority:10
  };
  const server = createApp(store, 0, {workspace:'demo'});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const window = new BrowserWindow({
    show:false, webPreferences:{backgroundThrottling:false, contextIsolation:true, sandbox:true}
  });
  if (process.argv.includes('--block-calibration')) {
    window.webContents.session.webRequest.onBeforeRequest(
      {urls:['http://127.0.0.1:*/*']},
      (details, callback) => callback({cancel:details.url.endsWith('/calibration-ui.js')})
    );
  }
  try {
    const url = 'http://127.0.0.1:'+server.address().port;
    await window.loadURL(url);
    const run = script => window.webContents.executeJavaScript(`(async () => {
      const get = selector => document.querySelector(selector);
      const wait = async (label, ready) => {
        for(let i=0;i<100;i++){
          if(ready()) return;
          await new Promise(resolve=>setTimeout(resolve,50));
        }
        throw Error('Timed out waiting for '+label);
      };
      const selectFile = (selector,data) => {
        const transfer = new DataTransfer();
        transfer.items.add(new File([JSON.stringify(data)],'sales.json',{type:'application/json'}));
        get(selector).files = transfer.files;
      };
      ${script}
    })()`);
    const calibration = await run(`
      get('nav [data-view=planner]').click();
      await wait('calibration form',()=>get('#calibration-form'));
      const form=get('#calibration-form'), outcome=get('#calibration-outcome');
      const status=get('#calibration-status'), result=get('#calibration-result');
      get('#calibration-sku').value='CAL';
      get('#calibration-hours').value='5';
      get('#calibration-target').value='50';
      const rows=Array.from({length:98},(_,i)=>{
        const price=8000+(i%4)*1000;
        return {sku:'CAL',date:new Date(Date.UTC(2026,0,1+i)).toISOString().slice(0,10),
          units:240*(price/10000)**-1.5,price_paise:price,exposure_hours:24,
          stockout:false,promotion:false,synthetic:true};
      });
      async function submit(data, phrase){
        selectFile('#calibration-file',data);
        form.requestSubmit();
        await wait(phrase,()=>!form.querySelector('button').disabled&&status.textContent.includes(phrase));
      }
      await submit([], '70–1,000');
      if(!result.hidden)throw Error('Short history displayed a quote');
      await submit(rows.map((r,i)=>({...r,units:i?r.units:0})), 'zero-sale');
      if(!result.hidden)throw Error('Zero-sale history displayed a quote');
      await submit(rows.map(r=>({...r,price_paise:10000})), 'price variation');
      if(!result.hidden)throw Error('Flat price history displayed a quote');
      await submit(rows, 'Target reachable');
      if(result.hidden||!result.textContent.includes('₹100.00')||
        !result.textContent.includes('Holdout error')||!result.textContent.includes('Synthetic Demo')){
        throw Error('Reachable quote or provenance absent');
      }
      get('#calibration-target').value='95';
      await submit(rows, 'Target unreachable');
      if(result.hidden||!result.textContent.includes('No permitted quote')||!outcome.textContent.includes('price floor')){
        throw Error('Unreachable target is indistinguishable from an executable quote');
      }
      get('#calibration-target').value='5';
      await submit(rows,'Target met at the price ceiling');
      return !result.hidden;
    `);
    assert.equal(calibration, true);
    assert.equal(store.all().find(p=>p.sku==='CAL').current_paise, 10000);

    for (const name of ['Overnight A','Overnight B']) {
      const id = store.savePlan({...plan, name});
      store.approvePlan(id, 'UI check');
    }
    const planner = await run(`
      get('#planning-refresh').click();
      await wait('overnight status',()=>get('#plan-list').textContent.includes('Overnight · 22:00 to 03:00 next day IST'));
      if(!get('#plan-list').textContent.includes('Approved · evaluate in window'))throw Error('Approval semantics absent');
      get('#preview-at').value='2026-11-22T02:00';
      get('#preview-form').requestSubmit();
      await wait('overlap summary',()=>get('#preview-summary').textContent.includes('equal-priority overlaps'));
      if(!get('#preview-summary').textContent.includes('1 SKU held'))throw Error('Wrong overlap count');
      get('#preview-at').value='2026-11-22T03:00';
      get('#preview-form').requestSubmit();
      await wait('end time',()=>get('#preview-status').textContent.includes('03:00 IST'));
      return !get('#preview-summary').textContent.includes('equal-priority overlaps');
    `);
    assert.equal(planner, true);

    const series = await run(`
      get('nav [data-view=analytics]').click();
      await wait('inventory provenance',()=>get('#analytics-inventory-source')?.textContent==='Demo inventory snapshot');
      await wait('strategy inventory',()=>[...get('#strategy-sku').options].some(option=>option.value==='CAL'));
      get('#strategy-sku').value='CAL';
      const yesterday=new Date(Date.now()+19800000-86400000).toISOString().slice(0,10);
      selectFile('#strategy-history',[{sku:'CAL',date:yesterday,units:1,price_paise:10000,synthetic:true}]);
      get('#strategy-form').requestSubmit();
      await wait('comparison',()=>!get('#strategy-result').hidden);
      const text=get('.strategy-cards').textContent;
      return ['Synthetic Demo','Demo inventory snapshot','Projected/Assumed','1/1 SKUs recorded'].every(label=>text.includes(label));
    `);
    assert.equal(series, true);
    console.log('Planner UI passed: six calibration states, overnight overlap and exclusive end, three provenance labels.');
  } finally {
    window.destroy();
    server.close();
    store.close();
  }
  app.exit(0);
}).catch(error => {
  console.error(error);
  app.exit(1);
});
