const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {chromium, devices} = require('playwright');

const home = 'http://arcanoid.test/';
const api = 'https://nkmartin.pythonanywhere.com/arcanoid-score';
const html = readFileSync('index.html', 'utf8');

async function test(browser, mobile) {
  const page = await browser.newPage(mobile ? devices['Pixel 7'] : {viewport: {width: 1280, height: 800}});
  const errors = [], unexpected = [];
  const tap = sel => mobile ? page.locator(sel).tap() : page.locator(sel).click();
  const wait = stateName => page.waitForFunction(name => name === state, stateName);
  const frames = (count = 4) => page.evaluate(n => new Promise(resolve => {
    const next = () => --n ? requestAnimationFrame(next) : resolve();
    requestAnimationFrame(next);
  }), count);
  let fail = false;
  const writes = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', async route => {
    const req = route.request();
    if (req.url() === home) return route.fulfill({contentType: 'text/html', body: html});
    if (!req.url().startsWith(api + '?') && req.url() !== api) {
      unexpected.push(req.url());
      return route.abort();
    }
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'Content-Type',
    };
    if (req.method() === 'OPTIONS') return route.fulfill({status: 204, headers});
    if (req.method() === 'POST') {
      const record = req.postDataJSON();
      writes.push(record);
      return route.fulfill({json: {ok: true, updated: true, record}, headers});
    }
    return route.fulfill({status: fail ? 503 : 200, json: {name: 'QA', score: 10}, headers});
  });
  try {
    await page.goto(home);
    await page.waitForFunction(() => $('remote-record-info').textContent === 'QA');
    const playStyle = await page.locator('#play').evaluate(b => ({
      background:getComputedStyle(b).backgroundColor, width:b.getBoundingClientRect().width
    }));
    await tap('#settings-menu');
    await wait('settings');
    const okStyle = await page.locator('#settings-back').evaluate(b => ({
      background:getComputedStyle(b).backgroundColor, width:b.getBoundingClientRect().width, height:b.getBoundingClientRect().height
    }));
    assert.equal(okStyle.background,playStyle.background);
    assert(okStyle.width >= 100 && okStyle.width < playStyle.width && okStyle.height >= 44);
    const slider = page.locator('#paddle-speed');
    assert.equal(await slider.inputValue(), '100'); // exact legacy default
    if (mobile) {
      await page.setViewportSize({width:740,height:375});
      const box = await slider.boundingBox();
      await page.touchscreen.tap(box.x+box.width*.77, box.y+box.height/2);
      assert(Number(await slider.inputValue())>110);
    } else {
      assert.equal(await slider.evaluate(e => e === document.activeElement), true);
      await page.keyboard.press('End');
      await page.keyboard.press('ArrowLeft');
      assert.equal(await slider.inputValue(), '149');
      await page.evaluate(() => {
        const buttons = Array.from({length:17}, () => ({pressed:false}));
        globalThis.speedPad = {index: 0, connected:true, mapping:'standard', buttons, axes:[0,0,0,0]};
        Object.defineProperty(navigator,'getGamepads',{value:()=>[speedPad],configurable:true});
        speedPad.axes[0]=-1;
      });
      await page.waitForFunction(() => $('paddle-speed').value === '144');
      await page.evaluate(() => {speedPad.axes[0]=0;});
      await frames();
      await page.evaluate(() => {speedPad.buttons[1].pressed=true;});
      await wait('cover');
      assert.equal(await page.locator('#settings-menu').evaluate(b => b === document.activeElement), true);
      await page.evaluate(() => {delete navigator.getGamepads;});
      await tap('#settings-menu');
    }
    const chosen = await slider.inputValue();
    assert.equal(await page.locator('#speed-value').textContent(),chosen+' %');
    await page.reload();
    await tap('#settings-menu');
    assert.equal(await slider.inputValue(),chosen);
    await page.evaluate(() => localStorage.setItem(paddleSpeedKey,'fast')); // 1.056 migration
    await page.reload();
    await tap('#settings-menu');
    assert.equal(await slider.inputValue(),'120');
    assert.deepEqual(await page.locator('#settings button').allTextContents(), ['OK']);
    await slider.fill('100');
    assert.equal(await slider.inputValue(),'100');
    if (mobile) await tap('#settings-back');
    else {
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#settings-menu').evaluate(b => b === document.activeElement), true);
    }
    await wait('cover');
    await tap('#play');
    await wait('ready');
    // Compare intermediate values across all directional controls.
    const speedResults = await page.evaluate(() => {
      localStorage.setItem(progressKey,'1');
      const results = [50,87,100,124,150].map(percent => {
        setPaddleSpeed(percent);
        const displacements = ['keyboard','touch','gamepad'].map(input => {
          x=248;keys.clear();touchDir=padDir=0;touchAim=null;
          if(input==='keyboard')keys.add('arrowright');
          if(input==='touch')touchDir=1;
          if(input==='gamepad')padDir=1;
          step(1/120); return Math.round((x-248)*1200)/10;
        });
        keys.clear();touchDir=padDir=0;touchAim=320;
        step(1/120);const drag=x;
        touchAim=null;x=248;alignBall();launch();const shot=[ball.vx,ball.vy];showReady();
        return {displacements,drag,shot};
      });
      if(localStorage.getItem(progressKey)!=='1')throw new Error('Speed changed level progress');
      localStorage.removeItem(progressKey);
      localStorage.setItem(paddleSpeedKey,'invalid');
      return results;
    });
    assert.deepEqual(speedResults.map(r => r.displacements),[265,461.1,530,657.2,795].map(n => [n,n,n]));
    assert.deepEqual(speedResults.map(r => r.drag),[268,268,268,268,268]);
    assert.deepEqual(speedResults.map(r => r.shot),Array(5).fill(speedResults[0].shot));
    await page.reload();
    await tap('#settings-menu');
    assert.equal(await slider.inputValue(),'100'); // malformed storage falls back safely
    await tap('#settings-back');
    await tap('#sound');
    await tap('#play');
    await wait('ready');
    // Movement/launch, then freeze while the controller continues to be polled.
    if (mobile) await page.locator('#canvas').tap();
    else await page.keyboard.press('Enter');
    await wait('playing');
    await tap('#pause');
    await wait('paused');
    await page.evaluate(() => {
      globalThis.drawCount = 0;
      const paint = draw;
      draw = () => { drawCount++; paint(); };
    });
    await frames(5);
    const before = await page.evaluate(() => ({drawCount, x: ball.x, y: ball.y}));
    await frames(8);
    assert.deepEqual(await page.evaluate(() => ({drawCount, x: ball.x, y: ball.y})), before);
    await page.setViewportSize(mobile ? {width: 740, height: 375} : {width: 910, height: 510});
    await page.locator('#again').waitFor({state: 'visible'});
    // Mobile keeps the 600x700 backing buffer; desktop must repaint after resizing.
    await frames();
    if (!mobile) assert(await page.evaluate(() => drawCount > 0));
    assert(await page.evaluate(() => ctx.getImageData(15, 15, 1, 1).data.slice(0,3).some(Boolean)));
    // Simulate a browser dropping the cached bitmap: old pixels must not linger.
    assert.equal(await page.evaluate(() => {
      const blit = ctx.drawImage;
      ctx.save();
      ctx.setTransform(1,0,0,1,0,0);
      ctx.fillStyle = '#ff00ff';
      ctx.fillRect(0,0,1,1);
      ctx.drawImage = function(source,...args) {
        if (source !== field) return blit.call(this,source,...args);
      };
      try {
        draw();
        return Array.from(ctx.getImageData(0,0,1,1).data).slice(0,3).join(',');
      } finally {
        ctx.drawImage = blit;
        ctx.restore();
        draw();
      }
    }), '21,23,48');
    await tap('#again');
    await wait('playing');
    await tap('#pause');
    await wait('paused');
    await page.evaluate(() => {
      const buttons = Array.from({length: 17}, () => ({pressed:false}));
      globalThis.qaPad = {index: 0, connected:true, mapping:'standard', buttons, axes:[0,0,0,0]};
      Object.defineProperty(navigator, 'getGamepads', {value: () => [qaPad], configurable:true});
    });
    await frames();
    await page.evaluate(() => { qaPad.buttons[9].pressed = true; });
    await wait('playing');
    await page.evaluate(() => { qaPad.connected = false; });

    // Trigger an end-of-round at a repeatable frame; check fresh and held input explicitly.
    if (!mobile) {
      await page.keyboard.down('Enter');
      await page.evaluate(() => { score=100; end(true); });
      await page.keyboard.down('Enter'); // repeat
      await page.keyboard.up('Enter');
      await wait('win');
      await page.keyboard.press('Enter');
      await wait('ready');
    }
    if (mobile) {
      await page.evaluate(() => { score=100; end(true); });
      // The first steering tap overlaps the result; keep the exact touch start timestamp reproducible.
      const box = await page.locator('#again').boundingBox();
      const session = await page.context().newCDPSession(page);
      await page.evaluate(() => {
        resultTouchReadyAt = performance.now() + 300;
      });
      await session.send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[
        {x:box.x+box.width/2, y:box.y+box.height/2, id:1},
      ]});
      await page.waitForFunction(() => performance.now() > resultTouchReadyAt);
      await session.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
      await frames();
      assert.equal(await page.evaluate(() => state), 'win');
      await tap('#again');
      await wait('ready');
      await session.detach();
    }
    await page.evaluate(() => { score=500; end(false); });
    await wait('lost');
    await page.locator('#record-name').fill('Prueba');
    if (mobile) await page.waitForFunction(() => performance.now() > resultTouchReadyAt);
    await tap('#record-save');
    await wait('cover');
    assert.equal(writes.length, 1);
    assert.deepEqual(writes[0], {name:'Prueba', score:500});

    // Recovery stays enabled when the ranking service is unavailable.
    fail = true;
    await tap('#play');
    await page.evaluate(() => { score=600; end(false); });
    await page.locator('#record-retry').waitFor({state:'visible'});
    assert.equal(await page.locator('#result-title').textContent(), 'RÉCORD SIN VERIFICAR');
    assert.equal(await page.locator('#result-score').textContent(), '00600');
    fail = false;
    if (mobile) await page.waitForFunction(() => performance.now() > resultTouchReadyAt);
    await tap('#record-retry');
    await page.locator('#record-name').waitFor({state:'visible'});
    assert.equal(writes.length, 1);
    assert.deepEqual(unexpected, []);
    assert.deepEqual(errors, []);
    console.log('OK:', mobile ? 'Android emulado' : 'Escritorio');
  } finally {
    await page.context().close();
  }
}

(async () => {
  const browser = await chromium.launch({
    headless:true, executablePath:process.env.QA_CHROMIUM || undefined,
    args:['--mute-audio'],
  });
  try {
    for (const mobile of [false,true]) await test(browser, mobile);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
