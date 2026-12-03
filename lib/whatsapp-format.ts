// Formato de texto de WhatsApp: *negrita*, _cursiva_, ~tachado~, `código` y ```monoespaciado```.
// Parser puro (sin React ni HTML): devuelve un árbol que la vista renderiza con elementos, nunca con innerHTML.
// Como WhatsApp, un marcador solo abre en límite de palabra (inicio o carácter no alfanumérico antes) y con texto pegado;
// solo cierra con texto pegado antes y fin o carácter no alfanumérico después. Las URLs y los emails no se tocan.

export type WaNode =
  | { type: "text"; text: string }
  | { type: "bold" | "italic" | "strike"; children: WaNode[] }
  | { type: "code" | "mono"; text: string };

const INLINE = { "*": "bold", _: "italic", "~": "strike" } as const;
const ALNUM = /[\p{L}\p{N}]/u;
const SPACE = /\s/;
const LINK = /(?:https?:\/\/|www\.)\S+|[^\s@]+@[^\s@]+\.[^\s@]+/uy;

const isAlnum = (char: string | undefined) => char !== undefined && ALNUM.test(char);

function closing(text: string, from: number, marker: string): number {
  for (let j = from; j < text.length; j += 1) {
    if (text[j] === "\n") return -1;
    if (text[j] !== marker) continue;
    if (SPACE.test(text[j - 1] ?? " ")) continue;
    if (isAlnum(text[j + 1])) continue;
    return j;
  }
  return -1;
}

export function parseWhatsAppFormat(text: string): WaNode[] {
  const nodes: WaNode[] = [];
  let plain = "";
  const flush = () => { if (plain) { nodes.push({ type: "text", text: plain }); plain = ""; } };
  let i = 0;
  while (i < text.length) {
    const char = text[i];
    const boundary = !isAlnum(text[i - 1]);
    if (boundary) {
      LINK.lastIndex = i;
      const link = LINK.exec(text);
      if (link) { plain += link[0]; i += link[0].length; continue; }
    }
    if (boundary && text.startsWith("```", i)) {
      const end = text.indexOf("```", i + 3);
      const body = end > -1 ? text.slice(i + 3, end).replace(/^\n|\n$/g, "") : "";
      if (body.trim() && !isAlnum(text[end + 3])) {
        flush();
        nodes.push({ type: "mono", text: body });
        i = end + 3;
        continue;
      }
    }
    if (boundary && (char in INLINE || char === "`")) {
      const next = text[i + 1];
      if (next !== undefined && next !== char && !SPACE.test(next)) {
        const end = closing(text, i + 2, char);
        if (end > -1) {
          flush();
          const inner = text.slice(i + 1, end);
          nodes.push(char === "`" ? { type: "code", text: inner } : { type: INLINE[char as keyof typeof INLINE], children: parseWhatsAppFormat(inner) });
          i = end + 1;
          continue;
        }
      }
    }
    plain += char;
    i += 1;
  }
  flush();
  return nodes;
}
