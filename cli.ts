// Usage:
//   bun index.ts          pretty print all laundries
//   bun index.ts --json   dump parsed JSON
import { MieleLogic } from "./src/mielelogic.ts";

const client = MieleLogic.fromEnv();
const laundries = await client.all();

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(laundries, (k, v) => (k === "raw" ? undefined : v), 2));
} else {
  for (const l of laundries) {
    const free = l.machines.filter((m) => m.status === "idle");
    const washers = free.filter((m) => m.kind === "washer").length;
    const dryers = free.filter((m) => m.kind === "dryer").length;
    console.log(`\n${l.name}  (${l.number})  — free: ${washers} washers, ${dryers} dryers`);
    if (l.error) console.log(`  ⚠️  ${l.error}`);
    for (const m of l.machines) {
      const icon = m.status === "idle" ? "🟢" : m.status === "busy" ? "🔴" : "⚪";
      console.log(`  ${icon} ${m.kind === "washer" ? "🧺" : "🌀"} ${m.name.padEnd(12)} ${m.text}`);
    }
  }
}
