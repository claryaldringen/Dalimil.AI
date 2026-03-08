export interface TransportRoute {
  type:
    | "highway"
    | "railway"
    | "road_first_class"
    | "road_second_class"
    | "cycleway"
    | "waterway";
  name: string;
  description: string | null;
}

export interface WaterBody {
  type: "river" | "stream" | "pond" | "lake" | "reservoir" | "dam";
  name: string;
  description: string | null;
}

export interface NatureArea {
  type:
    | "chko"
    | "national_park"
    | "nature_reserve"
    | "nature_monument"
    | "landscape_park";
  name: string;
  relation: "within" | "bordering" | "nearby";
}

export interface Landmark {
  name: string;
  type: string;
  description: string | null;
}

export interface MunicipalityContext {
  sourceUrl: string | null;
  lat: number | null;
  lon: number | null;
  summary: string | null;
  elevation: string | null;
  geomorphologicalUnits: string[];
  transportRoutes: TransportRoute[];
  waterBodies: WaterBody[];
  natureAreas: NatureArea[];
  landmarks: Landmark[];
  additionalFacts: string[];
  discoveredAt: string;
}
