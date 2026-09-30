import vehiclesJson from '../data/vehicles.json';
import pricingJson from '../data/pricing.json';
import hoodsJson from '../data/neighbourhoods.json';
import restaurantsJson from '../data/restaurants.json';
import trafficJson from '../data/traffic.json';
import envJson from '../data/environment.json';

export interface VehicleConfig {
  id: string;
  name: string;
  blurb: string;
  mesh: 'danfo' | 'car' | 'okada' | 'keke';
  mass: number;
  engineForce: number;
  brakeForce: number;
  maxSpeed: number;
  wheelbase: number;
  length: number;
  width: number;
  height: number;
  maxSteer: number;
  grip: number;
  roughTolerance: number;
  tankLitres: number;
  litresPerKm: number;
  idleLitresPerMin: number;
  maxJobs: number;
  maxPassengers: number;
  canDeliver: boolean;
  fareProfile: string;
}

export interface FareProfile { base: number; perKm: number; perMin: number; minimum: number }

export interface PricingConfig {
  currency: string;
  fuelPricePerLitre: number;
  startingWallet: number;
  roundTo: number;
  fareProfiles: Record<string, FareProfile>;
  delivery: { base: number; perKm: number; tipChance: number; tipMin: number; tipMax: number; lateGraceSec: number; latePenaltyPerSec: number };
  surge: { max: number; rainBonus: number; nightBonus: number };
  offMapTrips: Record<string, { extraKm: number; extraMin: number; share: number }>;
  cancelPenalty: number;
}

export interface ZoneStats {
  density: number;
  traffic: number;
  pedestrians: number;
  passengerDemand: number;
  deliveryDemand: number;
  restaurants: number;
  roadQuality: number;
}
export interface Zone extends ZoneStats {
  id: string;
  name: string;
  kind: string;
  x: number;
  z: number;
  r: number;
  peakHours?: number[];
}
export interface NeighbourhoodConfig {
  default: ZoneStats & { id: string; name: string; kind: string };
  zones: Zone[];
  timeOfDay: { passenger: number[]; delivery: number[]; traffic: number[]; pedestrians: number[] };
}

export interface RestaurantConfig {
  id: string; name: string; cuisine: string; x: number; z: number; prepSec: [number, number]; popularity: number; open: [number, number];
}

export type TrafficType = 'danfo' | 'car' | 'okada' | 'keke' | 'bus' | 'truck';
export interface TrafficTypeConfig {
  length: number; width: number; speedFactor: number; accel: number; decel: number; headway: number; minGap: number; informalStopChance: number; filters?: boolean;
}
export interface TrafficConfig {
  activeRadius: number; spawnMin: number; despawn: number; baseAgents: number; maxAgents: number;
  mix: Record<TrafficType, number>;
  types: Record<TrafficType, TrafficTypeConfig>;
  carColors: string[];
}

export type WeatherKind = 'sunny' | 'overcast' | 'rain';
export interface WeatherEffect { grip: number; trafficSpeed: number; demand: number; fog: number }
export interface EnvironmentConfig {
  gameMinutesPerRealSecond: number;
  startHour: number;
  weather: {
    states: Record<WeatherKind, { minMin: number; maxMin: number; next: Partial<Record<WeatherKind, number>> }>;
    effects: Record<WeatherKind, WeatherEffect>;
  };
}

export const VEHICLES: VehicleConfig[] = vehiclesJson.vehicles as VehicleConfig[];
export const PRICING: PricingConfig = pricingJson as PricingConfig;
export const HOODS: NeighbourhoodConfig = hoodsJson as NeighbourhoodConfig;
export const RESTAURANTS: RestaurantConfig[] = restaurantsJson.restaurants as RestaurantConfig[];
export const CUSTOMER_NAMES: string[] = restaurantsJson.customerNames;
export const FOODS: string[] = restaurantsJson.foods;
export const TRAFFIC: TrafficConfig = trafficJson as TrafficConfig;
export const ENV: EnvironmentConfig = envJson as EnvironmentConfig;

export function vehicleById(id: string): VehicleConfig {
  return VEHICLES.find((v) => v.id === id) ?? VEHICLES[0];
}
