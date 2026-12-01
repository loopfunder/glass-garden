// Detail belongs to the renderer. Leaf and blossom positions, orientation and colour belong to the entry.
import { UNIT } from './engine.js';
let plateNumber=0;

export function addBotanicalMarks(el,svg,frame,bedWidth,colours){
  if(!frame.leaves.length && !frame.blossoms.length)return;
  const prefix='specimen-ink-'+(++plateNumber)+'-';
  const defs=el('defs');
  const leaf=el('g',{id:prefix+'leaf'});
  leaf.append(
    el('path',{d:'M0 0 C-.27 -.12 -.43 -.54 -.16 -.82 Q-.02 -.94 .04 -1.02 C.13 -.82 .3 -.7 .31 -.49 Q.32 -.19 0 0Z',fill:colours.leaf}),
    el('path',{d:'M0 0 Q-.1 -.39 .04 -1.02 C.14 -.79 .31 -.66 .31 -.49 Q.32 -.19 0 0Z',fill:'#e7e5ac',opacity:'.30'}),
    el('path',{d:'M0 -.02 Q-.082 -.48 .037 -.97 M-.025 -.24 Q-.17 -.3 -.24 -.44 M-.02 -.38 Q.15 -.46 .24 -.63 M-.013 -.53 Q-.12 -.62 -.16 -.73 M.004 -.67 Q.1 -.72 .14 -.79',fill:'none',stroke:'#f2e6a3','stroke-width':'.018',opacity:'.83'})
  );
  const petal=el('g',{id:prefix+'petal'});
  petal.append(
    el('path',{d:'M-.1 .03 C-.30 -.13 -.62 -.46 -.48 -.72 C-.38 -.95 -.17 -.99 -.04 -.91 Q.05 -.84 .14 -.93 C.34 -1.09 .61 -.87 .52 -.57 Q.43 -.18 .07 .035Z',fill:colours.blossom}),
    el('path',{d:'M-.13 -.03 C-.48 -.32 -.52 -.56 -.42 -.73 Q-.28 -.94 -.09 -.85 Q.08 -.71 .15 -.84 Q.32 -.98 .45 -.79 Q.28 -.49 -.13 -.03Z',fill:'#fff5e0',opacity:'.31'}),
    el('path',{d:'M0 -.08 Q-.15 -.52 -.32 -.77 M.01 -.09 Q.05 -.54 -.03 -.78 M.09 -.14 Q.23 -.59 .36 -.75',fill:'none',stroke:'#704248','stroke-width':'.019',opacity:'.57'})
  );
  const flower=el('g',{id:prefix+'bloom'});
  for(const angle of [0,74,145,218,289]){
    flower.append(el('use',{href:'#'+prefix+'petal',transform:'rotate('+angle+')'}));
  }
  flower.append(el('circle',{r:'.24',fill:'#82613b'}));
  for(const [cx,cy] of [[-.13,-.09],[.02,-.16],[.14,-.04],[.11,.1],[-.04,.15],[-.15,.055],[0,0]]){
    flower.append(el('circle',{cx,cy,r:'.059',fill:'#efd17c'}));
  }
  defs.append(leaf,petal,flower);
  const leaves=el('g'), flowers=el('g');
  const add=(group,marks,symbol,size)=>{
    marks.forEach((mark,i)=>{
      const x=mark.x/UNIT, y=-mark.y/UNIT;
      const turn=symbol==='leaf'?mark.h:((mark.h??0)+i*37)%360;
      const scale=size*(.91+.045*(i%5));
      group.append(el('use',{href:'#'+prefix+symbol,transform:'translate('+x+' '+y+') rotate('+turn+') scale('+scale.toFixed(4)+')'}));
    });
  };
  add(leaves,frame.leaves,'leaf',Math.max(.65,bedWidth*.043));
  add(flowers,frame.blossoms,'bloom',Math.max(.45,bedWidth*.022));
  svg.append(defs,leaves,flowers);
}
