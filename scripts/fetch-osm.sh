#!/usr/bin/env bash
# Re-download the raw OpenStreetMap extract for the Ikorodu slice (© OpenStreetMap contributors, ODbL).
# Then run: npm run world
set -euo pipefail
BBOX="6.600,3.495,6.632,3.527"
Q="[out:json][timeout:90];(way[\"highway\"](${BBOX});way[\"building\"](${BBOX});way[\"waterway\"](${BBOX});way[\"natural\"=\"water\"](${BBOX});way[\"landuse\"](${BBOX});node[\"amenity\"](${BBOX});node[\"shop\"](${BBOX});node[\"highway\"=\"bus_stop\"](${BBOX});node[\"place\"](6.590,3.485,6.640,3.535);way[\"amenity\"](${BBOX}););out body;>;out skel qt;"
mkdir -p data/raw
curl -sS -m 180 -A "lagos-mobility-dev/0.1" --data-urlencode "data=${Q}" https://overpass-api.de/api/interpreter -o data/raw/ikorodu_wide.json
echo "saved data/raw/ikorodu_wide.json ($(du -h data/raw/ikorodu_wide.json | cut -f1))"
