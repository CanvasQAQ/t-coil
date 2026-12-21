// node tests/fit-ui.cjs [dist/mac-arm64/T-coil.app/Contents/MacOS/T-coil]
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {_electron}=require('playwright');

async function check(app) {
  const page=await app.firstWindow();
  page.setDefaultTimeout(8000);
  const shot=name=>page.screenshot({path:'output/playwright/fit-'+name+'.png',scale:'css'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const example=async (prefix,name)=>{
    await app.evaluate(({Menu},prefix)=>{
      const menu=Menu.getApplicationMenu().items.find(item=>item.label==='示例');
      menu.submenu.items.find(item=>item.label.startsWith(prefix)).click();
    },prefix);
    await page.locator('#sourceName',{hasText:name}).waitFor();
  };
  const ready=()=>page.waitForSelector('#fitApply:enabled');
  await page.waitForSelector('#chart circle');
  await assert.rejects(()=>page.evaluate(()=>window.desktop.exampleProject('../desktop')),/未知示例/);
  await example('IHP','ihp-sg13g2');
  await page.click('#sFit');
  await ready();
  assert.ok(await page.isChecked('#fitCompare'));
  assert.equal(await page.getAttribute('#fitIndependent','aria-pressed'),'true');
  assert.equal(await page.inputValue('#fitHighB'),'30');
  assert.match(await page.innerText('#fitStats'),/全文件 RMS.*A 0\.00278.*B 0\.00759/);
  assert.equal(await page.locator('#fitRows tr').count(),13);
  assert.equal(await page.locator('#fitRows [data-param=c12] .weak').count(),1);
  await shot('ihp');
  await page.click('#fitSummary');
  assert.match(await page.innerText('#fitPairs'),/ρ = -0.9/);
  await page.locator('#fitMethod').scrollIntoViewIfNeeded();
  await shot('diagnostics');
  await page.click('#selectFitB');
  assert.match(await page.innerText('#fitApply'),/应用 B/);
  await page.click('#fitApply');
  await page.click('#parasitics > summary');
  assert.ok(+await page.inputValue('#c12')>9);
  assert.equal(await page.inputValue('#cm'),'180');
  assert.equal(await page.inputValue('#rl'),'50');
  await page.click('#undo');
  assert.ok(+await page.inputValue('#c12')<3);
  await page.click('#redo');
  await page.reload();
  await page.waitForSelector('#sourceBar:not([hidden])');
  await page.click('#parasitics > summary');
  assert.ok(+await page.inputValue('#c12')>9);
  await page.click('#sFit');
  await ready();
  assert.equal(await page.getAttribute('#selectFitB','aria-pressed'),'true');
  await page.click('#fitClose');
  await page.click('#undo');
  await page.click('[data-tab=model]');
  await page.waitForSelector('#extraBridges');
  await shot('diagram');
  await page.locator('#c13').scrollIntoViewIfNeeded();
  await shot('editor');
  const saved=await page.inputValue('#c13');
  await page.click('[data-caps=simple]');
  assert.ok(!await page.isVisible('#extraBridges'));
  await page.click('[data-caps=independent]');
  assert.equal(await page.inputValue('#c13'),saved);
  await example('SKY130','sky130-from-spice');
  await page.click('#sFit');
  await ready();
  assert.ok(await page.isChecked('#lock-r1'));
  assert.ok(await page.isChecked('#lock-r2'));
  assert.equal(await page.inputValue('#value-r1'),'1.906');
  assert.equal(await page.inputValue('#value-r2'),'2.245');
  await shot('sky');
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(900,640));
  await page.waitForFunction(()=>innerWidth<=900);
  await shot('small');
  await page.fill('#value-r1','-1');
  assert.ok(await page.isDisabled('#fitApply'));
  await page.click('#fitRun');
  assert.match(await page.innerText('#fitWarning'),/锁定值/);
  await page.fill('#value-r1','50');
  await page.fill('#value-r2','10');
  await page.click('#fitRun');
  await page.locator('#fitWarning',{hasText:'目标总阻'}).waitFor();
  assert.ok(await page.isDisabled('#fitApply'));
  await page.fill('#value-r2','2.245');
  await page.fill('#value-r1','1.92');
  await page.click('#fitRun');
  await ready();
  assert.match(await page.innerText('tr[data-param=r1]'),/1\.92/);
  await page.click('#fitApply');
  await page.click('#losses > summary');
  assert.match(await page.innerText('#resistors'),/1\.92/);
  await page.click('#sFit');
  await ready();
  assert.equal(await page.inputValue('#value-r1'),'1.92');
  await page.click('#fitSimple');
  await ready();
  assert.equal(await page.locator('#fitRows tr').count(),9);
  await page.uncheck('#fitCompare');
  await ready();
  assert.equal(await page.isVisible('#fitColumnB'),false);
  await page.click('#fitClose');
  assert.ok(await page.isVisible('#independentCaps'));
  assert.deepEqual(errors,[]);
}
(async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'t-coil-fit-'));
  const executablePath=process.argv[2]&&path.resolve(process.argv[2]);
  const args=['--user-data-dir='+dir];
  if(!executablePath) args.push(path.join(__dirname,'..'));
  try {
    const app=await _electron.launch({args,executablePath,timeout:20000});
    try {await check(app);}
    finally {await app.close();}
  } finally {
    await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
  }
  console.log('PASS independent fit, public examples, A/B, locks, diagnostics, undo and restored draft');
})().catch(e=>{console.error(e);process.exitCode=1;});
