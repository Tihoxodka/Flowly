import {f2,r2} from '../core/format.js';
import {cn} from '../core/i18n.js';
import {ISO_D} from '../data/clean.js';
import {acct} from './accounts.js';
import {catFor} from './spending.js';
import {state} from '../state.js';
/* Expenses that the companion Ledgewick logs for the person (data/inbox.js brings them). An entry is checked like any other
   file: it can only become a purchase in a category and from an account that the plan already has. */
const PAY=['checking','savings','cash','credit','hsa'];
const text=(v,max)=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g,' ').trim().slice(0,max):'';
const realDate=v=>{
  if(typeof v!=='string'||!ISO_D.test(v))return false;
  const d=new Date(v+'T00:00:00Z');return!isNaN(+d)&&d.toISOString().slice(0,10)===v;
};
/** What the companion needs to know to log an expense: names only, no amounts or balances */
export const planForCompanion=()=>({version:1,currency:state.plan.currency,categories:state.plan.cats.map(c=>({name:c.name,label:cn(c.name)})),
  accounts:state.plan.accounts.filter(a=>PAY.includes(a.type)).map(a=>({id:a.id,name:a.name}))});
/**
 * The transaction an entry becomes, or null if it isn't a valid expense. The category is the one the person named; else what
 * the merchant had last time; else the first matching rule; else the companion's guess.
 * @param {any} o {version,date,amount,currency,merchant,category?,likelyCategory?,account?} @param {string} id
 * @returns {{t:Tx,sure:boolean}|null} sure: the category isn't a guess, so it may be remembered for the merchant
 */
export function expenseTx(o,id){
  if(!o||typeof o!=='object'||o.version!==1||o.currency!==state.plan.currency)return null;
  const amt=typeof o.amount==='number'&&Number.isFinite(o.amount)?r2(o.amount):0,desc=text(o.merchant,120);
  if(!(amt>0&&amt<1e9)||!desc||!realDate(o.date))return null;
  const known=c=>state.plan.cats.find(x=>x.name===c)?.name,mm=state.plan.merch?.[desc.toLowerCase()];
  const usual=catFor(desc,-1),sure=known(o.category)||(usual!=='Uncategorized'?usual:''),pay=acct(o.account);
  return{sure:!!sure,t:{id,date:o.date,desc:mm?.desc||desc,amt:-amt,cat:sure||known(o.likelyCategory)||'Uncategorized',
    acct:pay&&PAY.includes(pay.type)?pay.id:mm?.acct||'',tag:mm?.tag||''}};
}
/** An expense in one line: Coffee −$4.50 @param {Tx} t */
export const expenseLine=t=>`${t.desc} ${f2(t.amt)}`;
