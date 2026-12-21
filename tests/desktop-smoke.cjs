// node tests/desktop-smoke.cjs [dist/mac-arm64/T-coil.app/Contents/MacOS/T-coil]
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright');

async function check(app, dir) {
  const page = await app.firstWindow({ timeout: 15000 });
  const errors = [];
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(5000);
  await page.waitForLoadState('domcontentloaded');
  const entry = page.url();
  assert.match(entry, /^file:.*\/index\.html$/);
  const state = await app.evaluate(({ app, BrowserWindow }) => {
    const prefs = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences();
    return {
      profile: app.getPath('userData'), packaged: app.isPackaged,
      sandbox: prefs.sandbox, isolated: prefs.contextIsolation, node: prefs.nodeIntegration
    };
  });
  assert.equal(await fs.realpath(state.profile), await fs.realpath(dir));
  assert.equal(state.packaged, Boolean(process.argv[2]));
  assert.equal(state.sandbox, true);
  assert.equal(state.isolated, true);
  assert.equal(state.node, false);
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
  assert.equal(await page.evaluate(() => window.desktop.platform), process.platform);

  // Dialogs can only pick files inside this run's temporary profile.
  const choose = name => app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: !file, filePaths: file ? [file] : [] });
    dialog.showSaveDialog = async (_win, options) => {
      globalThis.testDefaultPath = options.defaultPath;
      return { canceled: !file, filePath: file };
    };
  }, name ? path.join(dir, name) : null);
  const read = () => page.evaluate(() => window.desktop.openProject());
  const save = text => page.evaluate(value => window.desktop.saveProject(value), text);
  const exportSvg = () => page.evaluate(() => window.desktop.saveSvg('<svg/>', '../curve.svg'));
  await page.waitForSelector('#chart circle').catch(async error=>{
    console.error('Renderer errors',errors,await page.pageErrors(),await page.consoleMessages());
    console.error(await page.evaluate(()=>({
      size:[innerWidth,innerHeight], body:document.body.innerText.slice(0,240),
      scripts:[typeof Circuit,typeof Workspace,typeof Plot,typeof render]
    })));
    throw error;
  });
  assert.match(await page.innerText('#readings'),/38.66 GHz · −1.98 dB/);
  await page.screenshot({path:'output/playwright/electron.png',scale:'css'});
  await page.click('button[data-tab=transfer]');
  await page.click('#readings [data-key=difference]');
  assert.match(await page.innerText('#reading'),/1\.526.*Vs = 1 V/);
  await page.mouse.move(0,0);
  await page.screenshot({path:'output/playwright/electron-difference.png',scale:'css'});
  await choose('difference.svg');
  await page.click('#export');
  await page.click('#exportView');
  await page.getByText('已导出 SVG。').waitFor();
  assert.match(await fs.readFile(path.join(dir,'difference.svg'),'utf8'),/Vs = 1 V，Rs = 50 Ω/);
  await page.click('#readings [data-key=transfer]');
  await page.click('button[data-tab=gain]');
  await app.evaluate(({ Menu }) => {
    const examples = Menu.getApplicationMenu().items.find(item => item.label === '示例');
    examples.submenu.items.find(item => item.label === '终端位置对比').click();
  });
  await page.getByText(/较参考 \+5.15 dB/).waitFor();
  await page.screenshot({path:'output/playwright/electron-termination.png',scale:'css'});
  await page.getByRole('button',{name:'返回原参数'}).click();
  await app.evaluate(({ Menu }) => {
    const examples = Menu.getApplicationMenu().items.find(item => item.label === '示例');
    examples.submenu.items.find(item => item.label === '中点悬空对比').click();
  });
  await page.getByText(/较参考 −1.72 dB/).waitFor();
  await page.getByRole('button',{name:'返回原参数'}).click();
  assert.equal(await page.inputValue('#cm'),'180');
  const fixture = 'Cmid-0-vs-80.json';
  await fs.copyFile(path.resolve(__dirname,'../examples',fixture),path.join(dir,fixture));
  await choose(fixture);
  await page.click('#open');
  await page.getByText(/较参考 −1.72 dB/).waitFor();
  await page.reload();
  await page.getByText(/较参考 −1.72 dB/).waitFor();
  await page.screenshot({path:'output/playwright/electron-compare.png',scale:'css'});
  await page.click('#undo');
  assert.equal(await page.inputValue('#cm'),'180');
  await page.click('#redo');
  assert.equal(await page.inputValue('#cm'),'0');
  await choose('roundtrip.json');
  await page.click('#save');
  await page.getByText('已保存方案。').waitFor();
  assert.deepEqual(JSON.parse(await read()),JSON.parse(await fs.readFile(path.join(dir,fixture),'utf8')));
  await choose('view.svg');
  await page.click('#export');
  await page.click('#exportView');
  await page.getByText('已导出 SVG。').waitFor();
  assert.match(await fs.readFile(path.join(dir,'view.svg'),'utf8'),/参考/);
  const source = JSON.stringify({ name: '测试', target: 32 });
  await choose('sample.json');
  assert.equal(await save(source), true);
  assert.equal(await read(), source);
  await fs.truncate(path.join(dir, 'sample.json'), 40 * 1024 * 1024 + 1);
  await assert.rejects(read, /40 MB/);
  await assert.rejects(exportSvg, /\.svg/);
  await choose('curve.svg');
  assert.equal(await exportSvg(), true);
  assert.equal(await app.evaluate(() => globalThis.testDefaultPath), 'curve.svg');
  await assert.rejects(read, /JSON/);
  await assert.rejects(() => save(source), /\.json/);
  assert.equal(await fs.readFile(path.join(dir, 'curve.svg'), 'utf8'), '<svg/>');
  await choose(null);
  assert.equal(await read(), null);
  assert.equal(await save(source), false);
  assert.equal(await exportSvg(), false);

  await page.evaluate(() => {
    window.testActions = [];
    window.unsubscribe = window.desktop.onAction(action => window.testActions.push(action));
  });
  const keys = await app.evaluate(({ Menu }) => {
    const file = Menu.getApplicationMenu().items.find(item => item.label === '文件');
    return file.submenu.items.slice(0, 3).map(item => {
      item.click();
      return item.accelerator;
    });
  });
  assert.deepEqual(keys, ['CmdOrCtrl+O', 'CmdOrCtrl+S', 'CmdOrCtrl+Shift+E']);
  await page.waitForFunction(() => window.testActions.length >= 3, undefined, { timeout: 3000 });
  assert.deepEqual(await page.evaluate(() => {
    window.unsubscribe();
    return window.testActions;
  }), ['open', 'save', 'export']);

  assert.equal(await page.evaluate(() => window.open('about:blank') === null), true);
  await page.evaluate(() => { location.href = 'about:blank'; });
  await page.waitForTimeout(150);
  assert.equal(page.url(), entry);
  assert.equal(app.windows().length, 1);
  assert.deepEqual(errors,[]);
}

async function run() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 't-coil-smoke-'));
  const executablePath = process.argv[2] && path.resolve(process.argv[2]);
  const args = ['--user-data-dir=' + dir];
  if (!executablePath) args.push(path.join(__dirname, '..'));
  try {
    const app = await _electron.launch({ args, executablePath, timeout: 20000 });
    try {
      await check(app, dir);
    } finally {
      await app.close();
    }
    const next = await _electron.launch({args, executablePath, timeout:20000});
    try {
      const page = await next.firstWindow({timeout:10000});
      await page.getByText(/较参考 −1.72 dB/).waitFor({timeout:5000});
      await page.click('#undo');
      assert.equal(await page.inputValue('#cm'),'180');
      await next.evaluate(({Menu})=>{
        const menu=Menu.getApplicationMenu().items.find(item=>item.label==='示例');
        menu.submenu.items.find(item=>item.label==='S 参数对比').click();
      });
      await page.waitForSelector('#sApply:enabled',{timeout:5000});
      await page.click('#sApply');
      await page.click('#calibrated');
      await page.getByText(/模型 Rterm 48 Ω.*47.3 Ω/).waitFor({timeout:5000});
      await page.screenshot({path:'output/playwright/electron-network.png',scale:'css'});
      await page.click('#sFit');
      await page.waitForSelector('#fitApply:enabled',{timeout:5000});
      await page.screenshot({path:'output/playwright/electron-fit.png',scale:'css'});
      await page.click('#fitApply');
      assert.equal(await page.inputValue('#l'),'350');
      await page.reload();
      await page.getByText(/S 参数较有损模型 0.00 dB/).waitFor({timeout:5000});
      await page.click('#undo');
      assert.equal(await page.inputValue('#l'),'400');
      await page.click('#sPorts');
      await page.click('#sDemoRails');
      await page.waitForSelector('#rail4',{timeout:5000});
      await page.screenshot({path:'output/playwright/electron-ports.png',scale:'css'});
      await page.click('#sApply');
      assert.equal(await page.innerText('#sourceName'),'合成示例 · rails-demo.s5p');
      assert.deepEqual(await page.pageErrors(),[]);
    } finally {
      await next.close();
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
  console.log('PASS Electron window, file dialogs, menu, sandbox and navigation');
}

run().catch(error => { console.error(error); process.exitCode = 1; });
