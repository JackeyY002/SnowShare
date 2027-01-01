import { MAX_PHOTO_BYTES } from '../../dist/ledger.js';

// Only the canvas-generated JPEG is stored. Check markers, frame dimensions,
// scan payload and end-of-image. Never trust a filename or an upload MIME.
export function receiptJPEG(bytes) {
  const end=bytes.length-2;
  if (bytes.length>MAX_PHOTO_BYTES || end<64 || bytes[0]!==255 || bytes[1]!==216 ||
      bytes[end]!==255 || bytes[end+1]!==217) return false;
  const word=i=>bytes[i]*256+bytes[i+1];
  // WebKit writes additional EXIF/IPTC segments even for a blank canvas.
  // Drop ancillary metadata before storing the photo.
  let frame=false, tables=false, scan=false, from=0, length=bytes.length;
  const parts=[];
  for (let i=2;i<end;) {
    const startMarker=i;
    if (bytes[i++]!==255) return false;
    while (bytes[i]===255) i++;
    const tag=bytes[i++], size=word(i);
    if (!Number.isInteger(size) || size<2 || i+size>end) return false;
    if (tag===192 || tag===194) {
      const height=word(i+3),width=word(i+5);
      if (size<11 || !height || !width || height>2048 || width>2048 || frame) return false;
      frame=true;
    } else if (tag===219) tables=true;
    else if (tag===218) {
      if (!frame || !tables || size<8) return false;
      i+=size;
      const start=i;
      while (i<end) {
        if (bytes[i]!==255) { i++; continue; }
        const code=bytes[i+1];
        if (code!==0 && (code<208 || code>215)) break;
        i+=2;
      }
      if (i===start || i>end) return false;
      scan=true;
      continue;
    } else if ([225,226,237].includes(tag)) {
      parts.push(bytes.subarray(from,startMarker));
      from=i+size;
      length-=from-startMarker;
    } else if (![196,221,224,238].includes(tag)) return false;
    i+=size;
  }
  if (!scan) return false;
  if (!parts.length) return bytes;
  parts.push(bytes.subarray(from));
  const jpeg=new Uint8Array(length);
  let offset=0;
  for (const part of parts) { jpeg.set(part,offset); offset+=part.length; }
  return jpeg;
}

export async function discardPhotos(bucket,keys) {
  // These private objects have already lost their only live reference.
  // A storage outage must not turn a committed ledger operation into a retry.
  if (!bucket || !keys.length) return;
  for (let i=0;i<keys.length;i+=500) {
    const batch=keys.slice(i,i+500);
    try { await bucket.delete(batch); }
    catch {
      try { await bucket.delete(batch); }
      catch { console.warn('Unreferenced receipt objects require reconciliation'); }
    }
  }
}

// A public row has a change token, never a bucket key. Each attempted PUT
// gets a fresh, private key, even for simultaneous retries of the same write.
// A losing revision can therefore discard its own upload without touching
// the winning copy. One request can attach, replace or remove a single photo.
export async function stagePhoto(bucket,book,prior,trip,bytes,remove) {
  const before=new Map(prior.expenses.filter(e=>e.photo).map(e=>[e.id,e.photo]));
  const keys=prior.photoKeys || {}, current={}, added=[], removed=[];
  for (const e of trip.expenses) {
    if (!e.photo) continue;
    if (before.get(e.id)===e.photo) {
      if (!keys[e.photo]) return {error:'这张小票需要重新核对。'};
      current[e.photo]=keys[e.photo];
      before.delete(e.id);
    } else added.push(e);
  }
  for (const [id,token] of before) removed.push({id,token});
  const previous=removed[0],next=added[0];
  if (removed.length>1 || added.length>1 || !!next!==!!bytes ||
      (next && keys[next.photo]) || (next && previous && next.id!==previous.id) ||
      (previous?.token || null)!==remove) {
    return {error:'小票关联已变化，请刷新后核对原单。'};
  }
  if ((next || previous) && !bucket) return {error:'小票存储暂不可用，本次未保存。'};
  const cleanup=previous && keys[previous.token]?[keys[previous.token]]:[];
  const staged=[];
  if (next) {
    const jpeg=receiptJPEG(bytes);
    if (!jpeg) return {error:'请重新选择清晰的小票照片。'};
    const key='receipts/'+book+'/'+crypto.randomUUID();
    staged.push(key);
    try {
      const stored=await bucket.put(key,jpeg,{httpMetadata:{contentType:'image/jpeg'}});
      if (!stored || stored.size!==jpeg.byteLength) throw new Error();
    } catch {
      await discardPhotos(bucket,staged);
      return {error:'小票上传失败，这次更改未保存。请保留本页重试。',photoRetry:true};
    }
    current[next.photo]=key;
  }
  return {current,staged,cleanup};
}
