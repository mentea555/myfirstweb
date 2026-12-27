// Scroll-driven typesetting. Only draw the small visible strips, never a full-screen bitmap.
(() => {
  const root = document.documentElement;
  const scene = document.getElementById('scrollScene');
  if (!scene || root.classList.contains('designer-mode')) return;
  const rail = document.getElementById('marginType');
  const toolbar = document.getElementById('toolbar');
  const footer = document.getElementById('footer');
  const blocks = document.getElementById('blocks');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const clamp = v => Math.min(1, Math.max(0, v));
  const ease = v => { const x=clamp(v); return x*x*(3 - 2*x); };
  // Five-bit rows. Deterministic positions make upward scrolling retrace the same path.
  const font = {
    M: [17,27,31,21,17,17,17], E: [31,16,16,30,16,16,31],
    N: [17,25,25,21,19,19,17], T: [31,4,4,4,4,4,4],
    A: [14,17,17,31,17,17,17], J: [31,2,2,2,2,18,12],
    O: [14,17,17,17,17,17,14], U: [17,17,17,17,17,17,14],
    R: [30,17,17,30,20,18,17], L: [16,16,16,16,16,16,31],
    I: [31,4,4,4,4,4,31], V: [17,17,17,17,17,10,4],
    H: [17,17,17,31,17,17,17], C: [15,16,16,16,16,16,15]
  };
  const letters = {};
  for (const word of ['JOURNAL','MENTEA','ARCHIVE']) {
    const pixels = [];
    [...word].forEach((ch, index) => {
      for (let x=0; x<5; x++) font[ch].forEach((row,y) => {
        if (row & (16 >> x)) pixels.push([index*6+x,y]);
      });
    });
    letters[word] = pixels;
  }
  const painted = new WeakMap();
  let frame = 0, dirty = true, height, bottom, colors, journal, signature;
  function type(canvas, word, progress, bright) {
    if (!canvas) return;
    const key = word + Math.round(progress*200) + bright + colors.join();
    if (painted.get(canvas) === key) return;
    painted.set(canvas,key);
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height, col = word.length*6-1;
    const unit = Math.floor(Math.min(H/7,W/col));
    const offsetX = Math.floor((W-col*unit)/2), offsetY = Math.floor((H-7*unit)/2);
    ctx.clearRect(0,0,W,H);
    const points = letters[word];
    // Alternate wide patches of ink and broken registration bars, then settle left to right.
    points.forEach(([x,y],i) => {
      const seed = (i*71%109)/109;
      const f = ease((progress-.32*x/col-.14*seed)/.54);
      const band = Math.floor(i/6), bands = Math.ceil(points.length/6);
      const a = Math.floor(band*W/bands), b = (.5+i%6)*H/7.5 + H*.035;
      const tx=offsetX+x*unit, ty=offsetY+y*unit;
      const pw=(W/bands - 3)*(1-f)+unit*.87*f, ph=H*.134*(1-f)+unit*.87*f;
      const yy=b+(ty-b)*f+(seed-.5)*H*.42*Math.sin(f*Math.PI);
      const xx=a+(tx-a)*f;
      const accent = (band%7 < 2 && f < .78) || (bright && x >= col-5);
      ctx.fillStyle = accent ? colors[0] : colors[1];
      ctx.globalAlpha = f + (1-f)*(accent ? .94 : .22 + .55*(band*13%7)/7);
      ctx.fillRect(Math.round(xx),Math.round(yy),Math.max(1,Math.round(pw)),Math.max(1,Math.round(ph)));
    });
    ctx.globalAlpha=1;
  }
  function readLayout() {
    height = innerHeight;
    bottom = Math.max(1, document.documentElement.scrollHeight - height);
    const style = getComputedStyle(blocks);
    colors = [style.getPropertyValue('--accent').trim() || '#ff682b',style.getPropertyValue('--text-strong').trim() || '#fff'];
    const space = blocks.getBoundingClientRect().left + parseFloat(style.paddingLeft);
    const wide = space >= 54;
    scene.style.setProperty('--rail-x', space/2 + 'px');
    scene.style.setProperty('--rail-width', Math.min(height*.42, wide ? 264 : 58, space*3.4) + 'px');
    journal = toolbar.querySelector('.block-type');
    signature = footer.querySelector('.block-type');
    dirty = false;
  }
  function draw() {
    frame = 0;
    if (reduced.matches) return;
    if (dirty) readLayout();
    const y = Math.min(bottom,Math.max(0,scrollY)), p = y/bottom;
    const intro = ease(y/Math.min(bottom*.38,height*1.1)), end = ease((p-.35)/.62);
    const first = journal?.getBoundingClientRect(), last = signature?.getBoundingClientRect();
    const css = scene.style;
    css.setProperty('--journey', p.toFixed(5));
    css.setProperty('--warm',(1-intro).toFixed(4));
    css.setProperty('--middle',(intro*(1-end)).toFixed(4));
    css.setProperty('--cool',end.toFixed(4));
    css.setProperty('--turn',(intro*6+p*14-3).toFixed(3)+'deg');
    css.setProperty('--travel',(-(y*.105)%54).toFixed(2)+'px');
    css.setProperty('--map-x',(-6+13*intro-13*end).toFixed(2)+'%');
    css.setProperty('--map-y',(10-12*intro-10*p).toFixed(2)+'%');
    css.setProperty('--scan',(17*intro+81*p).toFixed(2)+'vw');
    css.setProperty('--rail-alpha',(.65*intro).toFixed(3));
    if (intro>0) {
      const amount = p<.38 ? 1-ease((p-.27)/.11) : p<.52 ? ease((p-.38)/.14) :
        p<.74 ? 1-ease((p-.63)/.11) : ease((p-.74)/.15);
      type(rail,p<.38?'JOURNAL':p<.74?'ARCHIVE':'MENTEA',amount,true);
    }
    if (first && first.bottom>0 && first.top<height) {
      const start = Math.min(first.top+y, height*.96);
      type(journal,'JOURNAL',clamp((start-first.top)/Math.max(1,Math.min(height*.35,start*.6))),true);
    }
    if (last && last.bottom>0 && last.top<height) {
      const remaining = Math.max(1, height - last.top + bottom-y);
      type(signature,'MENTEA',clamp((height-last.top)/(remaining*.83)),true);
    }
  }
  function request() {
    if (!frame && !reduced.matches) frame=requestAnimationFrame(draw);
  }
  function refresh() { dirty=true; request(); }
  function toggle() {
    root.classList.toggle('field-on', !reduced.matches);
    if (!reduced.matches) refresh();
  }
  window.addEventListener('scroll',request,{passive:true});
  window.addEventListener('resize',refresh);
  window.addEventListener('pageshow',refresh);
  reduced.addEventListener?.('change',toggle);
  if (window.ResizeObserver) new ResizeObserver(refresh).observe(blocks);
  const observer = new MutationObserver(refresh);
  observer.observe(toolbar, {childList:true});
  observer.observe(footer, {childList:true});
  observer.observe(root, {attributes:true,attributeFilter:['style','data-theme']});
  toggle();
})();
