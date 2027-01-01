// node tools/test-video.cjs — no credentials or live uploads.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const calls = [];
let rejectOnce = true;
let denied = false;
let expire = false;
let channel = 'cfr2';
class MockRequest {
  upload = {};
  open(method, url) {
    this.url = new URL(url);
    assert.equal(method,'POST');
    assert.equal(this.url.origin,'https://cloudflare-imgbed-bnw.pages.dev');
    assert.equal(this.url.searchParams.get('uploadChannel'),channel);
    assert.equal(this.url.searchParams.get('authCode'),'fake');
  }
  send(body) {
    const query = this.url.searchParams;
    this.status = 200;
    let data = [{src:'/file/sample.mp4'}];
    if (denied) {
      this.status = 400;
      data = {code:'UPLOAD_FORMAT_NOT_ALLOWED'};
    } else if (query.has('initChunked')) {
      calls.push('init');
      assert.equal(body.get('totalChunks'),'3');
      data = {uploadId:'active'};
    } else if (query.has('cleanup')) {
      calls.push('cleanup');
      assert.equal(query.get('uploadId'),'active');
    } else if (query.has('chunked')) {
      assert.equal(body.get('uploadId'),'active');
      if (query.has('merge')) {
        calls.push('merge');
        if (expire === 'merge') {
          this.status = 400;
          data = {error:'Invalid or expired upload session'};
        }
      }
      else {
        const index = Number(body.get('chunkIndex'));
        calls.push(index);
        assert.equal(body.get('file').size,index===2 ? 777 : 8*1024**2);
        if (index===1 && expire==='part') this.status = 410;
        else if (index===1 && rejectOnce) {
          rejectOnce = false;
          this.status = 502;
        }
        data = {success:this.status===200};
      }
    } else {
      calls.push('direct');
      assert.equal(body.get('file').type,'video/mp4');
    }
    this.responseText = JSON.stringify(data);
    this.onload();
    this.onloadend();
  }
}
const env = {
  URL,URLSearchParams, FormData, File, DOMException, XMLHttpRequest:MockRequest,
  window:{addEventListener(){}}, localStorage:{getItem:()=>'fake'},
  location:{href:'https://www.menteaweb.com/',origin:'https://www.menteaweb.com'}
};
for(const file of ['admin/video-upload.js','assets/video.js']) {
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),env);
}

(async()=>{
  const {parse} = env.window.MenteaVideo;
  for (const invalid of ['javascript:alert(1)','//example.com/clip.mp4','https://abc.test/iframe',
    'https://bilibili.com.fake.test/video/BV1AB411c7mD','https://user:password@abc.test/clip.webm']) {
    assert.equal(parse(invalid),null);
  }
  assert.equal(parse('https://www.bilibili.com/video/BV1AB411c7mD/?p=2&extra=1').page,2);
  assert.equal(parse('https://cdn.example.org/clip.webm').kind,'file');
  const shared = 'https://media.example.org/api/stream/s/' + 'ac'.repeat(16);
  assert.equal(parse(shared).teleplay,true);
  assert.equal(parse(shared + '?download=1'),null);
  assert.equal(parse('https://media.example.org/api/stream/125'),null);
  assert.equal(parse('https://api.telegram.org/file/botexample/video.mp4'),null);
  const {task} = env.window.MenteaUpload;
  const ctl = new AbortController();
  const send = job => job.send(ctl.signal,()=>{});
  const small = new File(['test'],'clip.mp4',{type:'video/mp4'});
  const large = new File([new Uint8Array(16*1024**2+777)],'clip.mp4',{type:'video/mp4'});
  const direct = await send(task(small));
  assert.equal(direct,'https://cloudflare-imgbed-bnw.pages.dev/file/sample.mp4');
  const job = task(large);
  await assert.rejects(send(job),/502/);
  assert.equal(await send(job),direct);
  job.discard();
  assert.deepEqual(calls,['direct','init',0,1,1,2,'merge']);
  const cancelled = task(large);
  rejectOnce = true;
  await assert.rejects(send(cancelled),/502/);
  cancelled.discard();
  assert.equal(calls.at(-1),'cleanup');
  for (const stage of ['part','merge']) {
    const stale = task(large);
    calls.length = 0;
    expire = stage;
    await assert.rejects(send(stale),/会话/);
    assert.deepEqual(calls,stage==='part'?['init',0,1]:['init',0,1,2,'merge']);
    expire = false;
    calls.length = 0;
    assert.equal(await send(stale),direct);
    assert.deepEqual(calls,['init',0,1,2,'merge']);
  }
  channel = 'telegram';
  calls.length = 0;
  await send(task(large,'telegram'));
  assert.deepEqual(calls,['direct']);
  assert.throws(()=>task({size:20000001},'telegram'),/20 MB/);
  assert.throws(()=>task(small,'unknown'),/未知/);
  channel = 'cfr2';
  denied = true;
  await assert.rejects(send(task(small)),/格式/);
  console.log('PASS URL validation, direct upload, per-part retry, session expiry, cleanup and format denial');
})().catch(e=>{console.error(e);process.exitCode=1});
