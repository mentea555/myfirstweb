"""Cache public gallery and carousel WebPs. Run from the repo root with Python 3 and curl."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import hashlib, json, re, subprocess
from urllib.parse import quote

folder = Path("assets/images/preview")
folder.mkdir(parents=True, exist_ok=True)
prefix = "https://cloudflare-imgbed-bnw.pages.dev/file/"
covers = set()
for post in Path("content/notes").glob("*.md"):
    parts = post.read_text(encoding="utf-8-sig").split("---", 2)
    if len(parts) != 3:
        continue
    meta = parts[1]
    if re.search(r"(?m)^draft:\s*true", meta) or not re.search(r"(?m)^(?:  - 插画\s*$|gallery_tags:)", meta):
        continue
    m = re.search(r"(?m)^thumbnail: *(https://\S+)", meta)
    if m and m[1].startswith(prefix):
        covers.add(m[1])
slides = {s["src"] for s in json.loads(Path("content/carousel.json").read_text("utf8"))["slides"]
          if s.get("src", "").startswith(prefix)}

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
    target = Path(page)
    html = target.read_text("utf8")
    raw = json.dumps(entries, ensure_ascii=False, indent=2).replace("<",r"\u003c")
    updated, n = re.subn(r"(?s)(const localPreviews = )\{.*?\}(; // generated previews)",lambda m:m[1]+raw+m[2],html)
    if n != 1:
        raise SystemExit("Missing preview map in " + page)
    eol = "\r\n" if b"\r\n" in target.read_bytes() else "\n"
    target.write_bytes(updated.replace("\n", eol).encode("utf8"))
