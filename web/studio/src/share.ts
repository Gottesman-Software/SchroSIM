// Permalinks: the whole circuit (a Studio snapshot) and the seed travel in the URL fragment,
// deflate-compressed and base64url-encoded, so a link reproduces a circuit without a server.
// Format: #c=<version>.<base64url(deflate-raw(JSON))>

const VERSION = "1";

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  void writer.write(data as BufferSource);
  void writer.close();
  return new Uint8Array(await new Response(stream.readable).arrayBuffer());
}

function toBase64Url(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array {
  const s = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export interface SharedCircuit { snapshot: unknown; seed?: number }

export async function encodeShare(shared: SharedCircuit): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(shared));
  return `${VERSION}.${toBase64Url(await pipe(bytes, new CompressionStream("deflate-raw")))}`;
}

export async function decodeShare(token: string): Promise<SharedCircuit> {
  const dot = token.indexOf(".");
  if (dot < 0 || token.slice(0, dot) !== VERSION) throw new Error("unsupported link version");
  const bytes = await pipe(fromBase64Url(token.slice(dot + 1)), new DecompressionStream("deflate-raw"));
  const parsed = JSON.parse(new TextDecoder().decode(bytes)) as SharedCircuit;
  if (!parsed || typeof parsed !== "object" || !("snapshot" in parsed)) throw new Error("link has no circuit");
  return parsed;
}

/** The `c` token of a URL fragment such as `#c=1.abc`, or null. */
export function shareToken(hash: string): string | null {
  const m = /(?:^#|&)c=([^&]+)/.exec(hash);
  return m ? m[1] : null;
}
