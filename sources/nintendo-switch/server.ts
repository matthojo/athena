// Nintendo Switch's adapter (./adapter.ts) and its plays: the hourly check (./recent.ts).
import { defineServer } from "#netlify/lib/sources";
import { adapter } from "./adapter";
import { switchRecent } from "./recent";
import manifest from "./manifest";

export default defineServer(manifest, { adapter, capabilities: { plays: { recent: switchRecent } } });
