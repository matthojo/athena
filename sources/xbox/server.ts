// Xbox's adapter (./adapter.ts).
// Its plays: the hourly check (lib/capabilities/plays.server.ts).
import { defineServer } from "#netlify/lib/sources";
import { xboxAdapter } from "./adapter";
import { xboxRecent } from "./recent";
import manifest from "./manifest";

export default defineServer(manifest, { adapter: xboxAdapter, capabilities: { plays: { recent: xboxRecent } } });
