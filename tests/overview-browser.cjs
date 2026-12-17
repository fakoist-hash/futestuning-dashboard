// Exercise the normal electric mode and the ambiguous HMV relay case on the actual views.
module.exports=async function(p,assert){
 const before=await p.evaluate(()=>{
  const saved={states:h.states,cfg:c.cfg,calls:calls.length};
  h.states=structuredClone(h.states);
  for(const id of [TECH_ELECTRIC.flag,TECH_ELECTRIC.on,TECH_ELECTRIC.off,'script.futestuning_electric_tech_transition'])h.states[id]={state:'off'};
  for(const id of TECH_ELECTRIC.numbers)h.states[id]={state:'35'};
  h.states[HMV_SENSOR]={state:'48'};
  for(const id of ['switch.wifi_rs_hmv_pump_a','switch.wifi_rs_hmv_pump_b'])h.states[id]={state:'on'};
  document.body.style.paddingTop='64px';
  c.setConfig({view:'home'});c.hass=h;
  return saved;
 });
 const homeInfo=['Normál TECH indítási küszöbök · eWeLink külön kezelendő','Külön fűtési terület','Computherm + relé','Szülői háló és lenti garázs'];
 const plantInfo=['Irányjelzés és sematikus csövezés. A TECH kimenet nem áramlásmérés.'];
 await p.setViewportSize({width:1024,height:768});
 for(const view of ['home','plant']){
  await p.evaluate(view=>c.setConfig({view}),view);
  const main=p.locator('main'),text=await main.innerText();
  const moved=view==='home'?homeInfo:plantInfo;
  for(const line of moved)assert(!text.includes(line),'Redundant text on '+view+': '+line);
  assert.equal(await main.locator('[data-info]').count(),1);
  if(view==='home'){
   assert.equal(await main.locator('.summarybox').count(),4);
   assert(!(await main.locator('.summary').innerText()).includes('HMV'));
   assert.equal(await main.locator('[data-hmv-diagnostic]').count(),1);
   assert(text.includes('48,0 °C')&&text.includes('2 alkör'));
   assert(await main.locator('[data-tech-electric]').isEnabled());
   const heights=await main.locator('.summarybox').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().height));
   assert(Math.max(...heights)-Math.min(...heights)<1);
  }else{
   assert.match(await p.evaluate(()=>c.hmvPumpFeedback().reason),/^Több lehetséges/);
   assert(!/Több lehetséges|Egyetlen mért|HMV reléjel/.test(text));
   assert(text.includes('HMV töltőszivattyú')&&text.includes('Nincs adat'));
   assert.equal(await main.locator('[data-extension-pump="hmv"][data-running="unknown"]').count(),1);
   const bottom=await main.locator('.plant-svg').evaluate(svg=>{
    const box=svg.viewBox.baseVal,content=svg.getBBox();
    return box.y+box.height-content.y-content.height;
   });
   assert(bottom>=0&&bottom<25,'Schematic bottom margin '+bottom);
  }
  await p.screenshot({path:'test-results/'+view+'-overview.png'});
  await main.locator('[data-info]').click();
  const dialog=p.getByRole('dialog',{name:'Magyarázatok'});
  const info=await dialog.innerText();
  for(const line of moved)assert(info.includes(line),'Missing information: '+line);
  await p.screenshot({path:'test-results/'+view+'-info.png'});
  await dialog.locator('[data-close-info]').click();
 }
 await p.evaluate(()=>{
  h.states['binary_sensor.wifi_rs_hmv_szivattyu']={state:'on'};c.hass=h;
 });
 assert.equal(await p.locator('[data-extension-pump="hmv"] .pump-spin').count(),1);
 assert.equal(await p.locator('[data-hmv-flow="on"]').count(),1);
 assert.equal(await p.evaluate(()=>calls.length),before.calls);
 await p.evaluate(({states,cfg})=>{
  document.body.style.paddingTop='0';h.states=states;c.setConfig(cfg);c.hass=h;
 },before);
 console.log('PASS: overview tiles, information dialogs, diagram bounds and HMV feedback');
};
