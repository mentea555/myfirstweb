/* Decap owns the draft, validation and publishing. No separate writes from this widget. */
(function () {
  'use strict';
  const { CMS, h, createClass, MenteaReel: reel } = window;
  const asArray = v => v?.toJS ? v.toJS() : Array.isArray(v) ? v : [];
  const root = '#/collections/';
  const pages = root + 'pages/entries/';
  const newEntry = root + 'notes/new?tags=';
  let galleryTag = '插画';

  const paths = {
    plus:'M12 4v16M4 12h16', pen:'m15 5 4 4M4 20l4-1 13-13-4-4L4 15z',
    slides:'M6 4h12v16H6zM2 7v10M22 7v10', text:'M4 8V5h16v3M12 5v15M9 20h6',
    layout:'M3 4h18v16H3zM3 10h18M10 10v10', open:'M13 4h7v7M20 4 9 15M9 5H4v15h15v-5',
    file:'M5 3h10l4 4v14H5zM9 12h6M9 16h4M14 3v5h5', chevron:'m9 6 6 6-6 6'
  };
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('aria-hidden','true');
    svg.setAttribute('class','mt-icon');
    path.setAttribute('d',paths[name]);
    svg.append(path);
    return svg;
  }
  function element(tag,cls,label) {
    const node=document.createElement(tag);
    node.className=cls;
    if(label)node.textContent=label;
    return node;
  }
  function actions(cls,label,links){
    const bar=element('nav',cls);
    bar.setAttribute('aria-label',label);
    for (const [name,href,symbol] of links) {
      const a=element('a','',name);
      a.href=href;
      a.prepend(icon(symbol));
      if(href==='/'){a.target='_blank';a.rel='noopener'}
      bar.append(a);
    }
    return bar;
  }

  // The CMS keeps all links, validation and writes. This read-only index only
  // enriches cards whose native href matches a published file.
  const notes=new Map();
  let previews={},currentRequest,revision=0,raf=0,indexReady=false;
  // Prevent the native grid background from downloading a full image before
  // the first animation frame. On a failed lookup, restore Decap's own image.
  document.documentElement.classList.add('mt-thumbs');
  const ready=fetch('/admin/previews.json').then(r=>r.json()).then(m=>{previews=m}).catch(()=>{});
  function schedule(){
    if(!raf)raf=requestAnimationFrame(()=>{raf=0;decorate()});
  }
  function loadIndex(){
    if(currentRequest)return;
    const started=revision;
    const url='/api/bundle'+(started?'?saved='+started:'');
    document.documentElement.classList.add('mt-thumbs');
    currentRequest=Promise.all([ready,fetch(url,{cache:'no-store'}).then(r=>r.json())]).then(([,bundle])=>{
      if(started!==revision)return;
      const files=bundle.files;
      if(!files)throw new Error('Index unavailable');
      for(const [path,raw] of Object.entries(files)){
        const match=/^content\/notes\/(.+)\.mdx?$/.exec(path);
        if(!match||typeof raw!=='string')continue;
        const {data}=reel.parseFrontmatter(raw);
        notes.set(match[1],data);
      }
      indexReady=true;
      schedule();
    }).catch(()=>{
      if(started!==revision)return;
      document.documentElement.classList.remove('mt-thumbs');
      setTimeout(()=>{if(started===revision)currentRequest=null},10000);
    });
  }
  CMS.registerEventListener({name:'postSave',handler:()=>{
    revision=Date.now();
    indexReady=false;
    currentRequest=null;
    notes.clear();
    schedule();
  }});
  function enabled(value) {
    return value === true || value === 'true';
  }
  function scopeLabel(note) {
    if (enabled(note.hidden)) return '已隐藏';
    if (enabled(note.draft)) return '草稿';
    return enabled(note.gallery_only) ? '仅画廊' : '首页';
  }
  function decorateRows(host) {
    for(const link of host.querySelectorAll('a[href^="#/collections/notes/entries/"]')){
      let slug;
      try {slug=decodeURIComponent(link.hash.split('/').pop().split('?')[0])}catch{continue}
      const heading=link.querySelector('h2');
      const title=heading?.firstChild?.textContent||'';
      // The public index omits hidden posts and drafts. Read these labels
      // from Decap's own summary so that they also work without the index.
      const date=title.match(/ · (\d{4}-\d{2}-\d{2})( · 已隐藏)?( · 草稿)?$/);
      const privateLabel=date?.[2]?'已隐藏':date?.[3]?'草稿':'';
      const shortTitle=date?title.slice(0,-date[0].length):undefined;
      if(link.dataset.mt===slug&&link.dataset.revision===String(revision)&&
        heading?.dataset.title===shortTitle&&heading?.dataset.date===date?.[1]&&
        link.dataset.privateLabel===privateLabel)continue;
      if(link.dataset.mt){
        link.querySelectorAll(':scope > .mt-preview,:scope > .mt-meta').forEach(n=>n.remove());
        if(heading){
          delete heading.dataset.title;
          delete heading.dataset.date;
        }
        delete link.dataset.mt;
      }
      const note=privateLabel ? {} : notes.get(slug);
      if(!note){
        if(indexReady)link.dataset.nativeCover='true';
        continue;
      }
      if(privateLabel)link.dataset.nativeCover='true';
      else delete link.dataset.nativeCover;
      const grid=link.className.includes('GridCardLink');
      const list=link.className.includes('ListCardLink');
      if(!list&&!grid)continue;
      const cover=note.thumbnail||note.cover||note.image;
      const thumb=previews[cover]||cover;
      const box=element('span','mt-preview');
      box.append(icon('file'));
      if(thumb && /^(?:https:\/\/|\/assets\/)/i.test(thumb)){
        const img=new Image();
        img.alt='';img.loading='lazy';img.decoding='async';img.referrerPolicy='no-referrer';
        img.onerror=()=>{
          if(img.getAttribute('src')!==cover)img.src=cover;
          else img.remove();
        };
        img.src=thumb;box.append(img);
      }
      if(!privateLabel || list)link.prepend(box);
      const meta=element('span','mt-meta');
      if(date&&list)meta.append(element('time','mt-date',date[1]));
      const tags=[...asArray(note.gallery_tags),...asArray(note.tags)];
      meta.append(element('span','mt-type',String(note.video?'视频':tags[0]||(privateLabel?'':cover?'作品':'笔记'))));
      const visibility=privateLabel||scopeLabel(note);
      const chip=element('span','mt-view',visibility);
      chip.dataset.scope=visibility;
      meta.append(chip);
      if(list)meta.append(icon('chevron'));
      link.append(meta);
      link.dataset.mt=slug;
      link.dataset.privateLabel=privateLabel;
      link.dataset.revision=String(revision);
      if(date) {
        // Keep the actual Decap heading intact for search and assistive tech.
        heading.dataset.title=shortTitle;
        heading.dataset.date=date[1];
      }
    }
  }
  function decorate(){
    const editor=document.querySelector('[class*="EditorContainer"]');
    if(editor){
      const title=editor.querySelector('input[id^="title-field-"]');
      if(title&&!title.placeholder)title.placeholder='输入标题';
      const toolbar=editor.querySelector('[class*="ToolbarSectionMain"]');
      if(toolbar&&!toolbar.querySelector('.mt-mobile-toggle')&&editor.querySelector('#preview-pane')){
        const toggle=element('button','mt-mobile-toggle','预览');
        toggle.type='button';
        toggle.setAttribute('aria-controls','preview-pane');
        toggle.setAttribute('aria-pressed','false');
        toggle.onclick=()=>{
          const active=editor.classList.toggle('mt-reading');
          // Decap keeps the preview iframe mounted when returning to edit mode.
          if(!active) window.MenteaVideo?.stop(editor.querySelector('#preview-pane')?.contentDocument);
          toggle.setAttribute('aria-pressed',String(active));
          toggle.textContent=active?'编辑':'预览';
        };
        toolbar.append(toggle);
      }
      return;
    }
    const auth=document.querySelector('section[class*="StyledAuthenticationPage"]');
    if(auth&&!auth.querySelector('.mt-welcome')){
      const art=element('div','mt-welcome');
      art.setAttribute('aria-hidden','true');
      art.append(element('span','mt-word','Mentea'),element('span','mt-edition','ILLUSTRATION  /  JOURNAL'));
      auth.prepend(art);
      auth.querySelector('button')?.before(element('h1','mt-login-heading','创作工作台'));
    }
    const top=document.querySelector('[class*="CollectionTopContainer"]');
    const side=document.querySelector('aside[class*="SidebarContainer"]');
    if(side&&!side.querySelector('.mt-shortcuts')){
      const links=actions('mt-shortcuts','站点管理',[
        ['首页轮播',pages+'carousel','slides'],['首页文案',pages+'homepage','text'],
        ['布局设计','/admin/designer/','layout'],['查看网站','/','open']
      ]);
      links.prepend(element('h3','','站点管理'));
      side.append(links);
    }
    if(!top)return;
    if(!top.querySelector('.studio-actions')){
      top.append(actions('studio-actions','常用操作',[
        ['发作品',newEntry+encodeURIComponent(galleryTag)+'&gallery_only=true','plus'],
        ['写随笔',newEntry+encodeURIComponent('随笔'),'pen']
      ]));
    }
    if(location.hash.startsWith('#/collections/notes')){
      loadIndex();
      decorateRows(top.parentElement);
    }
  }
  const observer=new MutationObserver(schedule);
  observer.observe(document.body,{childList:true,subtree:true});
  window.addEventListener('hashchange',schedule);
  decorate();
  fetch('/content/gallery.json').then(r => r.json()).then(c => {
    galleryTag=String(c.tag||galleryTag);
    const a=document.querySelector('.studio-actions a');
    if(a)a.href=newEntry+encodeURIComponent(galleryTag)+'&gallery_only=true';
  }).catch(()=>{});

  // A preview is derived solely from the current Decap draft, never the read index.
  const NotePreview=createClass({
    getInitialState(){return {loaded:false}},
    componentDidMount(){this.alive=true;ready.then(()=>{if(this.alive)this.setState({loaded:true})})},
    componentWillUnmount(){this.alive=false},
    render(){
      const {entry,widgetFor}=this.props;
      const data=entry.get('data');
      const src=data.get('thumbnail')||'';
      const cover=/^(?:https?:\/\/|\/assets\/|blob:)/i.test(src) ? (previews[src]||src):'';
      const date=data.get('date');
      const time=date?new Date(date):null;
      const tags=[...new Set([...asArray(data.get('tags')),...asArray(data.get('gallery_tags'))])];
      const scope=scopeLabel({hidden:data.get('hidden'),draft:data.get('draft'),gallery_only:data.get('gallery_only')});
      return h('div',{className:'mt-note'},
        h('div',{className:'mt-note-head'},h('strong',null,'实时预览'),h('span',null,scope)),
        h('article',null,
          data.get('video') && window.MenteaVideoPreview
            ? h(window.MenteaVideoPreview,{src:data.get('video'),poster:cover,title:data.get('title')})
            : cover ? h('img',{src:cover,key:cover,alt:'作品封面',referrerPolicy:'no-referrer',
            onError:e=>{if(e.target.getAttribute('src')!==src)e.target.src=src}}):
          !data.get('body') && h('div',{className:'mt-placeholder'},
            h('svg',{width:38,height:38,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.3,strokeLinejoin:'round'},
              h('path',{d:'M3 4h18v16H3zM3 17l6-6 4 4 3-3 5 5'}),h('circle',{cx:15,cy:8,r:1.4})),
            h('span',null,'选择封面后，在这里查看效果')),
          h('div',{className:'mt-note-copy'},
            h('h1',null,data.get('title')||'未命名笔记'),
            h('div',{className:'mt-note-meta'},
              time&&!isNaN(time)&&h('time',null,time.toLocaleDateString('zh-CN',{year:'numeric',month:'long',day:'numeric'})),
              tags.map(t=>h('span',{key:t},'#'+t))),
            data.get('description')&&h('p',null,data.get('description')),
            data.get('body') ? widgetFor('body') : h('p',{className:'mt-empty'},'正文预览'))));
    }
  });
  CMS.registerPreviewStyle('/admin/note-preview.css?v=1');
  CMS.registerPreviewStyle('/assets/video.css?v=2');
  CMS.registerPreviewTemplate('notes',NotePreview);

  function catalogue(files) {
    const settings = JSON.parse(files['content/settings.json'] || '{}');
    const dir = (settings.posts_dir || 'content/notes').replace(/^\/|\/$/g, '') + '/';
    const items = [];
    for (const [path, raw] of Object.entries(files)) {
      if (!path.startsWith(dir) || !/\.mdx?$/i.test(path)) continue;
      const {data, body} = reel.parseFrontmatter(raw);
      if (enabled(data.draft) || enabled(data.hidden)) continue;
      const filename = path.slice(dir.length);
      const cover = data.thumbnail || data.cover || data.image || '';
      const post = {filename, title: data.title || filename, date:data.date, cover, body};
      reel.photos(post).forEach((photo, i) => {
        items.push({...photo, kind: photo.src === cover ? '封面' : '正文 ' + (i + (cover ? 0 : 1)),
          search:[photo.title, filename, data.tags, data.gallery_tags, data.date, data.description].join(' ').toLowerCase()});
      });
    }
    return items.sort((a,b) => (Date.parse(b.date)||0) - (Date.parse(a.date)||0));
  }

  const key = item => JSON.stringify([item.file, item.src]);
  function thumb(src, w) {
    if (previews[src]) return previews[src];
    if (/^https?:\/\//i.test(src)) return 'https://wsrv.nl/?url=' + encodeURIComponent(src) + '&w=' + w + '&output=webp&q=80';
    return src;
  }
  function image(photo, width=240) {
    return h('img', {src:thumb(photo.src,width), loading:'lazy', alt:photo.title || '作品',
      referrerPolicy:'no-referrer', onError:e => {
        const img = e.currentTarget;
        if (img.getAttribute('src') !== photo.src) img.src = photo.src;
      }});
  }
  const button = (text, onClick, props={}) => h('button',{type:'button',onClick,...props},text);
  const Picker = createClass({
    getInitialState() {
      return {items:[], loading:true, error:'', q:'', filter:'全部', target:null,
        preview:0, history:[], note:'', confirmClear:false};
    },
    componentDidMount() { this.load(); },
    componentWillUnmount() { this.controller?.abort(); },
    async load() {
      this.controller?.abort();
      const ctl = this.controller = new AbortController();
      this.setState({loading:true, error:''});
      const timer = setTimeout(() => ctl.abort(), 18000);
      try {
        const r = await fetch('/api/bundle', {cache:'no-store',signal:ctl.signal});
        if (!r.ok) throw new Error();
        const data = await r.json();
        if (!data.ok || !data.files) throw new Error();
        const items = catalogue(data.files);
        this.setState({items, loading:false});
      } catch {
        if (this.controller === ctl) this.setState({loading:false, error:'图片库加载失败，已选图片保留。请刷新图片库。'});
      } finally { clearTimeout(timer); }
    },
    list() { return asArray(this.props.value); },
    change(next, index, note, history) {
      const old = this.list();
      if (next.length > reel.max) return;
      this.props.onChange(next);
      this.setState({target:null, preview:Math.max(0,Math.min(next.length-1,index)),
        note, confirmClear:false, history:history || [...this.state.history.slice(-19),old]});
    },
    choose(photo) {
      const list = this.list();
      const {target} = this.state;
      if (list.some(p => p.src === photo.src)) return;
      const next = list.slice();
      const position = target ?? next.length;
      next[position] = {file:photo.file,src:photo.src};
      this.change(next,position, target == null ? '已加入第 ' + (position+1) + ' 位' : '已替换第 ' + (position+1) + ' 张');
    },
    move(from,to) {
      const next = this.list().slice();
      if (from === to || from == null || !next[from] || !next[to]) return;
      next.splice(to,0,next.splice(from,1)[0]);
      this.change(next,to,'已移至第 ' + (to+1) + ' 位');
    },
    render() {
      const s = this.state, list = this.list();
      const byKey = new Map(s.items.map(it => [key(it),it]));
      const chosen = list.map(ref => byKey.get(key(ref)) || {...ref,title:ref.file,missing:!s.loading && !s.error});
      const query = s.q.trim().toLowerCase();
      const results = s.items.filter(it => (!query || it.search.includes(query)) &&
        (s.filter === '全部' || it.kind.startsWith(s.filter)));
      const full = list.length >= reel.max && s.target == null;
      const focus = chosen[s.preview] || chosen[0];
      const actions = h('div',{className:'reel-tools'},
        h('strong',null,'已选 ' + list.length + ' / ' + reel.max),
        button('撤销',()=>this.change(s.history.at(-1),0,'已撤销',s.history.slice(0,-1)),{disabled:!s.history.length}),
        s.confirmClear ? button('确认清空',()=>this.change([],0,'轮播将在发布后隐藏'),{className:'warn'}) :
          button('清空',()=>this.setState({confirmClear:true}),{disabled:!list.length}),
        s.confirmClear && button('取消',()=>this.setState({confirmClear:false})));
      const queue = h('ol',{className:'reel-queue'},chosen.map((it,i) =>
        h('li',{key:key(it),className:s.target===i?'replacing':s.preview===i?'current':'',
          draggable:true, onDragStart:e=>{this.drag=i; e.dataTransfer.setData('text/plain',String(i));},
          onDragEnd:()=>{this.drag=null;},onDragOver:e=>e.preventDefault(),
          onDrop:e=>{e.preventDefault();this.move(this.drag,i);this.drag=null;}},
          h('span',null,String(i+1).padStart(2,'0')),
          h('button',{type:'button',className:'reel-pick',onClick:()=>this.setState({preview:i}),
            'aria-label':'预览第'+(i+1)+'张'},image(it),h('span',null,it.missing?'来源失效，请换图':it.title)),
          button('↑',()=>this.move(i,i-1),{disabled:i===0,'aria-label':'上移第'+(i+1)+'张'}),
          button('↓',()=>this.move(i,i+1),{disabled:i===list.length-1,'aria-label':'下移第'+(i+1)+'张'}),
          button('换图',()=>this.setState({target:i,preview:i,q:'',filter:'全部',confirmClear:false},()=>{
            this.library?.scrollIntoView({block:'nearest'});
          }),{'aria-label':'替换第'+(i+1)+'张'}),
          button('×',()=>this.change(list.filter((_,n)=>n!==i),i,'已移除，可撤销'),{'aria-label':'移除第'+(i+1)+'张'})
        )));
      return h('div',{className:'reel'},
        h('div',{className:'reel-status',role:'status'},
          s.error || (s.loading?'读取已发布的作品…':s.target!=null?'正在替换第 '+(s.target+1)+' 张，请在图片库选图。':
          full?'已达上限，点击「换图」直接替换。':s.note || '点击图片加入，拖动或用箭头排序。发布后更新首页。'),
          s.target!=null && button('取消换图',()=>this.setState({target:null}))),
        h('div',{className:'reel-board'},
          h('section',{className:'reel-selected'},actions,
            focus ? h('div',{className:'reel-preview'},image(focus,480),
              h('span',null,(s.preview+1)+' / '+chosen.length)) : h('p',null,'未选择图片，首页将隐藏轮播。'),
            queue),
          h('section',{className:'reel-library',ref:el=>{this.library=el;}},
            h('div',{className:'reel-tools'},h('strong',null,'图片库 · '+results.length),
              button('刷新图片库',this.load,{disabled:s.loading})),
            h('input',{type:'search',placeholder:'搜索标题、日期、标签',value:s.q,
              'aria-label':'搜索图片',onChange:e=>this.setState({q:e.target.value}),
              onKeyDown:e=>{if(e.key==='Enter') e.preventDefault();}}),
            h('div',{className:'reel-filters'},['全部','封面','正文'].map(f=>
              button(f,()=>this.setState({filter:f}),{key:f,'aria-pressed':f===s.filter}))),
            !s.loading && !s.error && !results.length && h('p',null,'没有匹配的图片，试试其他关键词。'),
            h('div',{className:'reel-grid'},results.map(it=>{
              const n = chosen.findIndex(x=>x.src===it.src);
              return h('button',{type:'button',key:key(it),disabled:n>=0 || full,
                className:n>=0?'picked':'',title:it.file+' · '+it.kind,
                'aria-label':it.title+' '+it.kind+(n>=0?' 已选第'+(n+1)+'张':' 加入'),
                onClick:()=>this.choose(it)},image(it),
                h('span',null,it.title),h('small',null,it.kind),h('b',null,n>=0?n+1:'+'));
            })))));
    }
  });
  CMS.registerWidget('reel',Picker);
})();

