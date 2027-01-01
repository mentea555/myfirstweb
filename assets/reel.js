// Homepage and CMS share the same Markdown and image selection rules.
(function (root) {
    'use strict';
    const max = 20;
    function unquote(v) {
      const s = String(v).trim();
      if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
        return s.slice(1, -1);
      }
      return s;
    }

    function parseFrontmatter(raw) {
      const text = raw.replace(/^\uFEFF/, '');
      const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
      if (!m) return { data: {}, body: text };

      const data = {};
      let currentKey = null;

      for (const line of m[1].split(/\r?\n/)) {
        // YAML 列表项：  - 项目
        const listItem = line.match(/^\s+-\s+(.*)$/);
        if (listItem && currentKey) {
          if (!Array.isArray(data[currentKey])) data[currentKey] = [];
          data[currentKey].push(unquote(listItem[1]));
          continue;
        }
        const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
        if (!kv) continue;

        currentKey = kv[1];
        const val = kv[2].trim();

        if (val === '') {
          data[currentKey] = '';
        } else if (/^\[.*\]$/.test(val)) {
          data[currentKey] = val.slice(1, -1).split(',').map((s) => unquote(s)).filter(Boolean);
        } else {
          data[currentKey] = unquote(val);
        }
      }
      return { data, body: text.slice(m[0].length) };
    }

    function collectPostImages(post) {
      const out = [];
      const push = (u) => {
        const s = String(u == null ? '' : u).trim();
        if (!s) return;
        if (/^(javascript|data|vbscript):/i.test(s)) return;
        if (out.indexOf(s) !== -1) return;
        out.push(s);
      };
      push(post.cover);
      // ![说明](地址) 或 ![说明](<地址>)
      const re = /!\[[^\]]*\]\(\s*(<[^>\s]+>|[^)\s]+)/g;
      const body = String(post.body || '');
      let m;
      while ((m = re.exec(body))) push(String(m[1]).replace(/^<|>$/g, ''));
      return out;
    }


    function photos(post) {
      return collectPostImages(post).map(src => ({
        src, file: post.filename, title: post.title || '', date: post.date || ''
      }));
    }

    function resolve(posts, config = {}) {
      const live = (posts || []).filter(p => p && ![p.hidden, p.draft].some(v => String(v).trim().toLowerCase() === 'true'));
      // Missing field means pre-migration data. An intentional [] hides the section.
      if (!Array.isArray(config.slides)) {
        const limit = Math.max(1, Math.min(max, Number(config.slide_limit) || 8));
        return live.filter(p => p.carousel).flatMap(photos).slice(0, limit);
      }
      const files = new Map(live.map(p => [p.filename, p]));
      const used = new Set();
      const result = [];
      for (const ref of config.slides) {
        const post = ref && files.get(ref.file);
        if (!post || used.has(ref.src) || !collectPostImages(post).includes(ref.src)) continue;
        used.add(ref.src);
        result.push({src: ref.src, file: ref.file, title: post.title || '', date: post.date || ''});
        if (result.length === max) break;
      }
      return result;
    }
    root.MenteaReel = { max, parseFrontmatter, photos, resolve };
})(globalThis);
