// node tools/test-clips.mjs — synthetic notes and cached fixtures only.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepare, publicClips, editorMuxer } from './build-clips.mjs';

const root = mkdtempSync(join(tmpdir(), 'mentea-test-'));
const notes = join(root,'content/notes');
const cache = join(root,'.vercel/cache/clips/540-v1');
const player = join(root,'assets/video.js');
const hash = data => createHash('sha256').update(data).digest('hex').slice(0,24);
const clip = n => 'https://cloudflare-imgbed-bnw.pages.dev/file/179881452687' + n + '_clip-1798814519831.mp4';
const note = (n,header,body='') => writeFileSync(join(notes,n+'.md'),'---\r\n'+header+'\r\n---\r\n'+body);
try {
  for (const dir of [notes,cache,join(root,'assets')]) mkdirSync(dir,{recursive:true});
  note(0,'draft: false\r\nhidden: false\r\nvideo: "'+clip(0)+'"');
  note(1,'draft: true\nvideo: '+clip(1));
  note(2,"hidden: 'true' # private\nvideo: "+clip(2));
  note(3,'title: not a video','video: '+clip(3));
  note(4,'video: '+clip(4).replace('pages.dev','pages.dev.example'));
  note(5,'video: '+clip(5)+'?key=private');
  note(6,'video: '+clip(6)+'\nvideo: '+clip(7));
  note(8,'video: '+clip(8));
  note(9,'hidden: yes\nvideo: '+clip(9));
  assert.deepEqual(publicClips(root),[clip(8),clip(0)]);
  writeFileSync(player,readFileSync(new URL('../assets/video.js',import.meta.url)));
  for (let n=0;n<10;n++) {
    writeFileSync(join(cache,hash(clip(n))+'.mp4'),Buffer.alloc(1200,n));
    writeFileSync(join(cache,hash(clip(n))+'-360.mp4'),Buffer.alloc(1080,n));
  }
  const index = await prepare(root);
  assert.deepEqual(Object.keys(index),[clip(8),clip(0)]);
  assert.notEqual(index[clip(8)].saver,index[clip(8)].light);
  assert.ok(readFileSync(player,'utf8').includes(JSON.stringify(index)));
  assert.ok(!readFileSync(player,'utf8').includes(clip(2)));
  console.log('PASS public clip selection, cache reuse, deployment mapping and hidden/draft exclusion');

  const fetch = globalThis.fetch;
  const vendor = join(root,'admin/vendor');
  const editorCache = join(root,'.vercel/cache/editor');
  mkdirSync(vendor,{recursive:true});
  mkdirSync(editorCache,{recursive:true});
  writeFileSync(join(editorCache,'mediabunny-1.66.8.mjs'),'corrupt cache');
  try {
    globalThis.fetch = async () => new Response('corrupt package');
    await assert.rejects(editorMuxer(root,editorCache), /Unexpected muxer package/);
    assert.deepEqual(readdirSync(vendor),[]);
    console.log('PASS reject corrupt editor cache and package without publishing either');
  } finally {
    globalThis.fetch = fetch;
  }
} finally {
  rmSync(root,{recursive:true,force:true});
}
