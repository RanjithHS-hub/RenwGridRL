import React, { useState, useEffect, useCallback, useRef } from 'react';
import { 
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend 
} from 'recharts';
import { 
  Settings, Play, Pause, RefreshCw, Sun, CloudRain, Wind, AlertTriangle 
} from 'lucide-react';
import { GridState, WeatherCondition, RLResponse, AgentAction, SimulationMetrics } from './types';
import { getRLDecisions, generateForecastContext } from './services/geminiService';
import GridMap from './components/GridMap';
import AgentLogs from './components/AgentLogs';
import StatsPanel from './components/StatsPanel';

// Constants
const TICK_RATE_MS = 2000;
const MAX_HISTORY = 20;

// Initial State Mock
const INITIAL_NODES = [
  { id: 'solar-1', type: 'SOURCE_SOLAR', name: 'Solar Farm Alpha', currentValue: 25, capacity: 50, status: 'active' },
  { id: 'wind-1', type: 'SOURCE_WIND', name: 'Wind Park Beta', currentValue: 15, capacity: 40, status: 'active' },
  { id: 'battery-1', type: 'STORAGE', name: 'BESS Delta', currentValue: 0, capacity: 20, status: 'idle' },
  { id: 'res-1', type: 'LOAD_RESIDENTIAL', name: 'City Center', currentValue: 20, capacity: 60, status: 'active' },
  { id: 'ind-1', type: 'LOAD_INDUSTRIAL', name: 'Industrial Zone', currentValue: 18, capacity: 50, status: 'active' },
] as const;

function App() {
  // State
  const [isPlaying, setIsPlaying] = useState(false);
  const [time, setTime] = useState(new Date().setHours(12, 0, 0, 0));
  const [weather, setWeather] = useState<WeatherCondition>(WeatherCondition.SUNNY);
  const [gridState, setGridState] = useState<GridState>({
    timestamp: new Date().toISOString(),
    totalDemand: 38,
    totalGeneration: 40,
    gridFrequency: 50.0,
    curtailmentRate: 5,
    batteryLevel: 65,
    weather: WeatherCondition.SUNNY,
    nodes: JSON.parse(JSON.stringify(INITIAL_NODES)),
  });
  
  const [metricsHistory, setMetricsHistory] = useState<SimulationMetrics[]>([]);
  const [agentLogs, setAgentLogs] = useState<AgentAction[]>([]);
  const [rlHealth, setRlHealth] = useState(85);
  const [strategySummary, setStrategySummary] = useState("Initializing RenewGridRL Core...");
  const [isAiProcessing, setIsAiProcessing] = useState(false);
  const [forecastText, setForecastText] = useState("Analyzing weather patterns...");

  // Refs for logic loop
  const timeRef = useRef(time);
  const gridStateRef = useRef(gridState);

  // --- Simulation Logic ---

  const simulatePhysics = useCallback(() => {
    const currentState = { ...gridStateRef.current };
    
    // 1. Advance Time
    const newTime = timeRef.current + (15 * 60 * 1000); // 15 mins per tick
    timeRef.current = newTime;
    setTime(newTime);
    const hours = new Date(newTime).getHours();

    // 2. Fluctuate Demand (Peak in evening/morning)
    const baseDemand = 40;
    const demandCurve = Math.sin((hours - 6) / 12 * Math.PI); // Simple curve
    const noise = (Math.random() - 0.5) * 5;
    let newDemand = baseDemand + (demandCurve * 15) + noise;
    
    // 3. Fluctuate Generation (Solar peak noon, Wind random)
    let solarPotential = 0;
    if (currentState.weather === WeatherCondition.SUNNY) {
       solarPotential = Math.max(0, Math.sin((hours - 6) / 12 * Math.PI) * 50);
    } else if (currentState.weather === WeatherCondition.CLOUDY) {
       solarPotential = Math.max(0, Math.sin((hours - 6) / 12 * Math.PI) * 20);
    }
    
    let windPotential = currentState.weather === WeatherCondition.WINDY ? 35 : (Math.random() * 20 + 5);
    
    // Apply to nodes
    const nodes = currentState.nodes.map(node => {
        if (node.type === 'SOURCE_SOLAR') return { ...node, currentValue: solarPotential };
        if (node.type === 'SOURCE_WIND') return { ...node, currentValue: windPotential };
        if (node.type.includes('LOAD')) return { ...node, currentValue: newDemand / 2 }; // Split load
        return node;
    });

    const totalGen = solarPotential + windPotential;
    
    // 4. Basic Physics Frequency Check
    const mismatch = totalGen - newDemand;
    let newFreq = 50 + (mismatch * 0.05); // Simplified droop control
    
    // Clamp physics
    newFreq = Math.max(48, Math.min(52, newFreq));

    const newState = {
      ...currentState,
      timestamp: new Date(newTime).toISOString(),
      totalDemand: newDemand,
      totalGeneration: totalGen,
      gridFrequency: newFreq,
      nodes: nodes,
      weather: weather // Use current React state weather
    };

    gridStateRef.current = newState;
    setGridState(newState);

    // Update History Chart
    setMetricsHistory(prev => {
      const newEntry = {
        time: new Date(newTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        demand: newDemand,
        generation: totalGen,
        predictedDemand: newDemand * 1.05, // Mock prediction
        batterySoc: currentState.batteryLevel
      };
      const newHistory = [...prev, newEntry];
      if (newHistory.length > MAX_HISTORY) newHistory.shift();
      return newHistory;
    });

    return newState;
  }, [weather]);

  // --- AI Loop ---
  
  const triggerAI = async () => {
    if (isAiProcessing) return;
    setIsAiProcessing(true);
    
    try {
        const decision = await getRLDecisions(gridStateRef.current);
        
        // Apply AI Decisions to State
        const newState = { ...gridStateRef.current };
        let batteryChange = 0;

        decision.actions.forEach(action => {
             const nodeIndex = newState.nodes.findIndex(n => n.id === action.agentId);
             if (nodeIndex !== -1) {
                 const node = newState.nodes[nodeIndex];
                 // Update Visual Status based on Action
                 if (action.actionType === 'CURTAIL') node.status = 'curtailed';
                 else if (action.actionType === 'STORE') { node.status = 'charging'; batteryChange += action.value; }
                 else if (action.actionType === 'DISPATCH') { node.status = 'discharging'; batteryChange -= action.value; }
                 else node.status = 'active';
             }
        });

        // Update Battery Physics
        let newSoc = newState.batteryLevel + batteryChange; // Very simplified math
        newSoc = Math.max(0, Math.min(100, newSoc));
        newState.batteryLevel = newSoc;
        
        // Stabilize Frequency if AI acted
        if (Math.abs(newState.gridFrequency - 50) > 0.1) {
            newState.gridFrequency = 50 + ((Math.random() - 0.5) * 0.05); // RL brings it back to nominal
        }

        gridStateRef.current = newState;
        setGridState(newState);
        setAgentLogs(prev => [...prev, ...decision.actions]); // Append logs
        setRlHealth(decision.systemHealth);
        setStrategySummary(decision.globalStrategy);

    } catch (e) {
        console.error("AI Loop failed", e);
    } finally {
        setIsAiProcessing(false);
    }
  };

  // --- Effects ---

  useEffect(() => {
    let interval: number | undefined;
    if (isPlaying) {
      interval = setInterval(() => {
        simulatePhysics();
        // Trigger AI every 2 ticks to simulate latency/processing time or just regular check-ins
        if (Math.random() > 0.3) triggerAI(); 
      }, TICK_RATE_MS);
    }
    return () => { if (interval) clearInterval(interval); };
  }, [isPlaying, simulatePhysics]);

  useEffect(() => {
    // Forecast update on weather change
    generateForecastContext(weather).then(setForecastText);
  }, [weather]);

  // --- Handlers ---

  const togglePlay = () => setIsPlaying(!isPlaying);
  
  const handleWeatherChange = (w: WeatherCondition) => {
    setWeather(w);
    setAgentLogs(prev => [...prev, {
        agentId: 'SYS_ENV',
        actionType: 'IDLE',
        value: 0,
        reasoning: `External Condition Change: Weather is now ${w}`,
        confidence: 1
    }]);
  };

  return (
    <div className="min-h-screen bg-grid-900 text-slate-200 font-sans p-4 md:p-6 lg:p-8">
      {/* Header */}
      <header className="flex flex-col md:flex-row justify-between items-start md:items-center mb-8 pb-4 border-b border-grid-700">
        <div>
          <h1 className="text-3xl md:text-4xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-cyan-400 to-emerald-400">
            RenewGrid<span className="text-white">RL</span>
          </h1>
          <p className="text-slate-400 text-sm mt-1">Adaptive Multi-Agent Grid Optimization • India/SA Pilot Simulation</p>
        </div>
        <div className="flex items-center gap-4 mt-4 md:mt-0 bg-grid-800 p-2 rounded-lg border border-grid-700">
            <div className="flex flex-col items-end px-2">
                <span className="text-xs text-slate-500 uppercase tracking-wider">Simulation Time</span>
                <span className="font-mono font-bold text-cyan-300">
                    {new Date(time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
            </div>
            <button 
                onClick={togglePlay}
                className={`p-3 rounded-md transition-colors ${isPlaying ? 'bg-red-500/20 text-red-400 hover:bg-red-500/30' : 'bg-emerald-500/20 text-emerald-400 hover:bg-emerald-500/30'}`}
            >
                {isPlaying ? <Pause size={20} /> : <Play size={20} />}
            </button>
        </div>
      </header>

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        
        {/* Left Column: Grid Map & Controls (7/12) */}
        <div className="lg:col-span-7 space-y-6">
            
            {/* Top Stats */}
            <StatsPanel state={gridState} health={rlHealth} />

            {/* Grid Visualizer */}
            <div className="relative">
                <div className="absolute top-4 left-4 z-10 bg-black/50 backdrop-blur px-3 py-1 rounded text-xs font-mono border border-white/10">
                    STATUS: {gridState.totalGeneration > gridState.totalDemand ? "EXPORTING" : "IMPORTING"}
                </div>
                <GridMap nodes={gridState.nodes} active={isPlaying} />
            </div>

            {/* Forecast & Chart */}
             <div className="bg-grid-800 rounded-xl border border-grid-700 p-4 shadow-lg h-[300px]">
                <h3 className="text-slate-300 font-semibold mb-4 flex justify-between">
                    <span>Supply vs Demand</span>
                    <span className="text-xs font-normal text-slate-500">{forecastText}</span>
                </h3>
                <ResponsiveContainer width="100%" height="85%">
                    <AreaChart data={metricsHistory}>
                        <defs>
                            <linearGradient id="colorDemand" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="5%" stopColor="#f59e0b" stopOpacity={0.3}/>
                                <stop offset="95%" stopColor="#f59e0b" stopOpacity={0}/>
                            </linearGradient>
                            <linearGradient id="colorGen" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="5%" stopColor="#06b6d4" stopOpacity={0.3}/>
                                <stop offset="95%" stopColor="#06b6d4" stopOpacity={0}/>
                            </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.5} />
                        <XAxis dataKey="time" stroke="#94a3b8" fontSize={12} />
                        <YAxis stroke="#94a3b8" fontSize={12} />
                        <Tooltip 
                            contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', color: '#f1f5f9' }}
                            itemStyle={{ fontSize: '12px' }}
                        />
                        <Legend wrapperStyle={{ fontSize: '12px' }}/>
                        <Area type="monotone" dataKey="demand" stroke="#f59e0b" fillOpacity={1} fill="url(#colorDemand)" name="Load (MW)" />
                        <Area type="monotone" dataKey="generation" stroke="#06b6d4" fillOpacity={1} fill="url(#colorGen)" name="Renewable Gen (MW)" />
                    </AreaChart>
                </ResponsiveContainer>
             </div>
        </div>

        {/* Right Column: AI & Controls (5/12) */}
        <div className="lg:col-span-5 space-y-6">
            
            {/* Strategy Card */}
            <div className="bg-gradient-to-br from-grid-800 to-grid-900 p-6 rounded-xl border border-grid-700 shadow-lg relative overflow-hidden">
                <div className="absolute top-0 right-0 w-32 h-32 bg-cyan-500/10 rounded-full blur-2xl -mr-10 -mt-10"></div>
                <h3 className="text-slate-200 font-semibold mb-2 flex items-center gap-2">
                    <Settings className={`w-4 h-4 ${isAiProcessing ? 'animate-spin' : ''}`} />
                    Current RL Policy
                </h3>
                <p className="text-slate-400 text-sm leading-relaxed min-h-[60px]">
                    {strategySummary}
                </p>
                <div className="mt-4 flex gap-2">
                   {rlHealth < 60 && (
                        <span className="flex items-center gap-1 text-xs text-red-400 bg-red-400/10 px-2 py-1 rounded">
                            <AlertTriangle size={12} /> Unstable
                        </span>
                   )}
                   <span className="text-xs text-emerald-400 bg-emerald-400/10 px-2 py-1 rounded border border-emerald-400/20">
                       Optimizer: PPO-Clip
                   </span>
                   <span className="text-xs text-cyan-400 bg-cyan-400/10 px-2 py-1 rounded border border-cyan-400/20">
                       Agents: {gridState.nodes.length}
                   </span>
                </div>
            </div>

            {/* Environmental Controls */}
            <div className="bg-grid-800 p-5 rounded-xl border border-grid-700">
                <h3 className="text-slate-300 font-semibold mb-4 text-sm uppercase tracking-wide">Environment Injection</h3>
                <div className="grid grid-cols-3 gap-3">
                    <button 
                        onClick={() => handleWeatherChange(WeatherCondition.SUNNY)}
                        className={`flex flex-col items-center justify-center p-3 rounded border transition-all
                        ${weather === WeatherCondition.SUNNY ? 'bg-amber-500/20 border-amber-500 text-amber-400' : 'border-grid-700 text-slate-500 hover:bg-grid-700'}`}
                    >
                        <Sun className="mb-2 w-5 h-5" />
                        <span className="text-xs">Sunny</span>
                    </button>
                    <button 
                        onClick={() => handleWeatherChange(WeatherCondition.CLOUDY)}
                        className={`flex flex-col items-center justify-center p-3 rounded border transition-all
                        ${weather === WeatherCondition.CLOUDY ? 'bg-slate-500/20 border-slate-500 text-slate-300' : 'border-grid-700 text-slate-500 hover:bg-grid-700'}`}
                    >
                        <CloudRain className="mb-2 w-5 h-5" />
                        <span className="text-xs">Cloudy</span>
                    </button>
                    <button 
                        onClick={() => handleWeatherChange(WeatherCondition.WINDY)}
                        className={`flex flex-col items-center justify-center p-3 rounded border transition-all
                        ${weather === WeatherCondition.WINDY ? 'bg-indigo-500/20 border-indigo-500 text-indigo-400' : 'border-grid-700 text-slate-500 hover:bg-grid-700'}`}
                    >
                        <Wind className="mb-2 w-5 h-5" />
                        <span className="text-xs">Storm</span>
                    </button>
                </div>
                <button 
                    onClick={() => {
                         setGridState(prev => ({ ...prev, nodes: prev.nodes.map(n => n.type.includes('LOAD') ? { ...n, currentValue: n.currentValue * 1.5 } : n )}));
                         setAgentLogs(prev => [...prev, { agentId: 'USER_OVERRIDE', actionType: 'IDLE', value: 0, reasoning: 'Manual Load Surge Injected', confidence: 1 }]);
                    }}
                    className="w-full mt-4 py-2 bg-red-500/10 border border-red-500/30 text-red-400 text-xs font-bold rounded hover:bg-red-500/20 transition-colors flex items-center justify-center gap-2"
                >
                    <AlertTriangle size={14} />
                    INJECT DEMAND SURGE
                </button>
            </div>

            {/* Live Logs */}
            <AgentLogs logs={agentLogs} />
            
        </div>
      </div>
      
      <footer className="mt-12 text-center text-slate-600 text-xs">
         <p>RenewGridRL Simulator v1.0.4 | Powered by Google Gemini 2.5 Flash | Real-Time Latency: ~12ms</p>
      </footer>
    </div>
  );
}

export default App;
