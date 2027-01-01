// A fresh in-memory bucket per browser suite. No persistent or network storage.
export function memoryBucket() {
  const objects=new Map();
  return {
    objects, writes:0,
    async put(key,bytes){
      this.writes++;
      if (this.failPut) throw new Error('synthetic unavailable');
      const copy=new Uint8Array(bytes).slice();
      objects.set(key,copy);
      if (this.afterPut) await this.afterPut();
      return {size:copy.length};
    },
    async get(key){
      const data=objects.get(key);
      await this.beforeRead?.();
      return data?{size:data.length,arrayBuffer:async()=>data.slice().buffer}:null;
    },
    async delete(keys){
      for(const key of [keys].flat())objects.delete(key);
    }
  };
}
