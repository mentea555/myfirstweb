// Run with node tools/test-visibility.mjs. All upstream requests use fixtures.
import assert from 'node:assert/strict';
import {isSuppressed} from '../lib/public-notes.js';
process.env.GH_PROXY_TOKEN='local-mock-not-a-token';
const folder='content/notes/';
const fixture={
 'show.md':'---\nhidden: false\ndraft: false\ntitle: hello\n---\nhidden: true\n',
 '隐藏.md':'\uFEFF---\r\ndraft: false\r\nhidden: true\r\n---\r\nsecret 要隐藏',
 'draft.mdx':'---\ndraft: "true" # hidden in staging\n---\nsecret',
 'visible.md':'---\ntitle: hello\nvalues:\n  hidden: true\n---\ndraft: true\n',
};
assert(!isSuppressed(folder+'post.md','---\n---\nhidden: true\n---\n'));
assert(!isSuppressed(folder+'post.md','Some\n---\nhidden: true\n---\n'));
assert(!isSuppressed('content/page.md','---\nhidden: true\n---\n'));
let count=0;
globalThis.fetch=async(url,opt)=>{
 count++;
 if(url==='https://api.github.com/graphql'){
   const q=JSON.parse(opt.body);
   assert(!q.query.includes('undefined'));
   const list=Object.entries(fixture).map(([name,text])=>({name,type:'blob',object:{text}}));
   const entries=q.variables.expr==='main:content'?[{name:'settings.json',type:'blob',object:{text:'{"hidden":true}'}},{name:'notes',type:'tree',object:{entries:list}}]:list;
   return Response.json({data:{repository:{object:{entries}}}});
 }
 const path=decodeURIComponent(new URL(url).pathname.split('/contents/')[1]);
 const data=path.startsWith(folder)?fixture[path.slice(folder.length)]:'{}';
 return Response.json({content:Buffer.from(data,'utf8').toString('base64').replace(/.{9}/g,'$&\n'),encoding:'base64'});
};
for(const dir of ['api','functions/api']){
 for(const name of ['bundle','contents','file']){
   const endpoint=await import('../'+dir+'/'+name+'.js');
   async function invoke(path){
     count=0;
     let res;
     if(endpoint.default){
       res={setHeader(){return this},status(n){this.code=n;return this},json(obj){this.body=JSON.stringify(obj);return this},send(s){this.body=s;return this}};
       await endpoint.default({query:{path}},res);
     }else{
       const response=await endpoint.onRequest({request:new Request('https://unit.test/?path='+encodeURIComponent(path)),env:process.env});
       res={code:response.status,body:await response.text()};
     }
     assert(count===1);
     assert(!res.body.includes('secret'));
     return res;
   }
   if(name==='bundle'){
     const {code,body}=await invoke('');
     assert.equal(code,200);
     const data=JSON.parse(body);
     assert.equal(data.count,3);
     assert.deepEqual(Object.keys(data.files),['content/settings.json',folder+'show.md',folder+'visible.md']);
   }
   else{
     if(name==='contents'){
       const {code,body}=await invoke(folder);
       assert.equal(code,200);
       assert.deepEqual(JSON.parse(body).map(f=>f.name),['show.md','visible.md']);
     }
     for (const slug of Object.keys(fixture)){
       const {code,body}=await invoke(folder+slug);
       if(['show.md','visible.md'].includes(slug)){
         assert.equal(code,200);
         const text=name==='contents'?Buffer.from(JSON.parse(body).content,'base64').toString('utf8'):body;
         assert.equal(text,fixture[slug]);
       }else assert.equal(code,404);
     }
     assert.equal((await invoke('content/settings.json')).code,200);
   }
   console.log('PASS',dir,name);
 }
}
