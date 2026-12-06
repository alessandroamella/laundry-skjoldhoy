/**
 * Builds public/skjoldhoy-laundry.kwgt: a ready-made KWGT preset.
 * A .kwgt is a zip with preset.json + thumbnails. Format learned from real presets
 * (github.com/AumGupta/KWGT-Widgets): internal_toggles 10 = value from formula, 100 = from global.
 *
 * Two layouts in one preset, picked by the widget's shape:
 *   wide (e.g. 4×2): a row of tiles      tall (e.g. 4×4): an Android-style list
 *
 *   bun run kwgt
 */
import { $ } from "bun";

const BASE = process.env.WIDGET_BASE ?? "https://laundry-skjoldhoy.vercel.app";
const OUT = `${import.meta.dir}/../public/skjoldhoy-laundry.kwgt`;
const MAX = 7; // biggest block has 7 machines; missing ones hide themselves

type Mod = Record<string, unknown>;
const wg = (path: string) => `wg(gv(url), json, ".${path}")`;
const m = (i: number, field: string) => wg(`machines[${i}].${field}`);

/** Property values driven by formulas (toggle 10) and globals (toggle 100). */
function bind(mod: Mod, formulas: Record<string, string> = {}, globals: Record<string, string> = {}): Mod {
  const toggles: Record<string, number> = {};
  for (const k of Object.keys(formulas)) toggles[k] = 10;
  for (const k of Object.keys(globals)) toggles[k] = 100;
  return {
    ...mod,
    internal_toggles: toggles,
    ...(Object.keys(formulas).length && { internal_formulas: formulas }),
    ...(Object.keys(globals).length && { internal_globals: globals }),
  };
}

type Color = { global?: string; formula?: string };
const text = (title: string, expr: string, size: string, color: Color, extra: Mod = {}, formulas: Record<string, string> = {}) =>
  bind(
    { internal_type: "TextModule", internal_title: title, text_expression: expr, text_size: 20.0, ...extra },
    { text_size: size, ...formulas, ...(color.formula && { paint_color: color.formula }) },
    color.global ? { paint_color: color.global } : {},
  );

const overlap = (title: string, items: Mod[], extra: Mod = {}, formulas: Record<string, string> = {}) =>
  bind({ internal_type: "OverlapLayerModule", internal_title: title, ...extra, viewgroup_items: items }, formulas);

const stack = (title: string, dir: "VERTICAL_CENTER" | "HORIZONTAL_CENTER", items: Mod[], extra: Mod = {}, formulas: Record<string, string> = {}) =>
  bind({ internal_type: "StackLayerModule", internal_title: title, config_stacking: dir, config_margin: 8.0, ...extra, viewgroup_items: items }, formulas);

const rect = (title: string, f: { w: string; h: string; r: string; color: string }) =>
  bind(
    { internal_type: "ShapeModule", internal_title: title, shape_type: "RECT", shape_width: 80.0, shape_height: 80.0, shape_corners: 16.0 },
    { shape_width: f.w, shape_height: f.h, shape_corners: f.r, paint_color: f.color },
  );

// per machine: green free / yellow ≤5 min / red busy
const stateColor = (i: number) => `if(${m(i, "c")}=free, gv(free), if(${m(i, "c")}=soon, gv(soon), gv(busy)))`;
const tint = (i: number) => `$ce(${stateColor(i)}, alpha, 18)$`;
const visible = (i: number) => ({ config_visible: `$if(${m(i, "n")}>0, ALWAYS, NEVER)$` });

// Material Icons (built into KWGT): washing machine for washers, fan for dryers
const icon = (i: number, size: string) =>
  bind(
    { internal_type: "FontIconModule", internal_title: "Icon", icon_icon: "local_laundry_service", icon_size: 30.0 },
    { icon_icon: `$if(${m(i, "kind")}=dryer, toys, local_laundry_service)$`, icon_size: size, paint_color: `$${stateColor(i)}$` },
  );

/** Wide layout: one tile per machine. */
const tile = (i: number) =>
  overlap(
    `Tile ${i + 1}`,
    [
      rect("Bg", { w: "$gv(tw)$", h: "$gv(th)$", r: "$gv(tw)/4$", color: tint(i) }),
      stack("Content", "VERTICAL_CENTER", [
        icon(i, "$gv(tw)*0.46$"),
        text("Number", `[b]$${m(i, "n")}$[/b]`, "$gv(tw)*0.3$", { global: "fg" }, { text_align: "CENTER" }),
        text("Status", `$${m(i, "t")}$`, "$gv(tw)*0.24$", { formula: `$${stateColor(i)}$` }, { text_align: "CENTER" }),
      ], {}, { config_margin: "$gv(th)/40$" }),
    ],
    {},
    visible(i),
  );

/** Tall layout: one row per machine, like a native Android list. */
const row = (i: number) =>
  overlap(
    `Row ${i + 1}`,
    [
      rect("Bg", { w: "$gv(w)-2*gv(pad)$", h: "$gv(rh)$", r: "$gv(rh)/3.2$", color: tint(i) }),
      stack("Left", "HORIZONTAL_CENTER", [
        icon(i, "$gv(rh)*0.58$"),
        text("Number", `[b]$${m(i, "n")}$[/b]`, "$gv(rh)*0.4$", { global: "fg" }),
        text("Kind", `$if(${m(i, "kind")}=dryer, Dryer, Washer)$`, "$gv(rh)*0.3$", { global: "sub" }),
      ], { position_anchor: "CENTERLEFT" }, { config_margin: "$gv(rh)/5$", position_offset_x: "$gv(rh)/3$" }),
      text("Status", `[b]$${m(i, "t")}$[/b]`, "$gv(rh)*0.36$", { formula: `$${stateColor(i)}$` }, { position_anchor: "CENTERRIGHT" }, {
        position_offset_x: "$0-gv(rh)/2.5$",
      }),
    ],
    {},
    visible(i),
  );

const color = (index: number, title: string, dark: string, light: string) => ({
  index, type: "COLOR", title, value: dark, toggles: 10,
  global_formula: `$if(si(darkmode), ${dark}, ${light})$`,
});
const num = (index: number, title: string, formula: string, value: number) => ({
  index, type: "NUMBER", title, min: 0, max: 4000, value, toggles: 10, global_formula: formula,
});

const preset = {
  preset_info: {
    version: 13,
    title: "Skjoldhøj Laundry",
    description: "Live MieleLogic machine status for Skjoldhøjkollegiet. Set the 'laundry' global to pick your block. Wide = tiles, tall = list.",
    author: "laundry-skjoldhoy",
    email: "",
    width: 720,
    height: 340,
    features: "",
    release: 377435216,
    locked: false,
    pflags: 0,
  },
  preset_root: {
    internal_type: "RootLayerModule",
    globals_list: {
      laundry: {
        index: 1, type: "TEXT", title: "laundry",
        description: "Blok 1=9528 · 3=9529 · 5=9530 · 11=9531 · 17=9532 · 23=9533",
        value: "9533",
      },
      url: {
        index: 2, type: "TEXT", title: "url", value: `${BASE}/api/widget?laundry=9533`, toggles: 10,
        global_formula: `${BASE}/api/widget?laundry=$gv(laundry)$`,
      },
      w: num(3, "w", "$si(rwidth)$", 720),
      h: num(4, "h", "$si(rheight)$", 340),
      tall: num(5, "tall", "$if(gv(h)>gv(w)*0.8, 1, 0)$", 0),
      // header unit: widget height when wide, a fixed share of the width when tall
      u: num(6, "u", "$if(gv(tall)=1, gv(w)*0.42, gv(h))$", 340),
      pad: num(7, "pad", "$gv(w)/22$", 32),
      gap: num(8, "gap", "$gv(w)/60$", 12),
      tw: num(9, "tw", `$(gv(w)-2*gv(pad)-${MAX - 1}*gv(gap))/${MAX}$`, 82),
      th: num(10, "th", "$gv(h)*0.6$", 204),
      // list row height: fill the space under the header, but never taller than w/5
      rh: num(11, "rh", `$lv("r", (gv(h)-gv(u)*0.34-gv(pad)-${MAX - 1}*gv(gap))/${MAX})$$if(lv(r)>gv(w)/5, gv(w)/5, lv(r))$`, 80),
      bg: color(12, "bg", "#FF171A20", "#FFFFFDF8"),
      fg: color(13, "fg", "#FFECE9E2", "#FF1C1B19"),
      sub: color(14, "sub", "#FF9A968E", "#FF6B675F"),
      free: color(15, "free", "#FF4FD197", "#FF2F9E6B"),
      soon: color(16, "soon", "#FFF2C14E", "#FFC08A12"),
      busy: color(17, "busy", "#FFFF7A5C", "#FFC8553D"),
    },
    viewgroup_items: [
      overlap(
        "Widget",
        [
          bind(
            { internal_type: "ShapeModule", internal_title: "Background", shape_type: "RECT", shape_width: 720.0, shape_height: 340.0, shape_corners: 36.0 },
            { shape_width: "$gv(w)$", shape_height: "$gv(h)$", shape_corners: "$gv(u)/9$" },
            { paint_color: "bg" },
          ),
          text("Block", `[b]$${wg("name")}$[/b]`, "$gv(u)/8$", { global: "fg" }, { position_anchor: "TOPLEFT" }, {
            position_offset_x: "$gv(pad)$",
            position_offset_y: "$gv(u)/14$",
          }),
          text("Summary", `$${wg("summary")}$ · $${wg("updated")}$`, "$gv(u)/16$", { global: "sub" }, { position_anchor: "TOPRIGHT" }, {
            position_offset_x: "$0-gv(pad)$",
            position_offset_y: "$gv(u)/9$",
          }),
          stack("Tiles (wide)", "HORIZONTAL_CENTER", Array.from({ length: MAX }, (_, i) => tile(i)), { position_anchor: "BOTTOM" }, {
            config_margin: "$gv(gap)$",
            position_offset_y: "$0-gv(h)/12$",
            config_visible: "$if(gv(tall)=1, NEVER, ALWAYS)$",
          }),
          stack("List (tall)", "VERTICAL_CENTER", Array.from({ length: MAX }, (_, i) => row(i)), { position_anchor: "TOP" }, {
            config_margin: "$gv(gap)$",
            position_offset_y: "$gv(u)*0.34$",
            config_visible: "$if(gv(tall)=1, ALWAYS, NEVER)$",
          }),
        ],
        {
          internal_events: [
            {
              type: "SINGLE_TAP",
              action: "LAUNCH_ACTIVITY",
              intent: `intent://${new URL(BASE).host}/#Intent;scheme=https;action=android.intent.action.VIEW;S.org.kustom.intent.label=Laundry;end`,
            },
          ],
        },
      ),
    ],
  },
};

// ---------- preview images (static Blok 23 mock, same proportions as the formulas) ----------
const MOCK: [number, "washer" | "dryer", "free" | "soon" | "busy", string][] = [
  [38, "washer", "free", "free"], [39, "washer", "busy", "14m"], [40, "washer", "soon", "4m"], [41, "washer", "busy", "36m"],
  [42, "washer", "free", "free"], [43, "dryer", "busy", "busy"], [44, "dryer", "free", "free"],
];
const COL = { free: "#4fd197", soon: "#f2c14e", busy: "#ff7a5c" };
// Tabler icons (MIT), same as the web page: washing machine + tumble dryer
const ICON = {
  washer: '<path d="M5 5a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2l0 -14"/><path d="M8 14a4 4 0 1 0 8 0a4 4 0 1 0 -8 0"/><path d="M8 6h.01"/><path d="M11 6h.01"/><path d="M14 6h2"/><path d="M8 14c1.333 -.667 2.667 -.667 4 0c1.333 .667 2.667 .667 4 0"/>',
  dryer: '<path d="M3 6a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v12a3 3 0 0 1 -3 3h-12a3 3 0 0 1 -3 -3v-12"/><path d="M6 12a6 6 0 1 0 12 0a6 6 0 1 0 -12 0"/>',
};
const svgIcon = (kind: "washer" | "dryer", cx: number, cy: number, size: number, color: string) =>
  `<g transform="translate(${cx - size / 2} ${cy - size / 2}) scale(${size / 24})" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICON[kind]}</g>`;

function header(W: number, u: number, pad: number) {
  return `<text x="${pad}" y="${u / 14 + u / 8}" font-size="${u / 8}" font-weight="700" fill="#ece9e2">Blok 23</text>
<text x="${W - pad}" y="${u / 9 + u / 16}" font-size="${u / 16}" fill="#9a968e" text-anchor="end">3/5 wash · 1/2 dry · 11:42</text>`;
}

function wideSvg(): string {
  const W = 1024, H = 484, pad = W / 22, gap = W / 60;
  const tw = (W - 2 * pad - (MAX - 1) * gap) / MAX, th = H * 0.6, ty = H - th - H / 12;
  const tiles = MOCK.map(([n, kind, c, t], i) => {
    const x = pad + i * (tw + gap), cx = x + tw / 2;
    return `<rect x="${x}" y="${ty}" width="${tw}" height="${th}" rx="${tw / 4}" fill="${COL[c]}" fill-opacity=".18"/>
${svgIcon(kind, cx, ty + th * 0.3, tw * 0.46, COL[c])}
<text x="${cx}" y="${ty + th * 0.68}" font-size="${tw * 0.3}" font-weight="700" fill="#ece9e2" text-anchor="middle">${n}</text>
<text x="${cx}" y="${ty + th * 0.87}" font-size="${tw * 0.24}" fill="${COL[c]}" text-anchor="middle">${t}</text>`;
  }).join("\n");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="Roboto, sans-serif">
<rect width="${W}" height="${H}" rx="${H / 9}" fill="#171a20"/>${header(W, H, pad)}${tiles}</svg>`;
}

function tallSvg(): string {
  const W = 700, H = 760, pad = W / 22, gap = W / 60, u = W * 0.42;
  const rh = Math.min((H - u * 0.34 - pad - (MAX - 1) * gap) / MAX, W / 5), y0 = u * 0.34;
  const rows = MOCK.map(([n, kind, c, t], i) => {
    const y = y0 + i * (rh + gap), cy = y + rh / 2, x = pad + rh / 3;
    return `<rect x="${pad}" y="${y}" width="${W - 2 * pad}" height="${rh}" rx="${rh / 3.2}" fill="${COL[c]}" fill-opacity=".18"/>
${svgIcon(kind, x + rh * 0.29, cy, rh * 0.58, COL[c])}
<text x="${x + rh * 0.58 + rh / 5}" y="${cy + rh * 0.14}" font-size="${rh * 0.4}" font-weight="700" fill="#ece9e2">${n}</text>
<text x="${x + rh * 0.58 + rh / 5 + rh * 0.62}" y="${cy + rh * 0.11}" font-size="${rh * 0.3}" fill="#9a968e">${kind === "dryer" ? "Dryer" : "Washer"}</text>
<text x="${W - pad - rh / 2.5}" y="${cy + rh * 0.13}" font-size="${rh * 0.36}" font-weight="700" fill="${COL[c]}" text-anchor="end">${t}</text>`;
  }).join("\n");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="Roboto, sans-serif">
<rect width="${W}" height="${H}" rx="${u / 9}" fill="#171a20"/>${header(W, u, pad)}${rows}</svg>`;
}

const tmp = `${process.env.TMPDIR ?? "/tmp"}/kwgt-build-${process.pid}`;
await $`rm -rf ${tmp} && mkdir -p ${tmp}`;
await Bun.write(`${tmp}/preset.json`, JSON.stringify(preset, null, 2));
await Bun.write(`${tmp}/wide.svg`, wideSvg());
await Bun.write(`${tmp}/tall.svg`, tallSvg());
await $`rsvg-convert ${tmp}/wide.svg -o ${import.meta.dir}/preview.png`;
await $`rsvg-convert ${tmp}/tall.svg -o ${import.meta.dir}/preview-tall.png`;
await $`magick ${import.meta.dir}/preview.png -quality 90 ${tmp}/preset_thumb_portrait.jpg`;
await $`magick ${import.meta.dir}/preview.png -quality 90 ${tmp}/preset_thumb_landscape.jpg`;
await $`rm -f ${OUT} && cd ${tmp} && zip -q -X ${OUT} preset.json preset_thumb_portrait.jpg preset_thumb_landscape.jpg`;
await $`rm -rf ${tmp}`;
console.log(`wrote ${OUT}`);
