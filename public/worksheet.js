'use strict';
(()=>{
const cfg=JSON.parse(document.getElementById('config').textContent);
const usd=n=>n.toLocaleString('en-US',{style:'currency',currency:'USD'});
const fmt=n=>n.toLocaleString('en-US',{maximumFractionDigits:2});
const calculate= ([price])=>{
 const cents=Math.round(price*100),buyer=Math.round(cents*3/100),seller=Math.max(500,Math.round(cents*15/100));
 return [usd((cents+buyer)/100)+' buyer total','Buyer fee   '+usd(buyer/100),'Operator fee   '+usd(seller/100),'Operator receives   '+usd((cents-seller)/100)];
};
const form=document.querySelector('form'),inputs=Array.from(form.querySelectorAll('input,select')),box=document.querySelector('output'),copy=document.getElementById('copy');
function evaluate(values){
  for(const [i,[label,options,min,max,step]] of cfg.fields.entries()){
    const value=values[i];
    if(Array.isArray(options)?!options.includes(value):(!Number.isFinite(value)||value<min||value>max||Math.abs(Math.round(value/step)*step-value)>1e-7))
      return [Array.isArray(options)?'Choose a listed option for '+label+'.':label+' must be between '+min+' and '+max+' in steps of '+step+'.'];
  }
  return calculate(values);
}
let interval;
function render(){
  const values=inputs.map(x=>x.tagName==='INPUT'?x.valueAsNumber:x.value);
  const lines=evaluate(values);
  box.replaceChildren(...lines.map((text,i)=>{const el=document.createElement(i?'span':'strong');el.textContent=text;return el}));
  copy.textContent='Copy result';copy.disabled=lines.length===1;
  if(cfg.id==='doodle'){
    clearInterval(interval);
    document.getElementById('timer').textContent='Start timer';
  }
}
document.querySelector('.tool').hidden=false;
form.addEventListener('input',e=>{
 if(cfg.id==='bar-math'&&e.target===inputs[0]){const kg=inputs[0].value==='kg';inputs[1].value=kg?100:185;inputs[2].value=kg?20:45}
 if(cfg.id==='signalytix'&&e.target===inputs[0]){
  const sets=[[1.86,1.78],[2.55,2.52],[4.86,4.88],[80,84]];
  const pair=sets[inputs[0].selectedIndex];inputs[1].value=pair[0];inputs[2].value=pair[1];
 }
 render();
});
form.onsubmit=e=>{e.preventDefault();render()};
form.onreset=()=>setTimeout(render,0);
if(cfg.id==='doodle'){
 const timer=document.getElementById('timer');
 document.getElementById('shuffle').onclick=()=>{inputs[2].value=(Math.floor(Math.random()*35)+Number(inputs[2].value))%36+1;render()};
 timer.onclick=()=>{clearInterval(interval);const end=Date.now()+Number(inputs[1].value)*1000;const tick=()=>{const left=Math.max(0,Math.ceil((end-Date.now())/1000));timer.textContent=left?left+' s · Restart':'Time is up · Restart';if(!left)clearInterval(interval)};interval=setInterval(tick,200);tick()};
}
copy.onclick=async()=>{
 try{await navigator.clipboard.writeText(Array.from(box.children,n=>n.textContent).join('\n'));copy.textContent='Copied'}
 catch{const range=document.createRange();range.selectNodeContents(box);const sel=getSelection();sel.removeAllRanges();sel.addRange(range);copy.textContent='Selected · Copy manually'}
};
render();
if(typeof navigator.modelContext?.registerTool==='function'){
 const properties=Object.fromEntries(cfg.fields.map(([description,opt,minimum,maximum,multipleOf],i)=>['field'+(i+1),Array.isArray(opt)?{description,type:'string',enum:opt}:{description,type:'number',minimum,maximum,multipleOf}]));
 navigator.modelContext.registerTool({name:cfg.tool,description:cfg.title+'. '+cfg.lead+' Runs locally on supplied inputs only.',annotations:{readOnlyHint:true},
 inputSchema:{type:'object',properties,required:Object.keys(properties),additionalProperties:false},
 execute:async args=>({content:[{type:'text',text:evaluate(Object.keys(properties).map(k=>args[k])).join('\n')}]})});
}
})();
