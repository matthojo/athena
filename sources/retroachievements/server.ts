// RetroAchievements' adapter (./adapter.ts).
// Its plays: the hourly check (lib/capabilities/plays.server.ts).
import { defineServer } from "#netlify/lib/sources";
import { raAdapter } from "./adapter";
import { raRecent } from "./recent";
import manifest from "./manifest";

export default defineServer(manifest, { adapter: raAdapter, capabilities: { plays: { recent: raRecent } } });
