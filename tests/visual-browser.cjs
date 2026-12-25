const fs=require('fs'),assert=require('assert');
(async()=>{const chromium=require('playwright').chromium;const opts={headless:true,...(process.env.FT_CHROMIUM_PATH?{executablePath:process.env.FT_CHROMIUM_PATH}:{}),args:['--no-sandbox']};
const b=await chromium.launch(opts),p=await b.newPage();await p.route('http://fixture.test/**',r=>r.fulfill({contentType:'text/html',body:'<body style="margin:0;background:#001321"><futestuning-card></futestuning-card></body>'}));await p.goto('http://fixture.test/futes/fooldal');await p.addScriptTag({content:fs.readFileSync('dist/futestuning-dashboard.js','utf8')});await p.evaluate(()=>{window.calls=[];window.c=document.querySelector('futestuning-card');c.setConfig({view:'home'});const states={};const st=(id,state,attributes={})=>states[id]={state,attributes};st(DATA.buffer,'58');[1,1,1].forEach((valvePump,i)=>st('sensor.wifi_rs_beepitett_szelep_'+(i+1),'50',{valvePump}));st(DATA.alert,'off');TECH_CIRCUIT_ENABLE.forEach(id=>st(id,'on'));DATA.circuits.forEach((x,i)=>{st(x[1],[28,27.3,23.8][i]+'');st(x[2],[50,35,50][i]+'',{min:10,max:80,step:1});st(x[3],i===2?'off':'on')});DATA.rooms.forEach((r,i)=>{if(r[2])st(r[2],(21+i*.1)+'');(ROOM_EXTRAS[r[1]]?.climates||[r[3]]).filter(Boolean).forEach(id=>st(id,'heat',{current_temperature:21,temperature:22,min_temp:5,max_temp:30,target_temp_step:.5,hvac_action:i%2?'idle':'heating',preset_modes:['eco','comfort','sleep','away'],preset_mode:'comfort'}))});Object.values(ROOM_EXTRAS).forEach(x=>{if(x.ac)st(x.ac,'cool',{temperature:23,current_temperature:22,hvac_modes:['off','heat','cool','auto'],fan_modes:['auto','low','high'],fan_mode:'auto',min_temp:16,max_temp:30})});st(BOILER.switch,'on');st(BOILER.power,'0');window.h={states,callService:async(...a)=>{calls.push(a)}};c.hass=h});fs.mkdirSync('test-results',{recursive:true});
 await p.evaluate(async()=>{
  const saved=JSON.stringify(h.states),cfg={...c.cfg},start=calls.length;
  const vals=[[22,21.5,0],[22.3,23,1],[22.3,23,1],[20.8,19,0],[23.1,23,0],[12.8,13,0],[12.8,13,0]];
  for(const [i,[old,short]] of Object.entries(ROOM_TRV_ALIASES).entries()){
   const [temp,target,work]=vals[i];
   for(const [suffix,value] of Object.entries({temperature:temp,current_target_temperature:target,manual_target_temperature:target,work_state:work,work_mode:0,valve_opening:100}))h.states[c.trvSensor(old,suffix)]={state:String(value)};
   h.states[old]={state:'heat',attributes:{temperature:target,current_temperature:temp,supported_features:1,hvac_modes:['heat','off','auto'],target_temp_step:.5}};
   h.states[short]={state:'heat',attributes:{...h.states[old].attributes}};
   if(c.resolveRoomTrv(old)!==old||c.heatState(old)!==!!work||c.trvTarget(short)!==target||!c.canAdjust(old))throw Error('Live fixture '+old);
   h.states[old].state='unavailable';
   if(c.resolveRoomTrv(old)!==short||!c.canAdjust(short))throw Error('Offline fallback '+old);
   h.states[short].attributes.temperature=target+1;
   if(c.canAdjust(short)||c.trvTarget(short)!==target)throw Error('Conflict '+old);
   await c.service('climate','set_temperature',{entity_id:short,temperature:target+.5});
   if(calls.length!==start)throw Error('Conflicting target wrote to '+short);
   h.states[short].state='unavailable';
   if(c.trvTarget(old)!==target||c.heatState(old)!==!!work)throw Error('Sensor only '+old);
   h.states[old].state='heat';h.states[short].state='heat';h.states[short].attributes.temperature=target;
   if(c.resolveRoomTrv(old)!==old)throw Error('Online return '+old);
   h.states[c.trvSensor(old,'work_mode')].state='2';if(c.canAdjust(old))throw Error('Auto guard '+old);
   h.states[c.trvSensor(old,'work_mode')].state='0';
  }
  for(const [name,id] of Object.entries(ROOM_THERMOMETERS))h.states[id]={state:'24.2'};
  const garage=DATA.rooms.find(r=>r[1]==='Garázs');h.states[ROOM_THERMOMETERS.Garázs].state='unavailable';h.states[garage[2]].state='unavailable';if(c.roomCurrent(garage)!==c.temp(12.8))throw Error('Garage fallback');
  if(c.roomCurrent(DATA.rooms[0])!==c.temp(24.2)||c.num(false)!==null||c.num('0')!==0)throw Error('Numeric or thermometer priority');
  h.states=JSON.parse(saved);calls.splice(start);c.setConfig(cfg);c.hass=h;
 });

 // HA 2026.12.2: short verified entity IDs replace unavailable legacy aliases.
 await p.evaluate(async()=>{
  const saved=JSON.stringify(h.states),cfg={...c.cfg},start=calls.length;
  const expected=[19,23,22.5,15,23,13,13];
  const pairs=Object.entries(ROOM_TRV_ALIASES);
  for(const [i,[old,id]] of pairs.entries()){
   h.states[id]={state:'heat',attributes:{...h.states[old].attributes,temperature:expected[i],hvac_action:'heating',hvac_modes:['heat','auto','off']}};
   h.states[old].state='unavailable';
  }
  c.setConfig({view:'rooms'});c.hass=h;
  for(const [i,[old,id]] of pairs.entries()){
   const room=DATA.rooms.find(r=>(ROOM_EXTRAS[r[1]]?.climates||[r[3]]).includes(old));
   if(!c.roomControlIds(room).includes(id)||!c.roomTarget(room).includes(c.temp(expected[i]))||!c.isTrv(id)||!c.canAdjust(id)||c.allowedClimate(old)||c.roomDemand(room)!==true)throw Error('Verified alias '+id);
   if(!c.shadowRoot.querySelector('[data-room="'+room[1]+'"]').textContent.includes(c.temp(expected[i])))throw Error('Rendered target '+id);
  }
  const [old,id]=pairs[0],r=DATA.rooms[0];
  h.states[old].state='heat';h.states[old].attributes.temperature=expected[0];if(c.roomControlIds(r)[0]!==id)throw Error('Canonical alias priority');
  // Actual historical short entity has no hvac_action, only heat/off modes.
  delete h.states[id].attributes.hvac_action;
  h.states[old].attributes.hvac_action='idle';
  if(c.roomDemand(r)!==false)throw Error('Known paired demand feedback');
  h.states[old].state='unavailable';
  if(c.roomDemand(r)!==null||c.roomAppearance(r)!=='unknown')throw Error('No action must not invent demand');
  h.states[old].state='heat';h.states[id].attributes.hvac_action='heating';

  h.states[id].state='auto';if(c.canAdjust(id))throw Error('Auto mode must not be overwritten');
  h.states[id].state='heat';await c.service('climate','set_temperature',{entity_id:old,temperature:20});if(calls.length!==start)throw Error('Duplicate alias write');
  c.adjustTile(r[1],1);await c.temperatureRequests.get(id).tail;
  if(calls.length!==start+1||calls.at(-1)[2].entity_id!==id||calls.at(-1)[2].temperature!==19.5)throw Error('Short alias write');
  for(const [key,req] of c.temperatureRequests||[])c.clearTemperatureRequest(key,req);
  h.states[id].state='unavailable';if(c.roomControlIds(r)[0]!==old)throw Error('Legacy fallback');
  h.states[old].state='unavailable';h.states['climate.greta_radiator_other']={state:'heat',attributes:{temperature:30}};
  if(c.roomTarget(r)!=='—'||c.roomDemand(r)!==null||c.adjustableRoomIds(r).length||c.allowedClimate('climate.greta_radiator_other'))throw Error('Unsafe cross-device fallback');
  const multi=DATA.rooms.find(r=>r[1]==='Flóra háló'),ids=c.roomControlIds(multi);
  h.states[ids[1]].state='unavailable';if(c.adjustableRoomIds(multi).length!==1||c.roomControlIds(multi).length!==2)throw Error('Partial multi-TRV');
  for(const room of DATA.rooms.filter(r=>!r[3]))if(c.roomControlIds(room).length||c.roomTarget(room)!=='—')throw Error('Unverified room mapping');
  h.states=JSON.parse(saved);calls.splice(start);c.setConfig(cfg);c.hass=h;
 });

await p.evaluate(()=>{const r=DATA.rooms.find(r=>c.isLivingRoom(r)),floor=DATA.circuits[1][3],rad=DATA.circuits[2][3],before=JSON.stringify(h.states),cfg={...c.cfg},count=calls.length;
for(const f of ['on','off','unavailable'])for(const d of ['on','off','unavailable'])
for(const fp of [0,1,null])for(const rp of [0,1,null]){
 h.states[floor].state=f;h.states[rad].state=d;
 h.states['sensor.wifi_rs_beepitett_szelep_2'].attributes.valvePump=fp;
 h.states['sensor.wifi_rs_beepitett_szelep_3'].attributes.valvePump=rp;
 const expectedPart=(d,pump)=>d==='off'?'idle':d==='unavailable'||pump===null?'unknown':pump===1?'heating':'demand';
 const a=expectedPart(f,fp),b=expectedPart(d,rp),expected=[a,b].includes('heating')?'heating':[a,b].includes('demand')?'demand':a==='idle'&&b==='idle'?'idle':'unknown';
 if(c.roomHeating(r)!==(expected==='unknown'?null:expected==='heating'))throw Error('Crossed living circuits');
 if(c.roomAppearance(r)!==expected)throw Error('Living OR '+[f,d,fp,rp]);
 const parts=c.livingParts();if(parts[0].appearance!==a||parts[1].appearance!==b)throw Error('Living branch state');
 c.setConfig({view:'rooms'});c.hass=h;const tile=c.shadowRoot.querySelector('[data-room="'+r[1]+'"]').closest('article');if(!tile.classList.contains(expected)||(tile.querySelectorAll('.living-part').length!==2||tile.querySelectorAll('[data-tile-step]').length!==2))throw Error('Living rendered parts');if(tile.querySelectorAll('.heating-flame').length!==(expected==='heating'?1:0))throw Error('Flame must follow heating state');
}
// Direct floor SONOFF entity wins over an alias, including unavailable.
const direct='switch.padlo_szivattyu_mini_d_sonoff_10029bc9ca_1';h.states[direct]={state:'off'};h.states[floor].state='on';if(c.livingParts()[0].appearance!=='idle')throw Error('Direct floor priority');h.states[direct].state='unavailable';if(c.livingParts()[0].appearance!=='unknown')throw Error('Direct floor unavailable');
if(calls.length!==count)throw Error('State tests issued service call');h.states=JSON.parse(before);c.setConfig(cfg);c.hass=h;});

// Extension heating uses delayed binary feedback, never plug relay state.
await p.evaluate(()=>{const saved=JSON.stringify(h.states),cfg={...c.cfg},count=calls.length;
c.setConfig({view:'rooms'});
for(const [name,m] of Object.entries(EXTENSION_HEATING)){
 const r=DATA.rooms.find(r=>r[1]===name);
 h.states[ROOM_EXTRAS[name].pump]={state:'on'}; // Historical relay on + 0 W must still be idle.
 for(const state of ['on','off','unknown','unavailable',null]){
  h.states[m.power]={state:'10',attributes:{unit_of_measurement:'W'}};
  if(state===null)delete h.states[m.feedback];else h.states[m.feedback]={state};
  const expected=state==='on'?'heating':state==='off'?'idle':'unknown';
  c.hass=h;const tile=c.shadowRoot.querySelector('[data-room="'+name+'"]').closest('article');
  if(c.roomAppearance(r)!==expected||!tile.classList.contains(expected))throw Error('Extension state '+name+'/'+state);
  if(tile.querySelectorAll('.heating-flame').length!==(state==='on'?1:0))throw Error('Extension flame');
  if(tile.querySelectorAll('[data-tile-step]').length!==2)throw Error('Extension controls changed');
  if(c.roomStatus(r)!==({on:'Fűt',off:'Nem fűt'}[state]||'Nincs adat'))throw Error('Extension status');
 }
 h.states[m.power]={state:'0.0',attributes:{unit_of_measurement:'W'}};h.states[m.feedback]={state:'off'};if(c.roomAppearance(r)!=='idle')throw Error('Historical 0 W misread as heating');
 h.states[m.feedback]={state:'on'};
 for(const value of ['unknown','unavailable','',null,'NaN','Infinity','-1']){
  h.states[m.power]={state:value,attributes:{unit_of_measurement:'W'}};
  if(c.roomAppearance(r)!=='unknown')throw Error('Missing raw power must not show running or off');
 }
 delete h.states[m.power];if(c.roomAppearance(r)!=='unknown')throw Error('Absent power');
 h.states[m.power]={state:'10',attributes:{unit_of_measurement:'kWh'}};
 if(c.roomAppearance(r)!=='unknown')throw Error('Energy is not power');
 // Respect the server debounce in both directions; no immediate raw-power fallback.
 for(const [watts,binary,expected] of [['9.9','on','heating'],['10','off','idle'],['10','on','heating'],['0','off','idle']]){
  h.states[m.power]={state:watts,attributes:{unit_of_measurement:'W'}};h.states[m.feedback]={state:binary};
  if(c.roomAppearance(r)!==expected)throw Error('Server delay bypassed');
 }
}
if(calls.length!==count)throw Error('Extension display issued service call');
h.states=JSON.parse(saved);c.setConfig(cfg);c.hass=h;});

// Extension pumps and arrows share the room-card feedback and never command devices.
await p.evaluate(()=>{const saved=JSON.stringify(h.states),cfg={...c.cfg},count=calls.length;c.setConfig({view:'plant'});
const garage=EXTENSION_HEATING['Lenti garázs'],bedroom=EXTENSION_HEATING['Szülői háló'];
for(const a of ['on','off','unavailable'])for(const b of ['on','off','unavailable']){
 for(const [m,state] of [[garage,a],[bedroom,b]]){h.states[m.power]={state:'25',attributes:{unit_of_measurement:'W'}};h.states[m.feedback]={state};}
 const parse=s=>s==='on'?true:s==='off'?false:null,expected={garage:parse(a),bedroom:parse(b),charge:a==='on'||b==='on'?true:a==='off'&&b==='off'?false:null};
 if(JSON.stringify(c.extensionPumps())!==JSON.stringify(expected))throw Error('Extension OR state '+a+'/'+b);c.hass=h;
 for(const [key,state] of Object.entries(expected)){
  const pump=c.shadowRoot.querySelector('[data-extension-pump="'+key+'"]');if(!pump||pump.dataset.running!==(state===null?'unknown':String(state)))throw Error('Extension pump state '+key);
  if(!!pump.querySelector('.pump-spin')!==(state===true))throw Error('Extension rotor '+key);
  const flow=c.shadowRoot.querySelector('[data-extension-flow="'+key+'"]');if(!!flow!==(state===true))throw Error('Extension flow '+key);
  if(flow){if(flow.querySelectorAll('.flow-hot animateMotion').length!==3||flow.querySelectorAll('.flow-cold animateMotion').length!==3)throw Error('Missing hot/cold flow');}
 }
}
if(calls.length!==count)throw Error('Extension visualization sent a command');h.states=JSON.parse(saved);c.setConfig(cfg);c.hass=h;});

// Flow arrows use the same operation state as the rotating pumps.
await p.evaluate(()=>{const states=JSON.stringify(h.states),cfg={...c.cfg},count=calls.length;
c.setConfig({view:'plant'});
const ids=[1,2,3].map(n=>'sensor.wifi_rs_beepitett_szelep_'+n);
// TECH 3.1.0 exposes HA STATE_OFF / STATE_ON rather than the raw controller bits.
for(const values of [['off','on'],[0,1],['0','1']])for(let bits=0;bits<8;bits++){
 const pattern=ids.map((id,i)=>bits&(1<<i)?1:0);
 pattern.forEach((value,i)=>{
  h.states[ids[i]].attributes.valvePump=values[value];
  h.states[DATA.circuits[i][3]].state=value?'off':'on';
 });
 c.hass=h;
 for(const [i,value] of pattern.entries()){
  const pump=c.shadowRoot.querySelector('[data-tech-pump="'+(i+1)+'"]');
  if(pump.querySelector('[data-running]').dataset.running!==String(!!value)||!!pump.querySelector('.pump-spin')!==!!value)throw Error('Rotor '+ids[i]+' valvePump='+values[value]+' pattern='+pattern);
 }
 const svg=c.shadowRoot.querySelector('.plant-svg');if([...svg.querySelectorAll('path')].some(x=>/^m[0-9]+ (143|523)/.test(x.getAttribute('d'))))throw Error('Static pipe arrow remains');const expected=pattern.flatMap((v,i)=>v===1?[String(i+1)]:[]),actual=[...svg.querySelectorAll('[data-flow-circuit]')].map(x=>x.dataset.flowCircuit);
 if(JSON.stringify(expected)!==JSON.stringify(actual))throw Error('Flow must follow running pumps '+pattern);
 for(const node of svg.querySelectorAll('[data-flow-circuit]')){const i=Number(node.dataset.flowCircuit)-1,x=[480,675,870][i];for(const [selector,path] of [['.flow-hot',`M390 120H${x}V510`],['.flow-cold',`M${x+70} 580V650H390V550`]]){const motions=[...node.querySelectorAll(selector+' animateMotion')];if(motions.length!==5||motions.some(m=>m.getAttribute('path')!==path||m.getAttribute('rotate')!=='auto'))throw Error('Incorrect flow route '+selector)}}
}
for(const [i,id] of ids.entries()){
 const check=state=>{
  c.hass=h;
  const pump=c.shadowRoot.querySelector('[data-tech-pump="'+(i+1)+'"]');
  if(c.pump(i).state!==state||pump.querySelector('[data-running]').dataset.running!==(state===null?'unknown':String(state))||
     !!pump.querySelector('.pump-spin')!==(state===true)||!!c.shadowRoot.querySelector('[data-flow-circuit="'+(i+1)+'"]')!==(state===true))throw Error('TECH data loss/recovery '+id);
 };
 for(const valvePump of [null,undefined,'unknown','unavailable','ON','OFF','false',true,false,'',-1,2,'1.0',{},[]]){
  h.states[id]={state:'50',attributes:{valvePump}};check(null);
 }
 h.states[id]={state:'50',attributes:{}};check(null);
 delete h.states[id];check(null);
 for(const state of ['unavailable','unknown']){h.states[id]={state,attributes:{valvePump:1}};check(null)}
 h.states[id]={state:'50',attributes:{valvePump:'0'}};check(false);
 h.states[id].attributes.valvePump='1';check(true);
 h.states[id].attributes.valvePump='off';check(false);
 h.states[id].attributes.valvePump='on';check(true);
 h.connected=false;check(null);h.connected=true;check(true);delete h.connected;
}
if(calls.length!==count)throw Error('Flow animation sent device command');h.states=JSON.parse(states);c.setConfig(cfg);c.hass=h;});
await require('./tech-browser.cjs')(p,assert);
// Verify real SVG movement without issuing any physical device commands.
await p.evaluate(()=>{c.setConfig({view:'plant'});c.hass=h;const svg=c.shadowRoot.querySelector('.plant-svg');svg.pauseAnimations();svg.setCurrentTime(2);const position=()=>{const {e,f}=svg.querySelector('[data-flow-circuit] animateMotion').parentNode.getCTM();return [e,f].join(',')};const ftMotionStart=position();svg.setCurrentTime(3);const moved=position();if(ftMotionStart===undefined||moved===ftMotionStart)throw Error('Flow arrows do not move');svg.unpauseAnimations()});
await p.emulateMedia({reducedMotion:'reduce'});assert(await p.evaluate(()=>getComputedStyle(c.shadowRoot.querySelector('.flow-arrows')).display==='none'),'reduced motion preference');await p.evaluate(()=>{
 const valve=h.states['sensor.wifi_rs_beepitett_szelep_2'];
 const saved=valve.state;
 valve.state='75';c.hass=h;
 if(c.shadowRoot.querySelector('.valve-pointer').getAnimations().length)throw Error('Reduced motion ignored');
 valve.state=saved;c.hass=h;
});
await p.emulateMedia({reducedMotion:'no-preference'});
await p.evaluate(()=>{c.setConfig({view:'home'});c.hass=h});
for(const view of ['home','plant','rooms'])for(const width of [1440,1180,1024,820,390]){await p.setViewportSize({width,height:900});await p.evaluate(v=>{c.setConfig({view:v});c.hass=h},view);const bad=await p.evaluate(()=>[...c.shadowRoot.querySelectorAll('.zone,.summarybox,.dialtext,.preset,.detailhead')].filter(e=>e.scrollWidth>e.clientWidth+3).map(e=>({class:e.className,txt:e.innerText})));assert.deepEqual(bad,[],view+' '+width+' overflow');const overlap=await p.evaluate(()=>[...c.shadowRoot.querySelectorAll('.floor')].some(f=>{const a=f.querySelector('.floorlabel').getBoundingClientRect(),b=f.querySelector('.roomgrid').getBoundingClientRect();return Math.min(a.right,b.right)-Math.max(a.left,b.left)>2&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>2}));assert(!overlap,'floor label overlaps room cards');assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),view+' page overflow '+width);if([1440,1180].includes(width))await p.screenshot({path:`test-results/${view}-${width}.png`,fullPage:true});}

await require('./overview-browser.cjs')(p,assert);
// Leave room for HA's navigation bar and assert actual content fit, not clipped roots.
const ipadSizes=[[1024,768],[1112,834],[1180,820],[1024,700],[768,768]];
for(const view of ['home','plant'])for(const [width,height] of ipadSizes)for(const sidebar of (width===768?[0]:[0,240])){
 await p.setViewportSize({width,height});
 await p.evaluate(({view,sidebar})=>{document.body.style.paddingTop='64px';document.body.style.paddingLeft=sidebar+'px';c.setConfig({view});c.hass=h},{view,sidebar});
 const metrics=await p.evaluate(()=>{const root=c.shadowRoot.querySelector('main'),rr=root.getBoundingClientRect(),nodes=[...root.querySelectorAll('.zone,.summarybox,.mast,.banner,.plant-top,.plant-bottom,.diagram,.plant-svg')];return {bottom:rr.bottom,scroll:root.scrollHeight-root.clientHeight,bad:nodes.filter(x=>{const r=x.getBoundingClientRect();return r.bottom>rr.bottom+2||r.right>rr.right+2||x.scrollWidth>x.clientWidth+3||x.scrollHeight>x.clientHeight+3}).map(x=>({cl:x.className.baseVal||x.className,txt:x.textContent,sw:x.scrollWidth,cw:x.clientWidth,sh:x.scrollHeight,ch:x.clientHeight}))}});
 if(metrics.bad.length){console.log(JSON.stringify({view,width,height,sidebar,metrics}));await p.screenshot({path:'test-results/fit-error.png'})}assert(metrics.bottom<=height,view+' root height '+width);assert(metrics.scroll<=2,view+' hidden vertical content '+width+' sidebar '+sidebar);assert.deepEqual(metrics.bad,[],view+' content fit '+width+' sidebar '+sidebar);
 if(view==='plant'){assert.equal(await p.locator('.plant-svg').count(),1);assert.equal(await p.locator('.plant-svg [data-target]').count(),3);assert.equal(await p.locator('[data-floor-emitter="main"]').count(),1);assert.equal(await p.locator('[data-floor-emitter="extension"]').count(),1);if(width>=1024&&!sidebar){const heights=await p.evaluate(()=>{const root=c.shadowRoot;return [root.querySelector('.plant-top').getBoundingClientRect().height,root.querySelector('.diagram').getBoundingClientRect().height]});assert(heights[1]>heights[0]*2,'Kazánház diagram must dominate the tiles: '+heights)}}
 if(!sidebar&&[1024,1112].includes(width))await p.screenshot({path:`test-results/${view}-ipad-${width}-${height}.png`});
}
await p.evaluate(()=>{document.body.style.paddingTop='0';document.body.style.paddingLeft='0'});
await p.setViewportSize({width:1180,height:900});await p.evaluate(()=>{c.setConfig({view:'home'});c.hass=h});await p.getByRole('button',{name:'Pince célhőmérséklet'}).click();await p.locator('#plus').click();await p.getByRole('button',{name:'Célhőmérséklet mentése',exact:true}).click();assert.deepEqual(await p.evaluate(()=>calls.pop()),['number','set_value',{entity_id:'number.wifi_rs_futeskor_1_szelep_beallitott_hom',value:51}]);await p.getByRole('button',{name:'Kazánház ›'}).click();assert(p.url().endsWith('/futes/kazanhaz'));
await p.evaluate(()=>{c.setConfig({view:'rooms'});c.hass=h});await p.locator('[data-room="Gréta háló"]').click();await p.locator('[data-preset="eco"]').click();assert.equal((await p.evaluate(()=>calls.pop()))[1],'set_preset_mode');await p.getByRole('button',{name:'Célhőmérséklet növelése',exact:true}).click();assert.equal((await p.evaluate(()=>calls.pop()))[2].temperature,22.5);
await p.locator('[data-close-room]').first().click();await p.locator('[data-room="Nappali / konyha / étkező"]').click();await p.getByRole('button',{name:'Kikapcsolás',exact:true}).click();assert.equal((await p.evaluate(()=>calls.pop()))[2].hvac_mode,'off');await p.getByLabel('Klíma üzemmód').selectOption('heat');assert.equal((await p.evaluate(()=>calls.pop()))[2].hvac_mode,'heat');await p.getByLabel('Klíma ventilátor').selectOption('high');assert.equal((await p.evaluate(()=>calls.pop()))[2].fan_mode,'high');
await p.evaluate(async()=>{const before=calls.length;await c.service('switch','turn_on',{entity_id:DATA.circuits[0][3]});if(calls.length!==before)throw Error('Pump command escaped guard');for(const [i,circuit] of DATA.circuits.entries()){
 for(const service of ['turn_on','turn_off','toggle']){
  await c.service('switch',service,{entity_id:circuit[3]});
  await c.service('switch',service,{entity_id:'switch.wifi_rs_szelep_'+(i+1)+'_szivattyu'});
 }
 if(calls.length!==before)throw Error('Pump control escaped guard');
}});await p.evaluate(()=>{const r=DATA.rooms[0],id=c.roomClimates(r)[0];h.states[id].attributes.preset_modes=[];c.selectedRoom=r[1];c.setConfig({view:'rooms'});c.hass=h;if([...c.shadowRoot.querySelectorAll('[data-preset]')].some(b=>!b.disabled))throw Error('Unsupported preset enabled');});const downloadPromise=p.waitForEvent('download');await p.getByRole('button',{name:'Diagnosztika letöltése'}).click();const download=await downloadPromise;await download.saveAs('test-results/diagnostic-test.json');const diag=JSON.parse(fs.readFileSync('test-results/diagnostic-test.json','utf8'));assert.equal(diag.version,await p.evaluate(()=>VERSION));assert.equal(diag.entities['sensor.wifi_rs_beepitett_szelep_2'].attributes.valvePump,1);assert(diag.entities['climate.greta_radiator_sonoff_1002c87029']);assert(!JSON.stringify(diag).includes('access_token'));await p.evaluate(()=>{const id=DATA.rooms[0][3];h.states[id].state='auto';h.states[id].attributes.hvac_modes=['heat','auto','off'];h.states[id].attributes.preset_modes=[];c.selectedRoom=DATA.rooms[0][1];c.roomDialogOpen=true;c.render();if(c.canAdjust(id))throw Error('Scheduled TRV must not silently accept manual adjustment');});await p.locator('[data-room-mode=heat]').click();assert.equal((await p.evaluate(()=>calls.pop()))[2].hvac_mode,'heat');
await p.evaluate(()=>{c.closeRoom();const id=DATA.rooms[0][3];h.states[id].state='heat';c.hass=h});
for(const [width,height] of ipadSizes){
 await p.setViewportSize({width,height});
 await p.evaluate(()=>{document.body.style.paddingTop='64px';c.setConfig({view:'rooms'});c.hass=h});
 assert.equal(await p.locator('.roomcard').count(),10);
 assert.equal(await p.locator('[role=dialog]').count(),0);
 const layout=await p.evaluate(()=>({bottom:c.shadowRoot.querySelector('.view-rooms').getBoundingClientRect().bottom,overflow:[...c.shadowRoot.querySelectorAll('.roomcard,.room-open,.tilefoot,.roomreadings')].filter(x=>x.scrollWidth>x.clientWidth+2||x.scrollHeight>x.clientHeight+2).map(x=>({cl:x.className,txt:x.innerText,size:[x.clientWidth,x.scrollWidth,x.clientHeight,x.scrollHeight],kids:[...x.children].map(k=>[k.offsetWidth,k.offsetHeight])})),touch:[...c.shadowRoot.querySelectorAll('.tilecontrols button')].every(x=>x.clientWidth>=42&&x.clientHeight>=42)}));
 if(layout.overflow.length)console.log(JSON.stringify(layout.overflow.slice(0,3)));assert(layout.bottom<=height,'iPad overview exceeds viewport '+width);assert.deepEqual(layout.overflow,[],'iPad tile overflow '+width);assert(layout.touch);
 await p.screenshot({path:`test-results/rooms-ipad-${width}-${height}.png`});
}
await p.evaluate(()=>{document.body.style.paddingTop='0';calls.length=0;for(const [id,request] of c.temperatureRequests||[])c.clearTemperatureRequest(id,request);c.render()});
// Exercise the room tile for all ten mappings, including rooms without a thermostat.
for(const [name,ids] of await p.evaluate(()=>DATA.rooms.map(r=>[r[1],c.roomControlIds(r)]))){
 const plus=p.getByRole('button',{name:name+' célérték növelése',exact:true});
 const minus=p.getByRole('button',{name:name+' célérték csökkentése',exact:true});
 if(!ids.length){assert(await plus.isDisabled());assert(await minus.isDisabled());continue}
 await p.evaluate(ids=>{calls.length=0;for(const id of ids){h.states[id].state='heat';h.states[id].attributes.temperature=22}c.hass=h},ids);
 await plus.click();
 await p.waitForFunction(n=>calls.length===n,ids.length);
 assert.deepEqual(await p.evaluate(()=>calls.splice(0)),ids.map(id=>['climate','set_temperature',{entity_id:id,temperature:22.5}]));
 await minus.click();
 await p.waitForFunction(n=>calls.length===n,ids.length);
 assert.deepEqual(await p.evaluate(()=>calls.splice(0)),ids.map(id=>['climate','set_temperature',{entity_id:id,temperature:22}]));
 assert.equal(await p.locator('[role=dialog]').count(),0);
}
const flora=await p.evaluate(()=>ROOM_EXTRAS['Flóra háló'].climates);
await p.evaluate(([first,second])=>{
 h.states[first].attributes.temperature=22;h.states[second].state='auto';c.hass=h;
},flora);
await p.locator('[data-room="Flóra háló"]').click();
assert(await p.getByRole('button',{name:'Radiátor 2 célérték növelése'}).isDisabled());
await p.getByRole('button',{name:'Célhőmérséklet növelése',exact:true}).click();
await p.waitForFunction(()=>calls.length===1);
assert.deepEqual(await p.evaluate(()=>calls.splice(0)),[['climate','set_temperature',{entity_id:flora[0],temperature:22.5}]]);
await p.getByRole('button',{name:'Radiátor 1 célérték növelése'}).click();
await p.waitForFunction(()=>calls.length===1);
assert.deepEqual(await p.evaluate(()=>calls.splice(0)),[['climate','set_temperature',{entity_id:flora[0],temperature:23}]]);
assert.match(await p.getByRole('dialog').locator('.setpoint').innerText(),/23,0/);
await p.keyboard.press('Escape');
const garage=await p.evaluate(()=>ROOM_EXTRAS['Garázs'].climates);
await p.evaluate(([first,second])=>{h.states[first].attributes.temperature=22;h.states[second].state='unavailable';c.hass=h},garage);
await p.getByRole('button',{name:'Garázs célérték növelése',exact:true}).click();
await p.waitForFunction(()=>calls.length===1);
assert.deepEqual(await p.evaluate(()=>calls.splice(0)),[['climate','set_temperature',{entity_id:garage[0],temperature:22.5}]]);
await p.evaluate(([first,second])=>{
 for(const id of [first,second]){h.states[id].state='heat';h.states[id].attributes.temperature=22}
 c.hass=h;
 window.normalService=h.callService;
 h.callService=async (...args)=>{if(args[2].entity_id===first)throw Error('fixture failed');return normalService(...args)};
},flora);
await p.getByRole('button',{name:'Flóra háló célérték növelése',exact:true}).click();
await p.waitForFunction(()=>calls.length===1&&c.error.includes('sikertelen'));
assert.equal((await p.evaluate(()=>calls.pop()))[2].entity_id,flora[1]);
await p.evaluate(()=>{h.callService=normalService;c.error='';c.render()});
await p.locator('[data-room="Gréta háló"]').click();
assert.equal(await p.locator('[role=dialog]').count(),1);await p.screenshot({path:'test-results/rooms-detail-ipad.png'});await p.evaluate(()=>{c.hass=h;if(!c.shadowRoot.activeElement?.hasAttribute('data-close-room'))throw Error('Modal focus lost during HA refresh')});await p.keyboard.press('Escape');assert.equal(await p.locator('[role=dialog]').count(),0);
await p.evaluate(()=>{h.states[DATA.circuits[2][3]].state='on';h.states[DATA.buffer].state='35';h.states[DATA.rooms[4][3]].attributes.hvac_action='idle';c.hass=h;if(c.roomAppearance(DATA.rooms[1])!=='heating'||c.roomAppearance(DATA.rooms[0])!=='heating'||c.roomAppearance(DATA.rooms[4])!=='idle')throw Error('State colors must differ')});

// A SONOFF request and an independent operation signal are separate inputs.
await p.evaluate(()=>{
 const trv=DATA.rooms[0],shared=DATA.rooms.filter(r=>SHARED_RADIATOR_ROOMS.has(r[1])&&!c.isLivingRoom(r)),id=trv[3],relay=DATA.circuits[2][3],direct='switch.radiator_szivattyu_mini_d_sonoff_10029bc6bf_1',feedback=h.states['sensor.wifi_rs_beepitett_szelep_3'].attributes;
 const check=(r,expected,label)=>{if(c.roomAppearance(r)!==expected)throw Error(label+': '+c.roomAppearance(r))};
 for(const demand of [true,false,null])for(const operating of ['on','off','unavailable']){
  h.states[id].attributes.hvac_action=demand===true?'heating':demand===false?'idle':undefined;h.states[id].state='heat';
  h.states[relay].state=demand===true?'on':demand===false?'off':'unavailable';feedback.valvePump=operating==='on'?1:operating==='off'?0:null;
  const expected=demand===null?'unknown':!demand?'idle':operating==='on'?'heating':operating==='off'?'demand':'unknown';
  for(const r of [trv,...shared])check(r,expected,'request/TECH '+demand+'/'+operating);
 }
 if(shared.length!==2)throw Error('Shared room count');
 h.states[id].attributes.hvac_action='heating';h.states[relay].state='on';
 for(const temp of ['20','29.9','30','30.1','34.9','35','35.1','60','unknown']){
  h.states[DATA.buffer].state=temp;
  for(const [value,expected] of [[1,'heating'],[0,'demand'],[null,'unknown']]){
   feedback.valvePump=value;
   for(const r of [trv,...shared])check(r,expected,'Buffer must not control radiator '+r[1]+'/'+temp);
  }
 }
 feedback.valvePump=1;
 c.cfg.room_demand_entities={[shared[0][1]]:'binary_sensor.local_request'};
 h.states['binary_sensor.local_request']={state:'off'};
 check(shared[0],'idle','A running circuit cannot override local demand');
 delete c.cfg.room_demand_entities;
 feedback.valvePump=0;
 h.states[direct]={state:'off'};h.states[relay].state='on';for(const r of shared)check(r,'idle','Prefer direct SONOFF relay');
 h.states[direct].state='unavailable';for(const r of shared)check(r,'unknown','Unavailable direct relay must not use stale alias');delete h.states[direct];
 const multi=DATA.rooms.find(r=>r[1]==='Flóra háló'),ids=c.roomControlIds(multi);h.states[ids[0]].attributes.hvac_action='idle';h.states[ids[1]].state='unavailable';check(multi,'unknown','Missing one valve');h.states[ids[0]].attributes.hvac_action='heating';check(multi,'demand','One active valve, buffer unknown');
 // Three simultaneous visual states and loss of feedback.
 h.states[id].attributes.hvac_action='idle';h.states[relay].state='on';feedback.valvePump=1;c.cfg.room_heating_entities={'Dolgozó':'binary_sensor.test_room_pump'};h.states['binary_sensor.test_room_pump']={state:'off'};h.states[DATA.rooms[4][3]].attributes.hvac_action='heating';c.setConfig({...c.cfg,view:'rooms'});c.hass=h;
});
await p.setViewportSize({width:1024,height:768});
const styles=await p.evaluate(()=>[...c.shadowRoot.querySelectorAll('.roomcard')].slice(0,5).map(e=>({class:e.className,bg:getComputedStyle(e).backgroundColor,fg:getComputedStyle(e.querySelector('.roomstate')).color})));
assert.notEqual(styles[0].bg,styles[1].bg);assert.notEqual(styles[1].bg,styles[4].bg);assert.notEqual(styles[0].bg,styles[4].bg);
function luminance(rgb){return rgb.match(/[\d.]+/g).slice(0,3).map(Number).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4}).reduce((v,n,i)=>v+n*[.2126,.7152,.0722][i],0)}
for(const v of styles){const a=luminance(v.bg),b=luminance(v.fg);assert((Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5,'Readable state text '+v.class)}
await p.screenshot({path:'test-results/rooms-grey-red-green.png'});
await p.evaluate(()=>{delete c.cfg.room_heating_entities;const saved=structuredClone(h.states);
 for(let i=0;i<3;i++)for(const d of ['on','off','unavailable'])for(const op of ['on','off','unavailable']){
 const direct=['switch.pince_szivattyu_mini_d_sonoff_10029bc9f9_1','switch.padlo_szivattyu_mini_d_sonoff_10029bc9ca_1','switch.radiator_szivattyu_mini_d_sonoff_10029bc6bf_1'][i];h.states[direct]={state:d};h.states['sensor.wifi_rs_beepitett_szelep_'+(i+1)].attributes.valvePump=op==='on'?1:op==='off'?0:null;
 const expected=op==='unavailable'?'unknown':op==='on'?(i===1&&d==='off'?'tempering':'heating'):d==='on'?'demand':'idle';
 const label={unknown:'Nincs adat',heating:'Fűt',tempering:'Temperálás',demand:'Hőigény',idle:'Nem fűt'}[expected];const node=document.createElement('div');node.innerHTML=c.zone(i);if(!node.querySelector('.zone').classList.contains(expected))throw Error('Home color '+[i,d,op]);if(node.querySelector('.statusbar strong').textContent!==label)throw Error('Home label '+[i,d,op]);if(!!node.querySelector('[data-demand-warning]')!==(d==='unavailable'))throw Error('Home warning '+[i,d,op]);}
 h.states=saved;c.hass=h;
});
await require('./features-browser.cjs')(p,assert,fs);
if(process.env.FT_SNAPSHOT_PATH){const snapshot=JSON.parse(fs.readFileSync(process.env.FT_SNAPSHOT_PATH,'utf8'));await p.evaluate(states=>{window.h={states,callService:async(...a)=>calls.push(a)};c.hass=h},snapshot.entities);for(const v of ['home','plant','rooms'])for(const width of [1180,1024,390]){await p.setViewportSize({width,height:900});await p.evaluate(view=>{c.setConfig({view});c.hass=h},v);const bad=await p.evaluate(()=>[...c.shadowRoot.querySelectorAll('.zone,.summarybox,.dialtext,.preset,.detailhead')].filter(e=>e.scrollWidth>e.clientWidth+3).map(e=>e.className));assert.deepEqual(bad,[],v+' uploaded snapshot overflow '+width)}}console.log('PASS: demand/operation/unknown matrix, direct SONOFF priority, multi-valve missing data, grey/red/green contrast, all views, iPad layouts, tile/group controls, modal and focus, TECH targets, Eco/Gree, feedback colors, pump guards and direct TECH feedback.');await b.close()})().catch(e=>{console.error(e);process.exit(1)});


