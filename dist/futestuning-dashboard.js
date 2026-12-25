/* Read-only Recorder analysis. Values are held until the next recorded update;
 * unavailable states split coverage. No forecast, pump estimate or control call. */
const FT_DIAGNOSTICS = {
 number(value) {
  return value !== null && value !== undefined && String(value).trim() !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
 },
 temperature(row, attribute) {
  if (!row || ['unknown','unavailable'].includes(row.state)) return null;
  const a=row.attributes||{}, value=this.number(attribute?a[attribute]:row.state);
  const unit=attribute==='temperature'&&row.entity_id?.startsWith('weather.')?a.temperature_unit:a.unit_of_measurement;
  return unit==='°C'&&value!==null&&value>=-40&&value<=110?value:null;
 },
 series(rows, read) {
  return (rows||[]).map(row=>({t:Date.parse(row.last_updated||row.last_changed),v:read(row)}))
   .filter(p=>Number.isFinite(p.t)).sort((a,b)=>a.t-b.t);
 },
 segments(points,start,end) {
  const out=[];let t=start,v=null;
  for(const p of points){if(p.t<=start){v=p.v;continue}if(p.t>=end)break;out.push({start:t,end:p.t,v});t=p.t;v=p.v;}
  if(t<end)out.push({start:t,end,v});return out;
 },
 numeric(points,start,end,base=18) {
  let covered=0,sum=0,degreeHours=0,min=Infinity,max=-Infinity;
  for(const s of this.segments(points,start,end)){if(s.v===null)continue;const dt=s.end-s.start;covered+=dt;sum+=s.v*dt;degreeHours+=Math.max(0,base-s.v)*dt/3600000;min=Math.min(min,s.v);max=Math.max(max,s.v);}
  return {coverage:covered/(end-start),min:covered?min:null,max:covered?max:null,mean:covered?sum/covered:null,degreeHours:covered?degreeHours:null};
 },
 binary(points,start,end) {
  let known=0,on=0,starts=0;const missing=[];
  for(const s of this.segments(points,start,end)){const dt=s.end-s.start;if(s.v===null)missing.push({start:s.start,end:s.end});else{known+=dt;if(s.v===true)on+=dt;}}
  let prev=null;for(const p of points){if(p.t>=end)break;if(p.t>start&&prev===false&&p.v===true)starts++;prev=p.v;}
  return {hours:known?on/3600000:null,coverage:known/(end-start),starts:known?starts:null,missing};
 },
 // Midnight boundaries are calendar boundaries in the HA timezone, including DST.
 dayKey(t,zone){return new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(t));},
 days(start,end,zone) {
  const out=[];let cursor=start,key=this.dayKey(start,zone);
  while(cursor<end){let next=Math.min(end,cursor+3600000);if(this.dayKey(next,zone)!==key){let lo=cursor,hi=next;while(hi-lo>1){const mid=Math.floor((lo+hi)/2);if(this.dayKey(mid,zone)===key)lo=mid;else hi=mid;}next=hi;}
   const last=out[out.length-1];if(last?.date===key)last.end=next;else out.push({date:key,start:cursor,end:next});cursor=next;key=this.dayKey(cursor,zone);
  }return out;
 },
 summarize(series,sources,start,end,zone,base=18) {
  const rows=this.days(start,end,zone).map(day=>{
   const weather=this.numeric(series[sources.outdoor?.id]||[],day.start,day.end,base);
   const demands=sources.demands.map(s=>this.binary(series[s.id]||[],day.start,day.end));
   const indoor=(sources.climates||[]).map(id=>({id,current:this.numeric(series[id+'#current_temperature']||[],day.start,day.end),target:this.numeric(series[id+'#temperature']||[],day.start,day.end)}));
   const completeDay=day.end-day.start>=23*3600000&&this.dayKey(day.start-1,zone)!==day.date&&this.dayKey(day.end,zone)!==day.date;
   const weatherGood=completeDay&&weather.coverage>=.95&&weather.degreeHours>=1;
   return {...day,weather,demands,indoor,completeDay,ratios:demands.map(d=>weatherGood&&d.coverage>=.95?d.hours/weather.degreeHours:null)};
  });return rows;
 },
 compare(rows) {
  const valid=rows.filter(r=>r.completeDay&&r.weather.coverage>=.95&&r.ratios.every(v=>v!==null));
  const current=valid[valid.length-1];if(!current)return null;
  const similar=valid.filter(r=>r!==current&&Math.abs(r.weather.mean-current.weather.mean)<=2&&current.indoor.every((v,i)=>v.target.coverage>=.95&&r.indoor[i]?.target.coverage>=.95&&Math.abs(v.target.mean-r.indoor[i].target.mean)<=.5));
  if(!similar.length)return null;
  return {current,reference:similar.map(r=>r.date),ratios:current.ratios.map((v,i)=>{const avg=similar.reduce((s,r)=>s+r.ratios[i],0)/similar.length;return avg>0?(v/avg-1)*100:null;})};
 },
 csv(rows,names) {
  const header=['date','complete_day','outdoor_coverage','outdoor_min_C','outdoor_mean_C','outdoor_max_C','degree_hours_base18_C_h',...names.flatMap(n=>[n+'_demand_h',n+'_confirmed_off_on',n+'_coverage',n+'_demand_h_per_degree_hour'])];
  return '\ufeff'+[header,...rows.map(r=>[r.date,r.completeDay,r.weather.coverage,r.weather.min,r.weather.mean,r.weather.max,r.weather.degreeHours,...r.demands.flatMap((d,i)=>[d.hours,d.starts,d.coverage,r.ratios[i]])])].map(row=>row.map(v=>v===null?'':typeof v==='number'?String(Math.round(v*10000)/10000):String(v)).join(';')).join('\r\n');
 }
};

;/* Fűtéstuning custom Home Assistant Lovelace card, v0.8.3-rc.3 */
const DATA={
 buffer:"sensor.elite_thr316d_sonoff_1002bdc9e4_temperature",
 alert:"binary_sensor.hideg_puffer_futesi_igeny_van",
 circuits:[
 ["Pince","sensor.wifi_rs_beepitett_szelep_1_homerseklet","number.wifi_rs_futeskor_1_szelep_beallitott_hom","switch.pince_szivattyu_mini_d"],
 ["Padlófűtés","sensor.wifi_rs_beepitett_szelep_2_homerseklet","number.wifi_rs_futeskor_2_szelep_beallitott_hom","switch.padlo_szivattyu_mini_d"],
 ["Radiátor","sensor.wifi_rs_beepitett_szelep_3_homerseklet","number.wifi_rs_futeskor_3_szelep_beallitott_hom","switch.radiator_szivattyu_mini_d"]
 ],
 rooms:[
 ["Emelet","Gréta háló","sensor.greta_homero_temperature","climate.greta_radiator_sonoff_1002c87029"],
 ["Emelet","Emeleti fürdő","sensor.emeleti_furdo_homero_temperature",null],
 ["Emelet","Flóra háló","sensor.flora_homero_temperature","climate.flora_radiator_1_sonoff_1002c88d11"],
 ["Földszint","Szülői háló",null,null],
 ["Földszint","Dolgozó","sensor.dolgozo_homero_temperature","climate.dolgozo_radiator_sonoff_1002c8839b"],
 ["Földszint","Földszinti fürdő","sensor.foldszint_furdo_homero_temperature","climate.foldszinti_furdo_radiator_sonoff_1002c8731b"],
 ["Földszint","Hanna háló","sensor.hanna_homero_temperature",null],
 ["Földszint","Nappali / konyha / étkező","sensor.nappali_homero_temperature",null],
 ["Földszint","Garázs","sensor.garazs_homero_temperature","climate.garazs_radiator1_sonoff_1002c889ce"],
 ["Pince","Lenti garázs",null,null]
 ]};
const TECH_ELECTRIC={
 flag:'input_boolean.futestuning_electric_mode',
 on:'script.futestuning_electric_tech_on',
 off:'script.futestuning_electric_tech_off',
 numbers:[
  'number.wifi_rs_szivattyu_beallitasok_inditasi_homerseklet',
  'number.wifi_rs_szivattyu_beallitasok_inditasi_homerseklet_2',
  'number.wifi_rs_szivattyu_beallitasok_inditasi_homerseklet_3'
 ]
};
const TECH_CIRCUIT_ENABLE=[
 "switch.wifi_rs_futeskor_1_szelep_aktiv",
 "switch.wifi_rs_futeskor_2_szelep_aktiv",
 "switch.wifi_rs_futeskor_3_szelep_aktiv"
];
const ROOM_EXTRAS={
"Flóra háló":{climates:["climate.flora_radiator_1_sonoff_1002c88d11","climate.flora_radiator2_sonoff_1002c86b4f"],ac:"climate.c6a66343"},
"Garázs":{climates:["climate.garazs_radiator1_sonoff_1002c889ce","climate.garazs_radiator2_sonoff_1002c88f93"]},
"Gréta háló":{ac:"climate.502cc6c37c75"},
"Szülői háló":{ac:"climate.c6a643cb",pump:"switch.szuloi_halo_futesi_szivattyu_s60tpf_sonoff_1002a6b517_1"},
"Nappali / konyha / étkező":{ac:"climate.a0cd3dc6"},
"Lenti garázs":{pump:"switch.lenti_garazs_futesi_szivattyu_sonoff_1002a6d5d3_1"}
};
// Explicit aliases for the same physical TRV; never discover by name or prefix.
const ROOM_TRV_ALIASES=Object.freeze({
  "climate.greta_radiator_sonoff_1002c87029": "climate.greta_radiator",
  "climate.flora_radiator_1_sonoff_1002c88d11": "climate.flora_radiator_1",
  "climate.flora_radiator2_sonoff_1002c86b4f": "climate.flora_radiator2",
  "climate.dolgozo_radiator_sonoff_1002c8839b": "climate.dolgozo_radiator",
  "climate.foldszinti_furdo_radiator_sonoff_1002c8731b": "climate.foldszinti_furdo_radiator",
  "climate.garazs_radiator1_sonoff_1002c889ce": "climate.garazs_radiator1",
  "climate.garazs_radiator2_sonoff_1002c88f93": "climate.garazs_radiator2"
});
const ROOM_THERMOMETERS=Object.freeze({
 "Gréta háló":"sensor.greta_homero_sonoff_acc8017820_temperature",
 "Flóra háló":"sensor.flora_homero_sonoff_acc8017827_temperature",
 "Dolgozó":"sensor.dolgozo_homero_sonoff_acc8017815_temperature",
 "Emeleti fürdő":"sensor.emeleti_furdo_homero_sonoff_acc8017823_temperature",
 "Földszinti fürdő":"sensor.foldszint_furdo_homero_sonoff_acc8017804_temperature",
 "Hanna háló":"sensor.hanna_homero_sonoff_acc801781e_temperature",
 "Nappali / konyha / étkező":"sensor.nappali_homero_sonoff_acc8017811_temperature",
 "Garázs":"sensor.garazs_homero_sonoff_acc8016e64_temperature"
});
const GREE_WEEKLY={
 "climate.502cc6c37c75":"greta",
 "climate.c6a66343":"flora",
 "climate.c6a643cb":"szuloi",
 "climate.a0cd3dc6":"nappali"
};
const GREE_WEEKDAYS=["Hétfő","Kedd","Szerda","Csütörtök","Péntek","Szombat","Vasárnap"];
// Display-only feedback. The server-side templates own the 5-second debounce.
const EXTENSION_HEATING={
 "Szülői háló":{power:"sensor.szuloi_halo_futesi_szivattyu_s60tpf_sonoff_1002a6b517_power",feedback:"binary_sensor.futestuning_szuloi_halo_fut"},
 "Lenti garázs":{power:"sensor.lenti_garazs_futesi_szivattyu_sonoff_1002a6d5d3_power",feedback:"binary_sensor.futestuning_hozzaepitett_garazs_fut"}
};
const HMV_SENSOR="sensor.wifi_rs_hmv_szenzor_homerseklet";
const BOILER={switch:"switch.bojler_sonoff_1002a15517_1",power:"sensor.bojler_sonoff_1002a15517_power",energy:"sensor.bojler_sonoff_1002a15517_energy_day"};
const SHARED_RADIATOR_ROOMS=new Set(["Emeleti fürdő","Hanna háló","Nappali / konyha / étkező"]);
const TECH_DEMAND=["binary_sensor.wifi_rs_hagyomanyos_szobaterm_1","binary_sensor.wifi_rs_hagyomanyos_szobaterm_2","binary_sensor.wifi_rs_hagyomanyos_szobatermosztat_3"];
const VERSION='0.8.3-rc.5';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const paths={info:'M12 2a10 10 0 1 0 0 20a10 10 0 0 0 0-20M12 10v7M12 7h.01',fire:'M12 2C13 7 20 8 20 15a8 8 0 0 1-16 0c0-4 3-6 5-9 0 4 2 5 3 6 2-3 1-7 0-10Z',home:'m3 11 9-8 9 8v10h-6v-7H9v7H3Z',floor:'M4 21V15H10V9H16V3H22',water:'M12 2C10 6 4 12 4 16a8 8 0 0 0 16 0c0-4-6-10-8-14Z',rad:'M5 4v16M10 4v16M15 4v16M20 4v16M2 7h21M2 17h21',bed:'M3 17V8h18v13M3 17h18M3 21v-4M6 8V4h12v4M7 12h10',bath:'M3 12h18v3a6 6 0 0 1-6 6H9a6 6 0 0 1-6-6ZM6 12V5a3 3 0 0 1 6 0',car:'m4 10 2-6h12l2 6M3 10h18v8H3ZM6 18v3M18 18v3M6 14h1M17 14h1',screen:'M3 3h18v14H3ZM8 21h8M12 17v4',pipe:'M3 3h6v6h6v6h6v6M9 6h12M18 3v6',power:'M12 2v10M6 5a9 9 0 1 0 12 0',leaf:'M20 3C6 1 1 8 5 16c4 8 15 4 15-13ZM5 18 16 7',moon:'M20 15A9 9 0 0 1 9 3a9 9 0 1 0 11 12Z',calendar:'M3 5h18v16H3ZM7 2v6M17 2v6M3 11h18',snow:'M12 2v20M3 7l18 10M3 17 21 7M8 4l4 3 4-3M8 20l4-3 4 3',tank:'M6 5a6 3 0 0 0 12 0 6 3 0 0 0-12 0v14a6 3 0 0 0 12 0V5M6 5a6 3 0 0 0 12 0',chip:'M6 6h12v12H6ZM9 1v5M15 1v5M9 18v5M15 18v5M1 9h5M1 15h5M18 9h5M18 15h5',chart:'M4 21V12M10 21V6M16 21V2M22 21V9',thermo:'M9 14V5a3 3 0 0 1 6 0v9a5 5 0 1 1-6 0ZM12 8v10',check:'m5 12 4 4L20 5'};
const ico=(n,cls='')=>`<svg class="ico ${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[n]||paths.home}"/></svg>`;
const STYLE=`
.tilecontrols button,.dialwrap .round,.accontrols button{touch-action:manipulation}
.radiator-stepper{gap:10px;flex-wrap:wrap}
.radiator-stepper small{display:block;color:#aac4d8}
.radiator-stepper .tilecontrols{display:flex;align-items:center;gap:8px}
.radiator-stepper .tilecontrols b{min-width:5em;text-align:center}
:host{display:block;min-width:0;color:#eff8ff;font:500 15px/1.3 system-ui,-apple-system,sans-serif}*{box-sizing:border-box}button{font:inherit;color:inherit;cursor:pointer}button:disabled{opacity:.4;cursor:not-allowed}button:focus-visible,[tabindex]:focus-visible{outline:3px solid #fff;outline-offset:3px}.ico{width:30px;height:30px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round;flex:none}.root{padding:12px;background:radial-gradient(ellipse at 50% 0,#0d2d47,#001321 65%);border-radius:22px;min-height:calc(100vh - 80px);--blue:#36c8ff;--muted:#9fc8e3}.mast{display:flex;align-items:center;gap:20px;padding:17px 25px;margin-bottom:14px;border:1px solid #12658d;border-radius:32px;background:linear-gradient(110deg,#041827,#092d49 55%,#031522)}.brand{display:flex;align-items:center;gap:18px;flex:1;min-width:0}.brand>.ico{width:48px;height:58px;fill:#ff5939;stroke:#ff5939;filter:drop-shadow(0 0 14px #ff423a80)}h1{font-size:clamp(26px,3vw,45px);margin:0;font-weight:800;line-height:1.1}h2{font-size:clamp(18px,1.6vw,24px);margin:0 0 12px;color:#64dfff}.subtitle{color:var(--muted);font-size:clamp(12px,1.2vw,17px);margin-top:5px}.mastinfo{display:flex;align-items:center;gap:13px;border-left:1px solid #1b6688;padding-left:20px;min-width:100px}.mastinfo .ico{color:#5ed1ff}.mastinfo strong{display:block;font-size:19px}.muted,.label{color:var(--muted);font-size:13px}.tiny{font-size:11px;color:var(--muted)}.version{font-size:10px;color:#83b5d1}.panel{background:linear-gradient(125deg,#031928,#062740);border:1px solid #198ab7;border-radius:15px;min-width:0;padding:15px}.homegrid{display:grid;grid-template-columns:minmax(0,2.2fr) minmax(280px,1fr);gap:13px}.twocol{display:grid;grid-template-columns:1fr 1.3fr;gap:12px}.threecol{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-top:12px}.zone{width:100%;text-align:left;background:radial-gradient(ellipse at 90% 5%,#09578b40,transparent 70%),linear-gradient(135deg,#052940,#001927);border:1px solid #159cd0;border-radius:15px;padding:17px 15px 11px;color:#f6fbff;display:flex;flex-direction:column;min-width:0;overflow:hidden}.zone.hot{border-color:#ff5142;background:radial-gradient(ellipse at 80% 50%,#ad222a35,transparent 70%),linear-gradient(135deg,#34141e,#100e19);box-shadow:inset 0 0 20px #fa352333,0 0 7px #ef443322}.zonehead{display:flex;align-items:center;gap:14px;min-height:74px}.orb{width:64px;height:64px;border:2px solid #38c6ff;border-radius:50%;display:grid;place-items:center;color:#72dbff;box-shadow:inset 0 0 14px #0abaff40,0 0 15px #0abaff20;flex:none}.orb .ico{width:38px;height:38px}.hot .orb{color:#ff7162;border-color:#fa5548;box-shadow:0 0 15px #f3454d40}.zone h3{font-size:clamp(18px,1.8vw,27px);margin:0;line-height:1.15}.chevron{margin-left:auto;color:#8ce0ff;font-size:29px}.zonevalue{font-size:clamp(30px,3.7vw,56px);font-weight:800;letter-spacing:-1px;line-height:1.1;margin:9px 0 12px;text-align:center;white-space:nowrap}.targetline{display:flex;justify-content:space-between;gap:8px;font-size:15px;color:#a9d9f4;margin-bottom:12px;flex-wrap:wrap}.targetline b{color:#b8e6ff;font-size:19px}.statusbar{margin-top:auto;border:1px solid #17618b;border-radius:11px;background:linear-gradient(#06416a80,#06304e);display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:49px;padding:8px 10px}.statusbar strong{white-space:nowrap;font-size:18px;display:flex;align-items:center;gap:8px}.statusbar .ico{width:25px;height:25px}.statusbar small{font-size:11px;max-width:48%;text-align:right}.hot .statusbar{border-color:#b63a36;background:linear-gradient(#8d222a90,#36111d);color:#ffb0a7}.summary h2{display:flex;gap:10px;align-items:center}.summarybox{display:flex;align-items:center;gap:14px;background:linear-gradient(120deg,#073856,#001522);border:1px solid #168dbb;border-radius:13px;margin:9px 0 0;padding:12px;min-height:78px}.summarybox>.ico{width:40px;height:40px;color:#55d5ff}.summarybox strong{font-size:clamp(20px,2vw,28px);display:block;line-height:1.15;overflow-wrap:anywhere}.good{color:#34e5aa}.danger{color:#ff6857}.banner{margin-top:13px;display:grid;grid-template-columns:minmax(240px,1fr) 1.3fr;align-items:center;gap:14px;overflow:hidden}.banner h2{color:#fff;font-size:25px}.banner .preview{height:150px;width:100%}.btn{border:1px solid #149bd3;border-radius:10px;background:linear-gradient(#085a91,#06314f);padding:10px 16px;min-height:44px}.primary{background:linear-gradient(#0889e8,#0753a3);border-color:#22caff;box-shadow:0 0 13px #008aff60;font-weight:750}.navbuttons{display:flex;gap:8px;flex-wrap:wrap;margin-top:13px}.floors-layout{display:grid;grid-template-columns:minmax(0,1.9fr) minmax(330px,1fr);gap:13px}.floor{display:grid;grid-template-columns:180px minmax(0,1fr);gap:13px;margin-bottom:13px}.floorlabel{min-width:0;flex-wrap:wrap;color:#64dfff;padding:8px 0;display:flex;align-items:flex-start;gap:10px}.floorlabel .ico{width:42px;height:42px}.floorlabel h2{margin:0;font-size:24px}.roomgrid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.roomcard{padding:12px 9px 7px;min-height:156px;position:relative}.roomcard.selected{outline:2px solid #21d6ff;box-shadow:0 0 13px #07bbff55}.roomcard .zonehead{min-height:35px;gap:8px}.roomcard .zonehead .ico{color:#6ed6ff;width:30px;height:30px}.roomcard.hot .zonehead .ico{color:#ff6c63}.roomcard h3{font-size:14px;overflow-wrap:anywhere}.roomcard .zonevalue{font-size:27px;margin:8px 0 3px}.roomcard .roomtarget{font-size:16px;text-align:center;color:#d3edff;min-height:22px;margin-bottom:9px}.roomcard .statusbar{min-height:35px;padding:5px 7px}.roomcard .statusbar strong{white-space:nowrap;font-size:13px}.detail{align-self:start;position:sticky;top:12px;padding:16px}.detailhead{display:flex;align-items:center;gap:12px}.detailhead h2{color:#fff;font-size:25px;margin:0}.detailhead .orb{width:58px;height:58px}.dialwrap{position:relative;width:100%;max-width:390px;margin:10px auto 0;aspect-ratio:1.15}.dialsvg{width:100%;height:100%;position:absolute;inset:0}.dialtext{position:absolute;top:30%;left:16%;right:16%;text-align:center}.dialtext .current{display:block;font-size:clamp(29px,3vw,44px);font-weight:800;white-space:nowrap}.dialtext .setpoint{display:block;color:#43b4ff;font-size:27px;font-weight:800;line-height:1.15;overflow-wrap:anywhere}.dialtext hr{border:0;border-top:1px solid #19739f;margin:11px 0}.round{position:absolute;top:45%;border:1px solid #61cfff;background:#092a47;width:46px;height:46px;border-radius:50%;font-size:30px}.round.minus{left:0}.round.plus{right:0}.presetgrid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:7px}.preset{background:linear-gradient(#073454,#031b30);border:1px solid #187ea6;border-radius:10px;padding:10px 3px;min-height:87px;font-size:12px}.preset .ico{display:block;margin:auto auto 6px}.preset.active{border-color:#36daff;background:linear-gradient(#0a68b0,#064477);box-shadow:inset 0 0 15px #0aafff55}.acpanel{margin-top:12px}.acrow{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}.acrow .ico{color:#5bd6ff}.accontrols{display:flex;gap:6px;flex-wrap:wrap;margin-top:10px}.accontrols .btn{padding:8px;flex:1;font-size:12px}.accontrols select{max-width:100%;min-height:44px;border:1px solid #168dbb;background:#082c46;color:white;border-radius:8px;padding:8px}.inforow{display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-bottom:1px solid #15445f;font-size:12px}.error{color:#ff9c88;margin:8px 0;font-size:13px}.plant-top{display:grid;grid-template-columns:1.2fr 1.4fr 1fr;gap:12px}.plant-top h2{font-size:18px}.metricrow{display:flex;justify-content:space-between;gap:10px;align-items:center}.plant-svg{width:100%;display:block;min-width:900px}.diagram{overflow:auto;margin:12px 0}.plant-bottom{display:grid;grid-template-columns:1fr 1.2fr 1fr;gap:12px}.plant-bottom p{font-size:12px;color:var(--muted);margin:7px 0}.overlay{position:fixed;inset:0;z-index:1100;background:#00101be8;display:grid;place-items:center;padding:15px}.modal{width:min(460px,100%)}.stepper{display:flex;gap:20px;align-items:center;justify-content:center;margin:24px 0}.stepper strong{font-size:32px}.note{font-size:11px;color:#8ab6d1;margin-top:8px}.back{white-space:nowrap}.pump-spin{animation:ftspin 2s linear infinite}@keyframes ftspin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.pump-spin{animation:none}.flow-arrows{display:none}}.plantreading{font-size:28px;font-weight:750}.selected-label{color:#34d6ff}@media(min-width:851px) and (max-width:1280px){.mast{padding:12px 17px}.view-home .zone{padding:12px 11px 9px}.view-home .zonehead{min-height:55px}.view-home .zonevalue{margin:7px 0 9px;font-size:37px}.view-home .zone h3{font-size:20px}.view-home .subtitle{font-size:13px}.view-home .statusbar{min-height:42px}.threecol .statusbar strong{font-size:14px}.view-home .targetline{font-size:13px;margin-bottom:9px}.view-home .summarybox{padding:8px 10px;min-height:64px}.view-home .summarybox strong{font-size:22px}.view-home .banner .preview{height:125px}.view-home .banner{padding:12px}.roomcard{min-height:130px}.floor{padding:10px;gap:9px}.roomcard .zonevalue{font-size:24px;margin:4px 0}.roomcard .zonehead{min-height:30px}.roomcard .roomtarget{margin-bottom:6px}.roomcard .statusbar{min-height:31px}.detail{padding:12px}.dialwrap{max-width:320px}.preset{min-height:75px;padding:7px 3px}.preset .ico{width:24px;height:24px}.detail .panel{padding:10px}.acpanel{margin-top:9px}}@media(max-width:1100px){.mast{padding:13px;gap:10px}.mastinfo{padding-left:10px;min-width:80px}.mastinfo strong{font-size:15px}.homegrid{grid-template-columns:minmax(0,2fr) minmax(240px,1fr)}.floor{grid-template-columns:105px minmax(0,1fr);gap:8px}.floorlabel{display:block}.floorlabel h2{font-size:20px}.floors-layout{grid-template-columns:minmax(0,1.65fr) minmax(310px,1fr)}.roomcard h3{font-size:12px}.roomcard .zonevalue{font-size:23px}.roomtarget{font-size:13px!important}.roomcard .zonehead .ico{width:23px}.zonehead{gap:8px}.orb{width:49px;height:49px}.orb .ico{width:30px;height:30px}.zone h3{font-size:19px}.statusbar strong{white-space:nowrap;font-size:15px}.zonevalue{font-size:39px}.summarybox{padding:10px;min-height:74px}.mastinfo.indoor{display:none}}@media(max-width:850px){.homegrid,.floors-layout{grid-template-columns:1fr}.detail{position:static}.mastinfo.date{display:none}.threecol .zonevalue{font-size:32px}.plant-top,.plant-bottom{grid-template-columns:1fr}.banner{grid-template-columns:1fr 1fr}.floor{grid-template-columns:110px 1fr}}@media(max-width:560px){.mastinfo{display:none}.root{padding:8px}.mast{border-radius:18px}.twocol,.threecol{grid-template-columns:1fr}.banner{grid-template-columns:1fr}.floor{display:block}.floorlabel{display:flex;margin-bottom:10px}.roomgrid{grid-template-columns:repeat(2,minmax(0,1fr))}.brand>.ico{width:32px;height:40px}.zonevalue{font-size:40px}.roomcard h3{font-size:14px}.roomcard .zonevalue{font-size:25px}.panel{padding:10px}}
/* Approved landscape iPad room overview. No permanent detail sidebar. */
.view-rooms{container-type:inline-size;min-height:0;height:calc(100dvh - 80px);display:flex;flex-direction:column;gap:8px;padding:10px}
.roomsheader{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:40px}.roomsheader>div,.roomsheader nav{display:flex;align-items:center;gap:10px}.roomsheader h1{font-size:22px;font-weight:600}.roomsheader .ico{color:#ff8b70;width:24px;height:24px}.roomsheader .btn{font-size:12px;padding:6px 12px}.roomsheader nav span{font-size:12px;color:#a6c8de}
.view-rooms .floors-layout{display:grid;grid-template-columns:1fr;grid-template-rows:1fr 2.04fr 1fr;gap:10px;flex:1;min-height:0}.view-rooms .floor{grid-template-columns:11% minmax(0,1fr);margin:0;gap:10px;padding:10px;min-height:0}.view-rooms .floorlabel{display:flex;flex-direction:column;justify-content:center;gap:5px;padding:0}.view-rooms .floorlabel h2{font-size:clamp(15px,1.8cqw,19px);font-weight:600}.view-rooms .floorlabel .ico{width:30px;height:30px}.view-rooms .floorlabel .label{font-size:12px}.view-rooms .roomgrid{grid-auto-rows:1fr;min-height:0}
.view-rooms .roomcard{display:grid;grid-template-rows:minmax(0,1fr) auto;padding:6px 10px 5px;min-height:0;border-color:#3a647e;border-radius:12px;background:linear-gradient(130deg,#102d41,#0a1e2e)}.room-open{display:flex;flex-direction:column;justify-content:space-between;width:100%;min-height:0;padding:2px 0 3px;border:0;background:transparent;text-align:left}.view-rooms .roomcard .zonehead{width:100%;min-height:0;gap:8px}.view-rooms .roomcard h3{font-size:clamp(12px,1.6cqw,17px);font-weight:600}.view-rooms .roomcard .zonehead .ico{width:25px;height:25px}.view-rooms .roomcard .chevron{font-size:20px}.roomreadings{display:flex;align-items:center;justify-content:space-between;gap:6px;width:100%;min-width:0}.view-rooms .roomcard .zonevalue{font-size:clamp(23px,3.25cqw,34px);font-weight:600;margin:0;line-height:1.3}.view-rooms .roomcard .roomtarget{min-height:0;margin:0;text-align:right;font-size:clamp(11px,1.4cqw,15px)!important;max-width:55%;overflow-wrap:anywhere}.roomtarget small{display:block;color:#9dbbd0;font-size:11px}.roomtarget b{font-weight:500}.tilefoot{display:flex;align-items:center;justify-content:space-between;gap:4px;border-top:1px solid #28617a;padding-top:3px;min-height:48px}.roomstate{font-size:clamp(10px,1.2cqw,13px);color:#adccdf}.tilecontrols{display:flex;gap:6px;flex:none}.tilecontrols button{width:44px;height:44px;border:1px solid #356e8e;border-radius:8px;background:#0a2d44;font-size:23px;padding:0}.tilecontrols button:disabled{opacity:.28}
.view-rooms .roomcard.heating{background:linear-gradient(130deg,#4b2328,#28151d);border-color:#d2674e}.heating .roomstate,.roomlegend .heating{color:#ffae91}.view-rooms .roomcard.demand{background:linear-gradient(130deg,#153d30,#0a231f);border-color:#3d9571}.demand .roomstate,.roomlegend .demand{color:#85e7b7}.roomlegend .idle{color:#adccdf}.view-rooms .roomcard.unknown{background:#111f2c;border-color:#3f5262}.unknown .roomstate,.roomlegend .unknown{color:#a6b3c1}.roomsfooter{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:11px;color:#88abc1;min-height:20px}.roomlegend{display:flex;gap:16px}.room-command:empty{display:none}.room-command{margin:0;font-size:12px}
.room-overlay{position:fixed;inset:0;z-index:1000;display:grid;place-items:center;background:#000c17d9;padding:20px}.room-dialog{width:min(800px,100%);max-height:calc(100dvh - 40px);display:flex;flex-direction:column;padding:0;box-shadow:0 16px 60px #0009}.room-dialog-header,.room-dialog-footer{display:flex;align-items:center;justify-content:space-between;padding:10px 18px;gap:10px;border-bottom:1px solid #20536e;flex:none}.room-dialog-header h2{margin:0;font-size:23px}.room-dialog-body{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);gap:18px;padding:14px 18px;overflow:auto;min-height:0;overscroll-behavior:contain}.room-dialog-footer{justify-content:flex-end;border-top:1px solid #20536e;border-bottom:0}.room-thermostat,.room-more{min-width:0}.room-dialog .detailhead{display:none}.room-dialog .dialwrap{max-width:280px;margin:0 auto}.room-dialog .dialtext .current{font-size:32px}.room-dialog .dialtext .setpoint{font-size:24px}.room-dialog .preset{min-height:68px;padding:7px 3px}.room-dialog .preset .ico{width:22px;height:22px}.room-dialog .presetgrid{grid-template-columns:repeat(auto-fit,minmax(70px,1fr))}.room-dialog .panel{padding:10px}.room-dialog .acpanel:first-child{margin-top:0}.room-dialog .inforow{flex-wrap:wrap;overflow-wrap:anywhere}.room-dialog .inforow>span{max-width:100%}
@media(min-width:601px) and (max-width:850px){.view-rooms .floor{padding:6px;gap:7px}.view-rooms .roomgrid{gap:6px}.view-rooms .roomcard{padding:4px 7px}.view-rooms .roomcard .zonehead .ico{display:none}.tilecontrols{gap:4px}}
@media(min-height:700px) and (max-height:745px) and (min-width:601px){.view-rooms .floor{padding:5px}.view-rooms .roomcard{padding-block:3px}.view-rooms .roomcard .zonevalue{font-size:25px}.view-rooms .roomcard h3{font-size:13px}}
@media(max-height:699px) and (min-width:601px){.view-rooms{height:auto;min-height:calc(100dvh - 80px)}.view-rooms .roomgrid{grid-auto-rows:minmax(135px,1fr)}}
@media(max-width:600px){.view-rooms{height:auto;min-height:calc(100dvh - 80px)}.view-rooms .floors-layout{display:flex;flex-direction:column}.view-rooms .floor{display:block}.view-rooms .floorlabel{flex-direction:row;justify-content:flex-start;align-items:center;margin-bottom:8px}.view-rooms .floorlabel>div{display:flex;align-items:center;gap:8px}.view-rooms .roomgrid{grid-template-columns:repeat(2,minmax(0,1fr));grid-auto-rows:145px}.roomsheader nav span,.roomsfooter>span{display:none}.roomsheader{gap:4px}.roomsheader nav{gap:4px}.roomsheader .btn{padding:6px}.roomsheader h1{font-size:19px}.view-rooms .roomcard h3{font-size:13px}.view-rooms .roomcard .zonevalue{font-size:25px}.roomlegend{gap:10px;font-size:10px}.room-overlay{padding:10px}.room-dialog{max-height:calc(100dvh - 20px)}.room-dialog-body{grid-template-columns:1fr}.room-dialog-header h2{font-size:20px}.room-dialog .dialwrap{max-width:250px}}

/* Fit the two overview pages to a landscape tablet; keep the schematic intact. */
@media(min-width:601px) and (min-aspect-ratio:1/1){
.view-home,.view-plant{container-type:inline-size;height:calc(100dvh - 80px);min-height:0;padding:10px;display:flex;flex-direction:column;gap:8px}
.view-home .mast,.view-plant .mast{margin:0;padding:6px 12px;border-radius:18px;gap:12px;flex:none}.view-home .brand,.view-plant .brand{gap:10px}.view-home .brand>.ico,.view-plant .brand>.ico{width:32px;height:40px}.view-home h1,.view-plant h1{font-size:27px}.view-home .mast .subtitle,.view-plant .mast .subtitle{font-size:11px;margin-top:2px;line-height:1.15}.view-home .mast .version,.view-plant .mast .version{font-size:9px;line-height:1.15}.view-home .mastinfo,.view-plant .mastinfo{min-width:0;gap:7px;padding-left:10px}.view-home .mastinfo .ico,.view-plant .mastinfo .ico{width:23px;height:23px}.view-home .mastinfo strong,.view-plant .mastinfo strong{font-size:14px}.view-home .label,.view-plant .label{font-size:12px}
.view-home .homegrid{flex:1;min-height:0;gap:8px;grid-template-columns:minmax(0,2.3fr) minmax(210px,1fr)}.view-home .homegrid>section{display:grid;grid-template-rows:1fr 1fr;gap:8px;min-height:0}.view-home .twocol,.view-home .threecol{gap:8px;min-height:0;margin:0}.view-home .zone{padding:10px;min-height:0;border-radius:12px}.view-home .zonehead{min-height:44px;gap:8px}.view-home .zonehead>div{min-width:0;overflow-wrap:anywhere}.view-home .threecol .zone .subtitle{font-size:10px}.view-home .threecol .zone{padding:7px}.view-home .threecol .zonehead{min-height:32px}.view-home .threecol .orb{display:none}.view-home .threecol .zonevalue{font-size:27px}.view-home .threecol .statusbar{min-height:32px}.view-home .threecol .zonevalue{margin:5px 0}.view-home .threecol .targetline{margin-bottom:5px}.view-home .orb{width:42px;height:42px}.view-home .orb .ico{width:27px;height:27px}.view-home .zone h3{font-size:clamp(16px,1.85cqw,22px)}.view-home .zone .subtitle{font-size:12px;margin-top:3px}.view-home .zonevalue{font-size:clamp(29px,3.6cqw,42px);margin:7px 0;line-height:1.1}.view-home .targetline{font-size:12px;gap:5px;margin-bottom:7px}.view-home .targetline b{font-size:17px}.view-home .statusbar{min-height:38px;padding:5px 7px;gap:5px;border-radius:8px}.view-home .statusbar strong{font-size:14px;white-space:normal;gap:5px}.view-home .statusbar .ico{width:20px;height:20px}.view-home .statusbar small{font-size:10px}.view-home .summary{padding:10px;display:flex;flex-direction:column;gap:6px;min-height:0}.view-home .summary h2{font-size:18px;margin:0 0 2px;gap:7px}.view-home .summary h2 .ico{width:23px;height:23px}.view-home .summarybox{flex:1;min-height:0;padding:7px 10px;margin:0;gap:9px}.view-home .summarybox>.ico{width:28px;height:28px}.view-home .summarybox>div{min-width:0}.view-home .summarybox strong{font-size:clamp(17px,2.1cqw,24px)}
.view-home .banner{flex:none;margin:0;min-height:100px;padding:8px 12px;gap:12px;grid-template-columns:minmax(260px,1fr) 1.3fr;border-radius:12px;overflow:visible}.view-home .banner h2{display:flex;align-items:center;gap:8px;font-size:20px;margin:0 0 3px}.view-home .banner h2 .ico{width:24px;height:24px}.view-home .banner .subtitle{font-size:12px}.view-home .banner .preview{height:96px}.view-home .navbuttons{margin-top:6px;gap:6px}.view-home .navbuttons .btn{min-height:44px;padding:6px 12px;font-size:12px}
.view-plant .plant-top{grid-template-columns:1.1fr 1.4fr 1.1fr;gap:8px;flex:none}
.view-plant .plant-top .panel{display:flex;flex-direction:column}
.view-plant .plant-top .panel>div{margin-block:0}.view-plant .plant-top .panel{justify-content:flex-start}.view-plant .plant-top .panel .inforow:last-child{border-bottom:0}
.view-plant .plant-bottom{grid-template-columns:1fr 1.2fr 1fr;gap:8px;flex:none}.view-plant .plant-top .panel,.view-plant .plant-bottom .panel{padding:8px 10px;border-radius:11px}.view-plant .plant-top h2,.view-plant .plant-bottom h2{display:flex;align-items:center;gap:6px;font-size:clamp(13px,1.45cqw,16px);margin:0 0 3px}.view-plant .plant-top h2 .ico{width:21px;height:21px}.view-plant .inforow{font-size:clamp(11px,1.15cqw,14px);padding:2px 0;gap:6px;flex-wrap:wrap}.view-plant .metricrow{font-size:clamp(11px,1.2cqw,14px);gap:6px;flex-wrap:wrap}.view-plant .plantreading{font-size:23px}.view-plant .note{font-size:10px;margin-top:4px}.view-plant .plant-bottom p{font-size:11px;line-height:1.25;margin:3px 0}.view-plant .diagram{flex:1 1 0;min-height:0;margin:0;overflow:visible;display:flex;align-items:center;justify-content:center}.view-plant .plant-svg{width:100%;height:100%;min-width:0;max-height:100%;display:block}
}
@container(max-width:850px){.view-home .mastinfo.date,.view-plant .mastinfo.date{display:none}.view-home .threecol .orb{display:none}.view-home .homegrid{grid-template-columns:minmax(0,2.3fr) minmax(180px,1fr)}.view-home .zone{padding:8px}.view-home .zonehead{gap:5px}.view-home .statusbar{flex-wrap:wrap}.view-home .statusbar small{max-width:100%;text-align:left}.view-home .banner{grid-template-columns:minmax(240px,1fr) 1fr}.view-plant .plant-top h2,.view-plant .plant-bottom h2{font-size:13px}.view-plant .plant-top .panel,.view-plant .plant-bottom .panel{padding:6px 8px}}
@media(min-width:601px) and (orientation:landscape) and (max-height:650px){.view-home,.view-plant{height:auto;min-height:calc(100dvh - 80px)}.view-home .homegrid{flex:none;min-height:440px}.view-plant .diagram{flex:none;min-height:320px}}

/* Room backgrounds: demand off grey, confirmed operation red, pending demand green. */
.view-rooms .roomcard.idle{background:#303840;border-color:#77818c}.view-rooms .roomcard.idle .roomstate{color:#edf0f3}.view-rooms .roomcard.heating{background:#70282e;border-color:#ef777c}.view-rooms .roomcard.heating .roomstate{color:#fff0f0}.view-rooms .roomcard.demand{background:#194c37;border-color:#59bd8c}.view-rooms .roomcard.demand .roomstate{color:#d4ffe7}.view-rooms .roomcard.unknown{background:#202b36;border-color:#8193a2;border-style:dashed}.view-rooms .roomcard .roomstate{line-height:1.15;min-width:0}.view-rooms .roomcard .roomtarget,.view-rooms .roomcard .roomtarget small{color:#e2ecf4}.view-rooms .roomcard .tilefoot{border-color:#ffffff45}.roomlegend .heating{color:#ff9299}.roomlegend .idle{color:#bfc5cd}.roomlegend .demand{color:#85e7b7}

/* Home circuit cards use the same full-background states as room cards. */
.view-home .circuit-tile{position:relative;min-width:0;min-height:0;display:flex}.view-home .circuit-tile>.zone{flex:1}.view-home .has-demand-warning .statusbar{padding-right:36px}.view-home .demand-warning{position:absolute;right:13px;bottom:13px;width:28px;height:28px;border:1px solid #ffd66b;border-radius:8px;background:#26313a;color:#ffd66b;font-size:20px;font-weight:800;cursor:pointer;line-height:1}.view-home .zone.tempering{background:#16476c;border-color:#65baff}.view-home .zone.tempering .statusbar{background:#0002;border-color:#ffffff45;color:#fff}.view-home .zone.idle{background:#303840;border-color:#77818c}.view-home .zone.heating{background:#70282e;border-color:#ef777c}.view-home .zone.demand{background:#194c37;border-color:#59bd8c}.view-home .zone.unknown{background:#202b36;border-color:#8193a2;border-style:dashed}.view-home .zone:is(.idle,.heating,.demand,.unknown) .statusbar{background:#0002;border-color:#ffffff45;color:#fff}.view-home .zone:is(.idle,.heating,.demand,.unknown) :is(.subtitle,.targetline,.targetline b){color:#e2ecf4}
.living-parts{min-width:0;flex:1;display:flex;flex-direction:column;gap:3px;width:100%;font-size:clamp(10px,1.1cqw,12px);line-height:1.2}.living-part{display:flex;flex-wrap:wrap;justify-content:space-between;column-gap:4px;row-gap:0;color:#e2ecf4}.living-part.heating b{color:#fff0f0}.living-part.demand b{color:#d4ffe7}.living-part.idle b{color:#edf0f3}.living-part.unknown b{color:#c2d0dc}
.view-rooms .roomcard .zonehead .heating-flame .ico{width:20px;height:24px;fill:#ffb265;stroke:#ffd8a1}.heating-flame{display:inline-flex;flex:none}.view-rooms .roomcard .zonehead .heating-flame+.chevron{margin-left:0}@media(max-width:560px){.tilefoot:has(.living-parts){flex-wrap:wrap}.tilefoot .living-parts{flex-basis:100%}.living-part{flex-wrap:nowrap}}
.info-button .ico{width:22px;height:22px}.info-button{display:inline-flex;align-items:center;justify-content:center;font-size:23px;line-height:1;padding:6px 12px;min-width:43px}.info-dialog{width:min(950px,96vw);max-height:88vh;overflow:auto}.info-dialog .plant-bottom,.info-dialog>.panel{margin-top:12px}.info-dialog p:last-child{margin-bottom:0}.view-home .extension-zone .zonevalue{margin-block:auto}.view-home .extension-zone .statusbar{margin-top:0}.home-links{justify-content:center;margin:8px 0 0}.mastinfo.outdoor{min-width:104px}
.ac-weekly-row{display:flex;align-items:center;gap:9px;flex-wrap:wrap;margin-top:12px}.weekly-dialog{width:min(940px,96vw);max-height:92vh;overflow:auto}.weekly-master{display:flex;align-items:center;gap:10px;padding:12px 4px;font-weight:700}.weekly-days{display:grid;gap:7px}.weekly-day{display:grid;grid-template-columns:1.05fr repeat(4,minmax(0,1fr));gap:8px;padding:9px;border:1px solid #19698d;border-radius:12px;align-items:end}.weekly-day label{font-size:12px;color:#c7e7fc;display:grid;gap:5px}.weekly-day .weekly-day-label{display:flex;align-items:center;font-size:14px;font-weight:700;gap:8px}.weekly-day input:not([type=checkbox]),.weekly-day select{width:100%;min-width:0;min-height:42px;background:#082c46;color:#fff;border:1px solid #168dbb;border-radius:9px;padding:7px}.weekly-day input[type=checkbox],.weekly-master input{width:19px;height:19px;accent-color:#3da9ff}.weekly-actions{display:flex;justify-content:flex-end;gap:10px;margin:12px 0}@media(max-width:760px){.weekly-day{grid-template-columns:repeat(2,minmax(0,1fr))}.weekly-day-label{grid-column:1/-1}} 
.tech-enabled.enabled{color:#57e69a;font-weight:800}.tech-enabled.disabled{color:#ff9e8c;font-weight:800}.tech-enabled.unknown{color:#acc4d6}.tech-toggle{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:18px;padding:12px;border:1px solid #267e9e;border-radius:12px}.tech-toggle .btn{min-width:120px}
.history-dialog{width:min(1120px,96vw);max-height:92dvh;overflow:auto}.history-chart{width:100%;min-width:520px;display:block}.history-dialog [data-history-body]{min-width:0}.history-table{overflow:auto;margin:12px 0}.history-table table{color:#eff8ff;border-collapse:collapse;width:100%;font-size:13px}.history-table td,.history-table th{padding:9px;border-bottom:1px solid #345266;text-align:left;white-space:nowrap}.history-key{font-size:13px}.history-dialog h3{margin-top:24px}.history-dialog .history-chart{min-width:0}/* Prevent HMV pump status and electric boiler power labels from forcing zone overflow at tablet widths. */
.view-home .threecol .statusbar{flex-wrap:wrap;align-content:center}
.view-home .threecol .statusbar strong{white-space:normal;min-width:0;overflow-wrap:anywhere;flex:1 1 100%;font-size:clamp(12px,1.5vw,16px);line-height:1.22}
.view-home .threecol .statusbar small{max-width:100%;width:100%;text-align:left;overflow-wrap:anywhere;font-size:clamp(10px,1.15vw,12px)}
.view-home .threecol .statusbar .ico{flex:none;width:19px;height:19px}
.view-home .threecol [data-hmv-diagnostic]{min-width:0;max-width:100%;white-space:normal;overflow-wrap:anywhere}
.view-home .threecol .hmv-info{flex:none;margin-left:auto;display:grid;place-items:center;min-height:34px;width:34px;padding:4px;border-radius:8px}.view-home .threecol .hmv-info .ico{width:20px;height:20px}.view-home .threecol .hmv-zonehead{min-height:34px}.view-home .threecol .hmv-zonehead>div{flex:1;min-width:0}
.electric-mode{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 15px;margin:6px 0 9px;border:1px solid #267e9e;border-radius:14px;background:#092d43}.electric-mode .subtitle{font-size:12px;color:#afcadc;margin-top:3px}.electric-mode button{min-height:40px;white-space:normal}@media(max-width:720px){.electric-mode{flex-wrap:wrap}.electric-mode button{width:100%}}
`;
class FutestuningCard extends HTMLElement{
 setConfig(c){this.cfg={view:'home',...c};if(!['home','plant','rooms'].includes(this.cfg.view))throw Error('Ismeretlen nézet');if(!this.shadowRoot){this.attachShadow({mode:'open'});this.shadowRoot.innerHTML='<style>'+STYLE+'</style><div id="root"></div><div id="modal"></div>'}this.render()}
 set hass(h){
  this._hass=h;
  for(const [id,request] of this.temperatureRequests||[]){
   if(request.accepted&&this.num(this.s(id)?.attributes?.temperature)===request.value)
    this.clearTemperatureRequest(id,request);
  }
  this.render();
 } get hass(){return this._hass} s(id){return this._hass?.states?.[id]} on(id){return this.s(id)?.state==='on'}
 num(v){return (typeof v==='number'||typeof v==='string'&&v.trim()!=='')&&Number.isFinite(Number(v))?Number(v):null}
 temp(v){const n=this.num(v);return n!==null&&n>-100&&n<150?n.toFixed(1).replace('.',',')+' °C':'—'} fmt(id){return this.temp(this.s(id)?.state)} target(id){return this.temp(this.temperatureRequests?.get(id)?.value??(this.isTrv(id)?this.trvTarget(id):this.s(id)?.attributes?.temperature))}
 good(id){const s=this.s(id);return !!s&&s.state!==null&&s.state!==undefined&&s.state!==''&&!['unknown','unavailable'].includes(s.state)}
 trvLegacy(id){return Object.keys(ROOM_TRV_ALIASES).find(k=>ROOM_TRV_ALIASES[k]===id)||id}
 trvSensor(id,suffix){return 'sensor.'+this.trvLegacy(id).slice(8)+'_'+suffix}
 trvNumber(id,suffix){const key=this.trvSensor(id,suffix);return this.good(key)?this.num(this.s(key).state):null}
 trvTarget(id){const value=this.trvNumber(id,'current_target_temperature');if(value!==null&&value>=0&&value<=50)return value;const legacy=this.trvLegacy(id),values=[legacy,ROOM_TRV_ALIASES[legacy]].filter(x=>this.good(x)).map(x=>this.num(this.s(x).attributes?.temperature)).filter(x=>x!==null);return values.length&&values.every(x=>x===values[0])?values[0]:null}
 trvMode(id){const v=this.trvNumber(id,'work_mode');return v===null?null:({0:'heat',1:'off',2:'auto'}[v]||'unknown')}
 trvWriteSafe(id){const mode=this.trvMode(id),s=this.s(id),target=this.trvTarget(id);return (mode===null||mode==='heat')&&s?.state==='heat'&&target!==null&&this.num(s.attributes?.temperature)===target&&(s.attributes?.supported_features===undefined||!!(Number(s.attributes.supported_features)&1))}

 powerLabel(id){const n=this.num(this.s(id)?.state);return n===null?'—':n.toLocaleString('hu-HU')+' W'}
 boilerHeating(){const s=this.s(BOILER.switch)?.state,n=this.num(this.s(BOILER.power)?.state);return s==='off'?false:s==='on'&&n!==null?n>100:null}
 heatState(id){
  if(this.isTrv(id)){const work=this.trvNumber(id,'work_state');if(work!==null)return work===1?true:work===0?false:null}
  const legacy=Object.keys(ROOM_TRV_ALIASES).find(key=>ROOM_TRV_ALIASES[key]===id)||id;
  const candidates=[id,legacy,ROOM_TRV_ALIASES[legacy]].filter(Boolean);
  for(const candidate of new Set(candidates)){
   if(!this.good(candidate))continue;
   const a=this.s(candidate).attributes?.hvac_action;
   if(a==='heating')return true;
   if(['idle','off','cooling','dry','fan','fan_only'].includes(a))return false;
  }
  return null;
 }
 roomClimates(r){return this.roomControlIds(r).filter(id=>this.good(id))}
 // Keep SONOFF demand separate from independently observed heating operation.
 radiatorDemand(){const direct='switch.radiator_szivattyu_mini_d_sonoff_10029bc6bf_1';return this.binaryState(this.s(direct)?direct:DATA.circuits[2][3])}
 circuitDemand(i){if(i===2)return this.radiatorDemand();const direct=i===1?'switch.padlo_szivattyu_mini_d_sonoff_10029bc9ca_1':i===0?'switch.pince_szivattyu_mini_d_sonoff_10029bc9f9_1':null;return this.binaryState(direct&&this.s(direct)?direct:DATA.circuits[i][3])}
 isLivingRoom(r){return r[1]==='Nappali / konyha / étkező'}
 heatingAppearance(demand,operation){
  if(demand===false)return 'idle';
  if(demand!==true||operation===null)return 'unknown';
  return operation?'heating':'demand';
 }
 heatingLabel(appearance){return {heating:'Fűt',demand:'Hőigény',idle:'Nem fűt',unknown:'Nincs adat'}[appearance]}
 livingParts(){
  return [1,2].map(i=>{
   const demand=this.circuitDemand(i),operation=this.pump(i).state;
   const appearance=this.heatingAppearance(demand,operation);
   return {name:i===1?'Padlófűtés':'Konvektorok',demand,operation,appearance,label:this.heatingLabel(appearance)};
  });
 }
 livingAppearance(){const parts=this.livingParts();return parts.some(p=>p.appearance==='heating')?'heating':parts.some(p=>p.appearance==='demand')?'demand':parts.every(p=>p.appearance==='idle')?'idle':'unknown'}
 livingFooter(){return '<span class="living-parts">'+this.livingParts().map(p=>'<span class="living-part '+p.appearance+'"><span>'+p.name+':</span> <b>'+p.label+'</b></span>').join('')+'</span>'}
 extensionHeating(r){const m=EXTENSION_HEATING[r[1]];if(!m)return null;const power=this.s(m.power),value=this.num(power?.state),id=this.cfg.room_heating_entities?.[r[1]]||m.feedback;return {state:value===null||value<0||power?.attributes?.unit_of_measurement!=='W'?null:this.binaryState(id),source:'Teljesítménymérés'}}
 roomDemand(r){
  if(this.isLivingRoom(r)){
   const parts=this.livingParts();
   return parts.some(p=>p.demand===true)?true:parts.every(p=>p.demand===false)?false:null;
  }
  const explicit=this.cfg.room_demand_entities?.[r[1]];
  if(explicit)return this.binaryState(explicit);
  if(SHARED_RADIATOR_ROOMS.has(r[1]))return this.radiatorDemand();
  const states=this.roomControlIds(r).map(id=>this.heatState(id));
  return states.includes(true)?true:states.length&&states.every(v=>v===false)?false:null;
 }
 binaryState(id){const v=this.s(id)?.state;return v==='on'?true:v==='off'?false:null}
 roomOperation(r){
  const extension=this.extensionHeating(r);
  if(extension)return extension;
  if(this.isLivingRoom(r)){
   const state=this.livingAppearance();
   return {state:state==='unknown'?null:state==='heating',source:'Fűtési körök'};
  }
  const explicit=this.cfg.room_heating_entities?.[r[1]];
  if(explicit)return {state:this.binaryState(explicit),source:'Helyiségi visszajelzés'};
  if(SHARED_RADIATOR_ROOMS.has(r[1])||this.roomControlIds(r).length)return this.pump(2);
  return {state:null,source:'Nincs igazolt szivattyú-visszajelzés'};
 }
 roomHeating(r){
  const appearance=this.roomAppearance(r);
  return appearance==='unknown'?null:appearance==='heating';
 }


 roomCurrent(r){for(const id of [ROOM_THERMOMETERS[r[1]],r[2]]){const v=this.num(this.s(id)?.state);if(v!==null&&v>-100&&v<80)return this.temp(v)}const values=this.roomControlIds(r).map(id=>this.trvNumber(id,'temperature')??(this.good(id)?this.num(this.s(id)?.attributes?.current_temperature):null)).filter(v=>v!==null&&v>-100&&v<80);if(values.length)return this.temp(values.reduce((a,b)=>a+b,0)/values.length);const ac=ROOM_EXTRAS[r[1]]?.ac;return this.temp(this.good(ac)?this.s(ac)?.attributes?.current_temperature:null)}
 roomTarget(r){return [...new Set(this.roomControlIds(r).map(id=>this.target(id)))].join(' / ')||'—'}
 valveSensor(i){
  const id='sensor.wifi_rs_beepitett_szelep_'+(i+1);
  if(this._hass?.connected===false||this._hass?.connection?.connected===false||!this.good(id))return null;
  return this.s(id);
 }
 pump(i){
  const v=this.valveSensor(i)?.attributes?.valvePump;
  const state=v==='on'||v===1||v==='1'?true:v==='off'||v===0||v==='0'?false:null;
  return {state,source:'TECH kimenet'};
 }
 valvePosition(i){
  const v=i===1?this.num(this.valveSensor(i)?.state):null;
  return v!==null&&v>=0&&v<=100?v:null;
 }
 valveGlyph(x,i){
  const v=this.valvePosition(i);
  return `<g data-valve-position="${v??'unknown'}" aria-label="Padlófűtés keverőszelep: ${v===null?'nincs adat':v+'%'}">
   <path d="m${x-18} 346 36 0-36 28 36 0Z" fill="#a9c6d8" stroke="#fff"/>
   <g transform="translate(${x} 360)">${v===null?'':`<path class="valve-pointer" d="M0 0V-16" stroke="#edb35e" stroke-width="5" style="transform-origin:0 0;transform:rotate(${v*.9}deg)"/>`}</g>
   <text x="${x+26}" y="351" fill="#ffd284" font-size="17">${v===null?'—':v+'%'}</text></g>`;
 }
 animateValve(root){
  // Each HA update replaces the SVG. Keep the same timeline on unrelated updates.
  const pointer=root.querySelector('.valve-pointer');
  if(!pointer){this.valveMotion=null;return}
  const angle=this.valvePosition(1)*.9,previous=this.valveMotion;
  const now=document.timeline.currentTime,duration=600;
  if(!previous||!pointer.animate||matchMedia('(prefers-reduced-motion: reduce)').matches){
   this.valveMotion={from:angle,to:angle,start:now};
   return;
  }
  if(previous.to!==angle){
   const fraction=Math.min(1,(now-previous.start)/duration);
   const from=previous.from+(previous.to-previous.from)*fraction;
   this.valveMotion={from,to:angle,start:now};
  }
  const {from,to,start}=this.valveMotion;
  if(from!==to&&now-start<duration){
   const frames=[from,to].map(a=>({transform:'rotate('+a+'deg)'}));
   pointer.animate(frames,duration).startTime=start;
  }
 }
 roomStatus(r){return this.heatingLabel(this.roomAppearance(r))}

 isTrv(id){return Object.prototype.hasOwnProperty.call(ROOM_TRV_ALIASES,id)||Object.values(ROOM_TRV_ALIASES).includes(id)}
 canAdjust(id){const s=this.s(id);return this.allowedClimate(id)&&this.good(id)&&this.num(s?.attributes?.temperature)!==null&&(!this.isTrv(id)||this.trvWriteSafe(id))}
 async roomMode(id,mode){if(!this.isTrv(id)||!this.allowedClimate(id)||!this.good(id)||!this.s(id).attributes?.hvac_modes?.includes(mode))return;await this.service('climate','set_hvac_mode',{entity_id:id,hvac_mode:mode})}
 hmvDiagnostic(){
  const all=Object.entries(this._hass?.states||{});
  const relevant=all.filter(([id,state])=>/^(sensor|binary_sensor|switch)\.wifi_rs_/.test(id)&&/(hmv|cwu|dhw|bojler|pompa|szivattyu|pump|rele|relay)/i.test(id+' '+(state.attributes?.friendly_name||'')));
  const names=all.filter(([id])=>id.startsWith('binary_sensor.wifi_rs_'));
  const rows=relevant.map(([id,state])=>({id,name:state.attributes?.friendly_name||'',state:state.state,unit:state.attributes?.unit_of_measurement||'',device_class:state.attributes?.device_class||''}));
  const feedback=this.hmvPumpFeedback();
  const textReport='Fűtéstuning '+VERSION+' HMV diagnosztika\n'+
   'HMV visszajelzés: '+JSON.stringify(feedback)+'\n'+
   'TECH binary_sensor darab: '+names.length+'\n'+
   rows.map(r=>r.id+' | '+r.name+' | '+r.state+' '+r.unit+' | '+r.device_class).join('\n');
  const holder=this.shadowRoot.getElementById('modal');
  holder.innerHTML='<div class="overlay"><section class="panel modal" role="dialog" aria-modal="true" aria-label="HMV diagnosztika" style="width:min(95vw,870px);max-height:85vh;overflow:auto"><div class="acrow"><h2>HMV – TECH állapotdiagnosztika</h2><button class="btn" data-close-hmv>Bezárás</button></div><p>TECH kétállapotú érzékelők: '+names.length+' · HMV-hez kapcsolódó entitások: '+rows.length+'</p><div class="note">Ez a lista kizárólag a Home Assistant által éppen szolgáltatott adatokat mutatja. A hőmérséklet nem kapcsolási jel.</div><div style="overflow:auto;max-height:50vh"><table style="width:100%;font-size:13px;text-align:left"><thead><tr><th>Entitás</th><th>Állapot</th></tr></thead><tbody>'+
   rows.map(r=>'<tr><td style="padding:7px;border-bottom:1px solid #29536b;overflow-wrap:anywhere">'+esc(r.id)+'<div class="note">'+esc(r.name)+'</div></td><td style="padding:7px;white-space:nowrap">'+esc(r.state)+' '+esc(r.unit)+'</td></tr>').join('')+
   '</tbody></table></div><div class="acrow"><button class="btn primary" data-copy-hmv>Diagnosztika másolása</button></div></section></div>';
  holder.querySelector('[data-close-hmv]').onclick=()=>{holder.innerHTML=''};
  holder.querySelector('[data-copy-hmv]').onclick=()=>{navigator.clipboard?.writeText(textReport);holder.querySelector('[data-copy-hmv]').textContent='Másolás kérése elküldve'};
 }
 diagnostic(){const keys=['valvePump','friendly_name','current_temperature','temperature','target_temp_high','target_temp_low','hvac_action','hvac_modes','preset_mode','preset_modes','supported_features','min_temp','max_temp','target_temp_step','min','max','step','fan_mode','fan_modes','unit_of_measurement','device_class'];const data={version:VERSION,created_at:new Date().toISOString(),view:this.cfg.view,room_mappings:DATA.rooms,last_command:this.lastCommand||null,entities:Object.fromEntries(Object.entries(this._hass.states).filter(([id])=>id.startsWith('climate.')||id.startsWith('number.')||id.startsWith('input_number.')||id===DATA.buffer||id===DATA.alert||Object.values(EXTENSION_HEATING).some(x=>x.power===id||x.feedback===id)||Object.values(BOILER).includes(id)||Object.values(ROOM_EXTRAS).some(x=>x.pump===id)||DATA.circuits.some(c=>c.includes(id))||DATA.rooms.some(r=>r.includes(id))||id.includes('1002139b4c')||/^(sensor|binary_sensor|switch|number)\./.test(id)&&/homero|homerseklet|radiator|szivattyu|hoigeny|wifi_rs/.test(id)).map(([id,s])=>[id,{state:s.state,last_updated:s.last_updated,attributes:Object.fromEntries(keys.filter(k=>s.attributes?.[k]!==undefined).map(k=>[k,s.attributes[k]]))}]))};const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='futestuning-diagnosztika.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000)}
 status(v,words=['Fűt','Nem fűt','Nincs adat']){return v===true?words[0]:v===false?words[1]:words[2]}
 navigate(view){const p={home:'fooldal',plant:'kazanhaz',rooms:'helyisegek'};if(!p[view])return;if(this.cfg.onNavigate){this.cfg.onNavigate(view);return}const base=this.cfg.dashboard_path?.split('/').filter(Boolean).join('/')||location.pathname.split('/').filter(Boolean)[0];history.pushState(null,'','/'+base+'/'+p[view]);window.dispatchEvent(new Event('location-changed'))}
 roomIcon(r){return /fürdő/.test(r[1])?'bath':/garázs/i.test(r[1])?'car':r[1]==='Dolgozó'?'screen':r[1].startsWith('Nappali')?'home':'bed'}
 outdoorTemperature(){const id=this.historySources().outdoor?.id;if(!id)return '—';const v=FT_DIAGNOSTICS.temperature(this.s(id),id.startsWith('weather.')?'temperature':null);return v!==null&&v<=55?this.temp(v):'—'}
 infoBody(){return this.cfg.view==='plant'?'<div class="plant-bottom"><div class="panel"><h2>Működési logika</h2><p>A szivattyúkat a TECH vezérli.</p><p>Pince/radiátor: csak szivattyú. Padló: keverős kör.</p><p>A rajzon csak a narancs TECH célértékek állíthatók.</p></div><div class="panel"><h2>Jelmagyarázat</h2><p>Irányjelzés és sematikus csövezés. A TECH kimenet nem áramlásmérés.</p><p>Piros: előremenő · kék: visszatérő · nyilak: irány</p><p>Forgás és nyilak: TECH kimenet. Nincs forgás- vagy áramlásmérés.</p><p>MINI-D: külön hőigényjel.</p></div><div class="panel"><h2>Szivattyúk állapota</h2>'+DATA.circuits.map((c,i)=>{const p=this.pump(i);return '<div class="inforow"><span>P'+(i+1)+' · '+c[0]+'</span><b class="'+(p.state===true?'good':'')+'">'+this.status(p.state,['BE','KI','Ismeretlen'])+' · '+p.source+'</b></div>'}).join('')+'</div></div>':`<div class="panel"><h2>Főoldal</h2><p>Az egyes fűtési körök csempéjén a mért hőmérséklet, a célérték és az állapot jelenik meg.</p><p>A kazánházi rendszerrajzot a Kazánház oldalon találod.</p><h2>Fűtési állapotok</h2><p>Piros – Fűt: a TECH szivattyúkimenet aktív (a padlófűtésnél kivéve a hőigény nélküli temperálást).</p><p>Kék – Temperálás: a padlófűtés szivattyúja működik, nincs hőigény.</p><p>Zöld – Hőigény: van hőigény, a szivattyú áll.</p><p>Szürke – Nem fűt: a szivattyú áll, nincs igazolt hőigény.</p><p>Sárga ! – a MINI-D hőigényjel nem érhető el. A részletek a jelre kattintva jelennek meg.</p><p>Nincs adat – a TECH szivattyúkimenet nem érhető el.</p></div>
  <div class="panel"><h2>Elektromos kazán – TECH körök</h2><p>${this.electricModeDetails().description}</p></div>
  <div class="panel"><h2>Hozzáépítés</h2><p>Külön fűtési terület</p><p>Computherm + relé<br>Szülői háló és lenti garázs</p></div>`}
 openInfo(warningIndex=null){const el=this.shadowRoot.getElementById('modal');el.innerHTML='<div class="overlay info-overlay" role="presentation"><section class="panel info-dialog" role="dialog" aria-modal="true" aria-label="Magyarázatok"><div class="acrow"><h2>Információk</h2><button class="btn" data-close-info>Bezárás ✕</button></div>'+(warningIndex===null?this.infoBody():'<div class="panel"><h2>'+esc(DATA.circuits[warningIndex][0])+'</h2><p>A MINI-D hőigényjele nem érhető el.</p></div>')+'</section></div>';const close=()=>{el.innerHTML='';this.shadowRoot.querySelector(warningIndex===null?'[data-info]':'[data-demand-warning="'+warningIndex+'"]')?.focus()};el.querySelector('[data-close-info]').onclick=close;el.querySelector('.overlay').onclick=e=>{if(e.target===el.querySelector('.overlay'))close()};el.querySelector('.overlay').onkeydown=e=>{if(e.key==='Escape')close()};el.querySelector('[data-close-info]').focus()}
 header(){if(this.cfg.view==='rooms')return `<header class="roomsheader"><div>${ico('fire')}<h1>Helyiségek</h1></div><nav><button class="btn" data-nav="home">Főoldal</button><button class="btn" data-nav="plant">Kazánház</button><span>10 helyiség</span></nav></header>`;const names={home:['Fűtés','Otthon melege, okosan szabályozva'],plant:['Kazánház','Csöves, keverőszelepes rendszerkép'],rooms:['Fűtött helyiségek','Otthoni hőmérséklet-szabályozás']};const [title,sub]=names[this.cfg.view];const date=new Date().toLocaleString('hu-HU',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});const available=DATA.circuits.every(c=>this.good(c[1]))&&this.good(DATA.buffer),alert=this.s(DATA.alert)?.state;return `<header class="mast"><div class="brand">${ico('fire')}<div><h1>${title}</h1><div class="subtitle">${sub}</div><div class="version">Fűtéstuning · ${VERSION}</div></div></div>${this.cfg.view!=='home'?'<button class="btn back" data-nav="home">← Főoldalra</button>':''}<button class="btn info-button" data-info aria-label="Információk megnyitása" title="Magyarázatok">${ico('info')}</button><div class="mastinfo indoor">${ico('home')}<div><span class="label">Beltér</span><strong>${this.roomCurrent(DATA.rooms.find(r=>r[1].startsWith('Nappali')))}</strong></div></div><div class="mastinfo outdoor">${ico('thermo')}<div><span class="label">Kültér</span><strong>${this.outdoorTemperature()}</strong></div></div><div class="mastinfo date">${ico('calendar')}<div><span class="label">Dátum</span><strong>${date}</strong></div></div><div class="mastinfo">${ico(alert==='on'?'thermo':'check')}<div><span class="label">Rendszer</span><strong class="${alert==='on'?'danger':available?'good':''}">${alert==='on'?'Pufferjelzés':available?'Adatok elérhetők':'Hiányos adatok'}</strong></div></div></header>`}
 circuitEnabled(i){const state=this.s(TECH_CIRCUIT_ENABLE[i])?.state;return state==='on'?true:state==='off'?false:null}
 circuitEnableLabel(i){const state=this.circuitEnabled(i);return state===true?'Aktív':state===false?'Inaktív':'Nincs adat'}
 homeCircuitAppearance(i,demand,operation){if(operation===null)return 'unknown';if(operation)return i===1&&demand===false?'tempering':'heating';return demand===true?'demand':'idle'}
 zone(i){const enabled=this.circuitEnabled(i),c=DATA.circuits[i],demand=this.circuitDemand(i),operation=this.pump(i).state,appearance=this.homeCircuitAppearance(i,demand,operation),label=appearance==='tempering'?'Temperálás':this.heatingLabel(appearance),warning=demand===null;return `<div class="circuit-tile${warning?' has-demand-warning':''}"><button class="zone ${appearance}" data-target="${i}" aria-label="${c[0]} célhőmérséklet"><div class="zonehead"><span class="orb">${ico(['home','fire','rad'][i])}</span><div><h3>${c[0]}${i!==1?' kör':''}</h3><div class="subtitle">${i===1?'Keverőszelepes kör':'Szivattyús kör'} · <span class="tech-enabled ${enabled===true?'enabled':enabled===false?'disabled':'unknown'}">${this.circuitEnableLabel(i)}</span></div></div><span class="chevron">›</span></div><div class="zonevalue">${this.fmt(c[1])}</div><div class="targetline"><span>Célhőmérséklet</span><b>${this.fmt(c[2])}</b></div><div class="statusbar"><strong>${ico(appearance==='heating'?'fire':'power')}${label}</strong></div></button>${warning?`<button class="demand-warning" data-demand-warning="${i}" aria-label="${c[0]} hőigényjel figyelmeztetés">!</button>`:''}</div>`}
 summaryBox(icon,label,value,cls=''){return `<div class="summarybox">${ico(icon)}<div><div class="label">${label}</div><strong class="${cls}">${value}</strong></div></div>`}
 electricModeDetails(){
  const state=this.s(TECH_ELECTRIC.flag)?.state,installed=this.good(TECH_ELECTRIC.on)&&this.good(TECH_ELECTRIC.off)&&this.good('script.futestuning_electric_tech_transition')&&['on','off'].includes(state),busy=[TECH_ELECTRIC.on,TECH_ELECTRIC.off,'script.futestuning_electric_tech_transition'].some(id=>this.on(id)),missing=TECH_ELECTRIC.numbers.some(x=>this.num(this.s(x)?.state)===null);
  const label=!installed?'TECH-csomag hiányos vagy frissítendő':busy?'TECH üzemmódváltás folyamatban':state==='on'?'TECH alacsony küszöb üzem aktív':'Normál TECH indítási küszöbök';
  return {state,installed,busy,missing,normal:installed&&!busy&&state==='off',description:label+' · eWeLink külön kezelendő'};
 }
 electricModePanel(){
  const {state,installed,busy,missing,normal,description}=this.electricModeDetails();
  return `<div class="electric-mode"><div><b>Elektromos kazán – TECH körök</b>${normal?'':`<div class="subtitle">${description}</div>`}</div><button class="btn ${state==='on'?'':'primary'}" data-tech-electric ${!installed||missing||busy?'disabled':''}>${state==='on'?'Normál TECH üzem visszaállítása':'TECH elektromos üzem (10 °C)'}</button></div>`}
 async toggleTechElectric(){if(!this.good('script.futestuning_electric_tech_transition'))return;const state=this.s(TECH_ELECTRIC.flag)?.state;if(!['on','off'].includes(state))return;const enabling=state==='off';if(TECH_ELECTRIC.numbers.some(id=>this.num(this.s(id)?.state)===null)||[TECH_ELECTRIC.on,TECH_ELECTRIC.off,'script.futestuning_electric_tech_transition'].some(id=>this.on(id)))return;const message=enabling?'A puffer kézi csapjait kizártad, az elektromos kazán szivattyúja működik, és az eWeLink hőmérsékleti tiltó jeleneteit külön kezelted? A három TECH indítási érték 10 °C lesz.':'A normál pufferes vízút és az eWeLink jelenetek visszaállításáról gondoskodtál? Az eredeti TECH indítási értékeket állítjuk vissza.';if(!window.confirm(message))return;try{await this._hass.callService('script',enabling?'futestuning_electric_tech_on':'futestuning_electric_tech_off',{});this.error='';}catch(err){this.error='TECH üzemmódváltás sikertelen: '+String(err?.message||'ismeretlen hiba')}this.render()}
 home(){const states=DATA.circuits.map((c,i)=>this.circuitDemand(i)),n=states.filter(s=>s===true).length,missing=states.filter(s=>s===null).length,boiler=this.boilerHeating();return `<div class="homegrid"><section><div class="twocol">${this.zone(2)}${this.zone(1)}</div><div class="threecol">${this.zone(0)}<div class="zone"><div class="zonehead hmv-zonehead"><span class="orb">${ico('water')}</span><div><h3>HMV</h3><div class="subtitle">Használati melegvíz</div></div><button class="btn hmv-info" data-hmv-diagnostic aria-label="HMV-jel vizsgálata" title="HMV-jel vizsgálata">${ico('info')}</button></div><div class="zonevalue">${this.fmt(HMV_SENSOR)}</div><div class="targetline"><span>TECH HMV érzékelő</span></div><div class="statusbar"><strong>${ico('water')}HMV szivattyú: ${this.status(this.hmvPumpFeedback().state,['Üzemel','Áll','Nincs adat'])}</strong><small>Villanyfűtés: ${this.status(boiler,['Be','Ki','Nincs adat'])} · ${this.powerLabel(BOILER.power)}</small></div></div><div class="zone extension-zone"><div class="zonehead"><span class="orb">${ico('home')}</span><h3>Hozzáépítés</h3></div><div class="zonevalue">2 alkör</div><div class="statusbar"><strong>${ico('home')}Külön vezérlés</strong></div></div></div></section><aside class="panel summary"><h2>${ico('chart')} Rendszerösszegzés</h2>${this.summaryBox('tank','Pufferhőmérséklet',this.fmt(DATA.buffer))}${this.summaryBox('fire','Összes hőigény',n+' aktív'+(missing?' · '+missing+' ismeretlen':''),n?'danger':'')}${this.summaryBox('chip','TECH adatok',DATA.circuits.every(c=>this.good(c[1]))?'Elérhetők':'Hiányosak',DATA.circuits.every(c=>this.good(c[1]))?'good':'')}${this.summaryBox('thermo','Kültéri hőmérséklet · TECH',this.outdoorTemperature())}</aside></div>${this.electricModePanel()}<div class="navbuttons home-links"><button class="btn primary" data-nav="plant">Kazánház ›</button><button class="btn" data-nav="rooms">Helyiségek ›</button><button class="btn" data-history>Diagnosztika és előzmények</button></div>`}
 miniSchematic(){return `<svg class="preview" viewBox="0 0 650 170" aria-label="Kazán, puffer és három fűtési kör"><defs><linearGradient id="ft-mini" x2="0" y2="1"><stop stop-color="#d54143"/><stop offset="1" stop-color="#087ad8"/></linearGradient></defs><path d="M100 55H620M620 140H100" fill="none" stroke="#fe694e" stroke-width="7"/><path d="M620 140H100" stroke="#1cb6f6" stroke-width="7"/><rect x="20" y="27" width="95" height="122" rx="10" fill="#152c3d" stroke="#66b5dc"/><text x="67" y="57" text-anchor="middle" fill="#d7f2ff" font-size="15">ATTACK</text><path d="M67 77c25 25 21 46 0 46s-22-21 0-46Z" fill="#fb563d"/><rect x="180" y="12" width="85" height="145" rx="25" fill="url(#ft-mini)" stroke="#92bbd4"/><text x="222" y="75" fill="white" text-anchor="middle" font-size="17">${this.fmt(DATA.buffer)}</text>${[350,450,550].map((x,i)=>`<path d="M${x} 55v85" stroke="#ff7358" stroke-width="6"/><circle cx="${x}" cy="90" r="19" fill="#072c42" stroke="#4ad4f9"/><path d="m${x-10} 96 10-20 10 20Z" fill="#43c4ec"/><text x="${x}" y="165" text-anchor="middle" fill="#abd8f1" font-size="13">${DATA.circuits[i][0]}</text>`).join('')}</svg>`}
 presets(r){const native=this.roomClimates(r).filter(id=>this.isTrv(id)&&!this.s(id).attributes?.preset_modes?.length);if(native.length)return native.map(id=>{const st=this.s(id),a=st.attributes||{},base='sensor.'+this.trvLegacy(id).slice(8);return '<div class="note">'+esc(a.friendly_name||r[1])+' · '+(st.state==='auto'?'Időprogram':st.state==='heat'?'Kézi':st.state==='off'?'Eco / fagyvédelem':esc(st.state))+'</div><div class="presetgrid">'+[['heat','Kézi','home','manual'],['auto','Időprogram','calendar','auto'],['off','Eco / fagyvéd.','leaf','eco']].map(([mode,label,icon,suffix])=>'<button class="preset '+(st.state===mode?'active':'')+'" data-room-mode="'+mode+'" data-climate="'+esc(id)+'" '+(!a.hvac_modes?.includes(mode)?'disabled':'')+'>'+ico(icon)+label+'<div class="tiny">'+this.fmt(base+'_'+suffix+'_target_temperature')+'</div></button>').join('')+'</div>'+(st.state!=='heat'?'<div class="note">A +/− kézi módban állít. Válaszd a Kézi gombot; az Időprogram a meglévő heti programot használja.</div>':'')}).join('');const ids=this.roomClimates(r),single=ids.length===1,st=this.s(ids[0]),supported=st?.attributes?.preset_modes||[],current=st?.attributes?.preset_mode;const items=[['eco','Eco','leaf',['eco']],['comfort','Komfort','home',['comfort','komfort']],['sleep','Éjszaka','moon',['sleep','night']],['away','Távollét','calendar',['away']]];return `<div class="presetgrid">${items.map(([key,label,icon,aliases])=>{const actual=supported.find(x=>aliases.includes(String(x).toLowerCase()));return `<button class="preset ${actual&&current===actual?'active':''}" data-preset="${esc(actual||'')}" data-climate="${esc(ids[0]||'')}" ${!single||!actual?'disabled':''} title="${actual?'Termosztát saját üzemmódja':'A termosztát nem közöl ilyen üzemmódot'}">${ico(icon)}${label}<div class="tiny">${actual?esc(actual):'Nem támogatott'}</div></button>`}).join('')}</div>`}
 acPanel(r){const id=ROOM_EXTRAS[r[1]]?.ac,s=this.s(id),a=s?.attributes||{};if(!s)return `<div class="panel acpanel"><h2>${ico('snow')} Klíma</h2><div class="label">Nincs azonosított klíma ebben a helyiségben.</div></div>`;const modes=a.hvac_modes||[];return `<div class="panel acpanel"><div class="acrow"><h2>${ico('snow')} Klíma</h2><button class="btn" data-ac-toggle="${esc(id)}" ${!this.good(id)||!modes.includes('off')?'disabled':''}>${s.state==='off'?'Bekapcsolás':'Kikapcsolás'}</button></div><div class="label">${esc(s.state)} · cél: ${this.target(id)}</div><div class="accontrols"><select aria-label="Klíma üzemmód" data-ac-mode="${esc(id)}" ${!this.good(id)?'disabled':''}>${modes.map(v=>`<option ${v===s.state?'selected':''} value="${esc(v)}">${esc(v)}</option>`).join('')}</select>${a.fan_modes?.length?`<select aria-label="Klíma ventilátor" data-ac-fan="${esc(id)}">${a.fan_modes.map(v=>`<option ${v===a.fan_mode?'selected':''} value="${esc(v)}">${esc(v)}</option>`).join('')}</select>`:''}<button class="btn" data-step="-1" data-climate="${esc(id)}" ${this.canAdjust(id)?'':'disabled'} aria-label="Klíma célhőmérséklet csökkentése">−</button><button class="btn" data-step="1" data-climate="${esc(id)}" ${this.canAdjust(id)?'':'disabled'} aria-label="Klíma célhőmérséklet növelése">+</button></div>${GREE_WEEKLY[id]?`<div class="ac-weekly-row"><button class="btn" data-ac-schedule="${esc(id)}" aria-label="Klíma heti időprogramjának szerkesztése">${ico('calendar')} Időprogram</button><span class="label">${this.s('input_boolean.gree_weekly_'+GREE_WEEKLY[id]+'_enabled')?.state==='on'?'Heti program aktív':'Heti program kikapcsolva'}</span></div>`:''}</div>`}
 // Home Assistant helpers store the weekly program, not the iPad/browser.
 weeklyParse(value){
  const days=typeof value==='string'?value.split('|'):[];
  return GREE_WEEKDAYS.map((_,i)=>{
   const items=(days[i]||'').split(';').map(x=>x.trim().split(','));
   const start=items.find(v=>v.length>=2&&v[1]!=='off');
   const stop=items.find(v=>v.length>=2&&v[1]==='off');
   return {enabled:!!(start||stop),from:start?.[0]||'06:30',mode:start?.[1]||'heat',temp:start?.[2]||'22',to:stop?.[0]||'22:00'};
  });
 }
 weeklyNext(value){
  const days=typeof value==='string'?value.split('|'):[];
  const now=new Date(),items=[];
  for(let delta=0;delta<=7;delta++){
   const date=new Date(now.getFullYear(),now.getMonth(),now.getDate()+delta);
   const index=(date.getDay()+6)%7;
   for(const item of (days[index]||'').split(';')){
    const p=item.split(',');
    if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(p[0]||'')||!['heat','cool','auto','off'].includes(p[1]))continue;
    const [hour,minute]=p[0].split(':').map(Number);
    date.setHours(hour,minute,0,0);
    if(date>now)items.push({date:new Date(date),mode:p[1],temp:p[2]});
    date.setHours(0,0,0,0);
   }
  }
  items.sort((a,b)=>a.date-b.date);
  if(!items.length)return 'Nincs beállított következő művelet';
  const item=items[0];
  return item.date.toLocaleDateString('hu-HU',{weekday:'short',month:'short',day:'numeric'})+' '+item.date.toLocaleTimeString('hu-HU',{hour:'2-digit',minute:'2-digit'})+' · '+(item.mode==='off'?'Kikapcsolás':item.mode+' '+item.temp+' °C');
 }
 openAcSchedule(id){
  const slug=GREE_WEEKLY[id];
  if(!slug)return;
  const textId='input_text.gree_weekly_'+slug;
  const enableId='input_boolean.gree_weekly_'+slug+'_enabled';
  const raw=this.s(textId),state=this.s(enableId);
  const holder=this.shadowRoot.getElementById('modal');
  if(!raw||!state||!this.good(textId)||!this.good(enableId)){
   holder.innerHTML='<div class="overlay"><section class="panel modal" role="dialog" aria-modal="true"><div class="acrow"><h2>Klíma időprogram</h2><button class="btn" data-close-weekly>Bezárás</button></div><p>Az időprogram HA-segédei hiányoznak vagy nem érhetők el.</p><p class="note">Telepítés: examples/gree-weekly-schedule-package.yaml. A program addig nem állítható.</p></section></div>';
   holder.querySelector('[data-close-weekly]').onclick=()=>holder.innerHTML='';
   holder.querySelector('[data-close-weekly]').focus();
   return;
  }
  const parsed=this.weeklyParse(raw.state),ac=this.s(id),modes=(ac?.attributes?.hvac_modes||[]).filter(mode=>['heat','cool','auto'].includes(mode));
  const min=Number(ac?.attributes?.min_temp)||16,max=Number(ac?.attributes?.max_temp)||30;
  const defaultMode=modes.includes('heat')?'heat':modes[0]||'heat';
  const option=(mode,selected)=>'<option value="'+mode+'" '+(mode===selected?'selected':'')+'>'+({heat:'Fűtés',cool:'Hűtés',auto:'Automatikus'}[mode]||mode)+'</option>';
  holder.innerHTML='<div class="overlay weekly-overlay"><section class="panel weekly-dialog" role="dialog" aria-modal="true" aria-label="Klíma heti időprogramja"><header class="acrow"><h2>'+ico('calendar')+' Heti klímaprogram</h2><button class="btn" data-close-weekly>✕</button></header><p class="label">Időpontok és hőmérsékletek naponta, Gree-integráción keresztül.</p><label class="weekly-master"><input type="checkbox" id="weekly-master" '+(state.state==='on'?'checked':'')+'> Időprogram engedélyezése</label><p class="note" id="weekly-next">Következő művelet: '+esc(this.weeklyNext(raw.state))+'</p><div class="weekly-days">'+parsed.map((day,i)=>'<div class="weekly-day"><label class="weekly-day-label"><input type="checkbox" data-weekly-day="'+i+'" '+(day.enabled?'checked':'')+'> '+GREE_WEEKDAYS[i]+'</label><label>Kezdés <input type="time" data-weekly-from="'+i+'" value="'+esc(day.from)+'"></label><label>Üzemmód <select data-weekly-mode="'+i+'">'+modes.map(m=>option(m,day.mode)).join('')+'</select></label><label>Célhőm. <input type="number" data-weekly-temp="'+i+'" min="'+min+'" max="'+max+'" step="0.5" value="'+esc(day.temp)+'"></label><label>Kikapcsolás <input type="time" data-weekly-to="'+i+'" value="'+esc(day.to)+'"></label></div>').join('')+'</div><div class="weekly-actions"><button class="btn" data-close-weekly>Mégse</button><button class="btn primary" data-save-weekly>Mentés</button></div><div class="error" id="weekly-error" role="status"></div><p class="note">Naponként egy bekapcsolás és egy kikapcsolás. A HA a megadott időpontokban küld parancsot; az iPadnek nem kell bekapcsolva lennie.</p></section></div>';
  const close=()=>{holder.innerHTML='';this.shadowRoot.querySelector('[data-ac-schedule="'+id+'"]')?.focus()};
  holder.querySelectorAll('[data-close-weekly]').forEach(b=>b.onclick=close);
  holder.querySelector('.weekly-overlay').onclick=e=>{if(e.target===holder.querySelector('.weekly-overlay'))close()};
  holder.querySelector('.weekly-overlay').onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();close()}};
  holder.querySelector('[data-save-weekly]').onclick=async()=>{
   const fail=msg=>holder.querySelector('#weekly-error').textContent=msg;
   const val=i=>key=>holder.querySelector('[data-weekly-'+key+'="'+i+'"]').value;
   const days=[];
   const time=/^([01]\d|2[0-3]):[0-5]\d$/;
   for(let i=0;i<7;i++){
    if(!holder.querySelector('[data-weekly-day="'+i+'"]').checked){days.push('');continue}
    const get=val(i),from=get('from'),to=get('to'),mode=get('mode'),temperature=Number(get('temp'));
    if(!time.test(from)||!time.test(to)||from===to){fail(GREE_WEEKDAYS[i]+': eltérő, érvényes kezdési és kikapcsolási idő szükséges.');return}
    if(!modes.includes(mode)||!Number.isFinite(temperature)||temperature<min||temperature>max){fail(GREE_WEEKDAYS[i]+': érvénytelen üzemmód vagy célhőmérséklet.');return}
    days.push(from+','+mode+','+temperature+';'+to+',off');
   }
   const result=days.join('|');
   if(result.length>255){fail('A program túl hosszú az adatok mentéséhez.');return}
   const save=holder.querySelector('[data-save-weekly]'),enabled=holder.querySelector('#weekly-master').checked;
   save.disabled=true;fail('');
   try{
    await this._hass.callService('input_text','set_value',{entity_id:textId,value:result});
    await this._hass.callService('input_boolean',enabled?'turn_on':'turn_off',{entity_id:enableId});
    close();this.render();
   }catch(e){save.disabled=false;fail('Mentési hiba: a Home Assistant nem fogadta el a módosítást.')}
  };
  holder.querySelector('[data-close-weekly]').focus();
 }

 roomAppearance(r){
  if(this.isLivingRoom(r))return this.livingAppearance();
  const operation=this.roomOperation(r).state;
  if(EXTENSION_HEATING[r[1]])return operation===true?'heating':operation===false?'idle':'unknown';
  return this.heatingAppearance(this.roomDemand(r),operation);
 }

 roomControlIds(r){return (ROOM_EXTRAS[r[1]]?.climates||[r[3]].filter(Boolean)).map(id=>this.resolveRoomTrv(id))}
 resolveRoomTrv(legacy){
  const current=ROOM_TRV_ALIASES[legacy];
  if(!current)return legacy;
  const candidates=this.trvNumber(legacy,'current_target_temperature')!==null?[legacy,current]:[current,legacy];
  return candidates.find(id=>this.good(id)&&this.trvWriteSafe(id))||candidates.find(id=>this.good(id)&&this.num(this.s(id)?.attributes?.temperature)!==null)
   ||candidates.find(id=>this.good(id))||legacy;
 }
 adjustableRoomIds(r){return this.roomControlIds(r).filter(id=>this.canAdjust(id))}
 roomAdjustmentHint(r){
  const ids=this.roomControlIds(r),count=this.adjustableRoomIds(r).length;
  if(!ids.length)return 'Ehhez a helyiséghez nincs fűtési termosztát rendelve.';
  if(count===ids.length)return 'Célhőmérséklet állítása';
  if(count)return `${count}/${ids.length} radiátor állítható`;
  if(ids.some(id=>this.good(id)&&this.isTrv(id)&&this.s(id).state!=='heat'))
   return 'Válaszd a Kézi módot a radiátornál.';
  return 'A termosztát vagy a célértéke nem elérhető.';
 }
 adjustTile(name,delta){
  const room=DATA.rooms.find(r=>r[1]===name);
  if(!room)return;
  const ids=this.adjustableRoomIds(room);
  if(!ids.length)return;
  this.error='';
  ids.forEach(id=>this.adjustRoomTemperature(id,delta));
  this.render();
 }
 radiatorSteppers(room){
  const ids=this.roomControlIds(room);
  if(ids.length<2)return '';
  return '<div class="radiator-steppers">'+ids.map((id,i)=>{
   const name=`Radiátor ${i+1}`,available=this.good(id),enabled=this.canAdjust(id);
   const hint=!available?'Nem elérhető':enabled?'':this.isTrv(id)&&this.s(id).state!=='heat'?'Kézi mód szükséges':'Nincs célérték';
   return `<div class="inforow radiator-stepper"><span>${name}${hint?`<small>${hint}</small>`:''}</span><div class="tilecontrols"><button data-step="-1" data-climate="${esc(id)}" aria-label="${name} célérték csökkentése" ${enabled?'':'disabled'}>−</button><b>${this.target(id)}</b><button data-step="1" data-climate="${esc(id)}" aria-label="${name} célérték növelése" ${enabled?'':'disabled'}>+</button></div></div>`;
  }).join('')+'</div>';
 }
 rooms(){return `<div class="floors-layout">${['Emelet','Földszint','Pince'].map((floor,i)=>`<section class="panel floor"><div class="floorlabel">${ico(i===0?'floor':'home')}<div><h2>${floor}</h2><span class="label">${DATA.rooms.filter(r=>r[0]===floor).length} helyiség</span></div></div><div class="roomgrid">${DATA.rooms.filter(r=>r[0]===floor).map(r=>{const state=this.roomAppearance(r),ids=this.roomControlIds(r),adjustable=this.adjustableRoomIds(r).length;return `<article class="zone roomcard ${state}"><button class="room-open" data-room="${esc(r[1])}" aria-label="${esc(r[1])} részletei"><div class="zonehead">${ico(this.roomIcon(r))}<h3>${esc(r[1])}</h3>${state==='heating'?`<span class="heating-flame" role="img" aria-label="Fűt">${ico('fire')}</span>`:''}<span class="chevron">›</span></div><div class="roomreadings"><strong class="zonevalue">${this.roomCurrent(r)}</strong><span class="roomtarget"><small>Cél${ids.length>1?` · ${adjustable}/${ids.length}`:''}</small><b>${this.roomTarget(r)}</b></span></div></button><div class="tilefoot">${this.isLivingRoom(r)?this.livingFooter():`<span class="roomstate">${this.roomStatus(r)}</span>`}<span class="tilecontrols">${[-1,1].map(d=>`<button data-tile-step="${d}" data-tile-room="${esc(r[1])}" ${!adjustable?'disabled':''} aria-label="${esc(r[1])} célérték ${d<0?'csökkentése':'növelése'}" title="${esc(this.roomAdjustmentHint(r))}">${d<0?'−':'+'}</button>`).join('')}</span></div></article>`}).join('')}</div></section>`).join('')}</div><footer class="roomsfooter"><div class="roomlegend"><span class="heating">● Fűt</span><span class="demand">● Hőigény</span><span class="idle">● Nem fűt</span><span class="unknown">● Nincs adat</span></div><span>Fűtéstuning · ${VERSION}</span></footer><div class="room-command error" role="status">${esc(this.error||'')}</div>${this.roomDialogOpen?this.roomDialog():''}`}
 roomDialog(){const selected=DATA.rooms.find(r=>r[1]===this.selectedRoom)||DATA.rooms[0],ids=this.roomControlIds(selected),adjustable=this.adjustableRoomIds(selected).length,current=this.roomCurrent(selected);return `<div class="room-overlay"><section class="panel room-dialog" role="dialog" aria-modal="true" aria-labelledby="room-dialog-title"><header class="room-dialog-header"><h2 id="room-dialog-title">${esc(selected[1])}</h2><button class="btn" data-close-room aria-label="Részletes ablak bezárása">✕</button></header><div class="room-dialog-body"><div class="room-thermostat"><div class="detailhead"><span class="orb">${ico(this.roomIcon(selected))}</span><div><h2>${selected[1]}</h2><div class="label">${selected[0]} · ${this.roomStatus(selected)}</div></div></div><div class="dialwrap"><svg class="dialsvg" viewBox="0 0 360 310"><defs><linearGradient id="dialgradient"><stop stop-color="#078cff"/><stop offset=".6" stop-color="#28c4ff"/><stop offset="1" stop-color="#f15654"/></linearGradient></defs><path d="M67 265A145 145 0 1 1 293 265" fill="none" stroke="#153d59" stroke-width="16"/><path d="M67 265A145 145 0 1 1 293 265" fill="none" stroke="url(#dialgradient)" stroke-width="10"/><path d="M57 275A159 159 0 1 1 303 275" fill="none" stroke="#39bfff" stroke-width="10" stroke-dasharray="1 7" opacity=".5"/><circle cx="180" cy="20" r="10" fill="#fff" stroke="#21cfff" stroke-width="3"/></svg><div class="dialtext"><span class="label">Jelenlegi hőmérséklet</span><strong class="current">${current}</strong><hr><span class="label">Beállított hőmérséklet</span><strong class="setpoint">${this.roomTarget(selected)}</strong></div><button class="round minus" data-tile-step="-1" data-tile-room="${esc(selected[1])}" ${!adjustable?'disabled':''} aria-label="Célhőmérséklet csökkentése">−</button><button class="round plus" data-tile-step="1" data-tile-room="${esc(selected[1])}" ${!adjustable?'disabled':''} aria-label="Célhőmérséklet növelése">+</button></div>${ids.length!==adjustable||!ids.length?`<div class="note">${esc(this.roomAdjustmentHint(selected))}</div>`:''}${this.radiatorSteppers(selected)}${this.presets(selected)}</div><div class="room-more">${this.acPanel(selected)}<div class="panel acpanel"><h2>További információk</h2><div class="inforow"><span>Helyiséghőmérséklet</span><b>${current}</b></div><div class="inforow"><span>Beállított hőmérséklet</span><b>${this.roomTarget(selected)}</b></div><div class="inforow"><span>Fűtési állapot</span><b>${this.roomStatus(selected)}</b></div>${this.isLivingRoom(selected)?this.livingFooter():''}</div><div class="error" role="status">${esc(this.error||'')}</div><button class="btn" data-diagnostic>Diagnosztika letöltése</button></div></div><footer class="room-dialog-footer"><button class="btn" data-close-room>Vissza a helyiségekhez</button></footer></section></div>`}
 closeRoom(){this.roomDialogOpen=false;this.render();[...this.shadowRoot.querySelectorAll('[data-room]')].find(b=>b.dataset.room===this.selectedRoom)?.focus()}

 plant(){
  const hmv=this.hmvPumpFeedback();
  const ambiguous=!this.cfg.hmv_pump_feedback_entity&&!hmv.source&&hmv.candidates.length>1;
  return `<div class="plant-top"><div class="panel"><h2>${ico('pipe')} Hőforrás oldal</h2><div class="metricrow"><span>ATTACK · PROFI PID</span><b>Önálló vezérlés</b></div><div class="metricrow"><span>Puffer · TH Elite</span><b class="plantreading">${this.fmt(DATA.buffer)}</b></div></div><div class="panel"><h2>${ico('chip')} TECH vezérlés – fő rendszer</h2>${DATA.circuits.map((c,i)=>`<div class="inforow"><span>0${i+1} ${c[0]}</span><b>${this.fmt(c[1])} · cél ${this.fmt(c[2])} · <span class="tech-enabled ${this.circuitEnabled(i)===true?'enabled':this.circuitEnabled(i)===false?'disabled':'unknown'}">${this.circuitEnableLabel(i)}</span></b></div>`).join('')}</div><div class="panel"><h2>${ico('water')} HMV</h2><div><div class="metricrow"><span>Vízhőmérséklet</span><b>${this.fmt(HMV_SENSOR)}</b></div><div class="note">TECH HMV érzékelő</div></div>
  <div><div class="inforow"><span>HMV töltőszivattyú</span><b>${this.status(hmv.state,['Üzemel','Áll','Nincs adat'])}</b></div>${hmv.state===null&&!ambiguous?'<div class="note">'+esc(hmv.reason)+' · HMV reléjel: '+esc(hmv.source||'nincs')+'</div>':''}</div>
  <div><div class="inforow"><span>Elektromos fűtés</span><b>${this.status(this.boilerHeating())} · ${this.powerLabel(BOILER.power)}</b></div></div></div></div><div class="diagram">${this.schematic()}</div>`}
 extensionPumps(){const garage=this.extensionHeating(DATA.rooms.find(r=>r[1]==='Lenti garázs')).state,bedroom=this.extensionHeating(DATA.rooms.find(r=>r[1]==='Szülői háló')).state;return {garage,bedroom,charge:garage===true||bedroom===true?true:garage===false&&bedroom===false?false:null}}
 hmvPumpFeedback(){
  const states=this._hass?.states||{};
  // HMV pump *temperature* is sensor.wifi_rs_hmv_szivattyu.
  // A temperature value must never drive a running/stopped indicator.
  const configured=this.cfg.hmv_pump_feedback_entity;
  const validId=id=>/^(binary_sensor|switch)\./.test(id);
  const simplify=v=>String(v??'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
  const possible=Object.keys(states).filter(id=>{
   if(!validId(id)||!id.includes('wifi_rs'))return false;
   const name=simplify(id+' '+(states[id]?.attributes?.friendly_name||''));
   return /(hmv|cwu|dhw)/.test(name)&&/(szivattyu|pump|pompa|rele|relay)/.test(name);
  });
  const preferred='binary_sensor.wifi_rs_hmv_szivattyu';
  const source=configured&&validId(configured)?configured:states[preferred]?preferred:possible.length===1?possible[0]:null;
  const raw=source?states[source]?.state:null;
  const norm=simplify(raw).trim();
  const state=['on','1','true','running','bekapcsolva','uzemel'].includes(norm)?true:
   ['off','0','false','stopped','kikapcsolva','all'].includes(norm)?false:null;
  const reason=configured&&!validId(configured)?'Hibás konfiguráció: nem kapcsolási entitás':
   source?state===null?'A TECH kapcsolási állapota nem elérhető':null:
   possible.length>1?'Több lehetséges TECH relé; pontos azonosító szükséges':'Nincs HMV reléállapot-entitás a HA-ban';
  return {state,source,raw:raw??'hiányzik',reason,candidates:possible};
 }
 floorEmitter(x,y,w,h,inlet,outlet,key){
  const left=x+8,right=x+w-8,top=y+8,bottom=y+h-8;
  const dx=(right-left)/6;
  let d=`M${inlet} ${y}V${top}H${left}V${bottom}`;
  for(let n=1;n<=6;n++)d+=`H${left+n*dx}V${n%2?top:bottom}`;
  d+=`V${y+h-3}H${outlet}V${y+h}`;
  return `<g data-floor-emitter="${key}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="5" fill="#0a2132" stroke="#b3d7e8"/><path d="${d}" fill="none" stroke="url(#ft-floor-heat)" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></g>`;
 }
 hmvFlowArrows(){
  if(this.hmvPumpFeedback().state!==true)return '';
  const arrows=(path,color)=>[0,1,2].map(k=>`<path d="M-7 -4L0 0L-7 4" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><animateMotion path="${path}" dur="7s" begin="-${k*7/3}s" repeatCount="indefinite" rotate="auto"/></path>`).join('');
  return `<g class="flow-arrows hmv-flow-arrows" data-hmv-flow="on" aria-hidden="true" pointer-events="none"><g>${arrows('M390 120H1045V430','#fff1d4')}</g><g>${arrows('M1100 585V650H390V550','#d2f4ff')}</g></g>`;
 }
 pumpGlyph(x,y,state,key='',radius=22){const col=state===true?'#3df3a2':state===false?'#8cb0c6':'#58768a';return `<g transform="translate(${x} ${y})" ${key?`data-extension-pump="${key}"`:''} data-running="${state===null?'unknown':state}"><circle r="${radius}" fill="#07283c" stroke="${col}" stroke-width="3"/><g class="${state===true?'pump-spin':''}" style="transform-origin:0px 0px"><g transform="scale(${radius/22})">${[0,120,240].map(a=>`<path d="M0 0Q-6-21 10-13Q20-8 0 0" transform="rotate(${a})" fill="${col}"/>`).join('')}</g></g></g>`}
 extensionSchematic(){const p=this.extensionPumps(),hot='#ff745b',cold='#24baff';return `<g class="extension-system"><rect x="1144" y="155" width="342" height="470" rx="12" fill="#042037" stroke="#18a0cc" stroke-dasharray="5 4"/><text x="1315" y="185" text-anchor="middle" fill="#69dfff" font-size="19">05 Hozzáépítés</text><path d="M1170 120V405H1198" stroke="${hot}" stroke-width="8" fill="none"/><path d="M1198 555H1155V650" stroke="${cold}" stroke-width="8" fill="none"/><rect x="1198" y="385" width="42" height="190" rx="18" fill="#254d67" stroke="#b1d7ed"/><text x="1219" y="480" text-anchor="middle" fill="#dfedff" font-size="13" transform="rotate(-90 1219 480)">Hidraulikus váltó</text><path d="M1240 405H1255V255H1415M1280 255V480M1415 255V480" stroke="${hot}" stroke-width="7" fill="none"/><path d="M1300 550V560H1240M1435 550V560H1300" stroke="${cold}" stroke-width="7" fill="none"/><rect x="1146" y="215" width="49" height="24" fill="#042037"/><text x="1170" y="232" text-anchor="middle" fill="white" font-size="13">Töltő</text><text x="1290" y="234" text-anchor="middle" fill="white" font-size="15">Lenti garázs</text><text x="1420" y="234" text-anchor="middle" fill="white" font-size="15">Szülői háló</text>${this.pumpGlyph(1170,315,p.charge,'charge',16)}${this.pumpGlyph(1280,370,p.garage,'garage',18)}${this.pumpGlyph(1415,370,p.bedroom,'bedroom',18)}<rect x="1262" y="480" width="58" height="70" rx="5" fill="#0a2132" stroke="#b3d7e8"/>${[0,1,2].map(i=>`<path d="M${1274+i*17} 488v54" stroke="#a7d9f0" stroke-width="5"/>`).join('')}${this.floorEmitter(1397,480,58,70,1415,1435,"extension")}<text x="1290" y="580" text-anchor="middle" fill="#a1c8dd" font-size="13">Radiátor</text><text x="1420" y="580" text-anchor="middle" fill="#a1c8dd" font-size="13">Padló / fal</text><text x="1290" y="606" text-anchor="middle" fill="white" font-size="15">${this.status(p.garage)}</text><text x="1420" y="606" text-anchor="middle" fill="white" font-size="15">${this.status(p.bedroom)}</text></g>`}
 extensionFlowArrows(){const p=this.extensionPumps(),paths={charge:['M390 120H1170V405H1198','M1198 555H1155V650H390V550'],garage:['M1240 405H1255V255H1280V480','M1300 550V560H1240'],bedroom:['M1240 405H1255V255H1415V480','M1435 550V560H1240']};const arrows=(path,color)=>[0,1,2].map(k=>`<path d="M-7 -4L0 0L-7 4" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><animateMotion path="${path}" dur="7s" begin="-${k*7/3}s" repeatCount="indefinite" rotate="auto"/></path>`).join('');return `<g class="flow-arrows extension-flows" mask="url(#ft-extension-mask)" aria-hidden="true" pointer-events="none">${Object.entries(paths).filter(([key])=>p[key]===true).map(([key,[hot,cold]])=>`<g data-extension-flow="${key}"><g class="flow-hot">${arrows(hot,'#fff1d4')}</g><g class="flow-cold">${arrows(cold,'#d2f4ff')}</g></g>`).join('')}</g>`}
 flowArrows(){const active=[0,1,2].filter(i=>this.pump(i).state===true);if(!active.length)return '';const arrows=(path,color)=>[0,1,2,3,4].map(k=>`<path d="M-8 -4L0 0L-8 4" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><animateMotion path="${path}" dur="8s" begin="-${k*1.6}s" repeatCount="indefinite" rotate="auto"/></path>`).join('');return `<defs><mask id="ft-flow-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="1500" height="700"><rect width="1500" height="700" fill="white"/>${[480,675,870].map((x,i)=>`<rect x="${x-70}" y="163" width="169" height="128" fill="black"/><circle cx="${x}" cy="425" r="25" fill="black"/>${i===1?`<rect x="${x-23}" y="328" width="46" height="48" fill="black"/>`:''}`).join('')}</mask></defs><g class="flow-arrows" mask="url(#ft-flow-mask)" aria-hidden="true" pointer-events="none">${active.map(i=>{const x=[480,675,870][i],hot=`M390 120H${x}V510`,cold=`M${x+70} 580V650H390V550`;return `<g class="flow-circuit" data-flow-circuit="${i+1}"><g class="flow-hot">${arrows(hot,'#fff1d4')}</g><g class="flow-cold">${arrows(cold,'#d2f4ff')}</g></g>`}).join('')}</g>`}
 schematic(){const pump=(x,y,i)=>`<g data-tech-pump="${i+1}">${this.pumpGlyph(x,y,this.pump(i).state)}</g>`;const hot='#ff745b',cold='#24baff';return `<svg class="plant-svg" viewBox="0 10 1500 690" role="img" aria-label="Kazán, puffer, három TECH kör, HMV és külön hozzáépítés"><defs><linearGradient id="ft-floor-heat" x1="0%" y1="0%" x2="100%" y2="100%"><stop stop-color="#ff745b"/><stop offset="1" stop-color="#24baff"/></linearGradient><linearGradient id="tank" x2="0" y2="1"><stop stop-color="#f5524b"/><stop offset=".5" stop-color="#8a306c"/><stop offset="1" stop-color="#0483e2"/></linearGradient><mask id="ft-extension-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="1500" height="700"><rect width="1500" height="700" fill="white"/>${[480,675,870].map(x=>`<rect x="${x-70}" y="163" width="169" height="128" fill="black"/>`).join('')}<rect x="985" y="163" width="150" height="110" fill="black"/><rect x="1144" y="214" width="53" height="26" fill="black"/><circle cx="1170" cy="315" r="18" fill="black"/><circle cx="1280" cy="370" r="20" fill="black"/><circle cx="1415" cy="370" r="20" fill="black"/></mask><filter id="glow"><feGaussianBlur stdDeviation="3"/></filter></defs><path d="M390 120H1170" stroke="${hot}" stroke-width="12" fill="none"/><path d="M1155 650H390V550M230 550H185" stroke="${cold}" stroke-width="12" fill="none"/><text x="430" y="96" fill="#ffb3a4" font-size="18">Előremenő</text><text x="430" y="683" fill="#8bdbff" font-size="18">Visszatérő</text><rect x="35" y="300" width="150" height="260" rx="15" fill="#112f44" stroke="#7994aa" stroke-width="3"/><path d="M35 315 53 297H167L185 315" fill="#bd3540" stroke="#f55c5e"/><rect x="50" y="325" width="120" height="190" rx="8" fill="#071c2b" stroke="#ee5c50"/><text x="110" y="500" text-anchor="middle" fill="white" font-size="20">Kazán · ATTACK</text><path d="M106 375c-42 47-26 69 0 69s45-22 0-69Z" fill="#fa573f"/><path d="M110 300V120H230" fill="none" stroke="${hot}" stroke-width="12"/><path d="M185 550H230" fill="none" stroke="${cold}" stroke-width="12"/><rect x="230" y="28" width="160" height="580" rx="53" fill="url(#tank)" stroke="#9fc9df" stroke-width="3"/><ellipse cx="310" cy="48" rx="72" ry="15" fill="#162d3e" stroke="#8cb7cc"/><text x="310" y="101" text-anchor="middle" fill="white" font-size="25" font-weight="800">Puffer</text><text x="310" y="305" text-anchor="middle" fill="white" font-size="32" font-weight="800">${this.fmt(DATA.buffer)}</text><text x="310" y="337" text-anchor="middle" fill="#dfedff" font-size="18">TH Elite</text><text x="310" y="520" text-anchor="middle" fill="white" font-size="16">1 mért pont</text>${[480,675,870].map((x,i)=>{const c=DATA.circuits[i],p=this.pump(i);return `<g><path d="M${x} 120V510" fill="none" stroke="${hot}" stroke-width="9"/><path d="M${x+70} 580V650" fill="none" stroke="${cold}" stroke-width="9"/><rect x="${x-68}" y="165" width="165" height="124" rx="12" fill="#06233a" stroke="#179bc9"/><text x="${x+14}" y="194" text-anchor="middle" fill="white" font-size="18">0${i+1} ${c[0]}</text><text x="${x+14}" y="229" text-anchor="middle" fill="white" font-size="27" font-weight="750">${this.fmt(c[1])}</text><g role="button" tabindex="0" data-target="${i}" aria-label="${c[0]} célhőmérséklet" style="cursor:pointer"><rect x="${x-61}" y="243" width="151" height="36" rx="7" fill="#633b26" stroke="#ffc080"/><text x="${x+14}" y="267" text-anchor="middle" fill="#ffdbac" font-size="17">Cél: ${this.fmt(c[2])} ›</text></g>${i===1?`<path d="M${x+70} 580V360H${x+18}" fill="none" stroke="${cold}" stroke-width="6"/>`:''}${pump(x,425,i)}${i===1?this.valveGlyph(x,i):''}${i===1?this.floorEmitter(x-23,510,96,70,x,x+70,"main"):`<rect x="${x-23}" y="510" width="96" height="70" rx="5" fill="#0a2132" stroke="#b3d7e8"/>${[0,1,2,3,4].map(k=>`<path d="M${x-13+k*17} 518v54" stroke="#a7d9f0" stroke-width="6"/>`).join('')}`}<text x="${x}" y="612" text-anchor="middle" fill="${p.state===true?'#46efb3':'#a2c5db'}" font-size="13">TECH · ${this.status(p.state,['BE','KI','Nincs adat'])}</text></g>`}).join('')}<path d="M1045 120V430" fill="none" stroke="${hot}" stroke-width="9"/><path d="M1100 585V650" fill="none" stroke="${cold}" stroke-width="9"/><rect x="985" y="165" width="150" height="105" rx="10" fill="#06233a" stroke="#179bc9"/><text x="1060" y="199" text-anchor="middle" fill="white" font-size="20">04 HMV</text><text x="1060" y="230" text-anchor="middle" fill="white" font-size="25">${this.fmt(HMV_SENSOR)}</text><text x="1060" y="254" text-anchor="middle" fill="#a4cbe2" font-size="15">TECH HMV érzékelő</text>${this.pumpGlyph(1045,375,this.hmvPumpFeedback().state,'hmv',18)}<rect x="1020" y="430" width="80" height="165" rx="25" fill="#254e69" stroke="#a9cbdf"/><path d="M1040 450h40v26h-40v26h40v26h-40v26h40" fill="none" stroke="#d9eefb" stroke-width="5"/>${this.extensionSchematic()}${this.flowArrows()}${this.hmvFlowArrows()}${this.extensionFlowArrows()}</svg>`}
 async service(domain,service,data,quiet=false){if(domain!=='climate'||!['set_temperature','set_preset_mode','set_hvac_mode','set_fan_mode'].includes(service)||!this.allowedClimate(data.entity_id)||!this.good(data.entity_id)||(service==='set_temperature'&&this.isTrv(data.entity_id)&&!this.canAdjust(data.entity_id)))return false;try{await this._hass.callService(domain,service,data);if(!quiet)this.error='';this.lastCommand={domain,service,entity_id:data.entity_id,data,result:'accepted',at:new Date().toISOString()};this.commandMessage='A Home Assistant fogadta a parancsot; az eszköz visszajelzése még ellenőrizendő.';if(!quiet)this.render();return true}catch(e){if(!quiet)this.error='A parancs nem sikerült: '+String(e?.message||e?.code||'ismeretlen hiba');this.lastCommand={domain,service,entity_id:data.entity_id,result:'error',error:this.error,at:new Date().toISOString()};if(!quiet)this.render();return false}}
 allowedClimate(id){return typeof id==='string'&&(DATA.rooms.some(r=>this.roomControlIds(r).includes(id))||Object.values(ROOM_EXTRAS).some(x=>x.ac===id))}
 clearTemperatureRequest(id,request){
  if(this.temperatureRequests?.get(id)!==request)return;
  clearTimeout(request.timer);
  this.temperatureRequests.delete(id);
 }
 adjustRoomTemperature(id,delta){
  if(!this.allowedClimate(id)||!this.canAdjust(id))return;
  this.temperatureRequests??=new Map();
  const previous=this.temperatureRequests.get(id),a=this.s(id).attributes;
  const current=previous?.value??this.num(a.temperature);
  const min=this.num(a.min_temp)??5,max=this.num(a.max_temp)??35;
  const step=this.num(a.target_temp_step)>0?this.num(a.target_temp_step):.5;
  const value=Math.max(min,Math.min(max,Math.round((current+delta*step)*100)/100));
  if(value===current)return;
  clearTimeout(previous?.timer);
  const request={value};
  this.temperatureRequests.set(id,request);
  request.tail=(previous?.tail??Promise.resolve()).then(async()=>{
   if(this.temperatureRequests.get(id)!==request)return;
   const ok=this.canAdjust(id)&&await this.service('climate','set_temperature',{entity_id:id,temperature:value},true);
   if(this.temperatureRequests.get(id)!==request)return;
   const name=this.s(id)?.attributes?.friendly_name||'Termosztát';
   if(!ok){
    this.clearTemperatureRequest(id,request);
    this.error=`${name}: a hőfokállítás sikertelen.`;
   }else if(this.num(this.s(id)?.attributes?.temperature)===value){
    this.clearTemperatureRequest(id,request);
   }else{
    request.accepted=true;
    request.timer=setTimeout(()=>{
     this.clearTemperatureRequest(id,request);
     this.error=`${name}: nem érkezett visszajelzés az új célértékről.`;
     this.render();
    },10000);
   }
   this.render();
  });
 }
 async preset(id,value){if(!this.allowedClimate(id)||!this.good(id)||!this.s(id).attributes?.preset_modes?.includes(value))return;await this.service('climate','set_preset_mode',{entity_id:id,preset_mode:value})}
 async acMode(id,value){if(!Object.values(ROOM_EXTRAS).some(x=>x.ac===id)||!this.good(id)||!this.s(id).attributes?.hvac_modes?.includes(value))return;await this.service('climate','set_hvac_mode',{entity_id:id,hvac_mode:value})}
 async acFan(id,value){if(!Object.values(ROOM_EXTRAS).some(x=>x.ac===id)||!this.good(id)||!this.s(id).attributes?.fan_modes?.includes(value))return;await this.service('climate','set_fan_mode',{entity_id:id,fan_mode:value})}
 render(){if(!this.shadowRoot||!this._hass)return;const active=this.shadowRoot.activeElement,focusData=active?{label:active.getAttribute('aria-label'),data:{...active.dataset}}:null,scrollTop=this.shadowRoot.querySelector('.room-dialog-body')?.scrollTop||0;const r=this.shadowRoot.getElementById('root');r.innerHTML=`<main class="root view-${this.cfg.view}">${this.header()}${this.cfg.view==='home'?this.home():this.cfg.view==='plant'?this.plant():this.rooms()}</main>`;this.animateValve(r);if(this.roomDialogOpen){r.querySelectorAll('.roomsheader,.floors-layout,.roomsfooter').forEach(e=>e.inert=true);const body=r.querySelector('.room-dialog-body');if(body)body.scrollTop=scrollTop}if(focusData){const focus=[...r.querySelectorAll('button,select')].find(e=>e.getAttribute('aria-label')===focusData.label&&JSON.stringify({...e.dataset})===JSON.stringify(focusData.data));focus?.focus({preventScroll:true})}r.querySelectorAll('[data-history]').forEach(e=>e.onclick=()=>this.openHistory());r.querySelectorAll('[data-hmv-diagnostic]').forEach(e=>e.onclick=()=>this.hmvDiagnostic());r.querySelectorAll('[data-tech-electric]').forEach(e=>e.onclick=()=>this.toggleTechElectric());r.querySelectorAll('[data-info]').forEach(e=>e.onclick=()=>this.openInfo());r.querySelectorAll('[data-demand-warning]').forEach(e=>e.onclick=()=>this.openInfo(Number(e.dataset.demandWarning)));r.querySelectorAll('[data-diagnostic]').forEach(e=>e.onclick=()=>this.diagnostic());r.querySelectorAll('[data-nav]').forEach(e=>e.onclick=()=>this.navigate(e.dataset.nav));r.querySelectorAll('[data-room]').forEach(e=>e.onclick=()=>{this.selectedRoom=e.dataset.room;this.roomDialogOpen=true;this.render();this.shadowRoot.querySelector('[data-close-room]')?.focus()});r.querySelectorAll('[data-tile-step]').forEach(e=>e.onclick=()=>this.adjustTile(e.dataset.tileRoom,Number(e.dataset.tileStep)));r.querySelectorAll('[data-close-room]').forEach(e=>e.onclick=()=>this.closeRoom());const overlay=r.querySelector('.room-overlay');if(overlay){overlay.onclick=e=>{if(e.target===overlay)this.closeRoom()};overlay.onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();this.closeRoom()}if(e.key==='Tab'){const buttons=[...overlay.querySelectorAll('button:not(:disabled),select:not(:disabled)')].filter(x=>x.getClientRects().length),first=buttons[0],last=buttons[buttons.length-1],focus=this.shadowRoot.activeElement;if(e.shiftKey&&focus===first){e.preventDefault();last.focus()}else if(!e.shiftKey&&focus===last){e.preventDefault();first.focus()}}}}r.querySelectorAll('[data-target]').forEach(e=>{e.onclick=()=>this.editTarget(Number(e.dataset.target));e.onkeydown=ev=>{if(ev.key==='Enter'||ev.key===' '){ev.preventDefault();this.editTarget(Number(e.dataset.target))}}});r.querySelectorAll('[data-step]').forEach(e=>e.onclick=()=>{this.error='';this.adjustRoomTemperature(e.dataset.climate,Number(e.dataset.step));this.render()});r.querySelectorAll('[data-room-mode]').forEach(e=>e.onclick=()=>this.roomMode(e.dataset.climate,e.dataset.roomMode));r.querySelectorAll('[data-preset]').forEach(e=>e.onclick=()=>this.preset(e.dataset.climate,e.dataset.preset));r.querySelectorAll('[data-ac-schedule]').forEach(e=>e.onclick=()=>this.openAcSchedule(e.dataset.acSchedule));r.querySelectorAll('[data-ac-mode]').forEach(e=>e.onchange=()=>this.acMode(e.dataset.acMode,e.value));r.querySelectorAll('[data-ac-fan]').forEach(e=>e.onchange=()=>this.acFan(e.dataset.acFan,e.value));r.querySelectorAll('[data-ac-toggle]').forEach(e=>e.onclick=()=>{const id=e.dataset.acToggle,s=this.s(id);this.acMode(id,s.state==='off'?(s.attributes.hvac_modes.includes('heat')?'heat':s.attributes.hvac_modes.find(x=>x!=='off')):'off')})}
 editTarget(i){
  const c=DATA.circuits[i],setting=this.s(c?.[2]);
  const enableId=TECH_CIRCUIT_ENABLE[i],active=this.circuitEnabled(i);
  const goodTemp=!!setting&&this.good(c[2])&&this.num(setting.state)!==null;
  let v=goodTemp?this.num(setting.state):null;
  const min=this.num(setting?.attributes?.min)??10,max=this.num(setting?.attributes?.max)??80,step=this.num(setting?.attributes?.step)||1;
  const holder=this.shadowRoot.getElementById('modal');
  const toggle=active===null?'Nincs adat':active?'Aktív':'Inaktív';
  holder.innerHTML=`<div class="overlay"><section class="panel modal" role="dialog" aria-modal="true" aria-label="${esc(c[0])} TECH vezérlés"><div class="acrow"><h2>${esc(c[0])} · TECH</h2><button class="btn" id="close">Bezárás</button></div><div class="tech-toggle"><b>Fűtési kör: <span id="tech-state">${toggle}</span></b><button class="btn" id="tech-switch" ${active===null?'disabled':''}>${active===true?'Inaktiválás':'Aktiválás'}</button></div><div class="note">A kapcsoló a TECH „Szelep aktív” beállítását módosítja, nem a SONOFF szivattyúrelét.</div><div class="stepper"><button class="btn" id="minus" ${goodTemp?'':'disabled'}>−</button><strong id="temp">${goodTemp?this.temp(v):'—'}</strong><button class="btn" id="plus" ${goodTemp?'':'disabled'}>+</button></div><button class="btn primary" id="save" ${goodTemp?'':'disabled'}>Célhőmérséklet mentése</button><div id="msg" role="status" class="error"></div></section></div>`;
  const close=()=>holder.innerHTML='';
  holder.querySelector('#close').onclick=close;
  const show=()=>holder.querySelector('#temp').textContent=this.temp(v);
  holder.querySelector('#minus').onclick=()=>{v=Math.max(min,Math.round((v-step)*100)/100);show()};
  holder.querySelector('#plus').onclick=()=>{v=Math.min(max,Math.round((v+step)*100)/100);show()};
  holder.querySelector('#tech-switch').onclick=async()=>{
   const button=holder.querySelector('#tech-switch');
   const current=this.circuitEnabled(i);
   if(current===null){holder.querySelector('#msg').textContent='TECH állapot nem elérhető.';return}
   const desired=!current;
   if(!window.confirm(`${c[0]} kör ${desired?'aktiválása':'inaktiválása'} a TECH vezérlőn?`))return;
   button.disabled=true;
   holder.querySelector('#msg').textContent='Parancs elküldése…';
   try{
    await this._hass.callService('switch',desired?'turn_on':'turn_off',{entity_id:enableId});
    holder.querySelector('#msg').textContent='Parancs elküldve. Az aktuális TECH állapot visszajelzését ellenőrizd.';
    const updated=this.circuitEnabled(i);
    holder.querySelector('#tech-state').textContent=updated===null?'Nincs adat':updated?'Aktív':'Inaktív';
    button.textContent=updated===true?'Inaktiválás':'Aktiválás';
    button.disabled=updated===null;
   }catch(err){holder.querySelector('#msg').textContent='Kapcsolás sikertelen: '+String(err?.message||'ismeretlen hiba');button.disabled=false}
  };
  holder.querySelector('#save').onclick=async()=>{
   const button=holder.querySelector('#save');button.disabled=true;
   try{await this._hass.callService('number','set_value',{entity_id:c[2],value:v});close()}
   catch(err){button.disabled=false;holder.querySelector('#msg').textContent='Hőmérséklet mentése sikertelen.'}
  };
 }
 historySources(){
  const states=this._hass?.states||{};
  // Prefer the dedicated Recorder temperature sensor, even during an outage:
  // do not silently substitute a different source or splice unrelated histories.
  const recorded='sensor.futestuning_weather_outdoor_temperature';
  const weather=this.cfg.weather_entity||(states['weather.forecast_home']?'weather.forecast_home':'weather.forecast_otthon');
  const candidate=Object.keys(states).filter(id=>/^sensor\.wifi_rs_/i.test(id)&&/(kult|kulso|outdoor|outside|zewn)/i.test(id));
  let outdoor=this.cfg.outdoor_entity||null;
  if(!outdoor&&states[recorded])outdoor=recorded;
  if(!outdoor&&states[weather])outdoor=weather;
  if(!outdoor&&candidate.length===1&&FT_DIAGNOSTICS.temperature(states[candidate[0]])!==null)outdoor=candidate[0];
  const temperatures=[{id:DATA.buffer,label:'Puffer',color:'#ff846e'},...DATA.circuits.map((c,i)=>({id:c[1],label:c[0],color:['#c4a2ff','#ffce70','#73d4ff'][i]}))];
  const demands=DATA.circuits.map((c,i)=>{const direct=['switch.pince_szivattyu_mini_d_sonoff_10029bc9f9_1','switch.padlo_szivattyu_mini_d_sonoff_10029bc9ca_1','switch.radiator_szivattyu_mini_d_sonoff_10029bc6bf_1'][i];return {id:states[direct]?direct:c[3],label:c[0]};});
  return {outdoor:outdoor?{id:outdoor,label:outdoor===recorded?'Kültér · rögzített időjárás':outdoor.startsWith('weather.')?'Kültér · időjárási szolgáltatás':'Kültér · érzékelő',color:'#77efb8'}:null,temperatures,demands,climates:[...new Set(DATA.rooms.filter(r=>!EXTENSION_HEATING[r[1]]).flatMap(r=>this.roomControlIds(r)))]};
 }
 async openHistory(){
  const holder=this.shadowRoot.getElementById('modal'),token={};this.historyToken=token;
  holder.innerHTML='<div class="overlay history-overlay"><section class="panel history-dialog" role="dialog" aria-modal="true" aria-label="Fűtési diagnosztika"><div class="acrow"><h2>Fűtési diagnosztika</h2><button class="btn" data-close-history>Bezárás ✕</button></div><div data-history-body role="status">Rögzített adatok betöltése…</div></section></div>';
  const close=()=>{this.historyToken=null;holder.innerHTML='';this.shadowRoot.querySelector('[data-history]')?.focus()};
  holder.querySelector('[data-close-history]').onclick=close;
  holder.querySelector('.overlay').onclick=e=>{if(e.target===holder.querySelector('.overlay'))close()};
  holder.querySelector('.overlay').onkeydown=e=>{if(e.key==='Escape')close();if(e.key==='Tab'){const buttons=[...holder.querySelectorAll('button:not(:disabled)')],first=buttons[0],last=buttons.at(-1);if(e.shiftKey&&this.shadowRoot.activeElement===first){e.preventDefault();last.focus()}else if(!e.shiftKey&&this.shadowRoot.activeElement===last){e.preventDefault();first.focus()}}};
  holder.querySelector('[data-close-history]').focus();
  try{
   if(typeof this._hass.callApi!=='function')throw Error('A HA History/Recorder elérése nem áll rendelkezésre.');
   const end=Date.now(),start=end-7*86400000,sources=this.historySources(),ids=[...new Set([sources.outdoor?.id,...sources.temperatures.map(s=>s.id),...sources.demands.map(s=>s.id),...sources.climates].filter(Boolean))];
   const path='history/period/'+new Date(start).toISOString()+'?filter_entity_id='+encodeURIComponent(ids.join(','))+'&end_time='+encodeURIComponent(new Date(end).toISOString());
   let timer;const response=await Promise.race([this._hass.callApi('GET',path),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Az előzmények lekérése túllépte a 30 másodpercet.')),30000)})]).finally(()=>clearTimeout(timer));
   if(this.historyToken!==token)return;
   if(!Array.isArray(response))throw Error('A History válasza nem értelmezhető.');
   const raw={};for(const rows of response){if(Array.isArray(rows)&&rows.length&&ids.includes(rows[0].entity_id))raw[rows[0].entity_id]=rows;}
   const series={};for(const s of [...sources.temperatures,...(sources.outdoor?[sources.outdoor]:[])])series[s.id]=FT_DIAGNOSTICS.series(raw[s.id],r=>{const v=FT_DIAGNOSTICS.temperature(r,s.id.startsWith('weather.')?'temperature':null);return s===sources.outdoor&&v!==null&&v>55?null:v;});
   for(const s of sources.demands)series[s.id]=FT_DIAGNOSTICS.series(raw[s.id],r=>r.state==='on'?true:r.state==='off'?false:null);
   const unit=this._hass.config?.unit_system?.temperature;
   for(const id of sources.climates)for(const attr of ['current_temperature','temperature'])series[id+'#'+attr]=FT_DIAGNOSTICS.series(raw[id],r=>{const v=FT_DIAGNOSTICS.number(r.attributes?.[attr]);return unit==='°C'&&!['unknown','unavailable'].includes(r.state)&&v!==null&&v>=5&&v<=40?v:null;});
   const zone=this._hass.config?.time_zone||'Europe/Budapest',rows=FT_DIAGNOSTICS.summarize(series,sources,start,end,zone);
   this.historyData={start,end,sources,series,rows,zone};this.drawHistory();
  }catch(err){if(this.historyToken===token)holder.querySelector('[data-history-body]').innerHTML='<p class="error">'+esc(err?.message||'Az előzmények nem érhetők el.')+'</p><p>A kimutatás a Home Assistant által már rögzített adatokat használja. Ellenőrizni kell a History/Recorder működését és a jogosultságot.</p><button class="btn" data-retry-history>Újrapróbálás</button>';holder.querySelector('[data-retry-history]')?.addEventListener('click',()=>this.openHistory());}
 }
 historyChart(data){
  const {series,sources,end,zone}=data,start=Math.max(data.start,end-86400000),x=t=>125+(t-start)/(end-start)*840,y=v=>30+(100-v)/140*230;
  const lines=[...(sources.outdoor?[sources.outdoor]:[]),...sources.temperatures];
  let svg='<svg class="history-chart" viewBox="0 0 1000 390" role="img" aria-label="Kültéri, puffer- és körhőmérsékletek, valamint három hőigényjel azonos időtengelyen">';
  for(const v of [-40,0,30,60,100])svg+=`<path d="M125 ${y(v)}H965" stroke="#315267"/><text x="115" y="${y(v)+4}" text-anchor="end" fill="#c4dfef">${v} °C</text>`;
  for(let i=0;i<=4;i++){const t=start+(end-start)*i/4;svg+=`<text x="${x(t)}" y="385" text-anchor="middle" fill="#c4dfef">${new Date(t).toLocaleTimeString('hu-HU',{timeZone:zone,hour:'2-digit',minute:'2-digit'})}</text>`;}
  for(const line of lines){let d='';for(const s of FT_DIAGNOSTICS.segments(series[line.id]||[],start,end)){if(s.v!==null)d+=`M${x(s.start).toFixed(2)} ${y(s.v).toFixed(2)}H${x(s.end).toFixed(2)}`;}svg+=`<path d="${d}" stroke="${line.color}" stroke-width="2" fill="none"/>`;}
  sources.demands.forEach((s,i)=>{const top=285+i*25;svg+=`<text x="115" y="${top+14}" text-anchor="end" fill="#c4dfef">${esc(s.label)}</text>`;for(const seg of FT_DIAGNOSTICS.segments(series[s.id]||[],start,end))svg+=`<rect x="${x(seg.start)}" y="${top}" width="${Math.max(0,x(seg.end)-x(seg.start))}" height="18" fill="${seg.v===true?'#37b87e':seg.v===false?'#18354a':'#586472'}"/>`;});
  return svg+'</svg><div class="history-key">'+lines.map(s=>`<span style="color:${s.color}">${esc(s.label)}</span>`).join(' · ')+'</div><p class="label">Utolsó 24 óra · alsó sávok: zöld = hőigény, sötét = nincs hőigény, szürke = nincs adat. A hőmérsékletgörbék adatkimaradásnál megszakadnak.</p>';
 }
 drawHistory(){
  if(!this.historyToken||!this.historyData)return;const d=this.historyData,fmt=(v,n=1)=>v===null?'—':v.toLocaleString('hu-HU',{maximumFractionDigits:n}),pct=v=>Math.floor(v*100)+'%',comparison=FT_DIAGNOSTICS.compare(d.rows);
  const rowHTML=d.rows.map(r=>`<tr><td>${r.date}${r.completeDay?'':' *'}</td><td>${fmt(r.weather.min)} / ${fmt(r.weather.mean)} / ${fmt(r.weather.max)}<br><small>${pct(r.weather.coverage)} adat</small></td><td>${fmt(r.weather.degreeHours)}</td>${r.demands.map((v,i)=>`<td>${fmt(v.hours)} h · ${fmt(v.starts,0)} indulás<br><small>${pct(v.coverage)} adat · arány: ${fmt(r.ratios[i],3)}</small></td>`).join('')}</tr>`).join('');
  const alerts=['binary_sensor.futestuning_tech_buffer_missing','binary_sensor.futestuning_tech_basement_demand_missing','binary_sensor.futestuning_tech_floor_demand_missing','binary_sensor.futestuning_tech_radiator_demand_missing','binary_sensor.futestuning_floor_cold_buffer','binary_sensor.futestuning_radiator_cold_buffer'].filter(id=>this.s(id)?.state==='on').map(id=>this.s(id).attributes?.friendly_name||id);
  const climateRows=d.sources.climates.map(id=>{const current=FT_DIAGNOSTICS.numeric(d.series[id+'#current_temperature']||[],d.end-86400000,d.end),target=FT_DIAGNOSTICS.numeric(d.series[id+'#temperature']||[],d.end-86400000,d.end);return `<tr><td>${esc(this.s(id)?.attributes?.friendly_name||id)}</td><td>${fmt(current.mean)} °C</td><td>${fmt(target.min)}–${fmt(target.max)} °C</td><td>${pct(Math.min(current.coverage,target.coverage))}</td></tr>`;}).join('');
  this.shadowRoot.querySelector('[data-history-body]').innerHTML=`<p>Három TECH fő kör · csak megfigyelés · ${new Date(d.end).toLocaleString('hu-HU',{timeZone:d.zone})}</p>${alerts.length?'<p class="error">'+alerts.map(esc).join(' · ')+'</p>':''}${this.historyChart(d)}<h3>Napi összehasonlítás · 7 nap</h3><p class="label">Kültéri forrás: ${esc(d.sources.outdoor?.id||'Nincs adat')}. ${d.sources.outdoor?.id==='sensor.futestuning_weather_outdoor_temperature'?'A külön HA-szenzor telepítésétől rögzített adatok.':'A külön időjárás-monitorozó szenzor nem a kiválasztott forrás.'} Az időjárási szolgáltatás helyszínét a HA-ban ellenőrizni kell.</p><div class="history-table"><table><thead><tr><th>Nap</th><th>Kültér min/átlag/max °C</th><th>Fokóra · 18 °C</th>${d.sources.demands.map(s=>'<th>'+esc(s.label)+' hőigény</th>').join('')}</tr></thead><tbody>${rowHTML}</tbody></table></div><p class="label">* Résznap. Indulás = rögzített MINI-D KI→BE átmenet; ez nem a szivattyú tényleges indulása. Az átlag idővel súlyozott, a fokóra a rendelkezésre álló időszakra számított érték. Összehasonlítás csak teljes napon, legalább 95% adatlefedettséggel és 1 fokóra felett készül.</p><p>${comparison?esc(comparison.current.date)+' összevetése hasonló kültéri átlagú (±2 °C) és célértékű (±0,5 °C) napokkal: '+comparison.ratios.map((v,i)=>esc(d.sources.demands[i].label)+': '+(v===null?'—':(v>0?'+':'')+fmt(v,0)+'%')).join(' · '):'Még nincs elég összehasonlítható, teljes nap.'}</p><p class="label">Az arány hőigényóra/fokóra, nem energiahatásfok. A célérték, napsütés, szél és pufferfeltöltés változása is befolyásolhatja; nincs automatikus beavatkozás.</p><details><summary>Belső hőmérséklet és célérték · utolsó 24 óra</summary><div class="history-table"><table><thead><tr><th>Termosztát</th><th>Belső átlag</th><th>Célérték min–max</th><th>Adat</th></tr></thead><tbody>${climateRows}</tbody></table></div></details><div class="navbuttons"><button class="btn" data-history-refresh>Frissítés</button><button class="btn" data-history-csv>Napi CSV</button><button class="btn" data-history-json>Előzmények és adatkimaradások</button></div>`;
  this.shadowRoot.querySelector('[data-history-refresh]').onclick=()=>this.openHistory();
  this.shadowRoot.querySelector('[data-history-csv]').onclick=()=>this.historyDownload('futestuning-napi.csv',FT_DIAGNOSTICS.csv(d.rows,['pince','padlo','radiator']),'text/csv;charset=utf-8');
  this.shadowRoot.querySelector('[data-history-json]').onclick=()=>this.historyDownload('futestuning-elozmenyek.json',JSON.stringify({...d,version:VERSION},null,2),'application/json');
 }
 historyDownload(name,content,type){const url=URL.createObjectURL(new Blob([content],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000)}
 getCardSize(){return 12}
}
if(!customElements.get('futestuning-card'))customElements.define('futestuning-card',FutestuningCard);
window.customCards=window.customCards||[];window.customCards.push({type:'futestuning-card',name:'Fűtéstuning',description:'Főoldal · Kazánház · Helyiségek'});



;/* Otthon dashboard 1.0.11 — independent of Fűtéstuning controls. */
(()=>{
const DEFAULT_LIGHTS=[
 {name:'Kanapé',entity:'switch.kanape_sonoff_10022d0f14_1',area:'Nappali',icon:'mdi:floor-lamp'},
 {name:'Cserépkályha',entity:'switch.cserepkalyha_sonoff_10022d0f04_1',area:'Nappali',icon:'mdi:lamp'},
 {name:'Medence',entity:'switch.medence_vilagitas_sonoff_10027529d7',area:'Kültér',icon:'mdi:pool'},
 {name:'Napozóterasz',entity:'switch.napozoterasz_vilagitas_sonoff_100275197e',area:'Kültér',icon:'mdi:weather-sunny'}];
const DEFAULT_GATES=[
 {name:'Nagykapu',entity:'switch.nagykapu_sonoff_100186696c',camera_name:'Kapu cam'},
 {name:'Lenti garázsajtó',entity:'switch.lenti_garazsajto_sonoff_1001de5ce9',camera_name:'Lenti garázs cam',camera:'camera.lenti_garazs_cam_profile_0'},
 {name:'Fenti garázsajtó',entity:'switch.fenti_garazsajto_sonoff_10018660b9',camera_name:'Fenti garázs cam',camera:'camera.garazs_fenti_garazs_cam_profile_0'},
 {name:'Fedett terasz garázsajtó',entity:'switch.fedett_terasz_garazsajto_sonoff_10016811d4',camera_name:null}
];
function gateDrawing(i){
 const begin='<svg class="gate-art" viewBox="0 0 500 240" role="img" aria-label="Fotó alapján készült sematikus kapurajz" xmlns="http://www.w3.org/2000/svg"><g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">';
 const finish='</g></svg>';
 const path=(d,w=1.7)=>'<path d="'+d+'" stroke-width="'+w+'"/>';
 const bricks=(x,y,w,h,step=11)=>{let o='';for(let yy=y+step;yy<y+h;yy+=step){o+=path('M'+x+' '+yy+'h'+w,.8);for(let xx=x+(Math.round((yy-y)/step)%2?10:1);xx<x+w-2;xx+=20)o+=path('M'+xx+' '+(yy-step)+'v'+step,.65);}return o;};
 const shrub=(x,y,k=1)=>{let d='M'+(x-30*k)+' '+y+'q'+(-9*k)+' '+(-13*k)+' '+(4*k)+' '+(-22*k)+'q'+(-3*k)+' '+(-19*k)+' '+(14*k)+' '+(-17*k)+'q'+(8*k)+' '+(-22*k)+' '+(23*k)+' '+(-9*k)+'q'+(21*k)+' '+(-7*k)+' '+(14*k)+' '+(14*k)+'q'+(22*k)+' '+(15*k)+' '+(-4*k)+' '+(21*k)+'Z';return path(d,1.3);};
 const light=(x,y)=>path('M'+x+' '+(y-14)+'v8m-11 17q3-13 11-13q8 0 11 13Z M'+(x-15)+' '+(y+12)+'h30',1.5);
 if(i===0){
  let o=path('M4 228h492',2)+path('M25 227V57h62v170M415 227V57h61v170',2.8);
  o+=bricks(25,57,62,170)+bricks(415,57,61,170);
  o+=path('M20 55h71v-10H20Z M411 55h70v-10h-70Z',2.6);
  o+=path('M89 227V110Q169 74 250 76Q327 76 413 110V227Z M251 78v149 M90 189h322 M90 209h322',2.7);
  for(let j=0;j<32;j++){let x=97+j*10;let y=111-35*Math.sin((x-90)/323*Math.PI);o+=path('M'+x+' '+y.toFixed(1)+'v78',1.4)+path('M'+(x-3)+' '+y.toFixed(1)+'l3 -12l3 12',1);}
  o+=path('M173 206q12-14 23 0q-9 17-23 0 M302 206q12-14 23 0q-9 17-23 0',1.1);
  o+=path('M37 109h19v30H37Z M43 116h7v7h-7Z M43 127h7v7h-7Z',1.5);
  o+=shrub(18,226,.55)+shrub(484,226,.54);
  return begin+o+finish;
 }
 if(i===2){
  let o=path('M6 228h488',2)+path('M32 226V42h434v184',2.7)+path('M24 43H474l-12-14H35Z M26 30H474',2.2);
  for(let x=48;x<467;x+=42)o+=path('M'+x+' 42v24l9 5v-24',1.1);
  o+=path('M73 226V89h356v137 M86 226V106h330v120 M86 132h330 M86 157h330 M86 182h330 M86 207h330',2);
  o+=light(172,74)+light(324,74);
  o+=shrub(20,227,.7)+shrub(475,227,.65);
  return begin+o+finish;
 }
 if(i===1){
  let o=path('M5 230h490',2)+path('M87 229V25L463 56V229 M75 22L468 55 M86 34L462 67',2.5);
  for(let x=100;x<462;x+=43)o+=path('M'+x+' '+(27+(x-86)*.08).toFixed(1)+'v12l11 5v-13',1);
  o+=path('M120 229V145h65v84 M128 229v-76h49v76 M220 229V146h201v83 M222 165h197 M222 186h197 M222 207h197',2.4);
  o+=path('M144 226l33-38 M135 187l40 39 M146 163l20 13',1.1);
  o+=path('M138 95h50v49h-50Z M145 101h36v36h-36Z M159 101v36',1.6);
  o+=light(278,127)+light(379,127);
  o+=path('M55 229V206h31 M88 229v-23',1.1)+shrub(65,230,.7);
  return begin+o+finish;
 }
 let o=path('M6 229h490',2);
 o+=path('M40 230V33h164 M40 60h160 M202 33V230',2.5)+bricks(40,60,160,170,12);
 o+=path('M203 57L476 101 M205 49L481 94 M193 29L480 84',2.4);
 for(let x=226;x<465;x+=35)o+=path('M'+x+' '+(51+(x-202)*.17).toFixed(1)+'l-4 11',1);
 o+=path('M198 107Q349 47 481 108',2.1);
 o+=path('M216 228V171Q226 119 285 111H452V229 M238 228V173Q257 138 288 137H445V229',2.5);
 o+=path('M238 171h207 M238 194h207 M238 213h207',1.45);
 o+=path('M116 115a27 27 0 1 0 54 0a27 27 0 1 0-54 0 M121 115h44 M143 88v54',2);
 o+=path('M61 170h94v49H61Z M72 177h72v35H72Z M72 211q21-32 41-5t31-5',1.3);
 for(let j=0;j<35;j++){let x=223+(j*31)%237,y=139-(j*17)%70;o+=path('M'+x+' '+y+'q-7 -9 2 -10q8 -3 11 8q8 5 0 12q-9 4 -13-3',.9);}
 o+=shrub(478,188,.55);
 return begin+o+finish;
}
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const css=`
/* Otthon 1.0.11: approved 4-gate blueprint composition */
.root.gates-view{position:relative;background:radial-gradient(ellipse at 55% 0%,#102b49 0%,#061426 74%);border-radius:20px;min-height:min(100%,740px);padding:14px 18px 10px}
.root.gates-view header{display:flex;align-items:center;margin:0;position:absolute;left:32px;top:24px;z-index:1}
.root.gates-view header .brand{background:transparent;padding:0;color:#b5e9ff}
.root.gates-view header h1{font-size:21px;font-weight:600}
.root.gates-view header small{display:none}
.root.gates-view nav{height:56px;margin:0 0 14px;padding:5px 6px 5px min(200px,24%);display:flex;justify-content:center;gap:12px;align-items:stretch;border:1px solid #1c3c5a;border-radius:17px;background:linear-gradient(90deg,#0a2138,#112d4a)}
.root.gates-view nav button{background:transparent;border:1px solid transparent;border-radius:15px;min-height:44px;display:flex;align-items:center;justify-content:center;gap:8px;padding:7px 16px;font-weight:600;font-size:14px}
.root.gates-view nav button[aria-selected=true]{background:linear-gradient(165deg,#1d709f,#084467);border-color:#4ebced;box-shadow:0 0 14px rgba(46,173,242,.3)}
.root.gates-view h2{font-size:25px;font-weight:650;margin:4px 0 12px;letter-spacing:.1px}
.root.gates-view .gategrid{gap:14px;grid-template-columns:repeat(2,minmax(0,1fr))}
.root.gates-view .gate-illustrated{position:relative;min-height:260px;border-radius:19px;border:1px solid #3975a5;padding:16px 19px 12px;background:linear-gradient(150deg,#153451 2%,#0b1e33 75%);box-shadow:inset 0 1px 1px #4677a350,0 8px 20px #0003;overflow:hidden}
.root.gates-view .gate-top{min-height:32px;align-items:flex-start}
.root.gates-view .gate-top .name{font-size:21px;line-height:1.2;font-weight:700;letter-spacing:.1px}
.root.gates-view .camera-access,.root.gates-view .camera-pending{height:31px;min-height:31px;padding:5px 8px;border-radius:9px;background:#0c2e4d;border:1px solid #3976a2;color:#b3edff;opacity:1}
.root.gates-view .camera-access ha-icon,.root.gates-view .camera-pending ha-icon{--mdc-icon-size:21px}
.root.gates-view .gate-content{grid-template-columns:minmax(0,1fr) 82px;gap:7px;flex:1;align-items:center;min-height:185px}
.root.gates-view .gate-art{width:100%;height:auto;max-height:181px;color:#a2eaff;filter:drop-shadow(0 0 3px rgba(46,190,255,.8))}
.root.gates-view .gate-control{height:78px;width:78px;border:2px solid #67d3ff;font-weight:500;background:radial-gradient(circle at 40% 23%,#326b92 0%,#0d2948 70%);box-shadow:0 0 16px #269ced60,inset 0 0 14px #2c9ddc40}
.root.gates-view .gate-control ha-icon{--mdc-icon-size:34px}
.root.gates-view .gate-status{background:#113e5c;border-radius:9px;padding:3px 8px;color:#c4d6e5;font-size:11px;width:max-content;max-width:100%}
.root.gates-view footer{margin-top:6px;font-size:10px;opacity:.8}
@media(max-width:950px){.root.gates-view .gate-illustrated{min-height:220px;padding:12px}.root.gates-view .gate-top .name{font-size:17px}.root.gates-view .gate-content{min-height:155px;grid-template-columns:minmax(0,1fr) 69px}.root.gates-view .gate-control{width:64px;height:64px}.root.gates-view .gate-art{max-height:150px}}
@media(max-width:760px){.root.gates-view{padding:12px}.root.gates-view header{position:static;margin:0 0 8px}.root.gates-view nav{padding:4px;height:54px}.root.gates-view nav button{flex-direction:row;font-size:12px;padding:6px 3px;min-height:44px}.root.gates-view h2{font-size:21px}.root.gates-view .gategrid{gap:9px}.root.gates-view .gate-illustrated{min-height:175px;padding:9px}.root.gates-view .gate-top .name{font-size:13px}.root.gates-view .gate-content{min-height:120px;grid-template-columns:minmax(0,1fr) 48px;gap:2px}.root.gates-view .gate-control{width:46px;height:46px;font-size:0}.root.gates-view .gate-control ha-icon{--mdc-icon-size:25px}.root.gates-view .gate-art{max-height:115px}.root.gates-view .gate-status{font-size:9px;padding:2px 5px}}
@media(max-width:470px){.root.gates-view .gategrid{grid-template-columns:1fr}.root.gates-view .gate-illustrated{min-height:195px}.root.gates-view .gate-content{grid-template-columns:minmax(0,1fr) 65px}.root.gates-view .gate-control{width:62px;height:62px;font-size:10px}.root.gates-view .gate-art{max-height:145px}}
.gate-illustrated{border:1px solid #315e80;background:linear-gradient(160deg,#16334d 0%,#0b2035 90%);box-shadow:inset 0 1px rgba(157,220,255,.10);padding:15px 16px;min-height:230px;display:flex;flex-direction:column}.gate-top{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:34px}.gate-top .name{font-size:18px;font-weight:600}.camera-access,.camera-pending{display:inline-flex;align-items:center;gap:5px;border:1px solid #377599;background:#123c5b;border-radius:30px;padding:5px 9px;font-size:11px;color:#94ddff;white-space:nowrap;min-height:32px}.camera-access ha-icon,.camera-pending ha-icon{--mdc-icon-size:17px}.camera-pending{opacity:.7;border-color:#41576a;background:#243647;color:#c4d3dd}.gate-content{display:grid;grid-template-columns:minmax(0,1fr) 84px;align-items:center;gap:8px;flex:1}.gate-visual{min-width:0}.gate-art{display:block;width:100%;max-height:156px;filter:drop-shadow(0 0 4px rgba(101,211,255,.42));color:#a5e5ff}.gate-control{border:2px solid #67cbff;border-radius:50%;width:82px;height:82px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;background:radial-gradient(circle at 35% 25%,#2b6990,#0a2944 74%);box-shadow:0 0 12px rgba(57,175,245,.38),inset 0 1px 12px rgba(103,200,255,.18);font-size:11px;font-weight:600}.gate-control ha-icon{--mdc-icon-size:31px}.gate-control:active:not(:disabled){transform:scale(.96)}.gate-status{display:inline-flex;gap:5px;align-items:center;color:#aec3d2;font-size:11px}.gate-status ha-icon{--mdc-icon-size:14px}@media(max-width:760px){.gate-illustrated{padding:10px;min-height:185px}.gate-top .name{font-size:13px}.gate-content{grid-template-columns:minmax(0,1fr) 54px;gap:4px}.gate-control{height:53px;width:53px;font-size:9px;border-width:1px}.gate-control ha-icon{--mdc-icon-size:23px}.gate-art{max-height:120px}.camera-pending span,.camera-access span{display:none}.camera-pending,.camera-access{padding:5px}.gate-status{font-size:10px}}:host{display:block;min-width:0;color:#eef6fd;font:15px/1.35 system-ui,-apple-system,sans-serif}*{box-sizing:border-box}button,input{font:inherit}button{color:inherit;cursor:pointer}button:disabled{opacity:.5;cursor:default}button:focus-visible,input:focus-visible{outline:3px solid #70d9ff;outline-offset:3px}.root{background:radial-gradient(ellipse at top,#12324a,#071827 75%);border-radius:22px;padding:18px 22px;min-width:0}header{display:flex;align-items:center;gap:12px;margin-bottom:14px}h1{font-size:25px;margin:0;font-weight:600}small,.muted{color:#abc0d0;font-size:12px}h2{font-size:20px;margin:0 0 12px;font-weight:500}ha-icon{--mdc-icon-size:24px;flex:none}.brand{padding:11px;border-radius:14px;background:#19384f;color:#6dd5ff}nav{display:flex;gap:8px;margin-bottom:18px}nav button,.zone button,.action{background:#193247;border:0;border-radius:12px;padding:11px 16px;min-height:44px}nav button{display:flex;align-items:center;gap:8px}nav button[aria-selected=true]{background:#28506b}.sectionhead{display:flex;justify-content:space-between;align-items:center;margin:14px 0 8px;gap:8px}.sectionhead b{font-weight:500}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.tile{display:flex;align-items:center;gap:10px;text-align:left;min-width:0;min-height:88px;border:1px solid #30485b;border-radius:17px;background:#1b3042;padding:15px}.tile.on{background:#604c24;border-color:#a58440}.tile.on .symbol{color:#ffda83;background:#79602c}.tile.unavailable{border-style:dashed}.symbol{display:grid;place-items:center;background:#294458;border-radius:12px;width:36px;height:36px;flex:none}.name{display:block;font-weight:500;overflow-wrap:anywhere}.state{display:block;color:#d0dce6;font-size:12px;margin-top:3px}.reserved{min-height:44px;align-self:center;background:transparent;border:1px dashed #3b5264;border-radius:12px;padding:8px 12px;font-size:12px;color:#abc0d0}.zone{display:flex;gap:6px;margin-bottom:8px}.zone button{font-size:12px;padding:8px 14px}.zone [aria-pressed=true]{background:#33536b}.gategrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.gate{background:#1b3042;border-radius:17px;padding:14px;min-width:0}.camera{display:grid;place-content:center;text-align:center;background:#12293a;border-radius:11px;min-height:110px;color:#abc0d0;margin-bottom:10px;padding:8px}.camera button{background:none;border:0;color:inherit}.camera img{width:100%;max-height:170px;object-fit:cover;border-radius:10px}.gate .action{width:100%;margin-top:10px}.alarm-layout{display:grid;grid-template-columns:minmax(0,2.3fr) minmax(180px,1fr);gap:16px}.arm-buttons{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin:20px 0 14px}.arm-buttons button{min-height:150px;background:#24465e;border:1px solid #47677d;border-radius:20px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:15px;font-size:22px;font-weight:500}.arm-buttons ha-icon{--mdc-icon-size:48px}.alarm-box strong{display:block;font-size:24px}.disarm{width:100%;min-height:56px}.sensor-box{background:#1b3042;border-radius:16px;padding:12px}.sensor-box h3{font-size:14px;font-weight:500;margin:0 0 8px}.sensor{font-size:13px}.alarm-box{min-width:0}.arm-buttons button:disabled{opacity:.4}.alarm-box{background:#1b3042;border-radius:18px;padding:22px;text-align:center}.sensor{padding:12px 0;border-bottom:1px solid #30485b;display:flex;gap:10px;justify-content:space-between}.alarm-host{min-width:0}.notice{color:#ffdb8d;margin:8px 0;overflow-wrap:anywhere;font-size:13px}.notice:empty{display:none}footer{font-size:11px;color:#8fa9bc;margin-top:12px}.groupactions{display:flex;gap:6px}.groupactions button{font-size:12px;padding:8px 12px}.brightness{display:flex;gap:8px;align-items:center;font-size:12px;margin-top:5px}.brightness input{width:100%;min-width:0;min-height:44px}.tilewrap{min-width:0}.tilewrap>.tile{width:100%}@media(max-width:760px){.root{padding:14px;border-radius:16px}nav{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin-bottom:14px}nav button{flex-direction:column;text-align:center;font-size:12px;padding:10px 4px;gap:5px;min-height:64px}.grid,.gategrid{grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}.tile{min-height:90px;padding:11px;gap:8px}.symbol{width:30px;height:34px}.zone{display:grid;grid-template-columns:repeat(4,minmax(0,1fr))}.zone button{padding:8px 2px}.alarm-layout{grid-template-columns:1fr}.arm-buttons button{min-height:130px;font-size:19px}.sensor{padding:8px 0}.gate{padding:11px}.gate .action{font-size:12px;padding:8px}.name{font-size:14px}.reserved{min-height:44px;padding:8px;font-size:12px}.sectionhead{flex-wrap:wrap}h1{font-size:23px}}
/* Approved Kapuk reference: header, 2x2 panels, named states, large blue line schematics */
.root.gates-view{padding:10px 14px 12px;background:radial-gradient(ellipse at 50% 0%,#102843,#051327 80%);min-height:0}
.root.gates-view header{position:absolute;left:22px;top:16px;z-index:1}
.root.gates-view nav{height:62px;margin:0 0 12px;padding-left:24%;border-radius:18px}
.root.gates-view nav button{font-size:15px}
.root.gates-view main h2{margin:4px 0 13px;padding-left:10px;font-size:27px}
.root.gates-view .gategrid{gap:14px;grid-template-columns:repeat(2,minmax(0,1fr))}
.root.gates-view .gate-illustrated{height:clamp(245px,32vh,345px);min-height:0;padding:16px 19px 12px;display:flex;flex-direction:column;background:linear-gradient(148deg,#12314e,#081a30 84%);border:1px solid #3e83b5;border-radius:21px}
.root.gates-view .gate-top{justify-content:space-between;align-items:flex-start}
.root.gates-view .gate-heading{min-width:0;display:flex;flex-direction:column;align-items:flex-start;gap:5px}
.root.gates-view .gate-top .name{font-size:22px;line-height:1.15}
.root.gates-view .gate-status{display:inline-flex;gap:5px;align-items:center;background:linear-gradient(#1b5379,#123450);border:1px solid #35668a;border-radius:18px;padding:4px 9px;color:#d5eafa;font-size:12px;white-space:nowrap}
.root.gates-view .gate-content{min-height:0;flex:1;display:grid;grid-template-columns:minmax(0,1fr) clamp(72px,8vw,96px);gap:10px;align-items:center}
.root.gates-view .gate-visual{display:flex;align-items:end;min-height:0;min-width:0;align-self:stretch;justify-content:center}
.root.gates-view .gate-art{max-height:100%;width:100%;height:100%;max-width:100%;color:#b0ecff;filter:drop-shadow(0 0 3px #51c9ff85)}
.root.gates-view .gate-control{width:clamp(70px,8vw,96px);height:clamp(70px,8vw,96px);border:2px solid #74d9ff;border-radius:50%;font-size:11px;box-shadow:0 0 16px #35adf988,inset 0 0 16px #329dd866}
.root.gates-view .gate-control ha-icon{--mdc-icon-size:34px}
.root.gates-view .camera-pending,.root.gates-view .camera-access{background:#0c2e4d;border:0;box-shadow:none;padding:3px 5px}
.root.gates-view footer{padding-top:3px}
@media(max-width:950px){.root.gates-view .gate-illustrated{height:clamp(205px,31vh,280px);padding:12px}.root.gates-view .gate-top .name{font-size:18px}.root.gates-view .gate-content{grid-template-columns:minmax(0,1fr) 69px;gap:4px}.root.gates-view .gate-control{height:66px;width:66px}.root.gates-view .gate-control ha-icon{--mdc-icon-size:26px}}
@media(max-width:760px){.root.gates-view header{position:static;margin:0 0 5px}.root.gates-view nav{padding:3px;height:55px}.root.gates-view nav button{font-size:12px}.root.gates-view .gategrid{gap:9px}.root.gates-view .gate-illustrated{height:clamp(176px,29vh,240px);padding:10px}.root.gates-view .gate-top .name{font-size:13px}.root.gates-view .gate-content{grid-template-columns:minmax(0,1fr) 50px}.root.gates-view .gate-control{height:48px;width:48px;font-size:0}.root.gates-view .gate-control ha-icon{--mdc-icon-size:24px}.root.gates-view .gate-status{font-size:9px;padding:2px 6px}.root.gates-view main h2{font-size:21px}}
@media(max-width:470px){.root.gates-view .gategrid{grid-template-columns:1fr}.root.gates-view .gate-illustrated{height:220px}.root.gates-view .gate-content{grid-template-columns:minmax(0,1fr) 70px}.root.gates-view .gate-control{width:66px;height:66px;font-size:10px}}
.root.gates-view .gate-illustrated{padding:15px 18px 10px}.root.gates-view .gate-content{gap:0}.root.gates-view .gate-visual{overflow:hidden}.root.gates-view .gate-art{width:100%;height:100%;object-fit:contain}.root.gates-view .gate-control{font-size:0}.root.gates-view .gate-control ha-icon{--mdc-icon-size:40px}.root.gates-view .gate-top .name{letter-spacing:.05px}.root.gates-view .camera-access{display:grid;place-items:center;width:43px;height:38px;border:none;border-radius:8px;background:transparent;color:#b5efff}.root.gates-view .camera-access span{display:none}.root.gates-view .camera-access ha-icon{--mdc-icon-size:32px}.root.gates-view .camera-access:focus-visible{outline:2px solid #72dfff}.root.gates-view .camera-pending{border:0;background:transparent;opacity:.55}.root.gates-view .camera-pending ha-icon{--mdc-icon-size:30px}@media(max-width:760px){.root.gates-view .gate-control ha-icon{--mdc-icon-size:28px}.root.gates-view .camera-access{width:30px;height:30px}.root.gates-view .camera-access ha-icon{--mdc-icon-size:23px}}
.root.gates-view .gate-heading .gate-status{display:none}
.root.gates-view .gate-top .gate-heading{gap:0}
.root.gates-view .gate-illustrated{height:clamp(245px,32vh,345px)}
.root.cameras-view{position:relative;background:radial-gradient(ellipse at 52% 0%,#112d49,#051326 82%);border-radius:20px;padding:14px 18px 10px}
.root.cameras-view header{display:flex;align-items:center;margin:0;position:absolute;left:30px;top:22px;z-index:1}
.root.cameras-view header .brand{background:transparent;padding:0;color:#b5e9ff}
.root.cameras-view header h1{font-size:21px}
.root.cameras-view header small{display:none}
.root.cameras-view nav{height:56px;margin:0 0 14px;padding:5px 6px 5px min(200px,24%);display:flex;justify-content:center;align-items:stretch;gap:8px;border:1px solid #1c3c5a;border-radius:17px;background:linear-gradient(90deg,#0a2138,#112d4a)}
.root.cameras-view nav button{background:transparent;border:1px solid transparent;border-radius:15px;min-height:44px;display:flex;align-items:center;gap:8px;padding:7px 12px;font-weight:600}
.root.cameras-view nav button[aria-selected=true]{background:linear-gradient(165deg,#1d709f,#084467);border-color:#4ebced;box-shadow:0 0 14px #2eaff24d}
.root.cameras-view h2{font-size:25px;margin:4px 0 12px}
.camera-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
.camera-tile{min-width:0;background:linear-gradient(160deg,#15324d,#0a1d30);border:1px solid #3d7aa8;border-radius:18px;padding:10px 12px;display:flex;flex-direction:column;min-height:205px}
.camera-tile-head{display:flex;justify-content:space-between;align-items:center;gap:8px;font-weight:650;font-size:17px;margin-bottom:9px}
.camera-tile-head>span:first-child{display:flex;gap:7px;align-items:center}
.camera-tile-head ha-icon{--mdc-icon-size:21px}
.camera-ok{color:#89eda9;font-size:12px}.camera-idle{color:#a9b9ca;font-size:12px}
.camera-preview{display:block;position:relative;width:100%;flex:1;min-height:160px;background:#0c192b;padding:0;border:1px solid #345c74;border-radius:12px;overflow:hidden}
.camera-preview:focus-visible{outline:3px solid #74d9ff;outline-offset:2px}
.camera-live-frame,.camera-live-frame hui-picture-entity-card,.camera-live-frame .camera-fallback{display:block;width:100%;height:100%;min-height:160px}
.camera-live-frame hui-picture-entity-card{pointer-events:none}
.camera-live-frame .camera-fallback,.cam-dialog-preview .camera-fallback{object-fit:cover}
.camera-feed-note{display:grid;place-items:center;height:100%;min-height:160px;color:#b9d1e6}
.camera-corner{position:absolute;top:6px;right:6px;display:grid;place-items:center;border-radius:7px;background:#06243ac9;padding:5px}
.camera-corner ha-icon{--mdc-icon-size:21px}
.camera-empty{display:flex;flex:1;min-height:160px;align-items:center;justify-content:center;flex-direction:column;gap:9px;border-radius:12px;background:#09192c;color:#9ab4cb;font-size:13px}
.camera-empty ha-icon{--mdc-icon-size:42px}
.cam-overlay{position:fixed;inset:0;z-index:100;display:grid;place-items:center;background:rgba(0,7,18,.78);padding:20px}
.cam-dialog{background:#0b2136;border:1px solid #59afe1;color:#edf7ff;border-radius:19px;padding:18px;width:min(930px,96vw);max-height:90vh;overflow:auto;box-shadow:0 20px 65px #0009}
.cam-dialog-head{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:20px;margin-bottom:12px}
.cam-dialog-head strong{display:flex;align-items:center;gap:9px}
.cam-close{background:#1c425c;border-radius:10px;padding:8px;border:1px solid #46708e}
.cam-dialog-grid{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(230px,1fr);gap:16px}
.cam-dialog-preview{display:flex;flex-direction:column;gap:10px;min-width:0}
.cam-dialog-preview [data-camera-dialog-live]{min-height:230px;background:#08192c;border-radius:12px;overflow:hidden}
.cam-dialog-preview hui-picture-entity-card{display:block;width:100%;min-height:230px}
.cam-ha-details{width:100%}
.cam-dialog-settings{background:#102d45;border:1px solid #295879;padding:12px;border-radius:12px;min-width:0}
.cam-dialog-settings h3{font-size:17px;margin:0 0 10px}
.cam-dialog-settings .muted{line-height:1.55}
.cam-setting{display:flex;align-items:center;justify-content:space-between;text-align:left;gap:12px;width:100%;background:#123850;border:1px solid #345971;border-radius:9px;margin:6px 0;padding:10px;font-size:12px;min-height:44px}
.cam-setting span:last-child{display:flex;align-items:center;white-space:nowrap;color:#c8e4f5}
@media(max-width:950px){.root.cameras-view header{position:static;margin-bottom:8px}.root.cameras-view nav{padding:4px}.root.cameras-view nav button{font-size:12px;padding:7px 6px}.camera-tile{min-height:180px}.camera-preview,.camera-empty,.camera-live-frame{min-height:130px}}
@media(max-width:760px){.root.cameras-view{padding:12px}.root.cameras-view nav{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));height:auto;gap:4px}.root.cameras-view nav button{min-height:55px;flex-direction:column;justify-content:center;padding:6px 2px}.camera-grid{gap:8px}.camera-tile{padding:8px;min-height:160px}.camera-tile-head{font-size:12px}.camera-tile-head ha-icon{--mdc-icon-size:17px}.camera-ok,.camera-idle{font-size:10px}.camera-preview,.camera-empty,.camera-live-frame{min-height:110px}.cam-dialog-grid{grid-template-columns:1fr}.cam-dialog{padding:12px}}
@media(max-width:470px){.camera-grid{grid-template-columns:1fr}.camera-preview,.camera-empty,.camera-live-frame{min-height:190px}}

/* Camera detail takes whole viewport; settings are overlaid only on gear click */
.cam-overlay{position:fixed;inset:0;z-index:9999;background:#020b15;padding:0;display:block}
.cam-dialog{position:absolute;inset:0;width:100%;height:100%;max-height:none;overflow:hidden;margin:0;padding:0;background:#030c17;border:0;border-radius:0;box-shadow:none}
.cam-full-viewport{position:relative;width:100%;height:100%;overflow:hidden;background:#020a13}
.cam-full-feed{position:absolute;inset:0;display:grid;place-items:center;background:#030a13}
.cam-full-feed>hui-picture-entity-card{display:block;width:100%;height:100%;min-height:0}
.cam-full-feed>hui-picture-entity-card ha-card{height:100%;background:transparent}
.cam-full-feed img.camera-fallback{display:block;width:100%;height:100%;object-fit:contain}
.cam-full-feed .camera-feed-note{display:grid;place-items:center;min-height:100%;color:#bfd6ec}
.cam-full-toolbar{position:absolute;left:0;right:0;top:0;z-index:2;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:max(14px,env(safe-area-inset-top,0px)) max(16px,env(safe-area-inset-right,0px));background:linear-gradient(180deg,rgba(2,11,24,.94),rgba(2,11,24,0));pointer-events:none}
.cam-full-toolbar>*{pointer-events:auto}
.cam-full-name{display:flex;align-items:center;gap:9px;font-size:19px;font-weight:650;text-shadow:0 1px 5px #000}
.cam-full-actions{display:flex;gap:10px}
.cam-full-tool,.cam-settings-heading button{width:48px;height:48px;border:1px solid #5ebaf1;border-radius:12px;background:rgba(9,39,64,.88);display:grid;place-items:center;box-shadow:0 0 10px #2086ba55}
.cam-full-tool ha-icon{--mdc-icon-size:28px}
.cam-settings-pop{position:absolute;right:max(16px,env(safe-area-inset-right,0px));top:78px;z-index:4;width:min(390px,calc(100vw - 30px));max-height:calc(100vh - 100px);overflow:auto;background:#0a2339f5;border:1px solid #53a9d8;border-radius:16px;box-shadow:0 15px 40px #000a;color:#edf8ff}
.cam-settings-pop[hidden]{display:none!important}
.cam-settings-heading{display:flex;justify-content:space-between;align-items:center;padding:12px 15px;border-bottom:1px solid #2e5a77;font-size:17px}
.cam-settings-heading button{width:35px;height:35px;border-color:#2a5979}
.cam-settings-body{padding:12px}
.cam-settings-body .muted{display:block;font-size:13px;line-height:1.5}
.cam-native{margin-top:15px}
@media(max-width:760px){.cam-full-name{font-size:15px}.cam-full-tool{width:42px;height:42px}.cam-full-tool ha-icon{--mdc-icon-size:24px}.cam-settings-pop{top:67px;max-height:calc(100dvh - 78px)}}
.root .alarm-disarm-buttons{grid-template-columns:1fr}.root .alarm-disarm-buttons button{min-height:160px;background:linear-gradient(160deg,#245a75,#103b55);border:2px solid #6acbf0;box-shadow:0 0 13px #32b0e44d}.root .alarm-disarm-buttons ha-icon{--mdc-icon-size:52px}.root .alarm-wait{padding:25px 4px;color:#b8cede}@media(max-width:760px){.root .alarm-disarm-buttons button{min-height:125px}}
/* Gate and preview are sibling cards, never overlay. Focused gate stays next to its camera. */
.root.gates-view .gate-focus-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;align-items:stretch;margin-bottom:14px}
.root.gates-view .gate-focus-grid>.gate-illustrated{height:clamp(245px,32vh,345px)}
.root.gates-view .gate-camera-panel{min-width:0;height:clamp(245px,32vh,345px);display:flex;flex-direction:column;overflow:hidden;padding:12px;background:linear-gradient(150deg,#122e49,#06182a);border:1px solid #4182b2;border-radius:21px;box-shadow:0 8px 20px #0004}
.root.gates-view .gate-camera-head{display:flex;justify-content:space-between;align-items:center;gap:8px;min-height:34px;margin-bottom:8px}
.root.gates-view .gate-camera-head strong{display:flex;align-items:center;gap:7px;font-size:16px;font-weight:650;min-width:0}
.root.gates-view .gate-camera-head strong ha-icon{--mdc-icon-size:20px}
.root.gates-view .gate-camera-head button{display:grid;place-items:center;width:36px;height:36px;flex:none;border-radius:10px;border:1px solid #4b8aaf;background:#143b56}
.root.gates-view .gate-camera-live{flex:1;min-height:0;display:grid;place-items:center;overflow:hidden;background:#06111e;border-radius:12px}
.root.gates-view .gate-camera-live hui-picture-entity-card{display:block;width:100%;height:100%;min-height:0;overflow:hidden}
.root.gates-view .gate-camera-live hui-picture-entity-card ha-card{height:100%}
.root.gates-view .gate-camera-live .camera-fallback{width:100%;height:100%;object-fit:contain}
.root.gates-view .gate-camera-empty{flex:1;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:8px;color:#a8bbca;background:#061725;border-radius:12px}
.root.gates-view .gate-camera-empty ha-icon{--mdc-icon-size:42px}
.root.gates-view .gate-rest{margin-top:0}
@media(max-width:950px){.root.gates-view .gate-focus-grid>.gate-illustrated,.root.gates-view .gate-camera-panel{height:clamp(205px,31vh,280px)}}
@media(max-width:760px){.root.gates-view .gate-focus-grid{gap:9px;margin-bottom:9px}.root.gates-view .gate-focus-grid>.gate-illustrated,.root.gates-view .gate-camera-panel{height:clamp(176px,29vh,240px)}.root.gates-view .gate-camera-panel{padding:7px}.root.gates-view .gate-camera-head strong{font-size:11px}.root.gates-view .gate-camera-head strong ha-icon{--mdc-icon-size:16px}.root.gates-view .gate-camera-head button{height:30px;width:30px}}
@media(max-width:470px){.root.gates-view .gate-focus-grid{grid-template-columns:1fr}.root.gates-view .gate-focus-grid>.gate-illustrated,.root.gates-view .gate-camera-panel{height:220px}}
`;
class OtthonCard extends HTMLElement{
 constructor(){super();this.attachShadow({mode:'open'});this.page='lights';this.zone='Áttekintés';this.pending=false;this.message='';this.nativeAlarm=null;this.alarmKey='';this.activeCamera=null;this.gatePreview=null;}
 setConfig(c){this.cfg={...c};this.lights=c.lights||DEFAULT_LIGHTS;this.gates=c.gates||DEFAULT_GATES;this.render();}
 set hass(h){this._hass=h;if(this.page==='cameras'&&this.shadowRoot.querySelector('.camera-grid')){this.shadowRoot.querySelectorAll('hui-picture-entity-card').forEach(card=>card.hass=h);return;}this.render();if(this.nativeAlarm)this.nativeAlarm.hass=h;}
 getCardSize(){return 8;}
 static getStubConfig(){return {type:'custom:otthon-card'};}
 entity(id){return this._hass?.states?.[id];}
 available(id){const s=this.entity(id);return !!s&&!['unknown','unavailable'].includes(s.state);}
 icon(n){return `<ha-icon icon="${esc(n)}"></ha-icon>`;}
 more(id){this.dispatchEvent(new CustomEvent('hass-more-info',{detail:{entityId:id},bubbles:true,composed:true}));}
 async service(domain,action,data){if(this.pending)return;this.pending=true;this.message='';this.render();try{await this._hass.callService(domain,action,data);}catch(e){this.message='A parancs nem sikerült: '+(e?.message||String(e));}finally{this.pending=false;this.render();}}
 toggleLight(i){const x=this.lights[i];if(!x||!this.available(x.entity))return;const domain=x.entity.split('.')[0];if(!['light','switch'].includes(domain))return;return this.service(domain,this.entity(x.entity).state==='on'?'turn_off':'turn_on',{entity_id:x.entity});}
 group(on){const ids=this.lights.filter(x=>x.area==='Nappali').map(x=>x.entity);if(!ids.length||ids.some(id=>!this.available(id)))return;return this.service('homeassistant',on?'turn_on':'turn_off',{entity_id:ids});}
 lightTile(x,i){const s=this.entity(x.entity),ok=this.available(x.entity),on=s?.state==='on';const dim=x.entity.startsWith('light.')&&ok&&(s.attributes?.supported_color_modes||[]).some(m=>!['onoff','unknown'].includes(m));return `<div class="tilewrap"><button class="tile ${ok?(on?'on':''):'unavailable'}" data-light="${i}" aria-pressed="${on}" ${!ok||this.pending?'disabled':''}><span class="symbol">${this.icon(x.icon||'mdi:lightbulb')}</span><span><span class="name">${esc(x.name)}</span><span class="state">${ok?(on?'Bekapcsolva':'Kikapcsolva'):'Nem elérhető'}</span></span></button>${dim?`<label class="brightness">Fényerő<input type="range" min="1" max="100" value="${Math.max(1,Math.round((s.attributes.brightness||1)/2.55))}" data-dim="${i}" ${this.pending?'disabled':''}></label>`:''}</div>`;}
 lightsPage(){const reserve=n=>`<div class="reserved">+ Szabad ${n}</div>`;let n=0;const living=this.lights.filter(x=>x.area==='Nappali');const livingOK=living.length&&living.every(x=>this.available(x.entity));const count=living.filter(x=>this.entity(x.entity)?.state==='on').length;const groupState=!livingOK?'Nem elérhető':count===0?'Kikapcsolva':count===living.length?'Bekapcsolva':'Részben bekapcsolva';return `<h2>Világítás</h2><div class="zone">${['Áttekintés','Földszint','Emelet','Kültér'].map(z=>`<button data-zone="${z}" aria-pressed="${z===this.zone}">${z}</button>`).join('')}</div>${[...new Set(this.lights.map(x=>x.area))].filter(a=>this.zone==='Áttekintés'||(this.zone==='Földszint'&&a!=='Kültér')||(this.zone==='Kültér'&&a==='Kültér')||(this.zone==='Emelet'&&a==='További helyiségek')).map(a=>{const items=this.lights.map((x,i)=>({x,i})).filter(({x})=>x.area===a);const reserveCount=0;return `<section><div class="sectionhead"><b>${a}</b>${a==='Nappali'?`<span class="muted" data-group-state>${groupState}</span><span class="groupactions"><button class="action" data-group="on" ${!livingOK||this.pending?'disabled':''}>Összes be</button><button class="action" data-group="off" ${!livingOK||this.pending?'disabled':''}>Összes ki</button></span>`:''}</div><div class="grid">${items.map(({x,i})=>this.lightTile(x,i)).join('')}${Array.from({length:reserveCount},()=>reserve(++n)).join('')}</div></section>`}).join('')}`;}
 cameraId(g){if(g.camera)return g.camera.startsWith('camera.')&&this.entity(g.camera)?g.camera:null;const matches=Object.entries(this._hass?.states||{}).filter(([id,s])=>id.startsWith('camera.')&&g.camera_name&&s.attributes?.friendly_name===g.camera_name);return matches.length===1?matches[0][0]:null;}

 gatesPage(){const order=[0,2,1,3,...this.gates.map((_,i)=>i).filter(i=>i>3)].filter(i=>!!this.gates[i]),active=order.includes(this.gatePreview)?this.gatePreview:null;const tile=i=>{const g=this.gates[i],cam=this.cameraId(g),camOK=!!cam&&this.available(cam),hasCam=!!g.camera||!!g.camera_name,ok=this.available(g.entity);return '<section class="gate gate-illustrated"><div class="gate-top"><span class="name">'+esc(g.name)+'</span>'+(hasCam?'<button class="camera-access" data-gate-preview="'+i+'" title="Kapukamera megjelenítése" aria-label="'+esc(g.name)+' kamerája">'+this.icon(camOK?'mdi:video-outline':'mdi:video-off-outline')+'</button>':'')+'</div><div class="gate-content"><div class="gate-visual">'+gateDrawing(i)+'</div><button class="gate-control" data-gate="'+i+'" aria-label="'+esc(g.name)+' működtetése" title="'+esc(g.name)+' vezérlése" '+(!ok||this.pending?'disabled':'')+'>'+this.icon('mdi:power')+'<span>Vezérlés</span></button></div></section>';};const preview=i=>{const g=this.gates[i],cam=this.cameraId(g),online=!!cam&&this.available(cam);return '<section class="gate-camera-panel" aria-label="'+esc(g.name)+' kamera-előnézete"><div class="gate-camera-head"><strong>'+this.icon('mdi:video-outline')+esc(g.name)+' – kamera</strong><button data-gate-preview-close aria-label="Kamera-előnézet bezárása">'+this.icon('mdi:close')+'</button></div>'+(online?'<div class="gate-camera-live" data-gate-camera-live="'+i+'"></div>':'<div class="gate-camera-empty">'+this.icon('mdi:video-off-outline')+'<span>'+(g.camera_name||g.camera?'A kamera még nem elérhető':'Ehhez a kapuhoz nincs kamera')+'</span></div>')+'</section>';};return '<h2>Kapuk</h2>'+(active===null?'<div class="gategrid">'+order.map(tile).join('')+'</div>':'<div class="gate-focus-grid">'+tile(active)+preview(active)+'</div><div class="gategrid gate-rest">'+order.filter(i=>i!==active).map(tile).join('')+'</div>');}
 cameraSlots(){const byIndex=this.gates;return [{name:byIndex[2]?.name||'Fenti garázsajtó',g:byIndex[2],gateIndex:2},{name:byIndex[1]?.name||'Lenti garázsajtó',g:byIndex[1],gateIndex:1},{name:byIndex[0]?.name||'Nagykapu',g:byIndex[0],gateIndex:0},{name:byIndex[3]?.name||'Fedett terasz',g:byIndex[3],gateIndex:3}];}
 camerasPage(){return '<h2>Kamerák</h2><div class="camera-grid">'+this.cameraSlots().map((x,i)=>{const camera=x.g?this.cameraId(x.g):null,online=!!camera&&this.available(camera);return '<section class="camera-tile"><div class="camera-tile-head"><span>'+this.icon('mdi:video-outline')+esc(x.name)+'</span>'+(online?'<span class="camera-ok">Elérhető</span>':'<span class="camera-idle">Nincs élőkép</span>')+'</div>'+(online?'<button class="camera-preview" data-camera-slot="'+i+'" aria-label="'+esc(x.name)+' kamera részletei"><span class="camera-live-frame" data-camera-live="'+i+'"></span><span class="camera-corner">'+this.icon('mdi:arrow-expand-all')+'</span></button>':'<div class="camera-empty">'+this.icon('mdi:video-off-outline')+'<span>'+ (x.g?.camera||x.g?.camera_name?'Kamera még nincs elérhetővé téve':'Kamerahely előkészítve')+'</span></div>')+'</section>';}).join('')+'</div>';}
 cameraControls(id){const registry=this._hass?.entities||{};const device=registry[id]?.device_id;if(!device)return [];const allowed=new Set(['switch','number','select','button','binary_sensor','sensor']);return Object.entries(registry).filter(([entityId,item])=>entityId!==id&&item.device_id===device&&allowed.has(entityId.split('.')[0])&&this.entity(entityId)).map(([entityId,item])=>({id:entityId,name:this.entity(entityId).attributes?.friendly_name||item.name||entityId,domain:entityId.split('.')[0],state:this.entity(entityId).state})).sort((a,b)=>a.name.localeCompare(b.name,'hu'));}
 cameraDialog(){if(this.activeCamera===null)return '';const slot=this.cameraSlots()[this.activeCamera],id=slot?.g&&this.cameraId(slot.g);if(!id||!this.available(id))return '';const controls=this.cameraControls(id);return '<div class="cam-overlay" data-camera-overlay><section class="cam-dialog" role="dialog" aria-modal="true" aria-label="'+esc(slot.name)+' kamera"><div class="cam-full-viewport"><div class="cam-full-feed" data-camera-dialog-live="'+this.activeCamera+'"></div><div class="cam-full-toolbar"><span class="cam-full-name">'+this.icon('mdi:video-outline')+esc(slot.name)+'</span><div class="cam-full-actions"><button class="cam-full-tool" data-camera-gear aria-label="Kamerabeállítások" aria-expanded="false" title="Beállítások">'+this.icon('mdi:cog-outline')+'</button><button class="cam-full-tool" data-camera-close aria-label="Kamerakép bezárása" title="Bezárás">'+this.icon('mdi:close')+'</button></div></div><section class="cam-settings-pop" data-camera-settings hidden aria-label="Kamerabeállítások"><div class="cam-settings-heading"><strong>Beállítások</strong><button data-camera-settings-close aria-label="Beállítások bezárása">'+this.icon('mdi:close')+'</button></div><div class="cam-settings-body">'+(controls.length?controls.map((c,i)=>'<button class="cam-setting" data-camera-setting="'+i+'"><span>'+esc(c.name)+'</span><span>'+esc(c.state)+' '+this.icon('mdi:chevron-right')+'</span></button>').join(''):'<p class="muted">Ehhez a kamerához jelenleg nincs külön vezérelhető beállítás a Home Assistantban. A mozgásérzékelés és rögzítés beállításait az eWeLinkben lehet kezelni, ha az eszköz támogatja.</p>')+'<button class="cam-setting cam-native" data-camera-native>Home Assistant kamerarészletek '+this.icon('mdi:open-in-new')+'</button></div></section></div></section></div>';}
 mountCameraCards(){this.shadowRoot.querySelectorAll('[data-camera-live],[data-camera-dialog-live],[data-gate-camera-live]').forEach(place=>{const gateIndex=place.dataset.gateCameraLive;const slotIndex=Number(place.dataset.cameraLive??place.dataset.cameraDialogLive);const slot=this.cameraSlots()[slotIndex];const id=gateIndex!==undefined?this.cameraId(this.gates[Number(gateIndex)]):slot?.g&&this.cameraId(slot.g);if(!id||!this.available(id))return;let card;if(customElements.get('hui-picture-entity-card')){try{card=document.createElement('hui-picture-entity-card');card.setConfig({type:'picture-entity',entity:id,camera_view:'live',show_name:false,show_state:false});card.hass=this._hass;place.replaceChildren(card);return;}catch(e){}}
 const pic=this.entity(id)?.attributes?.entity_picture;const label=gateIndex!==undefined?this.gates[Number(gateIndex)].name:slot.name;place.innerHTML=pic?'<img class="camera-fallback" src="'+esc(pic)+'" alt="'+esc(label)+' kamera állóképe">':'<span class="camera-feed-note">Kamera elérhető – megnyitásra élőkép</span>';});}

 alarmId(){return this.cfg?.alarm_entity||'alarm_control_panel.nspanelpronappali_sonoff_1002139b4c_alarm';}
 alarmPage(){const names=['Bejárat','Nappali','Konyha','Garázs','Hanna'];const ids=['bejarat','nappalli','konyha','garazs','hanna'].map(n=>`binary_sensor.${n}_mozgaserzekelo_occupancy`);const id=this.alarmId(),s=this.entity(id),ok=this.available(id),features=Number(s?.attributes?.supported_features)||0;const labels={disarmed:'Hatástalanítva',armed_home:'Otthon élesítve',armed_away:'Távollét élesítve',armed_night:'Éjszakai élesítés',arming:'Élesítés folyamatban',pending:'Belépési késleltetés',triggered:'RIASZTÁS',disarming:'Hatástalanítás folyamatban'};return `<h2>Riasztó</h2><div class="alarm-layout"><section class="alarm-box"><strong>${ok?esc(labels[s.state]||s.state):'Riasztó nem elérhető'}</strong>${ok&&s.state==='disarmed'? `<div class="arm-buttons"><button data-arm="home" ${!(features&1)||this.pending?'disabled':''}>${this.icon('mdi:home-lock')}Otthon élesítés</button><button data-arm="away" ${!(features&2)||this.pending?'disabled':''}>${this.icon('mdi:shield-lock')}Távozás élesítés</button></div>` : ok&&(s.state.startsWith('armed_')||s.state==='triggered'||s.state==='pending') ? `<div class="arm-buttons alarm-disarm-buttons"><button data-alarm-control ${this.pending?'disabled':''}>${this.icon('mdi:shield-off-outline')}Kiriasztás</button></div>` : `<p class="alarm-wait">${ok?'Állapotváltás folyamatban':'Riasztó nem elérhető'}</p>`}</section><section class="sensor-box"><h3>Mozgásérzékelők</h3>${(this.cfg?.sensors||names.map((name,i)=>({name,entity:ids[i]}))).map(x=>`<div class="sensor"><span>${esc(x.name)}</span><span class="muted">${!this.available(x.entity)?'Nem elérhető':this.entity(x.entity).state==='on'?'Mozgás':'Nincs mozgás'}</span></div>`).join('')}</section></div>`;}
 async arm(mode){const id=this.alarmId(),s=this.entity(id);const feature=mode==='home'?1:mode==='away'?2:0;if(!feature||!this.available(id)||!(Number(s.attributes?.supported_features)&feature))return;if(s.attributes?.code_arm_required===true||(s.attributes?.code_arm_required!==false&&s.attributes?.code_format)){this.more(id);return;}return this.service('alarm_control_panel',mode==='home'?'alarm_arm_home':'alarm_arm_away',{entity_id:id});}


 render(){if(!this.cfg)return;const pages=[['lights','Világítás','mdi:lightbulb-outline'],['alarm','Riasztó','mdi:shield-home-outline'],['gates','Kapuk','mdi:gate'],['cameras','Kamerák','mdi:video-outline']];this.shadowRoot.innerHTML=`<style>${css}</style><div class="root ${this.page==='gates'?'gates-view':this.page==='cameras'?'cameras-view':''}"><header><span class="brand">${this.icon('mdi:home-outline')}</span><div><h1>Otthon</h1><small>Világítás · Kapuk · Biztonság</small></div></header><nav aria-label="Otthon oldalak">${pages.map(([id,name,icon])=>`<button data-page="${id}" aria-selected="${this.page===id}">${this.icon(icon)}${name}</button>`).join('')}</nav><main>${this.page==='lights'?this.lightsPage():this.page==='gates'?this.gatesPage():this.page==='cameras'?this.camerasPage():this.alarmPage()}</main><p class="notice" role="status">${esc(this.message)}</p>${this.cameraDialog()}<footer>Otthon 1.0.11</footer></div>`;
 this.shadowRoot.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>{this.page=b.dataset.page;this.activeCamera=null;this.gatePreview=null;this.message='';this.render();});
 this.shadowRoot.querySelectorAll('[data-zone]').forEach(b=>b.onclick=()=>{this.zone=b.dataset.zone;this.render();});
 this.shadowRoot.querySelectorAll('[data-light]').forEach(b=>b.onclick=()=>this.toggleLight(+b.dataset.light));
 this.shadowRoot.querySelectorAll('[data-group]').forEach(b=>b.onclick=()=>this.group(b.dataset.group==='on'));
 this.shadowRoot.querySelectorAll('[data-dim]').forEach(b=>b.onchange=()=>{const x=this.lights[+b.dataset.dim];if(this.available(x.entity))this.service('light','turn_on',{entity_id:x.entity,brightness_pct:Number(b.value)});});
 this.shadowRoot.querySelectorAll('[data-gate-preview]').forEach(b=>b.onclick=()=>{this.gatePreview=+b.dataset.gatePreview;this.render();});
 this.shadowRoot.querySelectorAll('[data-gate-preview-close]').forEach(b=>b.onclick=()=>{this.gatePreview=null;this.render();});
 this.shadowRoot.querySelectorAll('[data-camera-slot]').forEach(b=>b.onclick=()=>{this.activeCamera=Number(b.dataset.cameraSlot);this.render();});
 this.shadowRoot.querySelectorAll('[data-camera-close]').forEach(b=>b.onclick=()=>{this.activeCamera=null;this.render();});
 this.shadowRoot.querySelectorAll('[data-camera-gear]').forEach(b=>b.onclick=()=>{const panel=this.shadowRoot.querySelector('[data-camera-settings]');if(panel){panel.hidden=!panel.hidden;b.setAttribute('aria-expanded',String(!panel.hidden));}});
 this.shadowRoot.querySelectorAll('[data-camera-settings-close]').forEach(b=>b.onclick=()=>{const panel=this.shadowRoot.querySelector('[data-camera-settings]');if(panel)panel.hidden=true;const gear=this.shadowRoot.querySelector('[data-camera-gear]');if(gear)gear.setAttribute('aria-expanded','false');});
 this.shadowRoot.querySelectorAll('[data-camera-overlay]').forEach(b=>b.onclick=e=>{if(e.target===b){this.activeCamera=null;this.render();}});
 this.shadowRoot.querySelectorAll('[data-camera-native]').forEach(b=>b.onclick=()=>{const sl=this.cameraSlots()[this.activeCamera],cam=sl?.g&&this.cameraId(sl.g);if(cam)this.more(cam);});
 this.shadowRoot.querySelectorAll('[data-camera-setting]').forEach(b=>b.onclick=()=>{const sl=this.cameraSlots()[this.activeCamera],cam=sl?.g&&this.cameraId(sl.g),controls=this.cameraControls(cam);if(controls[+b.dataset.cameraSetting])this.more(controls[+b.dataset.cameraSetting].id);});
 this.shadowRoot.querySelectorAll('[data-gate]').forEach(b=>b.onclick=()=>{const g=this.gates[+b.dataset.gate];if(!this.available(g.entity))return;this.gatePreview=+b.dataset.gate;this.render();if(!g.verified_action){this.more(g.entity);return;}if(window.confirm(g.name+' működtetése?'))this.service(g.verified_action.domain,g.verified_action.service,{entity_id:g.entity});});
 this.shadowRoot.querySelectorAll('[data-arm]').forEach(b=>b.onclick=()=>this.arm(b.dataset.arm));
 const alarmControl=this.shadowRoot.querySelector('[data-alarm-control]');if(alarmControl)alarmControl.onclick=()=>this.more(this.alarmId());
 this.mountCameraCards();
 }
}
if(!customElements.get('otthon-card'))customElements.define('otthon-card',OtthonCard);
window.customCards=window.customCards||[];
if(!window.customCards.some(x=>x.type==='otthon-card'))window.customCards.push({type:'otthon-card',name:'Otthon',description:'Világítás, kapuk és riasztó — iPad / iPhone',preview:false});
})();
