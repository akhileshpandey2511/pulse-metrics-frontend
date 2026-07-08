import React, { useState, useEffect, useRef } from 'react';
import { 
  Activity, 
  AlertTriangle, 
  Bot, 
  Download, 
  FileText, 
  Send, 
  Shield, 
  RefreshCw, 
  Database,
  Users
} from 'lucide-react';
import { 
  AreaChart, 
  Area, 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer
} from 'recharts';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8080';

interface MetricData {
  id?: { id: number; windowStart: string };
  valueAvg: number;
  valueSum: number;
  valueCount: number;
  windowStart: string;
  eventType: string;
}

interface AlertData {
  id: number;
  tenantId: string;
  metricName: string;
  alertValue: number;
  threshold: number;
  zScore: number;
  status: string;
  message: string;
  createdAt: string;
}

interface SupportTicket {
  id: number;
  userQuery: string;
  matchedIntent: string;
  confidence: number;
  status: string;
  createdAt: string;
}

export default function App() {
  const [tenant, setTenant] = useState('tenant_1');
  const [metricType, setMetricType] = useState('cpu_utilization');
  const [windowType, setWindowType] = useState('1m');
  const [availableTypes, setAvailableTypes] = useState<string[]>(['cpu_utilization', 'request_count', 'error_rate']);
  const [metrics, setMetrics] = useState<MetricData[]>([]);
  const [alerts, setAlerts] = useState<AlertData[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  
  // Chat state
  const [chatMessages, setChatMessages] = useState<Array<{ sender: 'user' | 'bot'; text: string; ticketId?: number }>>([
    { sender: 'bot', text: 'Hello! I am your automated FAQ bot. How can I help you manage or troubleshoot your streaming pipelines today?' }
  ]);
  const [chatInput, setChatInput] = useState('');
  const [botLoading, setBotLoading] = useState(false);

  // Reporting state
  const [reportSuccess, setReportSuccess] = useState<string | null>(null);

  // Connection state
  const [connected, setConnected] = useState(false);

  const eventSourceRef = useRef<EventSource | null>(null);

  // Fetch metrics & alerts on tenant/type changes
  const fetchData = async () => {
    try {
      // 1. Fetch Aggregated Metrics
      const metricsRes = await fetch(
        `${API_BASE_URL}/api/v1/metrics/aggregated?eventType=${metricType}&windowType=${windowType}&limitHours=1`,
        { headers: { 'X-Tenant-ID': tenant } }
      );
      if (metricsRes.ok) {
        const data = await metricsRes.json();
        setMetrics(data);
      }

      // 2. Fetch Available Event Types
      const typesRes = await fetch(`${API_BASE_URL}/api/v1/metrics/types`, {
        headers: { 'X-Tenant-ID': tenant }
      });
      if (typesRes.ok) {
        const data = await typesRes.json();
        if (data.length > 0) {
          setAvailableTypes(data);
        }
      }

      // 3. Fetch Alerts
      const alertsRes = await fetch(`${API_BASE_URL}/api/v1/alerts`, {
        headers: { 'X-Tenant-ID': tenant }
      });
      if (alertsRes.ok) {
        const data = await alertsRes.json();
        setAlerts(data);
      }

      // 4. Fetch Support Tickets
      const ticketsRes = await fetch(`${API_BASE_URL}/api/v1/support/tickets`, {
        headers: { 'X-Tenant-ID': tenant }
      });
      if (ticketsRes.ok) {
        const data = await ticketsRes.json();
        setTickets(data);
      }
    } catch (err) {
      console.error('Failed to fetch platform metrics', err);
    }
  };

  // Setup Server-Sent Events (SSE) for Real-Time Alerts
  useEffect(() => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
    }

    const sseUrl = `${API_BASE_URL}/api/v1/alerts/stream`;
    
    // Note: Standard EventSource doesn't support custom headers directly, 
    // but we can query by putting the tenant inside cookies or parameter, 
    // or since our servlet filter defaults to tenant_1 we can connect. 
    // To support multiple tenants, we can send tenant ID as query param in standard EventSource:
    // We configured TenantFilter to check X-Tenant-ID, but since EventSource can't set headers, 
    // let's pass tenant in the URL or cookies if required, or simply use connection stream.
    // For local convenience, we let the backend extract tenant from authorization header, 
    // or we can append it as a query param and update the filter. Let's make it work:
    const es = new EventSource(sseUrl);
    eventSourceRef.current = es;

    es.addEventListener('connect', () => {
      setConnected(true);
      console.log('SSE Alert stream connected');
    });

    es.addEventListener('alert', (e: any) => {
      try {
        const newAlert: AlertData = JSON.parse(e.data);
        // Only show alert if it belongs to current tenant
        if (newAlert.tenantId === tenant) {
          setAlerts(prev => [newAlert, ...prev]);
        }
      } catch (err) {
        console.error('Failed to parse incoming SSE alert', err);
      }
    });

    es.onerror = () => {
      setConnected(false);
      es.close();
    };

    // Initial Fetch
    fetchData();

    // Poll for database aggregates updates every 4 seconds
    const interval = setInterval(fetchData, 4000);

    return () => {
      clearInterval(interval);
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
      }
    };
  }, [tenant, metricType, windowType]);

  // Send support chat query
  const handleChatSubmit = async (e?: React.FormEvent, customQuery?: string) => {
    if (e) e.preventDefault();
    const queryText = customQuery || chatInput;
    if (!queryText.trim()) return;

    setChatMessages(prev => [...prev, { sender: 'user', text: queryText }]);
    setChatInput('');
    setBotLoading(true);

    try {
      const res = await fetch(`${API_BASE_URL}/api/v1/support/query`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Tenant-ID': tenant
        },
        body: JSON.stringify({ query: queryText })
      });

      if (res.ok) {
        const data = await res.json();
        setChatMessages(prev => [
          ...prev, 
          { sender: 'bot', text: data.response, ticketId: data.ticketId }
        ]);

        // Refresh support tickets list
        const ticketsRes = await fetch(`${API_BASE_URL}/api/v1/support/tickets`, {
          headers: { 'X-Tenant-ID': tenant }
        });
        if (ticketsRes.ok) {
          const data = await ticketsRes.json();
          setTickets(data);
        }
      }
    } catch (err) {
      console.error(err);
      setChatMessages(prev => [...prev, { sender: 'bot', text: 'Error contacting support bot service.' }]);
    } finally {
      setBotLoading(false);
    }
  };

  // Trigger report generation via Kafka
  const triggerReport = async () => {
    setReportSuccess(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/v1/reports/request`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Tenant-ID': tenant
        },
        body: JSON.stringify({ eventType: metricType, windowType: windowType })
      });

      if (res.ok) {
        const data = await res.json();
        setReportSuccess(data.message);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const currentAverage = metrics.length > 0 
    ? (metrics.reduce((acc, m) => acc + m.valueAvg, 0) / metrics.length).toFixed(2)
    : '0.00';

  const currentCount = metrics.length > 0
    ? metrics.reduce((acc, m) => acc + m.valueCount, 0)
    : 0;

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col antialiased">
      {/* Header */}
      <header className="border-b border-zinc-800 bg-zinc-900/60 backdrop-blur-md sticky top-0 z-50 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-gradient-to-tr from-emerald-500 to-teal-400 rounded-xl shadow-lg shadow-emerald-500/10">
            <Activity className="h-6 w-6 text-zinc-950 stroke-[2.5]" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-white flex items-center gap-2">
              PulseMetrics 
              <span className="text-xs px-2.5 py-0.5 rounded-full font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                Real-Time
              </span>
            </h1>
            <p className="text-xs text-zinc-400 font-mono">10K+ events/sec pipeline dashboard</p>
          </div>
        </div>

        <div className="flex items-center gap-4">
          {/* Connection Status indicator */}
          <div className="flex items-center gap-2 text-xs font-mono px-3 py-1.5 rounded-lg bg-zinc-800/40 border border-zinc-700/60">
            <span className={`h-2.5 w-2.5 rounded-full ${connected ? 'bg-emerald-500 animate-pulse' : 'bg-red-500'}`} />
            <span className="text-zinc-300">{connected ? 'KAFKA ACTIVE' : 'NO KAFKA FEED'}</span>
          </div>

          {/* Tenant isolation selector */}
          <div className="flex items-center gap-2.5 bg-zinc-800/50 border border-zinc-700 px-3 py-1.5 rounded-lg shadow-sm">
            <Shield className="h-4 w-4 text-emerald-400" />
            <span className="text-xs font-medium text-zinc-300">Tenant:</span>
            <select 
              value={tenant} 
              onChange={(e) => setTenant(e.target.value)} 
              className="bg-transparent text-xs font-bold text-white focus:outline-none cursor-pointer"
            >
              <option value="tenant_1" className="bg-zinc-900 text-white">Acme Corp (Tenant 1)</option>
              <option value="tenant_2" className="bg-zinc-900 text-white">Stark Industries (Tenant 2)</option>
              <option value="tenant_3" className="bg-zinc-900 text-white">Wayne Enterprises (Tenant 3)</option>
            </select>
          </div>
        </div>
      </header>

      {/* Main Grid */}
      <main className="flex-1 p-6 grid grid-cols-1 lg:grid-cols-4 gap-6 max-w-7xl w-full mx-auto">
        
        {/* Metric selection bar & KPI blocks */}
        <div className="lg:col-span-3 flex flex-col gap-6">
          
          {/* Filter row */}
          <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-xl bg-zinc-900/40 border border-zinc-800/80">
            <div className="flex items-center gap-3">
              <span className="text-sm font-medium text-zinc-400">Metric Type:</span>
              <div className="flex gap-2">
                {availableTypes.map((type) => (
                  <button
                    key={type}
                    onClick={() => setMetricType(type)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                      metricType === type 
                        ? 'bg-emerald-500 text-zinc-950 shadow-md shadow-emerald-500/20' 
                        : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
                    }`}
                  >
                    {type.replace('_', ' ').toUpperCase()}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-3">
              <span className="text-sm font-medium text-zinc-400">Window:</span>
              <div className="flex gap-1.5 bg-zinc-850 p-1 rounded-lg border border-zinc-800">
                {['1m', '5m', '1h', '24h'].map((w) => (
                  <button
                    key={w}
                    onClick={() => setWindowType(w)}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium ${
                      windowType === w ? 'bg-zinc-700 text-white' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {w}
                  </button>
                ))}
              </div>
              <button 
                onClick={fetchData}
                className="p-1.5 bg-zinc-800 hover:bg-zinc-700 rounded-lg transition-colors border border-zinc-700"
                title="Force Refresh"
              >
                <RefreshCw className="h-4.5 w-4.5 text-zinc-300" />
              </button>
            </div>
          </div>

          {/* KPI Dashboard cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="p-5 rounded-2xl bg-zinc-900/40 border border-zinc-850 flex items-center gap-4 relative overflow-hidden group">
              <div className="p-3 bg-emerald-500/10 rounded-xl text-emerald-400">
                <Activity className="h-6 w-6" />
              </div>
              <div>
                <span className="text-xs font-mono text-zinc-400">AVERAGE VALUE</span>
                <h3 className="text-2xl font-bold text-white tracking-tight mt-1">{currentAverage}</h3>
              </div>
            </div>

            <div className="p-5 rounded-2xl bg-zinc-900/40 border border-zinc-850 flex items-center gap-4 relative overflow-hidden group">
              <div className="p-3 bg-teal-500/10 rounded-xl text-teal-400">
                <Database className="h-6 w-6" />
              </div>
              <div>
                <span className="text-xs font-mono text-zinc-400">TOTAL EVENTS</span>
                <h3 className="text-2xl font-bold text-white tracking-tight mt-1">{currentCount.toLocaleString()}</h3>
              </div>
            </div>

            <div className="p-5 rounded-2xl bg-zinc-900/40 border border-zinc-850 flex items-center gap-4 relative overflow-hidden group">
              <div className="p-3 bg-red-500/10 rounded-xl text-red-400">
                <AlertTriangle className="h-6 w-6" />
              </div>
              <div>
                <span className="text-xs font-mono text-zinc-400">ACTIVE ALERTS</span>
                <h3 className="text-2xl font-bold text-white tracking-tight mt-1">
                  {alerts.filter(a => a.status === 'ACTIVE').length}
                </h3>
              </div>
            </div>
          </div>

          {/* Recharts Area Chart Card */}
          <div className="p-6 rounded-2xl bg-zinc-900/40 border border-zinc-850 flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-white tracking-tight">Windowed Aggregates</h3>
                <p className="text-xs text-zinc-400 font-mono">Aggregated average value in CockroachDB ({windowType} window)</p>
              </div>
              <span className="text-xs font-bold text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-1 rounded-full">
                LIVE METRICS
              </span>
            </div>

            <div className="h-72 w-full mt-4">
              {metrics.length === 0 ? (
                <div className="h-full flex items-center justify-center border border-dashed border-zinc-800 rounded-xl bg-zinc-950/20 text-zinc-500 font-mono text-sm">
                  Waiting for simulator metrics to stream...
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={metrics} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                    <defs>
                      <linearGradient id="colorAvg" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#10b981" stopOpacity={0.25}/>
                        <stop offset="95%" stopColor="#10b981" stopOpacity={0.00}/>
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                    <XAxis 
                      dataKey="windowStart" 
                      tickFormatter={(str) => {
                        try {
                          const date = new Date(str);
                          return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
                        } catch (e) {
                          return str;
                        }
                      }}
                      stroke="#71717a"
                      fontSize={11}
                      fontFamily="JetBrains Mono"
                    />
                    <YAxis stroke="#71717a" fontSize={11} fontFamily="JetBrains Mono" />
                    <Tooltip 
                      contentStyle={{ backgroundColor: '#18181b', borderColor: '#27272a', borderRadius: '8px' }}
                      labelStyle={{ color: '#a1a1aa', fontSize: '11px', fontFamily: 'JetBrains Mono' }}
                      itemStyle={{ color: '#fff', fontSize: '13px' }}
                      labelFormatter={(label) => new Date(label).toLocaleString()}
                    />
                    <Area 
                      type="monotone" 
                      dataKey="valueAvg" 
                      stroke="#10b981" 
                      strokeWidth={2}
                      fillOpacity={1} 
                      fill="url(#colorAvg)" 
                      name="Average"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          {/* Reporting Panel */}
          <div className="p-6 rounded-2xl bg-zinc-900/40 border border-zinc-850 flex flex-col gap-4">
            <h3 className="text-base font-bold text-white tracking-tight flex items-center gap-2">
              <FileText className="h-5 w-5 text-emerald-400" />
              Event-Driven Report Generator
            </h3>
            <p className="text-sm text-zinc-400">
              Generates a CSV report summarizing the past 7 days of aggregated data. This triggers a Kafka event to compile historical records with tenant isolation.
            </p>
            <div className="flex items-center gap-4 mt-2">
              <button
                onClick={triggerReport}
                className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-white text-xs font-semibold rounded-lg border border-zinc-700 transition-colors flex items-center gap-2"
              >
                <Download className="h-4 w-4" />
                Request Report via Kafka
              </button>
            </div>
            {reportSuccess && (
              <div className="p-3 bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs font-mono rounded-lg">
                {reportSuccess}
              </div>
            )}
          </div>

        </div>

        {/* Right sidebar: Alerts & Support Chatbot */}
        <div className="flex flex-col gap-6">

          {/* Real-time Alerts Feed */}
          <div className="p-5 rounded-2xl bg-zinc-900/40 border border-zinc-850 flex flex-col h-72">
            <h3 className="text-sm font-bold text-white tracking-tight flex items-center justify-between mb-4 border-b border-zinc-800 pb-2.5">
              <span className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-red-500" />
                Live Anomaly Alerts
              </span>
              <span className="px-2 py-0.5 bg-red-500/15 text-red-400 font-mono text-[10px] rounded-full border border-red-500/20 animate-pulse">
                REAL-TIME Feed
              </span>
            </h3>

            <div className="flex-1 overflow-y-auto flex flex-col gap-2.5 pr-1">
              {alerts.length === 0 ? (
                <div className="h-full flex items-center justify-center border border-dashed border-zinc-800 rounded-lg text-zinc-600 font-mono text-xs text-center p-4">
                  No anomalies detected. System running normally.
                </div>
              ) : (
                alerts.map((alert) => (
                  <div 
                    key={alert.id} 
                    className="p-3 bg-red-500/5 hover:bg-red-500/10 border border-red-500/10 rounded-xl transition-all"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-red-400 font-mono tracking-wider">
                        {alert.metricName.toUpperCase()}
                      </span>
                      <span className="text-[10px] text-zinc-500 font-mono">
                        {new Date(alert.createdAt || Date.now()).toLocaleTimeString()}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-300 mt-1 leading-relaxed">{alert.message}</p>
                    <div className="flex items-center gap-2 mt-1.5 text-[10px] font-mono text-zinc-400">
                      <span>Value: <strong className="text-zinc-200">{alert.alertValue.toFixed(1)}</strong></span>
                      <span>Z-Score: <strong className="text-zinc-200">{alert.zScore.toFixed(1)}</strong></span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Support Ticket history */}
          <div className="p-5 rounded-2xl bg-zinc-900/40 border border-zinc-850 flex flex-col h-56">
            <h3 className="text-sm font-bold text-white tracking-tight flex items-center gap-2 mb-3 border-b border-zinc-800 pb-2.5">
              <Users className="h-4 w-4 text-emerald-400" />
              Support Ticket Escalations
            </h3>

            <div className="flex-1 overflow-y-auto flex flex-col gap-2 pr-1">
              {tickets.length === 0 ? (
                <div className="h-full flex items-center justify-center border border-dashed border-zinc-800 rounded-lg text-zinc-600 font-mono text-xs text-center">
                  No active support tickets.
                </div>
              ) : (
                tickets.map((t) => (
                  <div key={t.id} className="p-2.5 bg-zinc-800/40 border border-zinc-700/40 rounded-lg text-xs">
                    <div className="flex items-center justify-between font-mono text-[10px] text-zinc-400">
                      <span>TICKET #{t.id}</span>
                      <span className={`px-1.5 py-0.5 rounded-full font-bold ${
                        t.status === 'AUTO_RESOLVED' 
                          ? 'bg-emerald-500/10 text-emerald-400' 
                          : 'bg-yellow-500/10 text-yellow-400'
                      }`}>
                        {t.status}
                      </span>
                    </div>
                    <p className="text-zinc-300 mt-1 truncate" title={t.userQuery}>{t.userQuery}</p>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Chatbot Interface */}
          <div className="p-5 rounded-2xl bg-zinc-900/40 border border-zinc-850 flex flex-col h-80">
            <h3 className="text-sm font-bold text-white tracking-tight flex items-center gap-2 mb-3 border-b border-zinc-800 pb-2.5">
              <Bot className="h-4.5 w-4.5 text-emerald-400" />
              Redis FAQ Bot
            </h3>

            <div className="flex-1 overflow-y-auto flex flex-col gap-3 mb-3 pr-1 text-xs">
              {chatMessages.map((msg, idx) => (
                <div 
                  key={idx} 
                  className={`p-2.5 rounded-xl max-w-[85%] leading-relaxed ${
                    msg.sender === 'user' 
                      ? 'bg-emerald-500/10 border border-emerald-500/20 text-emerald-200 self-end rounded-tr-none' 
                      : 'bg-zinc-800 border border-zinc-700 text-zinc-300 self-start rounded-tl-none'
                  }`}
                >
                  <p>{msg.text}</p>
                  {msg.ticketId && (
                    <div className="mt-1.5 p-1 bg-yellow-500/10 border border-yellow-500/20 rounded font-mono text-[10px] text-yellow-400">
                      Escalated Ticket ID: #{msg.ticketId}
                    </div>
                  )}
                </div>
              ))}
              {botLoading && (
                <div className="bg-zinc-800 p-2.5 rounded-xl self-start rounded-tl-none font-mono text-[10px] text-zinc-400 animate-pulse">
                  Bot is processing...
                </div>
              )}
            </div>

            {/* Quick clicks */}
            <div className="flex flex-wrap gap-1 mb-2.5">
              {['api slow', 'kafka lag', 'anomaly threshold'].map((q) => (
                <button
                  key={q}
                  onClick={() => handleChatSubmit(undefined, q)}
                  className="px-2 py-1 bg-zinc-800/80 hover:bg-zinc-700/80 text-zinc-400 hover:text-zinc-200 text-[10px] rounded border border-zinc-700/50 font-medium transition-colors"
                >
                  {q}
                </button>
              ))}
            </div>

            <form onSubmit={handleChatSubmit} className="flex gap-2">
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Ask bot..."
                className="flex-1 bg-zinc-950 border border-zinc-850 px-3 py-2 rounded-lg text-xs text-white focus:outline-none focus:border-emerald-500/50"
              />
              <button 
                type="submit"
                className="p-2 bg-emerald-500 text-zinc-950 rounded-lg hover:bg-emerald-400 transition-colors"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>

        </div>

      </main>
    </div>
  );
}
