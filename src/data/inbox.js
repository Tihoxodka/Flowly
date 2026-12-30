import {DESK} from '../ai/caps.js';
import {T} from '../core/i18n.js';
import {$} from '../core/util.js';
import {expenseLine,expenseTx,planForCompanion} from '../model/companion.js';
import {addTx,learn} from '../model/spending.js';
import {state} from '../state.js';
import {render} from '../ui/render.js';
import {toast} from '../ui/toast.js';
import {S,busy,ensureTx,lget,saveTx} from './storage.js';
/* Expenses logged through Ledgewick, the desktop companion on the same computer. It leaves a file for each one (main.js),
   also while Flowly is closed, and they are logged here. The file's name is the transaction's id, so an entry
   can't be logged twice, and the file goes only once the transaction is saved. */
const box=()=>DESK?.inbox;
let told='';
/** Tells the companion the currency, categories and accounts, when they have changed */
export function publishPlan(){
  if(!box()||S.locked||!state.plan)return;
  const s=JSON.stringify(planForCompanion());if(s===told)return;
  told=s;box().publish(s).catch(()=>{told=''});
}
/* a repaint would empty a half-filled quick log form */
const typing=()=>['#qa-amt','#qa-desc'].some(s=>$(s)?.value);
let repaint=null;
function show(){clearTimeout(repaint);if(busy()||typing())repaint=setTimeout(show,3000);else render()}
/** Takes logged expenses back @param {Tx[]} ts */
function undo(ts){
  for(const t of ts){
    const m=t.date.slice(0,7),items=state.tx[m].items,i=items.findIndex(x=>x.id===t.id);
    if(i>=0){items.splice(i,1);saveTx(m)}
  }
  render();
}
/* the transaction if it was logged now, else null */
async function take({id,text}){
  let o=null;try{o=JSON.parse(text)}catch(e){}
  const r=expenseTx(o,id);
  if(!r){await box().done(id,false);toast(T('An expense from Ledgewick was not logged: check the currency in both apps, then log it again'));return null}
  const {t}=r,m=t.date.slice(0,7),has=x=>!!x?.items?.some(y=>y.id===id);
  await ensureTx(m);if(S.locked)return null;
  const isNew=!has(state.tx[m]);
  if(isNew){await addTx(t);if(r.sure)learn(t)}else if(!has(lget('tx-'+m)))saveTx(m);
  if(has(lget('tx-'+m)))await box().done(id,true); // not saved (the device is full): the file stays for the next try
  return isNew?t:null;
}
let chain=Promise.resolve();
/** Logs every expense that is waiting, one after another */
export function takeInbox(){
  if(!box())return chain;
  return chain=chain.then(async()=>{
    if(S.locked||!state.plan)return;
    const got=[];
    for(const f of await box().list()){const t=await take(f).catch(()=>null);if(t)got.push(t)}
    if(!got.length)return;
    show();
    toast(got.length>1?T('Logged from Ledgewick: {n}',{n:got.length}):T('Logged from Ledgewick: {what}',{what:expenseLine(got[0])}),()=>undo(got));
  }).catch(()=>{});
}
/** Starts taking expenses from the companion, now and as they come */
export function wireInbox(){if(box()){box().onChange(takeInbox);takeInbox()}}
