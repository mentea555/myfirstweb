// Short public clips only. The build cache is private to Vercel, never a publishing source.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, mkdtempSync, existsSync, cpSync,
  copyFileSync, chmodSync, statSync, rmSync, renameSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isSuppressed } from '../lib/public-notes.js';

const MB = 1024 ** 2;
const digest = data => createHash('sha256').update(data).digest('hex');
const marker = '/* public-clips */ {}';
const posterMarker = '/* public-posters */ {}';
const version = '540-v1';
const clipPattern = /^video:[ \t]*(['"]?)(https:\/\/cloudflare-imgbed-bnw\.pages\.dev\/file\/(\d{10,16})_clip-\d{10,16}\.mp4)\1[ \t]*\r?$/m;

const posterPattern = /^thumbnail:[ \t]*(['"]?)(https:\/\/cloudflare-imgbed-bnw\.pages\.dev\/file\/\d{10,16}_poster-\d{10,16}\.(?:webp|png))\1[ \t]*\r?$/m;

function publicMedia(root) {
  const clips = new Map();
  const covers = new Map();
  for (const file of readdirSync(join(root, 'content/notes'))) {
    if (!/\.mdx?$/i.test(file)) continue;
    const path = 'content/notes/' + file;
    const text = readFileSync(join(root, path), 'utf8');
    const header = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)^---[ \t]*\r?$/m.exec(text);
    if (!header || header.index !== 0 || isSuppressed(path, text)) continue;
    // Skip ambiguous flags, duplicate fields and any URLs outside our own upload namespace.
    const fields = header[1];
    if (/^(?:draft|hidden)\s*:(?![ \t]*(?:false|"false"|'false')[ \t]*(?:#.*)?\r?$)/im.test(fields)) continue;
    if (fields.match(/^video:/gm)?.length !== 1) continue;
    const match = clipPattern.exec(fields);
    if (!match) continue;
    clips.set(match[2], Number(match[3]));
    const poster = posterPattern.exec(fields);
    if (poster && fields.match(/^thumbnail:/gm)?.length === 1) covers.set(match[2], poster[2]);
  }
  const urls = [...clips].sort((a,b) => b[1] - a[1]).slice(0,12).map(([url]) => url);
  return {urls, covers};
}

export function publicClips(root) {
  return publicMedia(root).urls;
}

// Copy the author's exact small cover. Never derive a still from a different frame
// or override an edited thumbnail when the CMS changes ahead of a deployment.
async function copyPoster(url, cache, dir) {
  const ext = url.endsWith('.webp') ? '.webp' : '.png';
  const cached = join(cache, digest(url).slice(0,24) + ext);
  const limit = 256 * 1024;
  const data = existsSync(cached) ? readFileSync(cached) : await download(url, limit, 4000);
  const valid = ext === '.webp'
    ? data.toString('ascii',0,4) === 'RIFF' && data.toString('ascii',8,12) === 'WEBP' &&
      data.readUInt32LE(4) + 8 === data.length
    : data.subarray(0,8).toString('hex') === '89504e470d0a1a0a' && data.toString('ascii',12,16) === 'IHDR';
  if (!valid || data.length > limit) throw new Error('Invalid cover');
  if (!existsSync(cached)) writeFileSync(cached, data);
  const name = digest(data).slice(0,24) + ext;
  writeFileSync(join(dir, name), data);
  return '/assets/streams/' + name;
}

async function download(url, limit, timeout) {
  const response = await fetch(url, {
    redirect:'error', signal:AbortSignal.timeout(timeout), headers:{'User-Agent':'MenteaWeb/1.0'}
  });
  const size = Number(response.headers.get('content-length'));
  if (response.status !== 200 || !size || size > limit) {
    await response.body?.cancel();
    throw new Error('Unexpected response or size (' + response.status + ', ' + size + ')');
  }
  const data = Buffer.from(await response.arrayBuffer());
  if (data.length !== size) throw new Error('Incomplete download');
  return data;
}

async function encoder(temp) {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  if (process.platform !== 'linux' || process.arch !== 'x64') return 'ffmpeg';
  // Pinned imageio-ffmpeg wheel from PyPI. Extract just FFmpeg, outside the web root.
  const wheel = await download('https://files.pythonhosted.org/packages/5d/14/3b70aad546d18016d41ab45f41046ea0ab857a9b353fdf12f3f07a7a6f15/imageio_ffmpeg-0.8.2-py3-none-manylinux_2_28_x86_64.whl', 80*MB, 20000);
  if (digest(wheel) !== '4749aa8d7c46c0c194373e97d0dba0b8cee66cd1c4fcea84a91ac37d46f79dc1')
    throw new Error('Invalid encoder package');
  const archive = join(temp, 'encoder.zip');
  writeFileSync(archive, wheel);
  execFileSync('unzip', ['-qj',archive,'imageio_ffmpeg/binaries/ffmpeg-*','-d',temp], {timeout:8000});
  const binary = join(temp, readdirSync(temp).find(name => name.startsWith('ffmpeg-')));
  chmodSync(binary, 0o700);
  return binary;
}

export function encode(binary, input, output, timeout, saver = false) {
  const [long,short] = saver ? [640,360] : [960,540];
  const scale = "scale='min(iw,if(gte(iw,ih),"+long+","+short+"))':'min(ih,if(gte(iw,ih),"+short+","+long+"))':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1";
  execFileSync(binary, [
    '-nostdin','-hide_banner','-loglevel','error','-xerror','-y',
    '-protocol_whitelist','file','-f','mov','-threads','2','-i',input,
    '-map','0:v:0','-map','0:a:0?','-map_metadata','-1','-map_chapters','-1',
    '-vf',scale,'-c:v','libx264','-threads','2','-pix_fmt','yuv420p','-c:a','aac',
    ...(saver ? ['-preset','medium','-tune','animation','-crf','28','-maxrate','146k','-bufsize','156k',
      '-fpsmax','24','-g','60','-ac','1','-ar','24000','-b:a','32k'] :
      ['-preset','veryfast','-crf','26','-maxrate','640k','-bufsize','800k',
       '-fpsmax','30','-g','48','-ac','2','-b:a','72k']),
    '-movflags','+faststart',output
  ], {timeout, killSignal:'SIGKILL', windowsHide:true, env:{PATH:process.env.PATH,SystemRoot:process.env.SystemRoot}});
}

export async function prepare(root, out = root) {
  const {urls:clips, covers} = publicMedia(root);
  if (!clips.length) return {};
  const cache = join(root,'.vercel/cache/clips',version);
  const dir = join(out,'assets/streams');
  const temp = mkdtempSync(join(tmpdir(),'mentea-'));
  const index = {};
  const posters = {};
  const deadline = Date.now() + 75000;
  let binary, bytes = 0;
  try {
    mkdirSync(cache,{recursive:true});
    mkdirSync(dir,{recursive:true});
    for (const url of clips) {
      const poster = covers.get(url);
      if (poster && !posters[poster] && Date.now() < deadline) {
        try {
          posters[poster] = await copyPoster(poster,cache,dir);
        } catch {
          console.warn('Cover unavailable, retaining original');
        }
      }
      const id = digest(url).slice(0,24);
      const input = join(temp,'source.mp4');
      let source;
      for (const mode of ['saver','light']) {
        const cached = join(cache, id + (mode==='saver'?'-360':'') + '.mp4');
        try {
          if (!existsSync(cached)) {
            if (Date.now() >= deadline) continue;
            binary ??= encoder(temp);
            const ffmpeg = await binary;
            if (!source) {
              source = await download(url, 24*MB, 16000);
              if (source.toString('ascii',4,8) !== 'ftyp') break;
              writeFileSync(input,source);
            }
            const output = join(temp,'small.mp4');
            encode(ffmpeg,input,output,Math.max(1000,Math.min(30000,deadline-Date.now())),mode==='saver');
            const size = statSync(output).size;
            if (size < 1024 || size > 12*MB || size >= source.length) continue;
            copyFileSync(output, cached + '.part');
            renameSync(cached + '.part',cached);
          }
          const data = readFileSync(cached);
          if (bytes + data.length > 48*MB) continue;
          const name = digest(data).slice(0,24) + '.mp4';
          writeFileSync(join(dir,name),data);
          (index[url] ??= {})[mode] = '/assets/streams/' + name;
          bytes += data.length;
        } catch (error) {
          console.warn('Clip skipped, retaining original:',error.message.split('\n')[0]);
        }
      }
    }
    // Only the generated deployment contains the lookup. No extra browser request.
    const script = join(out,'assets/video.js');
    const js = readFileSync(script,'utf8');
    if (!js.includes(marker) || !js.includes(posterMarker)) throw new Error('Missing video lookup marker');
    writeFileSync(script,js.replace(marker,JSON.stringify(index)).replace(posterMarker,JSON.stringify(posters)));
    console.log('Prepared',Object.keys(index).length,'public clips,',bytes,'bytes');
    return index;
  } finally {
    rmSync(temp,{recursive:true,force:true});
  }
}

// Self-host the pinned muxer only in the editor. Verify cached bytes on every build
// so a corrupt cache or package can never provide code to an author's session.
export async function editorMuxer(out, cache) {
  const bundle = 'mediabunny-1.66.8';
  const sha256 = 'e3792bdb58f6ea8de3d74a30b380057661a7621447a54df21090a0b3c8da8d8b';
  const target = join(out,'admin/vendor/'+bundle+'.mjs');
  const cached = cache && join(cache,bundle+'.mjs');
  if (cached && existsSync(cached)) {
    const data = readFileSync(cached);
    if (digest(data) === sha256) return writeFileSync(target,data);
  }
  const response = await fetch('https://registry.npmjs.org/mediabunny/-/'+bundle+'.tgz',
    {redirect:'error',signal:AbortSignal.timeout(12000)});
  if (!response.ok) throw new Error('Cannot fetch muxer');
  const pkg = Buffer.from(await response.arrayBuffer());
  if (createHash('sha512').update(pkg).digest('base64') !== '/1FZuI/nWLOxvDSNTyTh5dYaVenQvAzfBm3c+jkVCiaPeuR1rSoEKS5plM8l8cJxp2TLD3BhNNtYVp4lHkh4Og==')
    throw new Error('Unexpected muxer package');
  const js = execFileSync('tar',['-xzOf','-','package/dist/bundles/mediabunny.min.mjs'],
    {input:pkg,timeout:8000,maxBuffer:2*MB,windowsHide:true});
  if (digest(js) !== sha256) throw new Error('Unexpected muxer bundle');
  writeFileSync(target,js);
  if (cached) {
    mkdirSync(cache,{recursive:true});
    writeFileSync(cached,js);
  }
}

export async function build(root) {
  const out = join(root,'public');
  // Keep the build cache, functions, unpublished Markdown and tooling out of the static output.
  for (const item of ['about','admin','assets','card','content','gallery','favicon.ico','index.html']) {
    cpSync(join(root,item),join(out,item),{
      recursive:true,
      filter:path => path !== join(root,'content/notes') && path !== join(root,'assets/streams')
    });
  }
  await Promise.all([
    prepare(root,out).catch(error => console.warn('Original video fallback:',error.message)),
    editorMuxer(out,join(root,'.vercel/cache/editor')).catch(error => console.warn('Local muxing skipped:',error.message))
  ]);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await build(process.cwd());
}
