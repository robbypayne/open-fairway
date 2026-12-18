export interface GeoBBox {
  west: number;
  south: number;
  east: number;
  north: number;
}

export interface RawOsmFeature {
  id: string;
  tags: Record<string, string>;
  geometry: Array<[number, number]>; // [lat, lon]
  rings?: Array<Array<[number, number]>>;
  inners?: Array<Array<[number, number]>>;
}

export interface ElevationGridData {
  width: number;
  height: number;
  minM: number;
  maxM: number;
  grid: number[];
}

export interface RawCourseBundle {
  id: string;
  name: string;
  city: string;
  state: string;
  par: number;
  description: string;
  source: string;
  fetchedAt: string;
  bbox: GeoBBox;
  defaultStyle?: {
    hasLimestoneOutcrops?: boolean;
    perimeterTrees?: boolean;
  };
  elevation: ElevationGridData;
  features: RawOsmFeature[];
}

export interface Point2D {
  x: number;
  z: number;
}

export interface HoleSpec {
  number: number;
  par: number;
  handicap?: number;
  yardage: number;
  tee: Point2D;
  green: Point2D;
  waypoints: Point2D[];
  elevDeltaFt: number;
}

export interface ParsedCourse {
  id: string;
  name: string;
  city: string;
  state: string;
  par: number;
  description: string;
  source: string;
  centerLat: number;
  centerLon: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  hasLimestoneOutcrops: boolean;
  perimeterTrees: boolean;
  elevation: ElevationGridData;
  holes: HoleSpec[];
  fairways: Point2D[][];
  greens: Point2D[][];
  tees: Point2D[][];
  bunkers: Point2D[][];
  roughs: Point2D[][];
  waters: Point2D[][];
  woods: Array<{ outer: Point2D[]; inners: Point2D[][] }>;
  cartpaths: Point2D[][];
  treeNodes: Point2D[];
}

export interface CourseSearchResult {
  id: string;
  name: string;
  city?: string;
  state?: string;
  lat: number;
  lon: number;
  source: 'opengolfapi' | 'nominatim';
}
