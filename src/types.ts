import * as THREE from 'three';

export type WeatherMode = 'jupiter' | 'earth' | 'flare';
export type ViewMode = 'hero' | 'detail' | 'explode';

export interface DioramaStateOptions {
  view?: ViewMode;
  weather?: WeatherMode;
  exploded?: boolean;
  explodeProgress?: number;
  ignite?: boolean;
  hudHidden?: boolean;
  time?: number;
  autoOrbit?: boolean;
}

export interface DioramaMetrics {
  fps: number;
  triangles: number;
  drawCalls: number;
  weather: WeatherMode;
  view: ViewMode;
  exploded: boolean;
  explodeProgress: number;
  calloutCount: number;
  calloutOverlaps: number;
  calloutOutOfBounds: number;
}

export interface CalloutDefinition {
  id: string;
  code: string;
  en: string;
  title: string;
  spec: string;
  side: 'left' | 'right';
  anchorWorld: THREE.Vector3;
  getAnchorWorld: () => THREE.Vector3;
}

declare global {
  interface Window {
    __setDioramaState: (opts: DioramaStateOptions) => void;
    __advanceSimulation: (dt: number) => void;
    __setCameraPose: (pos: [number, number, number], target: [number, number, number]) => void;
    __getDioramaMetrics: () => DioramaMetrics;
  }
}
