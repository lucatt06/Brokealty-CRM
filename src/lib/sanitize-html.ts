/**
 * Limpia el HTML del editor de texto enriquecido (contentEditable) antes de guardarlo.
 * Lista blanca: solo etiquetas de formato, sin atributos salvo `href` http(s)/mailto en <a> y
 * `color` hexadecimal en <font>. Todo lo demás (script, img, on*=, style…) se descarta.
 */
const ALLOWED = new Set(["b", "strong", "i", "em", "u", "s", "strike", "ul", "ol", "li", "br", "p", "div", "span", "a", "font"]);
const VOID = new Set(["br"]);

export function sanitizeRichText(html: string | null | undefined): string | null {
  if (!html) return null;
  let out = "";
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>|<!--[\s\S]*?-->|[<>]/g;
  let last = 0;
  let skipUntil: string | null = null;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (!skipUntil) out += html.slice(last, m.index);
    last = re.lastIndex;
    if (m[0] === "<" || m[0] === ">") { if (!skipUntil) out += m[0] === "<" ? "&lt;" : "&gt;"; continue; }
    if (!m[2]) continue; // comentario
    const closing = m[1] === "/";
    const tag = m[2].toLowerCase();
    if (skipUntil) { if (closing && tag === skipUntil) skipUntil = null; continue; }
    if (!closing && (tag === "script" || tag === "style")) { skipUntil = tag; continue; }
    if (!ALLOWED.has(tag)) continue;
    if (closing) { if (!VOID.has(tag)) out += `</${tag}>`; continue; }
    let attrs = "";
    if (tag === "a") {
      const href = /\bhref\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(m[3]);
      const url = (href?.[2] ?? href?.[3] ?? href?.[4] ?? "").trim();
      if (/^(https?:|mailto:)/i.test(url)) attrs = ` href="${url.replace(/"/g, "&quot;")}" target="_blank" rel="noopener noreferrer"`;
    } else if (tag === "font") {
      const color = /\bcolor\s*=\s*["']?(#[0-9a-fA-F]{3,8})\b/i.exec(m[3]);
      if (color) attrs = ` color="${color[1]}"`;
    }
    out += `<${tag}${attrs}>`;
  }
  if (!skipUntil) out += html.slice(last);
  const trimmed = out.trim();
  return trimmed.replace(/<[^>]*>|&nbsp;|\s/g, "") ? trimmed : null;
}
