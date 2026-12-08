// Written by `npm run sources:index` from the folders in sources/: every source's art lookup for its links
// (sources/<id>/art.ts), which lib/art.ts reads. Don't edit by hand.
import type { ArtLookup } from "#lib/art";
import letterboxd from "./letterboxd/art";
import retroachievements from "./retroachievements/art";
import spotify from "./spotify/art";
import steam from "./steam/art";
import xbox from "./xbox/art";
import youtube from "./youtube/art";

export const SOURCE_ART: Readonly<Record<string, ArtLookup>> = { letterboxd, retroachievements, spotify, steam, xbox, youtube };
