"""Cache public gallery, admin and carousel WebPs. Run from the repo root with Python 3 and curl."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import hashlib, json, re, subprocess
from urllib.parse import quote

folder = Path("assets/images/preview")
folder.mkdir(parents=True, exist_ok=True)
prefix = "https://cloudflare-imgbed-bnw.pages.dev/file/"
covers = set()
admin_covers = set()
local_covers = set()
excluded = set()
for post in Path("content/notes").glob("*.md"):
    parts = post.read_text(encoding="utf-8-sig").split("---", 2)
    if len(parts) != 3:
        continue
    meta = parts[1]
    if re.search(r"""(?im)^(?:draft|hidden):[ \t]*['"]?true['"]?[ \t]*(?:#.*)?$""", meta):
        excluded.add(post.name)
        continue
    local = re.search(r"(?m)^(?:thumbnail|cover|image): *(/assets/images/[\w./-]+\.webp)\s*$", meta)
    if local:
        path = Path(local[1].lstrip("/"))
        if path.is_file() and path.resolve().is_relative_to(Path("assets/images").resolve()):
            local_covers.add(local[1])
    m = re.search(r"(?m)^thumbnail: *(https://\S+)", meta)
    if not m or not m[1].startswith((prefix, "https://i.ibb.co/")):
        continue
    admin_covers.add(m[1])
    if m[1].startswith(prefix) and re.search(r"(?m)^(?:  - 插画\s*$|gallery_tags:)", meta):
        covers.add(m[1])
slides = {s["src"] for s in json.loads(Path("content/carousel.json").read_text("utf8"))["slides"]
          if s.get("file") not in excluded and s.get("src", "").startswith(prefix)}

def cover_ratio(path):
    """Use the cached WebP canvas size so the feed reserves space before lazy loading."""
    with Path(path.lstrip("/")).open("rb") as image:
        header = image.read(30)
    kind = header[12:16]
    if kind == b"VP8 ":
        w = int.from_bytes(header[26:28], "little") & 0x3fff
        h = int.from_bytes(header[28:30], "little") & 0x3fff
    elif kind == b"VP8X":
        w = 1 + int.from_bytes(header[24:27], "little")
        h = 1 + int.from_bytes(header[27:30], "little")
    elif kind == b"VP8L":
        size = int.from_bytes(header[21:25], "little")
        w, h = 1 + (size & 0x3fff), 1 + ((size >> 14) & 0x3fff)
    else:
        return None
    return f"{w}/{h}" if w and h else None

def cache(job):
    url, w, q = job
    src = "https://wsrv.nl/?url=" + quote(url, safe="~()*!.'-") + f"&w={w}&output=webp&q={q}"
    path = folder / (hashlib.sha256(src.encode()).hexdigest()[:20] + ".webp")
    if not path.exists():
        result = subprocess.run(["curl", "-fsS", "--max-time", "25", "--retry", "1", src], capture_output=True)
        data = result.stdout
        if result.returncode or data[:4] != b"RIFF" or data[8:12] != b"WEBP" or int.from_bytes(data[4:8],"little")+8 != len(data):
            print("Failed:", ascii(url), result.stderr[:100],flush=True)
            return None
        path.write_bytes(data)
    return url, "/" + path.as_posix()

for urls, width, quality, page in [(covers,480,85,"gallery/index.html"), (slides,1280,90,"index.html")]:
    with ThreadPoolExecutor(5) as pool:
        entries = dict(item for item in pool.map(cache, [(u,width,quality) for u in sorted(urls)]) if item)
    print(page,len(entries),"/",len(urls),flush=True)
    if len(entries) < len(urls):
        raise SystemExit("Retry to cache missing files before updating the map.")
    if page == "gallery/index.html":
        # Journal covers are optional. A missing preview falls back to the original in Decap.
        admin_entries = entries.copy()
        with ThreadPoolExecutor(5) as pool:
            extra = [(u, width, quality) for u in sorted(admin_covers - covers)]
            admin_entries.update(item for item in pool.map(cache, extra) if item)
        print("admin/previews.json", len(admin_entries), "/", len(admin_covers), flush=True)
        Path("admin/previews.json").write_text(json.dumps(admin_entries, ensure_ascii=False, indent=2) + "\n", encoding="utf8")
        cover_paths = {**admin_entries, **{path: path for path in local_covers}}
        ratios = {url: cover_ratio(path) for url, path in sorted(cover_paths.items())}
    target = Path(page)
    html = target.read_text("utf8")
    raw = json.dumps(entries, ensure_ascii=False, indent=2).replace("<",r"\u003c")
    updated, n = re.subn(r"(?s)(const localPreviews = )\{.*?\}(; // generated previews)",lambda m:m[1]+raw+m[2],html)
    if n != 1:
        raise SystemExit("Missing preview map in " + page)
    if page == "index.html":
        raw = json.dumps(ratios, ensure_ascii=False, indent=2).replace("<",r"\u003c")
        updated, n = re.subn(r"(?s)(const coverRatios = )\{.*?\}(; // generated ratios)",
                             lambda m: m[1] + raw + m[2], updated)
        if n != 1:
            raise SystemExit("Missing cover ratios in " + page)
    eol = "\r\n" if b"\r\n" in target.read_bytes() else "\n"
    target.write_bytes(updated.replace("\n", eol).encode("utf8"))
