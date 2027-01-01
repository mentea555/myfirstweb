(() => {
  'use strict';
  const {h,createClass,CMS,MenteaVideo:player,MenteaUpload:upload} = window;
  const posters = new Map();
  const clean = value => typeof value === 'string' ? value.trim() : '';
  const cover = url => posters.get(clean(url)) || '';
  const bytes = n => n < 1048576 ? Math.ceil(n/1024) + ' KB' : (n/1048576).toFixed(1) + ' MB';
  const action = (text,fn,kind='') => h('button',{type:'button',className:'mv-btn '+kind,onClick:fn},text);
  const initial = () => ({pick:null,step:'',progress:0,message:'',error:'',over:false,channel:'cfr2',tg:undefined});

  // Only change the thumbnail if the author left it empty. The previous post
  // and its image stay intact on failed uploads, cancellations and duplication.
  CMS.registerEventListener({name:'preSave', handler:({entry}) => {
    if (entry.get('collection') !== 'notes') return;
    const data = entry.get('data'), value = clean(data.get('video'));
    if (!value) return;
    const source = player?.parse(value);
    if (!source) throw new Error('请填写 MP4、WebM 直链、TelePlay 公开播放链接或 B 站链接。');
    let result = data.set('video',source.kind==='bilibili' ? source.url : value);
    if (!data.get('thumbnail') && cover(value)) result = result.set('thumbnail',cover(value));
    return result;
  }});

  const VideoField = createClass({
    getInitialState:initial,
    componentDidMount() {
      this.alive = true;
      this.route = location.hash;
      window.addEventListener('mentea:new-note',this.reset);
      window.addEventListener('hashchange',this.changedRoute);
    },
    componentWillUnmount() {
      this.alive = false;
      window.removeEventListener('mentea:new-note',this.reset);
      window.removeEventListener('hashchange',this.changedRoute);
      this.discard();
    },
    changedRoute() {
      if (location.hash !== this.route) {
        this.route = location.hash;
        this.reset();
      }
    },
    discard() {
      this.channelCheck?.abort();
      this.channelCheck = null;
      this.ctl?.abort();
      this.ctl = null;
      this.confirmed = null;
      this.job?.discard();
      this.job = null;
      if (this.photo) URL.revokeObjectURL(this.photo);
      this.photo = null;
    },
    reset() {
      this.discard();
      if (this.alive) this.setState(initial());
    },
    cancel() {
      // Once the video itself is stored, skipping the poster must keep its URL in the draft.
      const confirmed = this.confirmed;
      this.reset();
      if (confirmed) {
        this.props.onChange(confirmed);
        this.setState({message:'视频已上传，可在上方手动选择封面。'});
      }
    },
    isValid() {
      const value = clean(this.props.value);
      if (this.state.pick || this.state.step) return {error:{message:'请上传已选视频，或先取消选择。'}};
      if (value && !player?.parse(value)) return {error:{message:'请检查视频链接，或移除后再发布。'}};
      return true;
    },
    choose(files) {
      if (!files?.length || this.state.step || this.state.pick) return;
      if (!upload || !player) return this.setState({error:'上传组件未加载，请刷新后再选择视频。'});
      const file = files[0];
      const ext = /\.(mp4|webm)$/i.exec(file.name)?.[1]?.toLowerCase();
      if (files.length !== 1 || !ext || !file.size || (file.type && !/^video\/(mp4|webm)$/i.test(file.type))) {
        return this.setState({error:'请选择一个 MP4 或 WebM 视频文件。',over:false});
      }
      this.reset();
      const ctl = this.ctl = new AbortController();
      const check = this.channelCheck = new AbortController();
      fetch('/api/video-channels',{signal:check.signal})
        .then(res=>res.ok ? res.json() : null).catch(()=>null)
        .then(data=>{
          if (!check.signal.aborted) this.setState({tg:data?.telegram ?? null});
        });
      this.setState({step:'正在读取本地视频'});
      upload.inspect(file,ctl.signal).then(info => {
        if (ctl.signal.aborted) return;
        if (info.blob) this.photo = URL.createObjectURL(info.blob);
        this.setState({step:'',pick:{file,info,ext,original:file}});
      }).catch(e => {
        if (!ctl.signal.aborted) this.setState({step:'',error:e.message});
      });
    },
    async compress() {
      const pick = this.state.pick;
      if (!pick || this.state.step) return;
      const ctl = this.ctl = new AbortController();
      const signal = ctl.signal;
      this.setState({step:'本地压缩中，请保持此页面在前台',progress:0,error:'',message:''});
      try {
        const file = await window.MenteaEncode.compress(pick.original,{signal,onProgress:p=>{
          if (!signal.aborted) this.setState({progress:p});
        }});
        if (signal.aborted) return;
        if (!file || !file.size || file.size >= pick.original.size) {
          this.setState({step:'',message:'原片已经更小，已保留原片。'});
          return;
        }
        this.setState({step:'',pick:{...pick,file,ext:file.type.includes('webm')?'webm':'mp4'},
          message:'已节省 '+Math.round(100*(1-file.size/pick.original.size))+'%，尚未上传。'});
      } catch (e) {
        if (!signal.aborted) this.setState({step:'',error:e.message || '压缩失败，请尝试原片。'});
      }
    },
    async send() {
      const {pick,channel,tg} = this.state;
      if (!pick || this.state.step) return;
      if (channel==='telegram' && (tg!==true || pick.file.size>upload.telegramLimit)) {
        this.setState({error:'Telegram 渠道不可用或视频超过 20 MB，请切回 R2。'});
        return;
      }
      const ctl = this.ctl = new AbortController(), signal = ctl.signal;
      const label = channel==='telegram' ? '上传至 Telegram' : '上传至 Cloudflare R2';
      this.setState({step:label,progress:0,message:'',error:''});
      try {
        if (!this.job) {
          const name = 'clip-' + Date.now() + '.' + pick.ext;
          this.job = upload.task(new File([pick.file],name,{type:'video/'+pick.ext}),channel);
        }
        const url = await this.job.send(signal,p=>{
          if (!signal.aborted) this.setState({progress:p,step:p>=1?'正在确认上传':label});
        });
        if (signal.aborted) return;
        if (!player.parse(url)) throw new Error('视频地址无效，请检查图床返回的文件名。');
        this.confirmed = url;
        let message = '视频上传完成。';
        if (!this.props.entry.getIn(['data','thumbnail']) && pick.info.blob) {
          this.setState({step:'正在上传小封面',progress:1});
          const blob = pick.info.blob;
          const file = new File([blob],'poster-'+Date.now()+(blob.type==='image/webp'?'.webp':'.png'),{type:blob.type});
          try {
            const poster = await upload.task(file,channel).send(signal,()=>{});
            if (!signal.aborted) {
              posters.set(url,poster);
              message = '已生成封面，可在上方选择图片替换。';
            }
          } catch {
            message = '视频已上传，封面生成失败，可在上方手动选择图片。';
          }
        }
        if (signal.aborted) return;
        this.job = null;
        this.props.onChange(url);
        this.reset();
        this.setState({message});
      } catch (e) {
        if (!signal.aborted) this.setState({step:'',error:e.message || '上传失败，请重试。'});
      }
    },
    render() {
      const {value,forID,onChange} = this.props;
      const {step,pick,progress,over,message,error,channel,tg} = this.state;
      const tooBig = pick && pick.file.size > upload.telegramLimit;
      const tgLabel = tg===true ? (tooBig?'超过 20 MB':'≤ 20 MB') :
        tg===false ? '未配置' : tg===null ? '未能确认' : '检查中';
      const src = clean(value), media = player?.parse(src);
      const compressed = pick && pick.file !== pick.original;
      const canEncode = pick && !compressed && !this.job && window.MenteaEncode?.available();
      const invalid = src && !media;
      const info = pick?.info;
      const length = Number.isFinite(info?.seconds)? Math.floor(info.seconds/60)+':'+String(Math.floor(info.seconds%60)).padStart(2,'0') : '';
      return h('div',{className:'mv-field'+(over?' over':''),
        onDragOver:e=>{e.preventDefault();if (!pick&&!step) this.setState({over:true})},
        onDragLeave:()=>this.setState({over:false}),
        onDrop:e=>{e.preventDefault();this.choose(e.dataTransfer.files)},
        onPaste:e=>{if(e.clipboardData.files.length){e.preventDefault();this.choose(e.clipboardData.files)}}},
        h('input',{type:'file',hidden:true,accept:'.mp4,.webm,video/mp4,video/webm',ref:n=>this.picker=n,
          onChange:e=>{this.choose(e.target.files); e.target.value=''}}),
        !step && !pick && h('div',{className:'mv-source'},
          action(h('span',null,h('svg',{viewBox:'0 0 24 24',width:17,height:17,fill:'none',stroke:'currentColor',strokeWidth:1.7,'aria-hidden':true},
            h('path',{d:'M3 5h13v14H3zM16 10l5-3v10l-5-3M6 12h7m-3.5-3.5v7'})),media?'替换视频':'选择视频'),()=>this.picker.click(),'pick'),
          h('input',{id:forID,type:'text',value:value||'',autoComplete:'off',placeholder:'视频直链、TelePlay 或 B 站链接','aria-label':'视频链接',
            onChange:e=>{this.setState({error:'',message:''});onChange(e.target.value)},
            onBlur:()=>{if(value && value!==src)onChange(src)},
            onKeyDown:e=>{if(e.key==='Enter')e.preventDefault()}}),
          !!src&&action('移除',()=>{this.reset();onChange('')},'remove')),
        pick && h('div',{className:'mv-file'},this.photo&&h('img',{src:this.photo,alt:''}),
          h('div',null,h('strong',null,pick.original.name),
            h('small',null,[length,compressed?'省流版':info.width+' × '+info.height,bytes(pick.file.size)].filter(Boolean).join('  ·  ')))),
        step && h('div',{className:'mv-progress',role:'status'},h('span',null,step+'  '+Math.round(progress*100)+'%'),
          action(this.confirmed?'跳过封面':'取消',this.cancel),h('progress',{max:1,value:progress})),
        !step && pick && h('div',{className:'mv-channel',role:'group','aria-label':'视频存储'},
          ...[['cfr2','Cloudflare R2'],['telegram','Telegram · '+tgLabel]].map(([name,label])=>
            h('button',{key:name,type:'button','aria-pressed':channel===name,
              disabled:!!this.job || (name==='telegram' && (tg!==true || tooBig)),
              onClick:()=>this.setState({channel:name,error:''})},label))),
        !step && pick && h('div',{className:'mv-actions'},
          action(this.job?'重试上传':'开始上传',this.send,'strong'),
          canEncode && action('省流压缩',this.compress,'pick'),
          compressed && !this.job && action('还原原片',()=>this.setState({pick:{...pick,file:pick.original,ext:pick.original.name.split('.').pop().toLowerCase()},message:''})),
          action('取消',this.reset)),
        !step && h('p',{className:'mv-help'+(error||invalid?' error':''),role:'status'},
          error || message || (pick ? (canEncode ? '本地压缩最长边为 1280 像素，耗时约等于片长。确认后再上传。':'确认后上传，原文件不会被改动。') :
          invalid ? '支持 HTTPS 视频直链、TelePlay 公开流 /api/stream/s/… 或 BV 号。请勿粘贴机器人密钥。' :
          media ? (media.kind==='bilibili'?'B 站视频':media.teleplay?'TelePlay 公开流':'视频直链')+' · 点播放才加载' : '可拖入 MP4 / WebM。点播放才加载，添加「视频」标签可收录到画廊。'))
      );
    }
  });
  CMS.registerWidget('menteavideo',VideoField);

  const VideoPreview = createClass({
    componentDidMount(){this.mountPlayer()},
    componentDidUpdate(old){if(old.src!==this.props.src || old.poster!==this.props.poster)this.mountPlayer()},
    componentWillUnmount(){player?.stop(this.box)},
    mountPlayer(){
      if (!this.box) return;
      player?.stop(this.box);
      const control = player?.create(this.props.src,{poster:this.props.poster||cover(this.props.src),title:this.props.title});
      this.box.replaceChildren(control||'请检查视频链接');
    },
    render(){return h('div',{className:'mv-preview',ref:n=>this.box=n})}
  });
  window.MenteaVideoPreview = VideoPreview;
})();
