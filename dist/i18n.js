import { en } from './en.js';

// Language is the only preference stored here. The account, trip and
// invitation remain in their original lifetimes, including during sign-in.
const preference = 'snowshare-language';
function initialLanguage() {
  if (typeof document==='undefined') return false;
  try {
    const value=localStorage.getItem(preference);
    if (value==='en' || value==='zh') return value==='en';
  } catch { /* Restricted storage: use the browser language. */ }
  return /^en(?:-|$)/i.test(navigator.language);
}
export let english=initialLanguage();
export function chooseLanguage() {
  english=!english;
  try { localStorage.setItem(preference,english?'en':'zh'); }
  catch { /* This page can still change language without storage. */ }
}

// Only source-authored messages are looked up. Never translate rendered HTML,
// usernames, descriptions, or values inside the arguments. A single callback
// substitution preserves literal braces and replacement markers in user input.
export function tr(key,...values) {
  return messageIn(english,key,...values);
}
export function messageIn(useEnglish,key,...values) {
  const text=useEnglish && Object.hasOwn(en,key)?en[key]:key;
  if (!values.length) return text;
  return text.replace(/\{(\d+)(?::([^|{}]+)\|([^{}]+))?\}/g,(_,index,one,many)=>
    one ? Number(values[index])===1 ? one : many : values[index]);
}

// An existing account/join alert can outlive a manual language change.
// Reverse lookup is limited to exact static errors, never user data.
export function translatedError(message) {
  if (english) return tr(message);
  if (!message || /[\u3400-\u9fff]/.test(message)) return message;
  return Object.keys(en).find(key=>en[key]===message && !key.includes('{')) || message;
}

export const listSeparator=()=>english?', ':'、';
export const personCount=n=>english?n+(Number(n)===1?' person':' people'):n+' 人';

const dateFormats=[false,true].map(short=>new Intl.DateTimeFormat('en-US',{
  year:short?undefined:'numeric',month:'short',day:'numeric',timeZone:'UTC'
}));
// A ledger day is a calendar date, not an instant in the reader's time zone.
export function day(value,short=false) {
  if (!value) return '';
  if (!/^\d{4}-\d\d-\d\d$/.test(value)) return value;
  if (!english) return short?Number(value.slice(5,7))+'月'+Number(value.slice(8))+'日':value;
  return dateFormats[Number(short)].format(new Date(value+'T00:00:00Z'));
}

export function displayTitle(row,t) {
  if (!english) return row.title;
  if (row.title==='支出') return 'Expense';
  // A refund may inherit a real title like “原单退款”. Resolve only a
  // confirmed placeholder from an original expense without a description.
  if (row.kind==='refund' && row.title==='原单退款' && row.refundOf &&
      t?.expenses.some(e=>e.id===row.refundOf && e.title==='支出')) return 'Refund';
  return row.title;
}
