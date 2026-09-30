---
name: world-building
description: Build a scalable, data-driven 3D Lagos world from real map data plus procedural detail. Use when touching the world pipeline, roads, buildings, POIs, neighborhoods or streaming.
---
# World Building Skill

## Objective
Build a scalable 3D Lagos world without manually modeling every building.

## World Layers
Geography, Roads, Terrain, Water, Buildings, Infrastructure, POIs, Vehicles,
Pedestrians, Traffic, Audio, Gameplay entities.

## Geographic Source
Use licensed geographic/map data (OpenStreetMap, Mapbox, other licensed datasets).
Always verify licensing before shipping. (OSM = ODbL: attribution required.)

## Procedural Generation
Use for building placement/variants, roadside props, vegetation, traffic and
pedestrian spawning, commercial activity. Do NOT randomly generate major landmarks.

## Streaming
Never load the entire Lagos map into memory. Use spatial chunks, distance-based
loading, object pooling, LOD, impostors, occlusion.

## World Coordinates
Define a consistent coordinate system. Data structures: WorldCoordinate,
Neighborhood, RoadSegment, Building, POI, TransportStop.

## Neighborhood System
Every neighborhood has metadata: density, wealth/activity level, road quality,
traffic intensity, pedestrian density, restaurant density, passenger demand,
delivery demand, operating hours. This allows the city to generate gameplay.

## Acceptance Criteria
Adding a new Lagos neighborhood should primarily involve data, not new gameplay code.
