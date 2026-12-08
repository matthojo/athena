// PlayStation's adapter (./adapter.ts).
// Its plays: the hourly check (lib/capabilities/plays.server.ts).
import { defineServer } from "#netlify/lib/sources";
import { adapter } from "./adapter";
import { playstationRecent } from "./recent";
import manifest from "./manifest";

export default defineServer(manifest, { adapter, capabilities: { plays: { recent: playstationRecent } } });
