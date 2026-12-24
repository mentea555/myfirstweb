"""Build Mentea's Decap 3.16.2 admin bundle. Supply the original dist/decap-cms.js.
Run from repository root: python tools/build-decap.py PATH_TO_ORIGINAL
Refuse unfamiliar versions. Check the publish/duplicate flow before upgrading Decap.
"""
import sys
from pathlib import Path
from hashlib import sha256

src = Path(sys.argv[1]).read_bytes().replace(b"\r\n", b"\n")
if sha256(src).hexdigest() != '06df61bf7ce8723463261f48e34d898aadbbca7d49c792167705e0b0b663be7b':
    raise SystemExit("Expected the original 3.16.2 bundle from commit 6c84047")
code = src.decode('utf8')

def patch(old, new):
    global code
    if code.count(old) != 1:
        raise SystemExit("Unexpected CMS version: " + old[:60])
    code = code.replace(old, new)

# The upstream new -> saved entry -> new route can be batched into a single render.
# Never load an existing record into the draft during that transition. Still
# refresh the entries list, including the newly occupied slug.
patch('function fp(e,t){return async(n,r)=>',
      'function fp(e,t,skipDraft=false){return async(n,r)=>')
patch('entry:t}}}(e,i)),n(up(i))}catch(r)',
      'entry:t}}}(e,i)),skipDraft||n(up(i))}catch(r)')
patch('persistEntry:function(e){return async(t,n)=>',
      'persistEntry:function(e,stayNew=false){return async(t,n)=>')
patch('l.get("slug")!==n&&(await t(fp(e,n)),Vc(e.get("name"),n))',
      'l.get("slug")!==n&&(await t(fp(e,n,stayNew)),stayNew||Vc(e.get("name"),n))')

# Register the duplicate against CREATE_EMPTY_DRAFT *before* creating that draft.
# Its reducer copies content and media into an unsaved record with a new editor key.
# Existing-entry edits and all non-note collections retain their native routes.
patch('await r(i),this.deleteBackup(),t?($c(i.get("name")),n&&u(c.get("entry"))):l&&a&&!o&&s(i,l)',
      '''const stayNew=t&&this.props.newEntry&&i.get("name")==="notes";
await r(i,stayNew);
this.deleteBackup();
if(stayNew){
  if(n)u(c.get("entry"));
  await this.props.createEmptyDraft(i,this.props.location.search);
  window.dispatchEvent(new Event("mentea:new-note"));
}else if(t){
  if(n)u(c.get("entry"));
  $c(i.get("name"));
}else if(l&&a&&!o)s(i,l)''')
Path("admin/vendor/decap-cms-3.16.2-mentea1.js").write_bytes(code.encode('utf8'))
