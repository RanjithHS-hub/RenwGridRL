export enum WeatherCondition {
  SUNNY = 'Sunny',
  CLOUDY = 'Cloudy',
  WINDY = 'Windy',
  STORM = 'Storm',
  NIGHT = 'Night'
}

export interface GridNode {
  id: string;
  type: 'SOURCE_SOLAR' | 'SOURCE_WIND' | 'STORAGE' | 'LOAD_RESIDENTIAL' | 'LOAD_INDUSTRIAL';
  name: string;
  currentValue: number; // MW generated or consumed
  capacity: number; // Max MW or MWh
  status: 'active' | 'curtailed' | 'fault' | 'charging' | 'discharging';
}

export interface GridState {
  timestamp: string;
  totalDemand: number;
  totalGeneration: number;
  gridFrequency: number; // Hz, target 50Hz
  curtailmentRate: number; // Percentage
  batteryLevel: number; // Percentage
  weather: WeatherCondition;
  nodes: GridNode[];
}

export interface AgentAction {
  agentId: string;
  actionType: 'DISPATCH' | 'CURTAIL' | 'STORE' | 'REROUTE' | 'IDLE';
  value: number; // Amount in MW
  reasoning: string;
  confidence: number;
}

export interface RLResponse {
  actions: AgentAction[];
  systemHealth: number;
  predictedCurtailmentSavings: number; // MW saved
  globalStrategy: string;
}

export interface SimulationMetrics {
  time: string;
  demand: number;
  generation: number;
  predictedDemand: number;
  batterySoc: number;
}
