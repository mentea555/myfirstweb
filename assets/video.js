/* Shared by the journal, note preview and artwork viewer. Media is created only on play. */
(() => {
  'use strict';

  // Populated only in the deployment workspace. Originals remain on the file host.
  const renditions = /* public-clips */ {};
  const posters = /* public-posters */ {};
  const posterUrl = url => Object.hasOwn(posters, url) ? posters[url] : url;

  function parse(raw) {
    const value = typeof raw === 'string' ? raw.trim() : '';
    if (!value || /[\u0000-\u001f\\]/.test(value)) return null;
    let id = /^BV[A-Za-z0-9]{10}$/.test(value) ? value : '';
    let page = 1;
    if (!id) {
      let url;
      try {
        const local = value.startsWith('/assets/');
        if (!local && !/^https:\/\//i.test(value)) return null;
        url = new URL(value, location.href);
        if (url.username || url.password) return null;
        if (local && (url.origin !== location.origin || !url.pathname.startsWith('/assets/'))) return null;
      } catch { return null; }

      if (/^(?:www\.|m\.)?bilibili\.com$/.test(url.hostname)) {
        id = /^\/video\/(BV[A-Za-z0-9]{10})\/?$/.exec(url.pathname)?.[1];
        if (!id || url.port) return null;
        const part = url.searchParams.get('p');
        if (part && /^[1-9]\d{0,3}$/.test(part)) page = Number(part);
      } else {
        // File URLs are used as <video> sources only, never as iframe destinations.
        const direct = /\.(mp4|webm)$/i.test(url.pathname);
        const imgbed = url.hostname === 'cloudflare-imgbed-bnw.pages.dev' && /^\/file\/[^/.]+$/.test(url.pathname);
        const teleplay = /^\/api\/stream\/s\/[0-9a-f]{32}\/?$/i.test(url.pathname);
        if (teleplay && !url.search && !url.hash) {
          return { kind: 'file', url: url.href.replace(/\/$/, ''), teleplay: true };
        }
        if (!direct && !imgbed || url.hostname === 'api.telegram.org') return null;
        return { kind: 'file', url: url.href };
      }
    }
    const url = 'https://www.bilibili.com/video/' + id + '/' + (page > 1 ? '?p=' + page : '');
    return { kind: 'bilibili', url, bvid: id, page };
  }

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  }

  // One active player per page. Dropping a playing node alone may not cancel the download.
  let active;
  function stop(scope = document) {
    if (active && scope?.contains(active.root)) active.reset();
  }
  window.addEventListener('pagehide', () => active?.reset());

  function create(raw, {poster, title, onPlay} = {}) {
    const source = parse(raw);
    if (!source) return null;
    const bili = source.kind === 'bilibili';
    const root = el('div', 'mt-video');
    const button = el('button', 'mt-video-play');
    button.type = 'button';
    button.setAttribute('aria-label', '播放视频' + (title ? ' · ' + title : ''));
    if (typeof poster === 'string' && /^(?:https:\/\/|\/(?!\/))/i.test(poster)) {
      let thumb;
      try { thumb = new URL(poster, location.href); } catch {}
      if (thumb && !thumb.username && !thumb.password && thumb.href !== source.url &&
          !/\.(?:mp4|webm)$/i.test(thumb.pathname)) {
        const image = el('img', 'mt-video-poster');
        image.loading = 'lazy';
        image.decoding = 'async';
        image.alt = '';
        image.referrerPolicy = 'no-referrer';
        image.onerror = () => {
          if (image.src !== thumb.href) image.src = thumb.href;
          else image.remove();
        };
        image.onload = () => root.classList.toggle('mt-portrait', image.naturalHeight > image.naturalWidth);
        image.src = posterUrl(thumb.href);
        button.append(image);
      }
    }
    const mark = el('span', 'mt-video-mark');
    mark.setAttribute('aria-hidden', 'true');
    button.append(mark, el('span', 'mt-video-source', bili ? '哔哩哔哩' : '视频'));
    root.append(button);

    function external(label) {
      const link = el('a', 'mt-video-link', label + ' ↗');
      link.href = source.url;
      link.rel = 'noopener noreferrer';
      link.target = '_blank';
      return link;
    }

    function play() {
      active?.reset();
      if (typeof onPlay === 'function') onPlay();
      const media = el(bili ? 'iframe' : 'video', 'mt-video-screen');
      let cleanup;
      function reset() {
        if (active?.root !== root) return;
        active = null;
        cleanup?.();
        if (!bili) {
          media.onerror = media.onloadedmetadata = null;
          media.pause();
          media.removeAttribute('src');
          media.load();
        }
        root.replaceChildren(button);
      }
      active = {root, reset};
      root.replaceChildren(media);
      if (bili) {
        media.allowFullscreen = true;
        media.allow = 'autoplay; fullscreen; picture-in-picture';
        media.referrerPolicy = 'no-referrer';
        media.title = title || '哔哩哔哩视频';
        media.src = 'https://player.bilibili.com/player.html?bvid=' + source.bvid +
          '&page=' + source.page + '&autoplay=1&danmaku=0';
        root.append(external('去 B 站观看'));
      } else {
        media.controls = true;
        media.preload = 'none';
        media.playsInline = true;
        media.setAttribute('aria-label', title || '视频');
        const cover = button.querySelector('img');
        if (cover?.naturalWidth) media.poster = cover.src;
        const variants = renditions[source.url] || {};
        const versions = {...variants, original:source.url};
        let timer, resume = 0;
        const tried = new Set();
        const status = el('span', 'mt-video-status');
        status.setAttribute('role', 'status');
        const quality = el('select', 'mt-video-quality');
        quality.setAttribute('aria-label','视频清晰度');
        for (const [mode,label] of [['saver','省流'],['light','清晰'],['original','原画']]) {
          if (!versions[mode]) continue;
          const option = el('option','',label);
          option.value = mode;
          quality.append(option);
        }
        root.append(status);
        if (quality.options.length > 1) root.append(quality);
        function clearStatus() {
          clearTimeout(timer);
          status.textContent = '';
        }
        cleanup = clearStatus;
        function buffering() {
          clearStatus();
          timer = setTimeout(() => {
            if (media.parentNode === root && !media.paused && media.readyState < 3)
              status.textContent = media.currentTime ? '正在缓冲…' : '正在加载…';
          }, 900);
        }
        function load(mode, autoplay) {
          clearStatus();
          resume = media.currentTime || resume;
          tried.add(mode);
          quality.value = mode;
          media.src = versions[mode];
          if (autoplay) media.play().catch(() => {});
          else media.preload = 'metadata';
        }
        quality.onchange = () => {
          tried.clear();
          load(quality.value, !media.paused);
        };
        media.onwaiting = buffering;
        media.onplaying = media.onpause = media.oncanplay = clearStatus;
        media.onloadedmetadata = () => {
          root.classList.toggle('mt-portrait', media.videoHeight > media.videoWidth);
          if (resume && resume < media.duration) media.currentTime = resume;
          resume = 0;
        };
        media.onerror = () => {
          if (media.parentNode !== root) return;
          clearStatus();
          const fallback = Object.keys(versions).find(mode => !tried.has(mode));
          if (fallback) return load(fallback, true);
          const notice = el('div', 'mt-video-error');
          notice.setAttribute('role', 'status');
          const retry = el('button', 'mt-video-retry', '重试');
          retry.type = 'button';
          retry.onclick = play;
          notice.append(el('span', '', '暂时无法播放视频'), retry, external('打开原视频'));
          root.replaceChildren(notice);
          retry.focus({preventScroll:true});
        };
        load(quality.value, true);
      }
      media.focus({preventScroll:true});
    }

    button.addEventListener('click', play);
    // Playback controls should not open a note, step the gallery, or trigger a swipe.
    root.addEventListener('click', e => e.stopPropagation());
    root.addEventListener('keydown', e => {
      if ([' ', 'Enter', 'ArrowLeft', 'ArrowRight'].includes(e.key)) e.stopPropagation();
    });
    for (const type of ['touchstart', 'touchend']) {
      root.addEventListener(type, e => e.stopPropagation(), {passive:true});
    }
    return root;
  }

  window.MenteaVideo = {parse, create, stop, posterUrl};
})();
