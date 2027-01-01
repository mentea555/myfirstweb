/* Shared by the journal, note preview and artwork viewer. Media is created only on play. */
(() => {
  'use strict';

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
        if (!direct && !imgbed) return null;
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
        image.onerror = () => image.remove();
        image.onload = () => root.classList.toggle('mt-portrait', image.naturalHeight > image.naturalWidth);
        image.src = thumb.href;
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
      function reset() {
        if (active?.root !== root) return;
        active = null;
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
        media.onloadedmetadata = () => root.classList.toggle('mt-portrait', media.videoHeight > media.videoWidth);
        media.onerror = () => {
          if (media.parentNode !== root) return;
          const notice = el('div', 'mt-video-error');
          notice.setAttribute('role', 'status');
          const retry = el('button', 'mt-video-retry', '重试');
          retry.type = 'button';
          retry.onclick = play;
          notice.append(el('span', '', '暂时无法播放视频'), retry, external('打开原视频'));
          root.replaceChildren(notice);
          retry.focus({preventScroll:true});
        };
        media.src = source.url;
        // If autoplay is restricted, native controls still allow manual playback.
        media.play().catch(() => {});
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

  window.MenteaVideo = {parse, create, stop};
})();
