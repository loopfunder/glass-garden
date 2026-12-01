import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlant, loadExistingKeys, loadSpec } from '../tools/desk-check/plant.mjs';
import { runTemplateCheck } from '../tools/desk-check/template-check.mjs';
import { makeThumbs, plantPlate, slotPlate } from '../tools/make-thumbs.mjs';
import { withBeds } from '../tools/registry/registry-format.mjs';
import { canopyDistance } from '../tools/desk-check/lib/canopy.mjs';
import { buildAllItems } from '../tools/desk-check/make-items.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = path => JSON.parse(readFileSync(join(root, path), 'utf8'));
const fixture = name => read(`test/fixtures/canopies/${name}.json`);
const seeds = read('desk/kit.json').seedIds;
const spec = id => loadSpec(join(root, 'desk/items'), id);

function garden(t) {
  const dir = mkdtempSync(join(tmpdir(), 'glass-canopy-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  mkdirSync(join(dir, 'desk/items'), {recursive: true});
  mkdirSync(join(dir, 'plants'));
  return dir;
}
function put(dir, path, data) {
  writeFileSync(join(dir, path), JSON.stringify(data));
}
for (const [tier,id,shortfall] of [
  ['starter','g007',/48 unique stem segments.*60/],
  ['standard','g014',/5 distinct leaf\/blossom positions.*36/],
  ['showcase','g024',/276 unique stem segments.*420/],
]) {
  test(`${tier} witness clears the floor beside the seeds`, t => {
    const dir = garden(t);
    for (const seed of seeds) put(dir, `plants/${seed}.json`, read(`plants/${seed}.json`));
    const result = checkPlant(JSON.stringify(fixture(id)), {spec: spec(id), existing: loadExistingKeys(join(dir, 'plants'))});
    assert.equal(result.ok, true, result.errors.join('\n'));
  });
  test(`${tier} rejects its underdeveloped witness with the measured deficit`, () => {
    const result = checkPlant(JSON.stringify(fixture('lazy-'+id)), {spec: spec(id), existing: []});
    assert.match(result.errors.join('\n'), shortfall);
  });
}

test('a one-degree retune and its reflection fail the distance floor despite different exact keys', t => {
  const dir = garden(t), original = fixture('g014');
  put(dir,'plants/g014.json',original);
  const existing = loadExistingKeys(join(dir,'plants'));
  for (const mirror of [false,true]) {
    const rules = Object.fromEntries(Object.entries(original.rules).map(([k,v]) =>
      [k, mirror ? v.replace(/[+-]/g, ch => ch === '+' ? '-' : '+') : v]));
    const result = checkPlant(JSON.stringify({...original, id:'g015', angle:29, rules}), {spec:spec('g015'), existing});
    assert.match(result.errors.join('\n'), /canopy distance from g014.json is [\d.]+%, this bed needs at least 14%/);
  }
});

test('mass distance is symmetric, zero under reflection, and 100 for disjoint support', () => {
  const a = new Float64Array(64), b = a.slice(), c = a.slice();
  a[0]=1; b[7]=1; c[63]=1;
  assert.equal(canopyDistance(a,b),0);
  assert.equal(canopyDistance(a,c),100);
  b[7]=.75; b[63]=.25;
  assert.equal(canopyDistance(a,b),25);
  assert.equal(canopyDistance(b,a),25);
});

test('craft thresholds count significant axes and occupied foliage bands, including equality', () => {
  const p = fixture('g007'), text = JSON.stringify(p);
  const exact = {...spec(p.id), min_axes:4, min_foliage_bands:6};
  assert.equal(checkPlant(text,{spec:exact}).ok,true);
  const fail = checkPlant(text,{spec:{...exact,min_axes:5,min_foliage_bands:7}});
  assert.match(fail.errors.join(' '),/4 stem directions.*at least 5/);
  assert.match(fail.errors.join(' '),/6 of eight height bands.*at least 7/);
});

test('only a byte-identical published record can use the original floor', async t => {
  const dir=garden(t), p=fixture('lazy-g007'), text=JSON.stringify(p);
  put(dir,'desk/items/g007.json',read('desk/items/g007.json'));
  put(dir,'plants/g007.json',p);
  put(dir,'desk/legacy.json',{g007:{sha256:createHash('sha256').update(text).digest('hex'),spec:read('desk/legacy.json').g004.spec}});
  const submission={root:dir,itemId:'g007',text,path:'plants/g007.json'};
  assert.equal((await runTemplateCheck({...submission,published:true})).accepted,true);
  assert.equal((await runTemplateCheck(submission)).accepted,false);
  assert.equal((await runTemplateCheck({...submission,published:true,text:text+' '})).accepted,false);
});

test('production item specs fail closed when a floor limit is absent', t => {
  const dir=garden(t), item=read('desk/items/g007.json');
  delete item.spec.min_distance;
  put(dir,'desk/items/g007.json',item);
  assert.throws(()=>loadSpec(join(dir,'desk/items'),'g007'),/exact keys/);
});

test('plate generation and index follow a bed from open to planted and back', t => {
  const dir=garden(t), item=read('desk/items/g007.json'), p=fixture('g007');
  put(dir,'desk/items/g007.json',item);
  const plates=join(dir,'thumbs');
  makeThumbs(dir);
  const ghost=readFileSync(join(plates,'slot-g007.svg'),'utf8');
  assert.match(ghost,/G007 · STARTER/);
  assert.equal(withBeds({plants:[]},[item]).open[0].preview,item.detail.preview);
  put(dir,'plants/g007.json',p);
  makeThumbs(dir);
  const mature = readFileSync(join(plates,'g007.svg'),'utf8');
  assert.equal(readFileSync(join(plates,'slot-g007.svg'),'utf8'),mature);
  assert.equal(mature,plantPlate(p));
  assert.notEqual(mature,plantPlate({...p,angle:p.angle+5}));
  assert.ok(Buffer.byteLength(mature)<20000);
  assert.deepEqual(withBeds({plants:[p]},[item]).open,[]);
  rmSync(join(dir,'plants/g007.json'));
  makeThumbs(dir);
  assert.deepEqual(readdirSync(plates),['slot-g007.svg']);
  assert.equal(readFileSync(join(plates,'slot-g007.svg'),'utf8'),ghost);
});

test('every brief has a distinct compact sketch showing its bed and tier', () => {
  const items=buildAllItems(), sketches=items.map(slotPlate);
  assert.equal(new Set(items.map(i=>i.detail.summary)).size,items.length);
  const silhouettes=new Set();
  for (const [i,image] of sketches.entries()) {
    assert.ok(Buffer.byteLength(image)<20000);
    assert.ok(image.includes(items[i].detail.tier.toUpperCase()));
    silhouettes.add(image.split('<text')[0]);
  }
  assert.equal(silhouettes.size,items.length);
});

test('the worked example remains reserved after a new angle, palette and generation count', () => {
  const example = {...fixture('g007'), axiom:'X', rules:{X:'F[-FXL][+FXP]FX', F:'FF'},
    angle:34, generations:4};
  const result = checkPlant(JSON.stringify(example), {spec:{...spec('g007'),bed_width:64,bed_height:64}});
  assert.match(result.errors.join(' '),/0 branching-pattern changes from the format example/);
});

test('a dense canopy embeds a deterministic bounded four-colour plate', () => {
  const plant=read('plants/g003.json');
  const image=plantPlate(plant);
  const match=image.match(/href="data:image\/png;base64,([^"]+)"/);
  assert.ok(match,'dense seed should use the bounded representation');
  const bytes=Buffer.from(match[1],'base64');
  assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  assert.equal(bytes.readUInt32BE(16),160);
  assert.equal(bytes.readUInt32BE(20),144);
  assert.equal(bytes[24],2);
  assert.ok(Buffer.byteLength(image)<20000);
  assert.equal(image,plantPlate(plant));
});

test('the main Pages artifact carries all configured asset paths including the plates', () => {
  const paths = read('desk/kit.json').pages;
  assert.ok(paths.includes('thumbs'));
  const workflow = readFileSync(join(root,'.github/workflows/main.yml'),'utf8');
  assert.ok(workflow.includes(`cp -R ${paths.join(' ')} _site/`));
});
