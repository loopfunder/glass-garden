import test from 'node:test';
import assert from 'node:assert/strict';
import {addBotanicalMarks} from '../src/botanical-marks.js';
function node(tag,attrs={}){
  return {tag,attrs,children:[],append(...items){this.children.push(...items)}};
}
const colours={leaf:'#47764e',blossom:'#bb4862'};
test('one reusable mark per authored leaf and blossom, aligned with its turtle coordinates',()=>{
  const svg=node('svg');
  const frame={leaves:[{x:10000,y:25000,h:13,depth:1}],blossoms:[{x:0,y:45000,h:80,depth:2}]};
  addBotanicalMarks(node,svg,frame,30,colours);
  const [defs,foliage,flowers]=svg.children;
  assert.equal(defs.tag,'defs');
  assert.equal(foliage.children.length,1);
  assert.equal(flowers.children.length,1);
  assert.match(foliage.children[0].attrs.transform,/^translate\(1 -2.5\) rotate\(13\)/);
  assert.match(flowers.children[0].attrs.transform,/^translate\(0 -4.5\)/);
  assert.equal(flowers.children[0].tag,'use');
  const ids=defs.children.map(n=>n.attrs.id);
  assert.ok(ids.includes(flowers.children[0].attrs.href.slice(1)));
  const second=node('svg');addBotanicalMarks(node,second,frame,30,colours);
  assert.notEqual(second.children[0].children[0].attrs.id,ids[0]);
});
test('bare winter branches have no illustrated foliage or invented flowers',()=>{
  const svg=node('svg');addBotanicalMarks(node,svg,{leaves:[],blossoms:[]},30,colours);
  assert.equal(svg.children.length,0);
});
