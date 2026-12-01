import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const page=readFileSync(new URL('../index.html',import.meta.url),'utf8');
test('the conservatory links the Monsoon study to its accepted bed and labels the image as interpretation',()=>{
 assert.match(page,/<a[^>]*href="#g028"[^>]*>[^]*?Embers Above the Monsoon/);
 assert.match(page,/<details[^>]+id="monsoon-study"[^>]*hidden/);
 assert.match(page,/illustrated interpretation of the contributed branching rules/i);
});
