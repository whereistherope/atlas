const http=require('http');
const fs=require('fs');
const path=require('path');
const {chromium}=require('playwright');

const root=path.resolve(__dirname,'..');
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.webmanifest':'application/manifest+json','.png':'image/png','.svg+xml':'image/svg+xml'};
const hardStop=setTimeout(()=>{console.error('Browser boot smoke exceeded 45 seconds.');process.exit(124)},45000);
let requestCount=0;

function safePath(urlPath){
  const clean=decodeURIComponent(String(urlPath||'/').split('?')[0]);
  const rel=clean==='/'?'index.html':clean.replace(/^\/+/, '');
  const full=path.resolve(root,rel);
  return full.startsWith(root+path.sep)||full===path.join(root,'index.html')?full:null;
}

const server=http.createServer((req,res)=>{
  requestCount+=1;
  const pathname=String(req.url||'/').split('?')[0];
  console.log('[HTTP '+requestCount+'] '+pathname);
  let full=safePath(req.url);
  if(!full){res.writeHead(403);res.end('Forbidden');return}
  try{
    if(fs.statSync(full).isDirectory())full=path.join(full,'index.html');
    const body=fs.readFileSync(full);
    res.writeHead(200,{'Content-Type':mime[path.extname(full)]||'application/octet-stream','Cache-Control':'no-store'});
    res.end(body);
  }catch(error){res.writeHead(404,{'Content-Type':'text/plain'});res.end('Not found')}
});

async function checkPage(browser,url,label,verify,contextOptions={}){
  const context=await browser.newContext(contextOptions);
  try{
    const page=await context.newPage();
    const errors=[];
    page.on('pageerror',error=>{const text=String(error&&error.message||error);errors.push(text);console.error('['+label+' pageerror] '+text)});
    page.on('console',msg=>{if(msg.type()==='error'){errors.push(msg.text());console.error('['+label+' console] '+msg.text())}});
    await page.route('**/*',route=>{
      const target=new URL(route.request().url());
      if(target.hostname==='127.0.0.1'||target.hostname==='localhost')route.continue();else{console.log('['+label+' blocked] '+target.href);route.abort()}
    });
    console.log(label+': navigating');
    await page.goto(url,{waitUntil:'domcontentloaded',timeout:12000});
    console.log(label+': DOMContentLoaded');
    await page.waitForFunction(()=>document.documentElement.classList.contains('atlas-ready'),null,{timeout:12000});
    console.log(label+': atlas-ready');
    await page.waitForFunction(()=>!document.getElementById('atlasSimpleLoader'),null,{timeout:3000});
    console.log(label+': loader removed');
    if(verify)await verify(page);
    const fatal=errors.filter(message=>!message.includes('ERR_FAILED')&&!message.includes('Failed to load resource'));
    if(fatal.length)throw new Error(label+' browser errors: '+fatal.join(' | '));
    console.log(label+': PASS');
  }finally{
    console.log(label+': closing context');
    await Promise.race([context.close(),new Promise(resolve=>setTimeout(resolve,2000))]);
  }
}

async function verifyHouse(page){
  await page.waitForSelector('#atlasHouseBoard',{state:'attached',timeout:4000});
  const result=await page.evaluate(()=>{
    if(!document.body.classList.contains('atlas-house-view'))return {error:'House route did not activate.'};
    state.calendar=(state.calendar||[]).filter(event=>!String(event.id||'').startsWith('smoke-house-upcoming-'));
    state.notes=(state.notes||[]).filter(note=>note.id!=='smoke-house-list');
    state.notes.unshift({id:'smoke-house-list',profile:'us',space:'personal',areaId:'',topicId:'',type:'list',title:'Smoke list',body:'',tags:['List'],createdAt:Date.now(),updatedAt:Date.now(),showOnMap:false,listItems:[]});
    state.settings=state.settings||{};state.settings.listWidgetSelection=state.settings.listWidgetSelection||{};state.settings.listWidgetSelection.us='smoke-house-list';
    const base=new Date();
    for(let i=0;i<12;i++){
      const day=new Date(base.getFullYear(),base.getMonth(),base.getDate()+i);
      state.calendar.push({id:'smoke-house-upcoming-'+i,profile:'us',title:'House event '+(i+1),person:'together',date:day.toLocaleDateString('en-CA'),startTime:'09:00',endTime:'',timeZone:'Australia/Melbourne',arrivalTimeZone:'',color:'blue',entryType:'event',traveler:'',origin:'',destination:'',flightNumber:'',areaId:'',notes:'',createdAt:Date.now()+i,updatedAt:Date.now()+i});
    }
    AtlasHouse.render();
    const calendar=document.querySelector('.house-calendar');
    const upcoming=document.querySelector('.house-upcoming');
    const body=document.querySelector('.house-upcoming .widget-body');
    return {
      rows:document.querySelectorAll('.house-upcoming .widget-row').length,
      overflow:body?getComputedStyle(body).overflowY:'',
      module:!!window.AtlasHouseUpcomingScroll,
      calendarHeight:calendar?Math.round(calendar.getBoundingClientRect().height):0,
      upcomingHeight:upcoming?Math.round(upcoming.getBoundingClientRect().height):0,
      clientHeight:body?body.clientHeight:0,
      scrollHeight:body?body.scrollHeight:0,
      hasFilter:!!document.querySelector('.house-upcoming [data-upcoming-filter]')
    };
  });
  if(result.error)throw new Error(result.error);
  if(!result.module)throw new Error('House Upcoming scroll module did not load.');
  if(result.hasFilter)throw new Error('House Upcoming must stay an unfiltered household view.');
  if(result.rows<12)throw new Error('House Upcoming did not render the full 30-day event set.');
  if(!['auto','scroll'].includes(result.overflow))throw new Error('House Upcoming is not a bounded vertical scroll region.');
  if(Math.abs(result.calendarHeight-result.upcomingHeight)>1)throw new Error(`House Upcoming height ${result.upcomingHeight}px does not match Calendar row ${result.calendarHeight}px.`);
  if(!(result.scrollHeight>result.clientHeight))throw new Error(`House Upcoming content is not overflowing internally (${result.scrollHeight}px <= ${result.clientHeight}px).`);

  await page.focus('#atlasHouseBoard #widgetTodoInput');
  await page.fill('#atlasHouseBoard #widgetTodoInput','unsaved house todo');
  await page.evaluate(()=>AtlasHouse.render());
  await page.waitForFunction(()=>{const input=document.querySelector('#atlasHouseBoard #widgetTodoInput');return input&&input.value==='unsaved house todo'&&document.activeElement===input},null,{timeout:3000});

  await page.focus('#atlasHouseBoard [data-list-item-input]');
  await page.fill('#atlasHouseBoard [data-list-item-input]','unsaved list item');
  await page.evaluate(()=>AtlasHouse.render());
  await page.waitForFunction(()=>{const input=document.querySelector('#atlasHouseBoard [data-list-item-input]');return input&&input.value==='unsaved list item'&&document.activeElement===input},null,{timeout:3000});
  await page.evaluate(()=>{
    document.body.classList.remove('atlas-locked');
    document.getElementById('lockScreen')?.style.setProperty('display','none','important');
    document.activeElement?.blur();
    state.quickTodos.unshift(
      {id:'smoke-todo-first',profile:'us',text:'First',done:false,createdAt:2},
      {id:'smoke-todo-second',profile:'us',text:'Second',done:false,createdAt:1}
    );
    AtlasHouse.render();
  });
  const first=page.locator('[data-todo-row="smoke-todo-first"] [data-todo-grip]');
  const second=page.locator('[data-todo-row="smoke-todo-second"]');
  await first.scrollIntoViewIfNeeded();
  const from=await first.boundingBox(),to=await second.boundingBox();
  const x=from.x+from.width/2,y=from.y+from.height/2,end=to.y+to.height-3;
  const touch=await page.context().newCDPSession(page);
  await touch.send('Emulation.setTouchEmulationEnabled',{enabled:true});
  await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
  await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:end}]});
  await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await page.waitForFunction(()=>document.querySelector('[data-todo-order="us"] [data-todo-row]')?.dataset.todoRow==='smoke-todo-second');
  await page.evaluate(()=>AtlasHouse.render());
  if(await first.locator('[data-todo-number]').textContent()!=='2')throw new Error('To-do drag order did not survive rerender.');
  await first.press('ArrowUp');
  if(await first.locator('[data-todo-number]').textContent()!=='1')throw new Error('To-do keyboard order or numbering did not update.');
  const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('atlas.widget.todo-order.v1')));
  if(saved.us?.[0]!=='smoke-todo-first'||saved.me)throw new Error('To-do order did not save to the House profile.');

}

async function verifyNormalUpcoming(page){
  const initial=await page.evaluate(()=>{
    const lock=document.getElementById('lockScreen');if(lock)lock.setAttribute('style','display:none!important;pointer-events:none!important;visibility:hidden!important');
    const auth=document.querySelector('.auth-overlay');if(auth)auth.setAttribute('style','display:none!important;pointer-events:none!important;visibility:hidden!important');
    state.settings.activeProfile='me';
    state.calendar=(state.calendar||[]).filter(event=>!String(event.id||'').startsWith('smoke-normal-upcoming-'));
    const base=new Date();
    for(let i=0;i<12;i++){
      const day=new Date(base.getFullYear(),base.getMonth(),base.getDate()+i);
      const travel=i===11,work=i<9;
      state.calendar.push({id:'smoke-normal-upcoming-'+i,profile:'me',space:work?'work':'personal',title:travel?'Smoke travel':'Smoke event '+(i+1),person:'fraser',date:day.toLocaleDateString('en-CA'),startTime:'09:00',endTime:'',timeZone:'Australia/Melbourne',arrivalTimeZone:'',color:i===0?'amber':'blue',entryType:travel?'travel':'event',traveler:travel?'Fraser':'',origin:travel?'MEL':'',destination:travel?'SYD':'',flightNumber:travel?'VA999':'',areaId:'',notes:'',createdAt:Date.now()+i,updatedAt:Date.now()+i});
    }
    document.getElementById('app').innerHTML=upcomingWidget();
    const select=document.querySelector('[data-upcoming-filter]');
    const first=document.querySelector('.atlas-widget[data-widget="upcoming"] .widget-row');
    return {
      rows:document.querySelectorAll('.atlas-widget[data-widget="upcoming"] .widget-row').length,
      options:select?Array.from(select.options).map(option=>option.value):[],
      firstWho:first?.querySelector('strong')?.textContent||'',
      firstMarker:first?.querySelector('i')?.style.background||''
    };
  });
  if(initial.rows!==12)throw new Error(`Normal Upcoming should show the full 30-day set, got ${initial.rows}.`);
  if(initial.options.join(',')!=='all,work,personal,travel')throw new Error('Normal Upcoming filters are incomplete.');
  if(initial.firstWho!=='Fraser')throw new Error('Normal Upcoming is not using the House person-first row presentation.');
  if(!initial.firstMarker)throw new Error('Normal Upcoming is not using calendar event colours.');

  await page.selectOption('[data-upcoming-filter]','work');
  const workRows=await page.locator('.atlas-widget[data-widget="upcoming"] .widget-row').count();
  if(workRows!==9)throw new Error(`Work Upcoming filter expected 9 rows, got ${workRows}.`);
  await page.selectOption('[data-upcoming-filter]','travel');
  const travel=await page.evaluate(()=>({rows:document.querySelectorAll('.atlas-widget[data-widget="upcoming"] .widget-row').length,text:document.querySelector('.atlas-widget[data-widget="upcoming"] .widget-row strong')?.textContent||''}));
  if(travel.rows!==1||!travel.text.includes('Smoke travel'))throw new Error('Travel Upcoming filter did not isolate the travel event.');
  await page.selectOption('[data-upcoming-filter]','all');
}

async function verifyAppearance(page){
  await page.route('https://api.open-meteo.com/**',route=>route.fulfill({json:{
    current:{temperature_2m:24,weather_code:1},
    daily:{time:[new Date().toLocaleDateString('sv-SE',{timeZone:'Australia/Melbourne'})],temperature_2m_min:[18],temperature_2m_max:[29]}
  }}));
  await page.evaluate(()=>AtlasHeaderWeather.refresh(true));
  const readings=await page.locator('#weatherTemp,#weatherLow,#weatherHigh').allTextContents();
  if(readings.join()!=='24°,L. 18°,H. 29°')throw new Error('Incorrect temperature range '+readings);
  const viewport=page.viewportSize();
  for(const width of [390,768,1280]){
    await page.setViewportSize({width,height:viewport.height});
    const fits=await page.locator('.page-chrono').evaluate(strip=>
      strip.getBoundingClientRect().right<=innerWidth+1&&
      [...strip.querySelectorAll('.chrono-row')].every(row=>row.scrollWidth<=row.clientWidth+1&&row.scrollHeight<=row.clientHeight+1&&row.offsetHeight===document.getElementById("captureBtn").offsetHeight));
    if(!fits)throw new Error('Weather or clock overflow at '+width);
  }
  await page.setViewportSize(viewport);

  await page.evaluate(()=>{
    document.body.classList.remove('atlas-locked');
    document.getElementById('lockScreen')?.style.setProperty('display','none','important');
    document.querySelector('.auth-overlay')?.style.setProperty('display','none','important');
  });
  await page.locator('#systemMenu > summary').click();
  const picker=page.locator('#appearanceSelect');
  await picker.click();
  const expected=['day','night','sandstone','amber','smoke','evergreen','custom'];
  const options=await picker.locator('option').evaluateAll(items=>items.map(item=>item.value));
  if(options.join()!==expected.join())throw new Error('Appearance options disappeared after opening the picker.');
  for(const appearance of expected){
    await picker.selectOption(appearance);
    await page.waitForFunction(value=>document.body.dataset.appearance===value,appearance);
  }
  await page.locator('#appearanceImage').setInputFiles({
    name:'blue.svg',mimeType:'image/svg+xml',
    buffer:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="#0055cc"/></svg>')
  });
  await page.waitForFunction(()=>document.body.classList.contains('atlas-photo-background'));
  await page.locator('#fineTune').click();
  await page.setViewportSize({width:390,height:844});
  const menu=await page.locator('#systemMenu .system-menu-panel').boundingBox();
  if(!menu||menu.x<0||menu.x+menu.width>390)throw new Error('Appearance menu outside mobile viewport');
  await page.setViewportSize(viewport);
  await page.locator('#appearanceTuning [name=accent]').selectOption('jade');
  await page.locator('#appearanceTuning [name=blur]').press('Home');
  await page.waitForFunction(()=>document.body.style.getPropertyValue('--glass-blur')==='0px');
  await page.locator('#fineTune').click();
  const hue=await page.evaluate(()=>Number(document.body.style.getPropertyValue('--atlas-photo-hue')));
  if(hue<195||hue>255)throw new Error('Custom Glass did not extract a blue accent.');
  await picker.selectOption('night');
  await page.waitForFunction(()=>!document.body.classList.contains('atlas-photo-background'));
  await picker.selectOption('custom');
  await page.evaluate(()=>save());
  await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.dataset.appearance==='custom'&&document.body.classList.contains('atlas-photo-background'));
  await page.waitForFunction(()=>document.body.dataset.accent==='jade'&&document.body.style.getPropertyValue('--glass-blur')==='0px');
  await page.locator('#resetTuning').evaluate(button=>button.click());
  await page.waitForFunction(()=>document.body.dataset.accent==='auto'&&document.body.style.getPropertyValue('--glass-blur')==='10px');
  await page.locator('#appearanceRemove').evaluate(button=>button.click());
  await page.waitForFunction(()=>!document.body.classList.contains('atlas-photo-background'));
}

async function verifyMobileCalendar(page){
  await page.evaluate(()=>{
    const lock=document.getElementById('lockScreen');if(lock)lock.setAttribute('style','display:none!important;pointer-events:none!important;visibility:hidden!important');
    const auth=document.querySelector('.auth-overlay');if(auth)auth.setAttribute('style','display:none!important;pointer-events:none!important;visibility:hidden!important');
    renderCalendar();
  });
  await page.tap('[data-cal-add]',{force:true,timeout:3000});
  await page.waitForFunction(()=>{
    const overlay=document.getElementById('calendarOverlay');
    if(!overlay||overlay.classList.contains('hidden'))return false;
    const ids=['calEntryType','calPerson','calTitle','calDate','calTimeZone','calArea','calNotes','calEntangle','saveCalendarEvent'];
    const all=Array.from(document.querySelectorAll('#calendarOverlay *'));
    const order=ids.map(id=>{const el=document.getElementById(id);return el?all.indexOf(el):-1});
    return order.every(index=>index>=0)&&order.every((index,i)=>!i||index>order[i-1]);
  },null,{timeout:3000});
  await page.evaluate(()=>closeOverlay('calendarOverlay'));

  await page.evaluate(()=>{
    state.calendar=(state.calendar||[]).filter(event=>event.id!=='smoke-mobile-event');
    state.calendar.push({id:'smoke-mobile-event',profile:state.settings.activeProfile||'me',title:'Mobile smoke event',person:'fraser',date:todayKey(),startTime:'17:00',endTime:'',timeZone:'Australia/Melbourne',arrivalTimeZone:'',color:'blue',entryType:'event',traveler:'',origin:'',destination:'',flightNumber:'',areaId:'',notes:'',createdAt:Date.now(),updatedAt:Date.now()});
    renderCalendar();
  });
  await page.tap('[data-calendar-event="smoke-mobile-event"]',{force:true,timeout:3000});
  await page.waitForFunction(()=>{
    const overlay=document.getElementById('calendarOverlay');
    const title=document.getElementById('calTitle');
    return overlay&&!overlay.classList.contains('hidden')&&title&&title.value==='Mobile smoke event';
  },null,{timeout:3000});
}

async function verifyTouchWidgetDrag(page){
  const result=await page.evaluate(()=>{
    const lock=document.getElementById('lockScreen');if(lock)lock.setAttribute('style','display:none!important;pointer-events:none!important;visibility:hidden!important');
    const auth=document.querySelector('.auth-overlay');if(auth)auth.setAttribute('style','display:none!important;pointer-events:none!important;visibility:hidden!important');
    renderHome();
    const handle=document.querySelector('[data-widget-drag]');
    if(!handle)return {error:'No widget drag handle rendered.'};
    const id=handle.dataset.widgetDrag,before=widgetCfg(id).zone;
    let prevented=false;
    beginWidgetDrag(id,{pointerType:'touch',pointerId:91,clientX:20,clientY:20,preventDefault(){prevented=true}});
    return {before,after:widgetCfg(id).zone,dragging:document.body.classList.contains('widget-dragging'),prevented,module:!!window.AtlasTouchWidgetDragGuard};
  });
  if(result.error)throw new Error(result.error);
  if(!result.module)throw new Error('Touch widget drag guard did not load.');
  if(result.before!==result.after||result.dragging||result.prevented)throw new Error('Touch interaction still initiated widget dragging.');
}

(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=server.address();
  const base='http://127.0.0.1:'+address.port;
  console.log('Browser smoke server: '+base);
  const browser=await chromium.launch({headless:true});
  try{
    await checkPage(browser,base+'/', 'Atlas root',async page=>{await verifyNormalUpcoming(page);await verifyAppearance(page)});
    await checkPage(browser,base+'/?view=house','Atlas House',verifyHouse,{viewport:{width:1440,height:900}});
    await checkPage(browser,base+'/', 'Atlas mobile calendar',verifyMobileCalendar,{viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    await checkPage(browser,base+'/', 'Atlas touch widget drag',verifyTouchWidgetDrag,{viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  }finally{
    console.log('Closing browser');
    await Promise.race([browser.close(),new Promise(resolve=>setTimeout(resolve,2000))]);
  }
  clearTimeout(hardStop);
  server.close();
})().catch(error=>{
  console.error(error&&error.stack||error);
  clearTimeout(hardStop);
  try{server.closeAllConnections&&server.closeAllConnections()}catch(_){}
  try{server.close()}catch(_){}
  process.exit(1);
});
