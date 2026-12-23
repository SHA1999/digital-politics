# Data sources

## Boundaries, and the "ECI" question

The Election Commission publishes the 2008 Delimitation Order as text and PDF maps. It does not publish official GIS files of Assembly constituencies.

State shapefiles that circulate as ECI data (`S01_AC` for Andhra Pradesh) were checked and **not used**: they predate the 2008 delimitation, declare no coordinate system, and their coordinates land in the wrong place.

Instead, the constituency is assembled from the units the Order names. It gives Dharmavaram four mandals: Dharmavaram, Bathalapalle, Tadimarri and Mudigubba. Their polygons come from the Local Government Directory (LGD), which also tags all four with constituency 160.

| Check | Result |
|---|---|
| Area | 1,341.9 km² |
| 54 villages against the 4 mandals | same outline, overlap 1.000 |
| Against DataMeet's separate post-2008 outline | overlap 0.904 |

The two sources differ along the edges: DataMeet includes 116.7 km² outside these mandals and leaves out 23.6 km² of them. Turn on "DataMeet outline, for comparison" under Layers to see where. **Neither is legally authoritative.** Confirm the edges with the District Election Officer before official use.

Five village polygons have no LGD code in the source: Gotlur, Mudigubba, Chagapuram, Adavibrahmanapalli and Atmakuru.

## Everything used

| Data | Source | Licence |
|---|---|---|
| Mandals, villages | LGD, through [india-geodata](https://github.com/yashveeeeeeer/india-geodata) | CC0 redistribution |
| 294 seat outlines | [DataMeet](https://github.com/datameet/maps) | CC BY 2.5 IN |
| State map: highways, rivers, forests, towns | Overture 2026-12-16.0, from OpenStreetMap | ODbL |
| Coast outside the two states | [Natural Earth](https://www.naturalearthdata.com) 1:10m, through `world-atlas` | Public domain |
| Streets, water, rail | [Overture Maps](https://overturemaps.org) 2026-12-16.0, from OpenStreetMap | ODbL |
| Buildings | Overture: OpenStreetMap, Google Open Buildings, Microsoft | ODbL |
| Satellite image, 10 m | Copernicus Sentinel-2, 23 November 2026, colour balanced | free, with credit |
| Terrain | [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) | see its attribution list |

The credits on the map must stay visible. ODbL also asks you to share improvements to the derived street and building database.

## Adjusted, estimated or old

- **Seat numbers.** DataMeet uses undivided Andhra Pradesh numbers. 1 to 119 are Telangana; Andhra Pradesh is the old number minus 119.
- **State border.** Seven mandals near Polavaram moved to Andhra Pradesh in 2014. The seat outlines predate that.
- **District names** in the state view are from 2008.
- **Building heights**, windows, wall colours and rooftop tanks are drawn from footprint size and a fixed random pattern. They do not show the real buildings.
- **Trees** are illustrative. `pipeline/build_scene.py` scatters them where the satellite picture is green or beside mapped roads.
- **Landmark names** (`places.json`) are real Overture places, mostly contributed by the public. Some may be out of date.
- **Telugu place names** were transliterated for this project. A Telugu speaker should review them, and the interface text.

## Synthetic

Forty wards, 276 booth areas, all people, tracks, visits and assignments, and all electors and votes. They are generated from a fixed seed in `packages/core/src/seed.ts`. Party names are fictional and no real result was used. Before real use, replace wards with the municipality's notified wards and booths with the District Election Officer's polling station list.

## Online map styles

Close-up satellite (Esri) and OpenStreetMap are optional, load from their own servers and have their own terms. OpenStreetMap's public tiles are not for heavy use. Get a commercial agreement or your own tiles for production, then set `VITE_HD_TILES` and `VITE_OSM_TILES` when building and add the new hosts to `deploy/Caddyfile`. The Street View button opens Google Maps in a new tab and needs no key.

## Rebuild

See [pipeline/README.md](../pipeline/README.md).
