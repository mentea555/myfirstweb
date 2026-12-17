/* Decap owns the draft, validation and publishing. No separate writes from this widget. */
(function () {
  'use strict';
  const { CMS, h, createClass, MenteaReel: reel } = window;
  const asArray = v => v?.toJS ? v.toJS() : Array.isArray(v) ? v : [];
  const root = '#/collections/';
  const pages = root + 'pages/entries/';
  const newEntry = root + 'notes/new?tags=';
  let galleryTag = '插画';

  function quickActions() {
    const host = document.querySelector('[class*="CollectionTopContainer"]');
    if (!host || host.querySelector('.studio-actions')) return;
    const bar = document.createElement('nav');
    bar.className = 'studio-actions';
    bar.setAttribute('aria-label', '常用操作');
    const shortcuts = [
      ['＋ 发作品', newEntry + encodeURIComponent(galleryTag) + '&gallery_only=true'],
      ['写随笔', newEntry + encodeURIComponent('随笔')],
      ['首页轮播', pages + 'carousel'],
      ['首页文案', pages + 'homepage'],
      ['布局', '/admin/designer/'],
      ['看网站 ↗', '/']
    ];
    shortcuts.forEach(([name, href]) => {
      const a = document.createElement('a');
      a.href = href;
      a.textContent = name;
      if (href === '/') { a.target = '_blank'; a.rel = 'noopener'; }
      bar.append(a);
    });
    host.append(bar);
  }
  const observer = new MutationObserver(quickActions);
  observer.observe(document.body, {childList:true, subtree:true});
  quickActions();
  fetch('/content/gallery.json').then(r => r.json()).then(c => {
    galleryTag = String(c.tag || galleryTag);
    const el = document.querySelector('.studio-actions a');
    if (el) el.href = newEntry + encodeURIComponent(galleryTag) + '&gallery_only=true';
  }).catch(() => {});

  function catalogue(files) {
    const settings = JSON.parse(files['content/settings.json'] || '{}');
    const dir = (settings.posts_dir || 'content/notes').replace(/^\/|\/$/g, '') + '/';
    const items = [];
    for (const [path, raw] of Object.entries(files)) {
      if (!path.startsWith(dir) || !/\.mdx?$/i.test(path)) continue;
      const {data, body} = reel.parseFrontmatter(raw);
      if (data.draft === 'true') continue;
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

