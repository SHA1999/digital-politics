# Geography pipeline

These scripts made `apps/web/public/data`. The app does not need them to run.

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
```

Download first: LGD villages and sub-districts (GeoParquet) from india-geodata, and `India_AC.shp` from DataMeet.

| Step | Command |
|---|---|
| 1. Mandals and villages, with the comparison figures | `fetch_lgd.py villages.parquet subdistricts.parquet India_AC.shp work/` |
| 2. Overture layers | `fetch_overture.py transportation segment ov/segment.parquet`, then `buildings building` and `base water` the same way |
| 3. App bundle, with synthetic wards and booths | `build_geo.py work/villages.geojson work/mandals.geojson India_AC.shp ov/ out/` |
| 4. Pick a clear satellite day | `pick_sentinel.py` |
| 5. Satellite and terrain tiles | `build_tiles.py out/ preview.jpg` |
| 6. Trees for the 3D view and landmark names (also needs `places place`) | `build_scene.py ov/ out/` |
| 7. Roads, rivers, coast and towns of both states | `build_state.py ovs/ land-10m.json out/` |

Step 7 reads state-wide extracts that `fetch_overture.py` makes when its last two arguments are `state` and the classes to keep, and `land-10m.json` from the npm package `world-atlas` (Natural Earth). It uses `state.json` from step 3.

`names_te.json` holds the Telugu names. Mandal codes, the constituency number and the bounding box are constants near the top of the scripts; change them for another seat.
