export type Surface = 'asphalt' | 'rough' | 'dirt';

export interface EdgeData {
  a: number;
  b: number;
  pts: [number, number][];
  len: number;
  cls: string;
  name: string;
  oneway: 0 | 1;
  width: number;
  lanes: number;
  surface: Surface;
  speed: number;
  traffic: 0 | 1;
  roundabout: 0 | 1;
}

export interface BuildingData {
  id: number;
  pts: [number, number][];
  area: number;
  levels: number;
  kind: string;
  name: string;
  front: 0 | 1;
}

export interface PoiData {
  id: number;
  name: string;
  kind: string;
  shop: string;
  x: number;
  z: number;
}

export interface WorldData {
  meta: {
    name: string;
    origin: { lat: number; lon: number };
    bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
    attribution: string;
    exits: { id: string; name: string; via: string; node: number }[];
  };
  nodes: [number, number][];
  edges: EdgeData[];
  buildings: BuildingData[];
  pois: PoiData[];
  water: { kind: string; width: number; pts: [number, number][] }[];
  areas: { kind: string; name: string; pts: [number, number][] }[];
}

/** A point on the road network: edge index + distance along edge polyline (a->b). */
export interface RoadLoc {
  edge: number;
  s: number;
  x: number;
  z: number;
}
