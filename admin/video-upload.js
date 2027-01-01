// The CMS stores URLs only. Send bytes directly to the same R2-backed ImgBed as the image widget.
(() => {
  'use strict';
  const host = 'https://cloudflare-imgbed-bnw.pages.dev';
  const chunkSize = 8 * 1024 * 1024;
  const telegramLimit = 20 * 1000 * 1000;
  const aborted = () => new DOMException('操作已取消', 'AbortError');

  function request(query, fields, signal, progress) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(aborted());
      const params = new URLSearchParams({uploadChannel:'cfr2', serverCompress:'false', autoRetry:'false', ...query});
      // The deployment accepts the existing browser-local upload code in the query only.
      try {
        const code = localStorage.getItem('imgbed_auth_v1');
        if (code) params.set('authCode',code);
      } catch {}
      const body = new FormData();
      Object.entries(fields).forEach(([k,v]) => body.append(k,v));
      const xhr = new XMLHttpRequest();
      xhr.open('POST', host + '/upload?' + params);
      xhr.timeout = 240000;
      const cancel = () => xhr.abort();
      signal?.addEventListener('abort',cancel,{once:true});
      xhr.onloadend = () => signal?.removeEventListener('abort',cancel);
      xhr.onabort = () => reject(aborted());
      xhr.onerror = () => reject(new Error('图床连接中断，请检查网络后重试。'));
      xhr.ontimeout = () => reject(new Error('图床响应超时，请重试。'));
      if (progress) xhr.upload.onprogress = e => {
        if (e.lengthComputable) progress(e.loaded/e.total);
      };
      xhr.onload = () => {
        let data;
        try { data = JSON.parse(xhr.responseText); } catch {}
        if (xhr.status === 401 || xhr.status === 403) {
          return reject(new Error('请先在上方「选择图片」里保存有效的图床认证码，再重试。'));
        }
        if (query.chunked && (xhr.status === 410 ||
          (xhr.status === 400 && /expired upload session/i.test(xhr.responseText)))) {
          const message = query.merge
            ? '上传会话已失效。请先在图床确认视频是否已保存，避免重复上传。重试会从头开始。'
            : '上传会话已过期，已保留本地文件。点击重试会从头上传。';
          return reject(Object.assign(new Error(message),{expired:true}));
        }
        if (data?.code === 'UPLOAD_FORMAT_NOT_ALLOWED') {
          return reject(new Error('图床未允许这种格式，请检查上传设置，或改用视频链接。'));
        }
        if (xhr.status === 413) return reject(new Error('文件超过图床限制，请压缩或使用视频链接。'));
        if (xhr.status < 200 || xhr.status >= 300 || !data || data.success === false) {
          return reject(new Error('图床上传失败（HTTP ' + xhr.status + '），请重试。'));
        }
        resolve(data);
      };
      xhr.send(body);
    });
  }

  function locationOf(response) {
    const item = Array.isArray(response) ? response[0] : response;
    if (typeof item?.src === 'string') {
      const url = new URL(item.src,host);
      if (url.origin === host && url.pathname.startsWith('/file/') && !url.username && !url.password) {
        return host + url.pathname;
      }
    }
    throw new Error('图床没有返回可用的文件地址，请在图床核对后粘贴链接。');
  }

  // Keep a checkpoint in this draft, so retrying a failed part never resends earlier parts.
  function task(file, channel = 'cfr2') {
    if (!['cfr2','telegram'].includes(channel)) throw new Error('未知的视频存储渠道');
    if (channel === 'telegram' && file.size > telegramLimit)
      throw new Error('Telegram 小视频请控制在 20 MB 内，或改用 R2。');
    const totalChunks = channel === 'telegram' ? 1 : Math.ceil(file.size/chunkSize);
    const manifest = {originalFileName:file.name,originalFileType:file.type,totalChunks};
    let uploadId, next = 0, complete;
    async function chunkRequest(query, fields, signal, progress) {
      try {
        return await request({chunked:'true',...query},{...manifest,uploadId,...fields},signal,progress);
      } catch (error) {
        // Retry ordinary network failures from the last confirmed part. Only
        // reset a dead session, and wait for an explicit retry before sending bytes.
        if (error.expired) { uploadId = null; next = 0; }
        throw error;
      }
    }
    return {
      async send(signal, progress) {
        if (complete) return complete;
        if (totalChunks <= 1) {
          complete = locationOf(await request({uploadChannel:channel}, {file}, signal, progress));
        } else {
          if (!uploadId) {
            const init = await request({initChunked:'true'},manifest,signal);
            if (!init.uploadId) throw new Error('无法创建分片上传，请检查图床配置。');
            uploadId = init.uploadId;
          }
          for (; next < totalChunks; next++) {
            const start = next * chunkSize;
            const part = new File([file.slice(start,start + chunkSize)],file.name,{type:file.type});
            const result = await chunkRequest({},
              {chunkIndex:next,file:part},signal,
              ratio => progress((start + part.size*ratio)/file.size));
            if (!result.success) throw new Error('分片未确认，请重试当前分片。');
          }
          const merged = await chunkRequest({merge:'true'},{},signal);
          complete = locationOf(merged);
        }
        progress(1);
        return complete;
      },
      discard() {
        if (uploadId && !complete) {
          request({cleanup:'true',uploadId,totalChunks},{}).catch(()=>{});
          uploadId = null;
        }
      }
    };
  }

  // Decode a single local frame. Never open the uploaded video URL to generate a poster.
  function inspect(file, signal) {
    return new Promise((resolve,reject) => {
      const video = document.createElement('video');
      const url = URL.createObjectURL(file);
      const timer = setTimeout(() => finish(null),14000);
      let done = false;
      function cancel() { finish(null,aborted()); }
      function finish(result,error) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal.removeEventListener('abort',cancel);
        video.onerror = video.onloadedmetadata = video.onseeked = video.onloadeddata = null;
        video.removeAttribute('src');
        video.load();
        URL.revokeObjectURL(url);
        if (error) reject(error);
        else if (!result) reject(new Error('浏览器无法读取此视频，请换用 H.264 编码的 MP4 或 WebM。'));
        else resolve(result);
      }
      signal.addEventListener('abort',cancel,{once:true});
      video.muted = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.onerror = () => finish(null);
      video.onloadeddata = () => {
        if (done) return;
        const width = video.videoWidth, height = video.videoHeight, seconds = video.duration;
        if (!width || !height) return finish(null);
        let frameTaken = false;
        function capture() {
          if (done || frameTaken) return;
          frameTaken = true;
          const canvas = document.createElement('canvas');
          const scale = Math.min(1,800/Math.max(width,height));
          canvas.width = Math.max(1,Math.round(width*scale));
          canvas.height = Math.max(1,Math.round(height*scale));
          const meta = {width,height,seconds};
          try {
            canvas.getContext('2d').drawImage(video,0,0,canvas.width,canvas.height);
            canvas.toBlob(blob => finish({...meta,blob}),'image/webp',.76);
          } catch { finish(meta); }
        }
        if (!Number.isFinite(seconds) || seconds < .3) capture();
        else {
          video.onseeked = capture;
          video.currentTime = Math.min(seconds*.12,1);
        }
      };
      video.src = url;
    });
  }
  window.MenteaUpload = {task,inspect,telegramLimit};
})();
