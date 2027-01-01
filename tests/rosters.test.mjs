import test from 'node:test';
import assert from 'node:assert/strict';
import {recentRosters} from '../dist/entry.js';
const members=Array.from({length:6},(_,i)=>({id:'p'+i,name:'人'+i}));
const row=(title,indices,props={})=>({title,mode:'equal',
  shares:Object.fromEntries(indices.map((j,i)=>['p'+j,i===0?1:0])),...props});
test('recent lists by stable membership, including zero-cent people, not display order or payer',()=>{
  const expenses=[row('dropped',[4,5]),row('first',[0,1]),row('second',[1,2]),row('newest A',[1,0]),row('newest B',[1,3])];
  const result=recentRosters({expenses,members});
  assert.deepEqual(result.map(c=>[c.title,[...c.ids].sort()]),[
    ['newest B',['p1','p3']],['newest A',['p0','p1']],['second',['p1','p2']]]);
});
test('skip whole group, refund, unequal, removed member and solo rows',()=>{
  const expenses=[row('everyone',[0,1,2,3,4,5]),row('return',[0,1],{kind:'refund'}),
    row('weighted',[1,2],{mode:'custom'}),row('gone',[0,6]),row('only',[1])];
  assert.deepEqual(recentRosters({expenses,members}),[]);
});
