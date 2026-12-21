// Use an isolated Electron profile for both the raw import and saved-project checks.
// node tests/public-cases.cjs [path to app executable] [--generate]
'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const assert=require('node:assert/strict');
const {_electron}=require('playwright');
const W=require('../workspace');
const N=require('../network');

const cases=[
  ['ihp','ind_ct_n2_d82_w4_s4_ihp-sg13g2.s3p',32,80,60,'−3.45 dB','0.0045037'],
  ['sky130','sky130-from-spice.s4p',5,20,10,'−6.03 dB','0.00028155']
];
async function run() {
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'t-coil-public-'));
  const generate=process.argv.includes('--generate');
  const executablePath=process.argv[2] && process.argv[2]!=='--generate'?path.resolve(process.argv[2]):undefined;
  const args=['--user-data-dir='+temp];
  if (!executablePath) args.push(path.resolve(__dirname,'..'));
  let app;
  try {
    app=await _electron.launch({args,executablePath,timeout:20000});
    const page=await app.firstWindow({timeout:15000});
    page.setDefaultTimeout(6000);
    const click=id=>page.click('#'+id);
    const mock=file=>app.evaluate(({dialog},p)=>{
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[p]});
      dialog.showSaveDialog=async()=>({canceled:false,filePath:p});
    },file);
    for (const [id,name,cursor,end,high,reading,rms] of cases) {
      const dir=path.join(__dirname,'../examples',id);
      const json=path.join(dir,'compare.json');
      if (id==='sky130') {
        await click('sClear');
        await click('examples');
        await click('reset');
      }
      await click('calibrated');
      await click('pin');
      await click('sImport');
      await page.setInputFiles('#sFile',path.join(dir,name));
      await page.waitForSelector('#sApply:enabled');
      await page.selectOption('#sMid','2');
      assert.equal(await page.inputValue('#sOut'),'1');
      if (id==='sky130') assert.equal(await page.inputValue('#rail3'),'short');
      await click('sApply');
      await page.fill('#target',String(cursor));
      await page.selectOption('#end',String(end));
      await click('sFit');
      await page.waitForSelector('#fitApply:enabled');
      assert.ok((await page.innerText('#fitStats')).includes(rms));
      await page.screenshot({path:'output/playwright/'+id+'-extraction.png',scale:'css'});
      await click('fitApply');
      assert.ok((await page.locator('#readings tr').last().innerText()).includes(reading));
      const saved=path.join(temp,id+'.json');
      await mock(saved);
      await click('save');
      await page.getByText('已保存方案。').waitFor();
      const state=W.parse(await fs.readFile(saved,'utf8'));
      assert.deepEqual(state.network.order,[0,2,1]);
      assert.equal(state.p.target,cursor);
      assert.equal(state.network.text,await fs.readFile(path.join(dir,name),'utf8'));
      // Open with the visible band ending at the last supported file frequency.
      state.zoom=4;
      state.left=W.position(state.p,high)-1/state.zoom;
      if (generate) await fs.writeFile(json,W.serialize(state)+'\n');
      const fixture=W.parse(await fs.readFile(json,'utf8'));
      assert.deepEqual(fixture.network,state.network);
      assert.ok(Math.abs(fixture.p.l-state.p.l)<1e-4);
      assert.ok(Math.abs(N.overlay(fixture.network,fixture.p).point(cursor).gain-
        N.overlay(state.network,state.p).point(cursor).gain)<1e-9);
      await click('sClear');
      await mock(json);
      await click('open');
      await page.waitForSelector('#sourceBar:not([hidden])');
      await page.getByText('已打开方案，可撤销。').waitFor();
      assert.ok((await page.locator('#readings tr').last().innerText()).includes(reading));
      for (const tab of ['gain','transfer']) {
        await page.click('[data-tab='+tab+']');
        if(id==='ihp' && tab==='transfer') {
          assert.match(await page.locator('#readings tr').last().innerText(),/22.75 GHz · \+8.46 dB/);
        }
        const graph=path.join(temp,id+tab+'.svg');
        await mock(graph);
        await click('export');
        await click('exportView');
        await page.getByText('已导出 SVG。').waitFor();
        await fs.access(graph).catch(async()=>{
          // The previous export notice may still be visible during the next write.
          await page.waitForTimeout(100);
        });
        const svg=await fs.readFile(graph,'utf8');
        assert.match(svg,/S 参数/);
        assert.ok(!/NaN|Infinity/.test(svg));
        if (generate) await fs.writeFile(path.join(dir,tab==='gain'?'comparison.svg':'transfer.svg'),svg);
      }
      console.log('PASS',id,'file import, port map, fit, calibrated model, project roundtrip and both SVGs');
    }
    assert.deepEqual(await page.pageErrors(),[]);
  } finally {
    await app?.close();
    await fs.rm(temp,{recursive:true,force:true,maxRetries:3});
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
