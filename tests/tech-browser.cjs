// Exercise the assembled card with real SVG transforms, not just target attributes.
module.exports=async function(p,assert){
 await p.evaluate(()=>{
  for(let i=0;i<3;i++)for(const d of [true,false,null])for(const op of [true,false,null]){const expected=op===null?'unknown':op?(i===1&&d===false?'tempering':'heating'):d===true?'demand':'idle';if(c.homeCircuitAppearance(i,d,op)!==expected)throw Error('Home circuit display '+[i,d,op]);}

  c.setConfig({view:'plant'});
  const saved=structuredClone(h.states),count=calls.length;
  const valve=h.states['sensor.wifi_rs_beepitett_szelep_2'];
  for(const temp of ['unknown','29.9','30','34.9','35','80']){
   h.states[DATA.buffer].state=temp;
   h.states['sensor.wifi_rs_kf_szenzor_homerseklet']={state:temp};
   h.states[TECH_ELECTRIC.numbers[0]]={state:'35'};
   for(const value of [0,1,null]){
    for(let i=0;i<3;i++){
     h.states[DATA.circuits[i][3]].state=value?'off':'on';
     h.states['sensor.wifi_rs_beepitett_szelep_'+(i+1)].attributes.valvePump=value;
     if(c.pump(i).state!==(value===null?null:!!value))throw Error('Temperature fallback '+temp);
    }
   }
  }
  valve.attributes.valvePump=1;
  for(const value of ['unknown','unavailable','',null,'-1','101','NaN']){
   valve.state=value;c.hass=h;
   if(c.shadowRoot.querySelector('.valve-pointer')||!c.shadowRoot.querySelector('[data-valve-position="unknown"] text')?.textContent.includes('—'))throw Error('Invalid position '+value);
  }
  h.states[TECH_CIRCUIT_ENABLE[1]].state='off';
  for(const value of [0,25,50,75,100]){
   valve.state=String(value);c.hass=h;
   const glyphs=c.shadowRoot.querySelectorAll('[data-valve-position]');
   if(glyphs.length!==1||glyphs[0].querySelector('text').textContent!==value+'%')throw Error('Floor position '+value);
   const pin=glyphs[0].querySelector('.valve-pointer');
   for(const a of pin.getAnimations())a.finish();
   const matrix=pin.getCTM();
   if(Math.abs(Math.atan2(matrix.b,matrix.a)*180/Math.PI-value*.9)>.01)throw Error('Pointer angle '+value);
  }
  if(calls.length!==count)throw Error('Valve issued service call');
  h.states=saved;c.hass=h;
 });
 const motion=await p.evaluate(async()=>{
  const valve=h.states['sensor.wifi_rs_beepitett_szelep_2'],saved=valve.state;
  const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
  const read=()=>{
   const m=c.shadowRoot.querySelector('.valve-pointer').getCTM();
   return Math.round(Math.atan2(m.b,m.a)*1800/Math.PI)/10;
  };
  valve.state='unavailable';c.hass=h;
  valve.state='0';c.hass=h;
  await frame();
  const start=read();
  valve.state='100';c.hass=h;
  const samples=[],begin=performance.now();
  do{
   await frame();
   const before=read();
   c.hass=h;
   if(Math.abs(read()-before)>.2)throw Error('Pointer jumped on rerender');
   samples.push(read());
  }while(performance.now()-begin<850);
  valve.state=saved;c.hass=h;
  return {start,samples};
 });
 assert.equal(motion.start,0);
 assert(motion.samples.filter(a=>a>0&&a<90).length>=2,'No visible valve transition');
 assert(motion.samples.every((a,i,s)=>!i||a>=s[i-1]),'Valve transition reversed');
 assert.equal(motion.samples.at(-1),90);
 console.log('PASS: TECH pump combinations, data loss and valve motion across rerenders',motion.samples.length,'frames');
};
