import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { FullConfig } from "@playwright/test";

// Compila en `next dev` solo las rutas que visitan los specs de esta corrida, una vez y en serie.
// En frío y en paralelo, la compilación más las llamadas al PocketBase por el túnel superan los timeouts.
// ponytail: rutas sacadas por regex de los literales "/..." de cada spec; una ruta armada en runtime
// sin literal no se calienta y paga su compilación en el test (cubierto por `retries: 1`).
const ROUTE_LITERAL = /["'`](\/(?!\/|api\/)[^"'`\s]*)/g;

// Filtros por archivo de `playwright test` (regex, con `:línea` opcional). Un argumento que no coincide con
// ningún spec se descarta: así los valores de flags (`--output x`, `--workers 1`) no cuentan como filtro.
function selectedSpecs(dir: string): string[] {
  const all = readdirSync(dir).filter((f) => f.endsWith(".spec.ts"));
  const filters = process.argv
    .slice(process.argv.indexOf("test") + 1)
    .filter((arg) => !arg.startsWith("-"))
    .map((arg) => arg.replace(/:\d+(:\d+)?$/, "").replace(/\\/g, "/").replace(/^\.\//, ""))
    .flatMap((arg) => { try { return [new RegExp(arg)]; } catch { return []; } })
    .filter((re) => all.some((f) => re.test(`e2e/${f}`)));
  if (!filters.length) return all;
  return all.filter((f) => filters.some((re) => re.test(`e2e/${f}`)));
}

function routesOf(dir: string, file: string): string[] {
  const source = readFileSync(path.join(dir, file), "utf8");
  return [...source.matchAll(ROUTE_LITERAL)]
    .map(([, raw]) => raw.split(/\$\{|[?#]/)[0])
    .filter((route) => /^\/[\w./-]*$/.test(route) && !/\.\w{2,4}$/.test(route));
}

export default async function warmup(config: FullConfig) {
  const dir = config.projects[0].testDir;
  const specs = selectedSpecs(dir);
  const routes = [...new Set(specs.flatMap((f) => routesOf(dir, f)))];
  console.log(`[warmup] ${specs.length} spec(s), ${routes.length} ruta(s): ${routes.join(" ")}`);
  for (const route of routes) {
    await fetch(`http://localhost:3100${route}`, { signal: AbortSignal.timeout(120_000) }).catch(() => undefined);
  }
}
