// Decap reads and writes the repository directly. These checks apply only to
// the public site, including the per-file fallback for a failed bundle.
export function isNote(path) {
  return /^content\/notes\/.+\.mdx?$/i.test(path);
}

export function isSuppressed(path, text) {
  if (!isNote(path)) return false;
  // Only top-level fields at the very beginning, never Markdown or nested YAML.
  const frontmatter = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)^---[ \t]*\r?$/m.exec(text);
  if (!frontmatter || frontmatter.index !== 0) return false;
  return /^(?:draft|hidden)[ \t]*:[ \t]*(true|"true"|'true')[ \t]*(?:#.*)?\r?$/im.test(frontmatter[1]);
}

export function isPublicFile(path, body) {
  if (!isNote(path)) return true;
  const file = JSON.parse(body);
  if (file.encoding !== 'base64' || typeof file.content !== 'string') return false;
  const bytes = Uint8Array.from(atob(file.content), c => c.charCodeAt(0));
  return !isSuppressed(path, new TextDecoder().decode(bytes));
}

// The REST directory listing has no frontmatter. Fetch all note headers in
// one request and return only the fields used by listPostFiles().
export async function listPublicNotes(token, ref) {
  const query = `query Notes($expr: String!) {
    repository(owner: "mentea555", name: "myfirstweb") {
      object(expression: $expr) {
        ... on Tree { entries { name type object { ... on Blob { text } } } }
      }
    }
  }`;
  const r = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
      'User-Agent': 'mentea-web-proxy'
    },
    body: JSON.stringify({ query, variables: { expr: ref + ':content/notes' } })
  });
  if (!r.ok) throw new Error('github ' + r.status);
  const result = await r.json();
  const entries = result.data?.repository?.object?.entries;
  if (result.errors || !Array.isArray(entries)) throw new Error('notes unavailable');
  const files = [];
  for (const entry of entries) {
    const path = 'content/notes/' + entry.name;
    if (entry.type !== 'blob' || !isNote(path) || typeof entry.object?.text !== 'string') continue;
    if (!isSuppressed(path, entry.object.text)) files.push({ type: 'file', name: entry.name, path });
  }
  return files;
}
