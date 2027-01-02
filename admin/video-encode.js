/* The file stays local until upload. Load the optional indexing code only for compression. */
(function () {
  'use strict';
  const H264 = 'video/mp4;codecs=avc1.42E028';
  const AAC = H264 + ',mp4a.40.2';
  const bitrate = 1400000;
  const available = () => !!(window.MediaRecorder && MediaRecorder.isTypeSupported?.(AAC) &&
    MediaRecorder.isTypeSupported(H264) && HTMLCanvasElement.prototype.captureStream &&
    HTMLVideoElement.prototype.captureStream && HTMLVideoElement.prototype.requestVideoFrameCallback);

  // Chrome MediaRecorder writes unindexed fragments. Copy the already encoded packets
  // into a seekable MP4 without encoding a second time. Only handles our own AVC/AAC.
  // Mediabunny 1.66.8 (MPL 2.0) https://github.com/Vanilagy/mediabunny/tree/v1.66.8
  async function fastStart(file, library, signal) {
    signal?.throwIfAborted();
    const { Input, MP4, BlobSource, Output, BufferTarget, Mp4OutputFormat,
      EncodedAudioPacketSource, EncodedVideoPacketSource, EncodedPacketSink } = library;
    const input = new Input({formats:[MP4],source:new BlobSource(file)});
    let output;
    try {
      const target = new BufferTarget();
      output = new Output({target,format:new Mp4OutputFormat({fastStart:'in-memory'})});
      const copies = [];
      for (const track of await input.getTracks()) {
        const codec = await track.getCodec();
        let source;
        if (track.isVideoTrack() && codec === 'avc') {
          source = new EncodedVideoPacketSource(codec);
          output.addVideoTrack(source,{rotation:await track.getRotation()});
        } else if (track.isAudioTrack() && codec === 'aac') {
          source = new EncodedAudioPacketSource(codec);
          output.addAudioTrack(source);
        } else return file;
        copies.push(async () => {
          const meta = {decoderConfig:await track.getDecoderConfig()};
          let first = true;
          for await (const packet of new EncodedPacketSink(track).packets()) {
            signal?.throwIfAborted();
            await source.add(packet,first ? meta : undefined);
            first = false;
          }
          source.close();
        });
      }
      signal?.throwIfAborted();
      await output.start();
      await Promise.all(copies.map(copy => copy()));
      signal?.throwIfAborted();
      await output.finalize();
      signal?.throwIfAborted();
      return new File([target.buffer],file.name,{type:'video/mp4',lastModified:file.lastModified});
    } finally {
      input.dispose();
      if (output?.state === 'started') await output.cancel().catch(() => {});
    }
  }

  async function compress(file, {signal, onProgress} = {}) {
    const cancel = () => new DOMException('已取消本地压缩', 'AbortError');
    if (signal?.aborted) throw cancel();
    if (!available()) throw new Error('浏览器不支持本地 MP4 压缩，请使用原文件');
    if (!(file instanceof File) || !file.size) throw new Error('请选择本地视频文件');
    if (document.hidden) throw new Error('请保持当前页面在前台，再开始压缩');
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    const tracks = new Set();
    const canvas = document.createElement('canvas');
    let recorder, url, frameId, timer, muxTimer, rejectTask, progress = 0;
    const indexing = new AbortController();
    const interruption = new Promise((_, reject) => { rejectTask = reject; });
    const fail = message => rejectTask(new Error(message));
    const abort = () => rejectTask(cancel());
    const background = () => { if (document.hidden) fail('已停止压缩，请保持页面在前台并重试'); };
    const guard = task => Promise.race([task, interruption]);
    const watchdog = () => {
      clearTimeout(timer);
      timer = setTimeout(() => fail('本地转码超时，请使用原文件或换用其他浏览器'), 15000);
    };
    const once = (target, event) => new Promise(resolve => target.addEventListener(event, resolve, {once:true}));
    const read = async blob => {
      watchdog();
      const loaded = once(video, 'loadeddata');
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(blob);
      video.src = url;
      await guard(loaded);
      if (!video.videoWidth || !video.videoHeight || !Number.isFinite(video.duration) || !video.duration)
        throw new Error('无法读取视频画面或时长，请使用原文件');
      const stream = video.captureStream();
      stream.getTracks().forEach(t => tracks.add(t));
      return stream;
    };
    const report = value => {
      if (value >= progress) { progress = value; onProgress?.(value); }
    };
    video.onerror = () => fail('浏览器无法读取这段视频，请保留原文件');
    signal?.addEventListener('abort', abort, {once:true});
    document.addEventListener('visibilitychange', background);
    try {
      report(0);
      const source = await read(file);
      const audio = source.getAudioTracks();
      const duration = video.duration;
      if (audio.length > 1 || (!audio.length && video.webkitAudioDecodedByteCount > 0))
        throw new Error('无法保证保留全部音轨，请使用原文件');
      if (file.size * 8 <= duration * (bitrate + (audio.length ? 128000 : 0))) {
        report(1);
        return file;
      }
      // Avoid buffering another full copy of large clips on memory-constrained devices.
      const muxer = duration < 140 && /^https?:$/.test(location.protocol)
        ? import('/admin/vendor/mediabunny-1.66.8.mjs').catch(() => null) : null;
      const scale = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
      const even = n => Math.max(2, Math.round(n * scale / 2) * 2);
      canvas.width = even(video.videoWidth);
      canvas.height = even(video.videoHeight);
      const ctx = canvas.getContext('2d', {alpha:false});
      // Probe a decoded frame on each side of the conversion. A codec can
      // report dimensions and duration even if the captured frames were black.
      const sample = document.createElement('canvas');
      sample.width = sample.height = 12;
      const probe = sample.getContext('2d', {willReadFrequently:true});
      function visible(image) {
        probe.drawImage(image, 0, 0, 12, 12);
        const data = probe.getImageData(0, 0, 12, 12).data;
        for (let i = 0; i < data.length; i += 4) {
          if (Math.max(data[i], data[i+1], data[i+2]) > 18) return true;
        }
        return false;
      }
      let visibleAt = -1, nextSample = 0;
      function draw() {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        if (visibleAt < 0 && video.currentTime >= nextSample) {
          if (visible(canvas)) visibleAt = video.currentTime;
          nextSample = video.currentTime + .25;
        }
      }
      draw();
      const output = canvas.captureStream(30);
      output.getTracks().forEach(t => tracks.add(t));
      audio.forEach(t => output.addTrack(t));
      const parts = [];
      recorder = new MediaRecorder(output, {
        mimeType:audio.length ? AAC : H264, videoBitsPerSecond:bitrate, audioBitsPerSecond:128000
      });
      recorder.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
      recorder.onerror = () => fail('浏览器视频编码失败，请保留原文件');
      const stopped = once(recorder, 'stop');
      const ended = once(video, 'ended');
      let frames = 0;
      function tick() {
        try {
          draw();
          frames++;
          watchdog();
          report(Math.min(.98, video.currentTime / duration * .98));
          frameId = video.requestVideoFrameCallback(tick);
        } catch { fail('读取视频帧失败，请保留原文件'); }
      }
      recorder.start(1000);
      draw();
      frameId = video.requestVideoFrameCallback(tick);
      await guard(video.play());
      await guard(ended);
      video.cancelVideoFrameCallback(frameId);
      if (visibleAt < 0) throw new Error('没有读到可见画面，请保留原文件');
      if (!frames || (!audio.length && video.webkitAudioDecodedByteCount > 0))
        throw new Error('画面或音轨不完整，请保留原文件');
      if (recorder.state !== 'inactive') recorder.stop();
      await guard(stopped);
      let result = new File(parts, file.name.replace(/\.[^.]+$/, '') + '-轻量.mp4',
        {type:'video/mp4', lastModified:file.lastModified});
      if (!result.size) throw new Error('未生成有效的视频，请保留原文件');
      if (muxer && result.size < 24 * 1024 ** 2) {
        // Keep a usable recording if the optional bundle is offline or slow to arrive.
        const timeout = new Promise(resolve => { muxTimer = setTimeout(resolve,3500); });
        const library = await guard(Promise.race([muxer,timeout]));
        clearTimeout(muxTimer);
        if (library) {
          watchdog();
          // A mux error still permits validating the recording. Keep interruption outside
          // the fallback so cancellation or a hidden tab always stops the whole job.
          result = await guard(fastStart(result,library,indexing.signal).catch(() => result));
        }
      }
      const check = await read(result);
      if (check.getAudioTracks().length !== audio.length || video.videoWidth !== canvas.width ||
          video.videoHeight !== canvas.height || Math.abs(video.duration - duration) > Math.max(.35, duration * .035))
        throw new Error('转码后画面、时长或音轨异常，请保留原文件');
      if (!visible(video)) {
        const target = Math.min(visibleAt + .1, video.duration * .98);
        const seeked = once(video, 'seeked');
        video.currentTime = target;
        await guard(seeked);
        if (!visible(video)) throw new Error('压缩后未检测到可见画面，请保留原文件');
      }
      report(1);
      return result.size < file.size ? result : file;
    } catch (err) {
      if (signal?.aborted) throw cancel();
      if (err instanceof Error && /[\u4e00-\u9fff]/.test(err.message)) throw err;
      throw new Error('本地压缩失败，请使用原文件或更换浏览器');
    } finally {
      clearTimeout(timer);
      clearTimeout(muxTimer);
      indexing.abort();
      signal?.removeEventListener('abort', abort);
      document.removeEventListener('visibilitychange', background);
      if (frameId != null) video.cancelVideoFrameCallback(frameId);
      if (recorder && recorder.state !== 'inactive') recorder.stop();
      tracks.forEach(t => t.stop());
      video.onerror = null;
      video.pause();
      video.removeAttribute('src');
      video.load();
      if (url) URL.revokeObjectURL(url);
      canvas.width = canvas.height = 0;
    }
  }
  window.MenteaEncode = {available, compress};
})();
