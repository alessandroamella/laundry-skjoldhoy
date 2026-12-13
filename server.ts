import { MieleLogic, type Laundry, type Machine } from "./src/mielelogic.ts";
import { SwrCache, type Snapshot } from "./src/cache.ts";

const PUBLIC_DIR = `${import.meta.dir}/public`;
const TTL_S = 60;
const client = MieleLogic.fromEnv();
const cache = new SwrCache<Laundry[]>(() => client.all(), TTL_S * 1000);

/** CDN caches only for what's left of our own TTL, so total staleness stays ≈ TTL. */
function cacheHeaders(snap: Snapshot<unknown>, strict: boolean): Record<string, string> {
  const left = Math.max(1, TTL_S - Math.floor((Date.now() - snap.fetchedAt) / 1000));
  return {
    "Cache-Control": `public, max-age=0, s-maxage=${left}` + (strict ? "" : ", stale-while-revalidate=300"),
    "Access-Control-Allow-Origin": "*",
  };
}

const shortName = (name: string) => name.replace(/^.*?-\s*/, ""); // "Skjoldhøjkollegiet - Blok 11" -> "Blok 11"

const short = (m: Machine) =>
  m.status === "idle" ? "✓" : m.minutesLeft != null ? `${m.minutesLeft}m` : m.text.toLowerCase() || "busy";

function summarize(l: Laundry) {
  const free = (kind: "washer" | "dryer") => l.machines.filter((m) => m.kind === kind && m.status === "idle").length;
  const total = (kind: "washer" | "dryer") => l.machines.filter((m) => m.kind === kind).length;
  const soonest = (kind: "washer" | "dryer") => {
    const mins = l.machines.filter((m) => m.kind === kind && m.status === "busy" && m.minutesLeft != null).map((m) => m.minutesLeft!);
    return mins.length ? Math.min(...mins) : null;
  };
  const w = free("washer"), d = free("dryer");
  return {
    laundry: l.number,
    name: shortName(l.name),
    washersFree: w,
    washersTotal: total("washer"),
    dryersFree: d,
    dryersTotal: total("dryer"),
    nextWasherIn: w ? 0 : soonest("washer"),
    nextDryerIn: d ? 0 : soonest("dryer"),
    text: `${w}/${total("washer")} 🧺 · ${d}/${total("dryer")} 🌀`,
    // one line per block, e.g. "38 ✓ · 39 14m · 40 busy" — easy to drop into a widget text field
    line: l.machines.map((m) => `${m.number} ${short(m)}`).join(" · "),
    summary: `${w}/${total("washer")} wash · ${d}/${total("dryer")} dry`,
    machines: l.machines.map((m) => ({
      n: m.number,
      kind: m.kind,
      free: m.status === "idle",
      min: m.minutesLeft,
      s: short(m),
      // widget-friendly: c = free | soon (≤5 min) | busy, t = "free" | "13m" | "busy"
      c: m.status === "idle" ? "free" : m.minutesLeft != null && m.minutesLeft <= 5 ? "soon" : "busy",
      t: m.status === "idle" ? "free" : m.minutesLeft != null ? `${m.minutesLeft}m` : "busy",
    })),
    error: l.error,
  };
}

/** strict: the caller asked for an update (widget ↻), so wait for data at most TTL old instead of serving stale. */
async function withSnapshot(fn: (snap: Snapshot<Laundry[]>) => unknown, strict = false): Promise<Response> {
  try {
    const snap = await cache.get({ strict });
    return Response.json(fn(snap), { headers: cacheHeaders(snap, strict) });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

const server = Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  routes: {
    // Full data for the web page
    "/api/states": () =>
      withSnapshot((s) => ({
        fetchedAt: new Date(s.fetchedAt).toISOString(),
        stale: Boolean(s.error),
        laundries: s.data.map(({ machines, ...l }) => ({ ...l, machines: machines.map(({ raw, ...m }) => m) })),
      })),

    // Compact summary for widgets (KWGT etc). ?laundry=9531 for a single block.
    "/api/widget": (req) => {
      const only = new URL(req.url).searchParams.get("laundry");
      return withSnapshot((s) => {
        const blocks = s.data.map(summarize);
        const fetchedAt = new Date(s.fetchedAt).toISOString();
        const updated = new Date(s.fetchedAt).toLocaleTimeString("en-GB", { timeZone: "Europe/Copenhagen", hour: "2-digit", minute: "2-digit" });
        if (only) return { fetchedAt, updated, ...(blocks.find((b) => String(b.laundry) === only) ?? { error: "unknown laundry" }) };
        return { fetchedAt, updated, blocks };
      }, true);
    },
  },
  // Static files from public/ (on Vercel the CDN serves these before reaching us)
  async fetch(req) {
    const path = new URL(req.url).pathname;
    // on Vercel, public/ lives on the CDN, not in the function bundle
    if (process.env.VERCEL && path === "/") return Response.redirect(new URL("/index.html", req.url).href, 302);
    const file = Bun.file(`${PUBLIC_DIR}${path === "/" ? "/index.html" : path}`);
    if (!path.includes("..") && (await file.exists())) return new Response(file);
    return new Response(`Not found: ${path}`, { status: 404 });
  },
});

console.log(`laundry status on ${server.url}`);
