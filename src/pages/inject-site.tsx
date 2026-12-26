import React, { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  useLoginCarX,
  useRegisterCarX,
  useDeleteCarX,
  useRestoreAccount,
  useCloneAccount,
  useGetSavedCredentials,
  useSaveCredentials,
  useGetProfile,
  useInjectCurrency,
  useUnlockMaps,
  useUnlockMapsHouses,
  useUnlockClubs,
  useInjectCars,
  useUnlockStreetPass,
  useUnlockProfileStyle,
  useInjectAll,
  useSafeRepair,
  useGetCars,
  getGetCarsQueryKey,
  useGetCustomCars,
  getGetCustomCarsQueryKey,
  useGetExtremeCars,
  getGetExtremeCarsQueryKey,
  useGetTuningCatalog,
  getGetTuningCatalogQueryKey,
  useCheckBan,
} from "@/lib/api-client";
import { CurrencyInputPreset, CarsInjectInputMode } from "@/lib/api-client";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/hooks/use-toast";
import {
  LogOut, DollarSign, Map, Car, Star, Zap, Trophy,
  User, UserPlus, Eye, EyeOff, RefreshCw, CheckCircle2, AlertCircle, Users,
  Trash2, ShieldAlert, ShieldCheck, Copy, Check, Bookmark, Wrench,
  Flame, Layers, Sparkles, PackageCheck, Gift, Smile, ShoppingBag, Fuel, AlertTriangle,
  Gauge, Sliders, Cog, Award
} from "lucide-react";

interface CarXSession {
  token: string;
  carxId: string;
  email: string;
  password?: string;
  deviceId?: string;
  uniqueId?: string;
  profileStats?: any;
}

interface ProfileStats {
  silver: number;
  gold: number;
  xp: number;
  level: number;
  cars: number;
  clubs_count: number;
  real_estates_count: number;
  maps_count?: number;
  unlocked_maps?: string[];
  current_car: string;
  current_car_id?: string;
  current_car_name?: string;
  current_car_image?: string;
  streetPass: boolean;
  ep?: number;
  premium: boolean;
  isVerified: boolean;
  isBanned?: boolean;
  banReason?: string;
  name?: string;
  avatars_count?: number;
  frames_count?: number;
  banners_count?: number;
  cars_list?: Array<{
    id: string;
    descId: string;
    carName?: string;
    carBrand?: string;
    carYear?: string;
    carImage?: string;
    mileage?: number;
    rating?: number;
    engineId?: string;
    engineLabel?: string;
    drivetrain?: string;
    tireSet?: string;
    upgradedCount?: number;
    hasSelfTune?: boolean;
  }>;
  favorite_achievements?: string[];
  fast_travel_usage_count?: number;
  ad_reward_cooldowns_count?: number;
  vip_subscription_active?: boolean;
}

function StatBadge({ label, value, icon, accent, extraBtn }: { label: string; value: string | number; icon: string; accent?: string; extraBtn?: React.ReactNode }) {
  return (
    <div className={`cyber-card rounded-2xl p-3.5 flex flex-col justify-between transition-all hover:scale-[1.02] duration-200 border ${accent || "border-zinc-800"}`}>
      <div className="flex items-center justify-between">
        <span className="text-xl filter drop-shadow-[0_0_8px_rgba(255,255,255,0.2)]">{icon}</span>
        {extraBtn}
      </div>
      <div className="mt-2.5">
        <div className="text-base sm:text-lg font-mono font-black text-white truncate tracking-tight">
          {typeof value === "number" ? value.toLocaleString() : value}
        </div>
        <div className="text-[10px] font-chakra font-bold text-zinc-400 uppercase tracking-widest mt-0.5 flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-current opacity-70 animate-pulse" />
          {label}
        </div>
      </div>
    </div>
  );
}

function NumInput({
  label,
  value,
  onChange,
  min,
  max,
  placeholder,
  icon,
  accent,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  min?: number;
  max?: number;
  placeholder?: string;
  icon: string;
  accent: string;
}) {
  return (
    <div className="space-y-1.5">
      <label className={`text-xs font-chakra font-bold ${accent} flex items-center gap-1.5 uppercase tracking-wider`}>
        <span>{icon}</span> {label}
      </label>
      <input
        type="number"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        min={min}
        max={max}
        placeholder={placeholder}
        className="w-full bg-zinc-900/90 border border-zinc-700/80 rounded-xl px-3.5 py-2 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-amber-400 focus:shadow-[0_0_15px_rgba(245,158,11,0.2)] transition-all font-mono"
      />
    </div>
  );
}

function Toggle({ label, checked, onChange, accent }: { label: string; checked: boolean; onChange: (v: boolean) => void; accent: string }) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className={`flex items-center justify-between w-full px-3.5 py-2.5 rounded-xl border transition-all cursor-pointer font-chakra ${checked ? `${accent} border-opacity-50 shadow-[0_0_15px_rgba(255,255,255,0.05)]` : "bg-zinc-900/70 border-zinc-800 text-zinc-400 hover:border-zinc-700"}`}
    >
      <span className="text-xs font-bold text-white flex items-center gap-1.5">{label}</span>
      <div className={`w-9 h-5 rounded-full transition-all relative ${checked ? "bg-emerald-500 shadow-[0_0_10px_rgba(16,185,129,0.5)]" : "bg-zinc-700"}`}>
        <div className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow transition-all ${checked ? "left-4" : "left-0.5"}`} />
      </div>
    </button>
  );
}

function BatchField({ label, value, onChange, placeholder, icon, type = "text" }: {
  label: string; value: string; onChange: (v: string) => void;
  placeholder?: string; icon: string; type?: string;
}) {
  return (
    <div className="space-y-1">
      <label className="text-[10px] font-chakra font-bold text-zinc-400 uppercase tracking-widest flex items-center gap-1">
        <span>{icon}</span>{label}
      </label>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full bg-zinc-900/90 border border-zinc-700/80 rounded-xl px-3 py-2 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500/80 focus:shadow-[0_0_15px_rgba(16,185,129,0.2)] transition-all font-mono"
      />
    </div>
  );
}

function BatchForm({ userToken }: { userToken: string }) {
  const { toast } = useToast();
  const savedCredsQuery = useGetSavedCredentials();
  const [count, setCount] = useState("5");
  const [password, setPassword] = useState(() => localStorage.getItem("carx_default_password") || "CARXMING");

  useEffect(() => {
    const localSaved = localStorage.getItem("carx_default_password");
    if (!localSaved && savedCredsQuery.data?.credentials?.default_password) {
      setPassword(savedCredsQuery.data.credentials.default_password);
    }
  }, [savedCredsQuery.data]);

  const [silver, setSilver] = useState("10000000");
  const [gold, setGold] = useState("5000");
  const [xp, setXp] = useState("100000");
  const [carsMode, setCarsMode] = useState("extreme");
  const [carCount, setCarCount] = useState("50");
  const [includeMaps, setIncludeMaps] = useState(true);
  const [includeRealEstates, setIncludeRealEstates] = useState(true);
  const [includeClubs, setIncludeClubs] = useState(true);
  const [includeProfileStyle, setIncludeProfileStyle] = useState(true);
  const [includeArmory, setIncludeArmory] = useState(false);
  const [includeNeons, setIncludeNeons] = useState(false);
  const [includeStreetPass, setIncludeStreetPass] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [batchPhase, setBatchPhase] = useState("");
  const [batchTotal, setBatchTotal] = useState(0);
  const [batchDone, setBatchDone] = useState(0);
  const [commonPassword, setCommonPassword] = useState("");
  const [logs, setLogs] = useState<string[]>([]);
  const [results, setResults] = useState<{ email: string; password?: string; status: string; message?: string }[]>([]);

  const carsQuery = useGetCars({ userToken }, { query: { queryKey: getGetCarsQueryKey({ userToken }), enabled: true } });
  const totalCars = carsQuery.data?.total || 98;

  const CAR_MODES = [
    { v: "extreme", l: "🔥 Extreme Pro", sub: "117 Stage-5/Swaps" },
    { v: "mega_216", l: "👑 Mega 216", sub: "Base + Custom/Pro" },
    { v: "custom_fleet", l: "💎 Custom 117", sub: "Custom Fleet" },
    { v: "all", l: "📦 All Base", sub: `${totalCars || "?"} Base Cars` },
    { v: "first50", l: "🔢 First 50", sub: "50 Base Cars" },
    { v: "random10", l: "🎲 Random 10", sub: "10 Base Cars" },
    { v: "custom", l: "✏️ Custom", sub: "Pick Count" },
    { v: "none", l: "🚫 No Extra", sub: "Starter Car Only" },
  ];

  const handleBatch = async () => {
    const n = Math.min(Math.max(Number(count) || 1, 1), 30);
    const exactPw = (password || "CARXMING").trim() || "CARXMING";
    setRunning(true);
    setResults([]);
    setBatchTotal(n);
    setBatchDone(0);
    setCommonPassword(exactPw);
    setBatchPhase("Forging Master Blueprint (#1)...");
    setLogs([`⚙️ [PROTOCOL]: Forging Master Blueprint #1 + Fast Clone-Restore (x${n} | Password: ${exactPw})...`]);
    setProgress(2);

    try {
      const body = {
        count: n,
        password: exactPw,
        cash: Number(silver) || 0,
        gold: Number(gold) || 0,
        exp: Number(xp) || 0,
        cars_mode: carsMode,
        car_count: carsMode === "custom" ? (Number(carCount) || 25) : undefined,
        get_all_cars: carsMode !== "none",
        unlock_all: includeMaps,
        unlock_houses: includeRealEstates,
        unlock_clubs: includeClubs,
        unlock_profile_style: includeProfileStyle,
        unlock_armory: includeArmory,
        unlock_neons: includeNeons,
        inject_bp: includeStreetPass,
      };

      const res = await fetch("/api/carx/bulk-generate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userToken}`,
        },
        body: JSON.stringify(body),
      });

      const data = await res.json();

      if (!res.ok || !data.jobId) {
        toast({ title: "Bulk Failed", description: data.message || "Failed to start bulk generation", variant: "destructive" });
        setLogs((l) => [...l, `❌ Error: ${data.message || "Request failed"}`]);
        setRunning(false);
        return;
      }

      const jobId = data.jobId;
      setLogs((l) => [...l, `✅ Batch Thread Initialized! Job #${jobId}`]);

      const interval = setInterval(async () => {
        try {
          const statusRes = await fetch(`/api/carx/bulk-status/${jobId}`, {
            headers: { Authorization: `Bearer ${userToken}` },
          });
          const statusData = await statusRes.json();
          if (statusData.success && statusData.job) {
            const job = statusData.job;
            setProgress(typeof job.progress === "number" ? job.progress : 0);
            if (job.phase) setBatchPhase(job.phase);
            if (typeof job.total === "number") setBatchTotal(job.total);
            if (typeof job.completed === "number") setBatchDone(job.completed);
            if (job.commonPassword) setCommonPassword(job.commonPassword);
            if (job.logs) setLogs(job.logs);
            if (job.results) setResults(job.results);

            if (job.status === "completed" || job.status === "cancelled") {
              clearInterval(interval);
              setProgress(job.status === "completed" ? 100 : (job.progress || 0));
              setRunning(false);
              const okCount = (job.results || []).filter((r: any) => r.status === "success").length;
              toast({ title: "Batch Completed!", description: `${okCount}/${n} accounts ready (Master + Clone Restore)` });
            }
          }
        } catch {
          // ignore poll error
        }
      }, 400);
    } catch (err: any) {
      toast({ title: "Bulk Failed", description: err.message || "Network error", variant: "destructive" });
      setRunning(false);
    }
  };

  return (
    <div className="cyber-card rounded-3xl p-4 sm:p-6 space-y-4 border border-zinc-800">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-zinc-800/80">
        <div className="flex items-center gap-2">
          <span className="text-xl">⚡</span>
          <div>
            <h3 className="text-xs font-gaming font-bold text-white tracking-widest uppercase">
              BATCH DRIVER FACTORY
            </h3>
            <p className="text-[10px] font-chakra text-zinc-400">
              Store Register + NRE-Safe v76 Sync (Zero email verification needed)
            </p>
          </div>
        </div>
        <span className="text-[10px] font-mono px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-bold">
          V76 SYNC ENGINE
        </span>
      </div>

      {/* Row 1: count + password */}
      <div className="grid grid-cols-2 gap-3">
        <BatchField label="Accounts Count (max 30)" value={count} onChange={setCount} placeholder="5" icon="👥" type="number" />
        <BatchField label="Shared Password (All Accounts)" value={password} onChange={setPassword} placeholder="CARXMING" icon="🔑" />
      </div>

      {/* Row 2: Currency + Quick Presets */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[10px] font-chakra font-bold text-zinc-400 uppercase tracking-widest flex items-center gap-1.5">
            <span>💰</span> Starting Currency Engine
          </p>
          <div className="flex flex-wrap gap-1.5">
            {[
              { label: "💵 1K", s: "1000", g: "1000", x: "100" },
              { label: "🛡️ Safe 50K", s: "50000", g: "5000", x: "93060" },
              { label: "🥈 Med 10M", s: "10000000", g: "5000", x: "100000" },
              { label: "💎 Max 50M", s: "50000000", g: "9999", x: "999999" },
            ].map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => { setSilver(p.s); setGold(p.g); setXp(p.x); }}
                className="px-2 py-0.5 rounded-lg bg-zinc-900 hover:bg-amber-500/20 border border-zinc-700 hover:border-amber-400/50 text-[10px] font-mono text-zinc-300 cursor-pointer transition-all"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <BatchField label="Silver Cash" value={silver} onChange={setSilver} placeholder="10000000" icon="🪙" type="number" />
          <BatchField label="Gold Coins" value={gold} onChange={setGold} placeholder="5000" icon="💎" type="number" />
          <BatchField label="EXP Points" value={xp} onChange={setXp} placeholder="100000" icon="⚡" type="number" />
        </div>
      </div>

      {/* Row 3: Cars mode */}
      <div>
        <p className="text-[10px] font-chakra font-bold text-zinc-400 uppercase tracking-widest mb-2 flex items-center gap-1.5">
          <span>🚗</span> Garage Vehicle Package
        </p>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          {CAR_MODES.map(({ v, l, sub }) => (
            <button
              key={v}
              type="button"
              onClick={() => setCarsMode(v)}
              className={`flex flex-col items-center py-2 px-1 rounded-xl text-center transition-all border cursor-pointer ${
                carsMode === v ? "bg-purple-600 border-purple-400 text-white shadow-[0_0_15px_rgba(168,85,247,0.3)] font-bold" : "bg-zinc-900 border-zinc-800 text-zinc-400 hover:bg-zinc-800"
              }`}
            >
              <span className="text-xs font-chakra">{l}</span>
              <span className={`text-[9px] font-mono mt-0.5 ${carsMode === v ? "text-purple-200" : "text-zinc-500"}`}>{sub}</span>
            </button>
          ))}
        </div>
        <AnimatePresence>
          {carsMode === "custom" && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden mt-2">
              <BatchField label="Exact Car Count" value={carCount} onChange={setCarCount} placeholder="50" icon="🔢" type="number" />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Row 4: Cooler Toggles */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        <Toggle label="🗺️ All 7 Maps (Airport + Fixed Maps + DLCs)" checked={includeMaps} onChange={setIncludeMaps} accent="bg-cyan-500/10 border-cyan-500 text-cyan-300" />
        <Toggle label="🏠 53 Real Estates & 159 Slots" checked={includeRealEstates} onChange={setIncludeRealEstates} accent="bg-emerald-500/10 border-emerald-500 text-emerald-300" />
        <Toggle label="🏁 All 22 Racing Clubs & Bosses" checked={includeClubs} onChange={setIncludeClubs} accent="bg-purple-500/10 border-purple-500 text-purple-300" />
        <Toggle label="🎭 22 Avatars, Frames, Banners & 318 Rewards" checked={includeProfileStyle} onChange={setIncludeProfileStyle} accent="bg-pink-500/10 border-pink-500 text-pink-300" />
        <Toggle label="🔧 99x Tire Sets & Tuning Armory" checked={includeArmory} onChange={setIncludeArmory} accent="bg-rose-500/10 border-rose-500 text-rose-300" />
        <Toggle label="🌈 RGB + Animated Neons & All Car Parts" checked={includeNeons} onChange={setIncludeNeons} accent="bg-indigo-500/10 border-indigo-500 text-indigo-300" />
        <Toggle label="🎟️ StreetPass 1.25 (Pass Only · No EP)" checked={includeStreetPass} onChange={setIncludeStreetPass} accent="bg-yellow-500/10 border-yellow-500 text-yellow-300" />
      </div>

      <button
        onClick={handleBatch}
        disabled={running}
        className="w-full py-3.5 rounded-xl font-gaming font-bold text-xs tracking-widest uppercase bg-gradient-to-r from-emerald-600 via-teal-500 to-emerald-500 text-white hover:from-emerald-500 hover:to-teal-400 disabled:opacity-40 disabled:cursor-not-allowed transition-all shadow-[0_0_25px_rgba(16,185,129,0.3)] hover:shadow-[0_0_35px_rgba(16,185,129,0.5)] cursor-pointer"
      >
        {running ? (
          <span className="flex items-center justify-center gap-2">
            <RefreshCw className="w-4 h-4 animate-spin" />
            FABRICATING {count} DRIVERS ({progress}%)...
          </span>
        ) : (
          <span className="flex items-center justify-center gap-2">
            <Users className="w-4 h-4" />
            INITIALIZE {count || "?"} BATCH ACCOUNTS
          </span>
        )}
      </button>

      {/* Exact Live Progress Bar */}
      {(running || progress > 0) && (
        <div className="bg-black/80 border border-emerald-500/30 rounded-xl p-3 space-y-2">
          <div className="flex items-center justify-between text-[11px] font-mono">
            <span className="text-emerald-300 font-bold truncate pr-2">
              {batchPhase || (running ? "Processing Batch..." : "Batch Completed")}
            </span>
            <span className="text-white font-bold shrink-0 tabular-nums">
              {progress}% {batchTotal > 0 ? `(${batchDone}/${batchTotal})` : ""}
            </span>
          </div>
          <div className="w-full h-2.5 bg-zinc-900 rounded-full overflow-hidden border border-zinc-800">
            <div
              className="h-full bg-gradient-to-r from-emerald-500 via-teal-400 to-cyan-400 transition-all duration-300 ease-out"
              style={{ width: `${Math.min(100, Math.max(0, progress))}%` }}
            />
          </div>
        </div>
      )}

      {/* Live Console Logs */}
      {logs.length > 0 && (
        <div className="bg-black/90 border border-emerald-500/30 rounded-xl p-3 font-mono text-xs max-h-40 overflow-y-auto space-y-1 shadow-inner">
          <p className="text-[10px] text-emerald-400 font-bold uppercase tracking-widest mb-1 flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            TELEMETRY BATCH STREAM
          </p>
          {logs.map((log, i) => (
            <div key={i} className="text-zinc-300 text-[11px] leading-relaxed">{log}</div>
          ))}
        </div>
      )}

      {/* Results List */}
      {results.length > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[10px] font-chakra font-bold text-zinc-400 uppercase tracking-widest">
              Accounts Ready — {results.filter(r => r.status === "success").length}/{results.length}
              {commonPassword ? ` · Password: ${commonPassword}` : ""}
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              {results.some(r => r.status === "success") && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const okRows = results.filter(r => r.status === "success");
                      const text = okRows.map(r => `${r.email}:${r.password || commonPassword || password || "CARXMING"}`).join("\n");
                      navigator.clipboard.writeText(text);
                      toast({ title: "Copied All Credentials", description: `${okRows.length} email:password pair(s) copied` });
                    }}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 text-[10px] font-mono font-bold cursor-pointer transition-all"
                  >
                    <Copy className="w-3 h-3" />
                    Copy All (Email:Pass)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const okRows = results.filter(r => r.status === "success");
                      navigator.clipboard.writeText(okRows.map(r => r.email).join("\n"));
                      toast({ title: "Copied All Emails", description: `${okRows.length} email(s) copied` });
                    }}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-[10px] font-mono font-bold cursor-pointer transition-all"
                  >
                    <Copy className="w-3 h-3" />
                    Copy All Emails
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const pw = commonPassword || results.find(r => r.password)?.password || password || "CARXMING";
                      navigator.clipboard.writeText(pw);
                      toast({ title: "Copied Shared Password", description: pw });
                    }}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-200 text-[10px] font-mono font-bold cursor-pointer transition-all"
                  >
                    <Copy className="w-3 h-3" />
                    Copy Password
                  </button>
                </>
              )}
            </div>
          </div>
          <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
            {results.map((r, i) => {
              const rowPass = r.password || commonPassword || password || "CARXMING";
              return (
                <div key={i} className={`flex items-center gap-2 text-xs px-3 py-2 rounded-xl border ${r.status === "success" ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300" : "bg-red-500/10 border-red-500/30 text-red-300"}`}>
                  {r.status === "success" ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />}
                  <span className="font-mono flex-1 truncate select-all">{r.email}</span>
                  {r.status === "success" && (
                    <span className="font-mono text-zinc-400 text-[10px] shrink-0 select-all">{rowPass}</span>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(r.email);
                      toast({ title: "Copied Email", description: r.email });
                    }}
                    className="px-1.5 py-0.5 hover:bg-zinc-800 rounded text-zinc-300 hover:text-white text-[10px] font-mono flex items-center gap-1 transition-colors cursor-pointer shrink-0"
                    title="Copy Email Only"
                  >
                    <Copy className="w-3 h-3" />
                    Email
                  </button>
                  {r.status === "success" && (
                    <button
                      type="button"
                      onClick={() => {
                        const pair = `${r.email}:${rowPass}`;
                        navigator.clipboard.writeText(pair);
                        toast({ title: "Copied Email & Password", description: pair });
                      }}
                      className="px-1.5 py-0.5 bg-emerald-500/20 hover:bg-emerald-500/35 rounded text-emerald-200 text-[10px] font-mono flex items-center gap-1 transition-colors cursor-pointer shrink-0"
                      title="Copy Email:Password"
                    >
                      <Copy className="w-3 h-3" />
                      Both
                    </button>
                  )}
                  {r.message && <span className="text-red-400 text-[10px] shrink-0">{r.message}</span>}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function LoginForm({ userToken, onSuccess }: { userToken: string; onSuccess: (s: CarXSession) => void }) {
  const [mode, setMode] = useState<"login" | "register" | "restore" | "clone" | "delete" | "bulk">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState(() => localStorage.getItem("carx_default_password") || "");
  const [showPw, setShowPw] = useState(false);

  // Clone Account state (login Master source -> clone into Register OR Login Target)
  const [masterEmail, setMasterEmail] = useState("");
  const [masterPassword, setMasterPassword] = useState("");
  const [showMasterPw, setShowMasterPw] = useState(false);
  const [cloneTargetMode, setCloneTargetMode] = useState<"register" | "login">("register");
  const [cloneStatus, setCloneStatus] = useState<string[]>([]);

  // Restore Studio state (works with Register or Login, injects all selected modules at once)
  const [restoreAuthMode, setRestoreAuthMode] = useState<"login" | "register">("login");
  const [restoreSource, setRestoreSource] = useState<"account" | "server_backup" | "upload_json">("account");
  const [uploadedBackupJson, setUploadedBackupJson] = useState<any>(null);
  const [uploadedBackupName, setUploadedBackupName] = useState("");
  const [rsExtremeCars, setRsExtremeCars] = useState(true);
  const [rsMaps, setRsMaps] = useState(true);
  const [rsRealEstates, setRsRealEstates] = useState(true);
  const [rsClubs, setRsClubs] = useState(true);
  const [rsCurrencyMode, setRsCurrencyMode] = useState<"medium" | "max" | "safe" | "none">("medium");
  const [rsAvatars, setRsAvatars] = useState(false);
  const [rsArmory, setRsArmory] = useState(false);
  const [rsNeons, setRsNeons] = useState(false);
  const [rsStreetPass, setRsStreetPass] = useState(false);
  const [restoreStatus, setRestoreStatus] = useState<string[]>([]);
  const { toast } = useToast();

  const savedCredsQuery = useGetSavedCredentials();
  const saveCredsMutation = useSaveCredentials();

  useEffect(() => {
    const localSaved = localStorage.getItem("carx_default_password");
    if (localSaved && !password) {
      setPassword(localSaved);
      return;
    }
    if (!localSaved && savedCredsQuery.data?.credentials?.default_password && !password) {
      setPassword(savedCredsQuery.data.credentials.default_password);
    }
  }, [savedCredsQuery.data]);

  const login = useLoginCarX({
    mutation: {
      onSuccess: (d) => {
        if (d.success === false || !d.token) {
          toast({
            title: "Login Failed",
            description: d.message || d.error || "Invalid credentials or CarX login rejected.",
            variant: "destructive"
          });
          return;
        }
        if (d.isBanned || d.profileStats?.isBanned) {
          toast({
            title: "🚨 Ban Detected on Account!",
            description: d.banReason || d.profileStats?.banReason || "CarX anti-cheat flagged this account as banned or restricted.",
            variant: "destructive"
          });
        }
        onSuccess({
          token: d.token || "",
          carxId: d.userId || d.user_id || "",
          email: d.email || email,
          password: password,
          deviceId: d.deviceId || "",
          uniqueId: d.uniqueId || "",
          profileStats: d.profileStats
        });
      },
      onError: (err) => {
        const msg = (err as { response?: { data?: { error?: string; message?: string } } })?.response?.data?.message || (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
        toast({ title: "Login Failed", description: msg || "Invalid credentials", variant: "destructive" });
      },
    },
  });

  const register = useRegisterCarX({
    mutation: {
      onSuccess: (d) => {
        if (d.success === false || !d.token) {
          toast({ title: "Registration Failed", description: d.message || "Failed to create account.", variant: "destructive" });
          return;
        }
        if (d.isBanned || d.profileStats?.isBanned) {
          toast({
            title: "🚨 Ban Detected on Account!",
            description: d.banReason || d.profileStats?.banReason || "CarX anti-cheat flagged this account as banned.",
            variant: "destructive"
          });
        } else {
          toast({ title: "Driver Account Initialized! 🏎️", description: "Starter blueprint applied successfully." });
        }
        onSuccess({
          token: d.token || "",
          carxId: d.userId || d.user_id || "",
          email: d.email || email,
          password: password,
          deviceId: d.deviceId || "",
          uniqueId: d.uniqueId || "",
          profileStats: d.profileStats
        });
      },
      onError: (err) => {
        const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
        toast({ title: "Registration Failed", description: msg || "Try a different email", variant: "destructive" });
      },
    },
  });

  const deleteAcc = useDeleteCarX({
    mutation: {
      onSuccess: (d) => {
        if (d.success) {
          toast({ title: "Account Purged! 🗑️", description: d.message || "CarX account has been completely wiped from server." });
          setPassword("");
        } else {
          toast({ title: "Delete Failed", description: d.message || "Could not delete account. Check credentials.", variant: "destructive" });
        }
      },
      onError: (err) => {
        const msg = (err as { response?: { data?: { error?: string; message?: string } } })?.response?.data?.message || (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
        toast({ title: "Delete Failed", description: msg || "Failed to delete account", variant: "destructive" });
      }
    }
  });

  const restoreAcc = useRestoreAccount({
    mutation: {
      onSuccess: (d: any) => {
        if (d.success) {
          toast({
            title: "Restore & Inject Complete! 🔄",
            description: d.message || "Profile restored and all selected modules synced cleanly!"
          });
          if (d.stepsCompleted) {
            setRestoreStatus(d.stepsCompleted);
          }
          if (d.token) {
            onSuccess({
              token: d.token,
              carxId: d.carxId || "",
              email: d.email || email,
              password: password,
              deviceId: d.deviceId || "",
              uniqueId: d.uniqueId || "",
              profileStats: d.profileStats
            });
          }
        } else {
          toast({
            title: "Restore Failed",
            description: d.message || "Restore sync encountered an issue.",
            variant: "destructive"
          });
          if (d.stepsCompleted) {
            setRestoreStatus(d.stepsCompleted);
          }
        }
      },
      onError: (err: any) => {
        const msg = err?.response?.data?.message || err?.response?.data?.error || err?.message || "Restore failed";
        toast({ title: "Restore Failed", description: msg, variant: "destructive" });
      }
    }
  });

  const cloneAcc = useCloneAccount({
    mutation: {
      onSuccess: (d: any) => {
        if (d.success) {
          toast({
            title: "Master Clone Complete! 🧬",
            description: d.message || "Master profile cloned onto target account cleanly!"
          });
          if (d.stepsCompleted) {
            setCloneStatus(d.stepsCompleted);
          }
          if (d.token) {
            onSuccess({
              token: d.token,
              carxId: d.carxId || "",
              email: d.email || email,
              password: d.password || password,
              deviceId: d.deviceId || "",
              uniqueId: d.uniqueId || "",
              profileStats: d.profileStats
            });
          }
        } else {
          toast({
            title: "Clone Failed",
            description: d.message || "Clone sync encountered an issue.",
            variant: "destructive"
          });
          if (d.stepsCompleted) {
            setCloneStatus(d.stepsCompleted);
          }
        }
      },
      onError: (err: any) => {
        const msg = err?.response?.data?.message || err?.response?.data?.error || err?.message || "Clone failed";
        toast({ title: "Clone Failed", description: msg, variant: "destructive" });
      }
    }
  });

  const handleDelete = () => {
    if (!email || !password) {
      toast({ title: "Missing Information", description: "Please enter account email and password to delete.", variant: "destructive" });
      return;
    }
    if (!window.confirm(`⚠️ Are you sure you want to permanently delete CarX account: ${email}?\nThis uses the bot's fast anonymous & token purge sequence. This cannot be undone!`)) {
      return;
    }
    deleteAcc.mutate({
      data: {
        email,
        password,
        userToken,
        token: userToken,
      }
    });
  };

  const handleRestore = () => {
    const cleanEmail = email.trim();
    const finalEmail = (restoreAuthMode === "register" && cleanEmail && !cleanEmail.includes("@")) ? `${cleanEmail}@carxming.com` : cleanEmail;
    const finalPass = password.trim() || (restoreAuthMode === "register" ? "CARXMING" : "");
    if (!finalEmail || !finalPass) {
      toast({ title: "Missing Credentials", description: `Enter email and password to ${restoreAuthMode} & restore.`, variant: "destructive" });
      return;
    }
    if (restoreSource === "upload_json" && !uploadedBackupJson) {
      toast({ title: "No Backup JSON Uploaded", description: "Select a .json profile file or switch source to Account / Server Backup.", variant: "destructive" });
      return;
    }
    setRestoreStatus([`Connecting via ${restoreAuthMode.toUpperCase()} + NRE-Safe v76 Sync...`]);
    restoreAcc.mutate({
      data: {
        auth_mode: restoreAuthMode,
        email: finalEmail,
        password: finalPass,
        use_backup_file: restoreSource === "server_backup",
        backup_profile: restoreSource === "upload_json" ? uploadedBackupJson : null,
        include_extreme_cars: rsExtremeCars,
        include_maps: rsMaps,
        include_real_estates: rsRealEstates,
        include_clubs: rsClubs,
        currency_mode: rsCurrencyMode,
        include_avatars: rsAvatars,
        include_armory: rsArmory,
        include_neons: rsNeons,
        include_streetpass: rsStreetPass,
        userToken,
        token: userToken,
      }
    });
  };

  const handleClone = () => {
    const cleanMasterEmail = masterEmail.trim();
    const cleanMasterPass = masterPassword.trim();
    const cleanTargetEmail = email.trim();
    const finalTargetEmail = (cloneTargetMode === "register" && cleanTargetEmail && !cleanTargetEmail.includes("@")) ? `${cleanTargetEmail}@carxming.com` : cleanTargetEmail;
    const finalTargetPass = password.trim() || (cloneTargetMode === "register" ? "CARXMING" : "");
    if (!cleanMasterEmail || !cleanMasterPass) {
      toast({ title: "Missing Master Credentials", description: "Enter Master account email and password to clone from.", variant: "destructive" });
      return;
    }
    if (!finalTargetEmail || !finalTargetPass) {
      toast({ title: "Missing Target Credentials", description: `Enter Target email and password to ${cloneTargetMode} & clone into.`, variant: "destructive" });
      return;
    }
    setCloneStatus([`Connecting to Master (${cleanMasterEmail}) & preparing ${cloneTargetMode.toUpperCase()} clone...`]);
    cloneAcc.mutate({
      data: {
        master_email: cleanMasterEmail,
        master_password: cleanMasterPass,
        target_mode: cloneTargetMode,
        target_email: finalTargetEmail,
        target_password: finalTargetPass,
        userToken,
        token: userToken,
      }
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === "clone") {
      handleClone();
      return;
    }
    if (!email || !password) return;

    if (mode === "delete") {
      handleDelete();
      return;
    }

    if (mode === "restore") {
      handleRestore();
      return;
    }

    // Retrieve or generate persistent unique device identifiers
    let storedDeviceIds: { deviceId: string; uniqueId: string } | null = null;
    try {
      const savedIds = localStorage.getItem(`carx_device_ids_${email}`);
      if (savedIds) storedDeviceIds = JSON.parse(savedIds);
    } catch {}

    if (!storedDeviceIds) {
      const randHex = (len: number) => {
        const chars = "0123456789abcdef";
        let str = "";
        for (let i = 0; i < len; i++) {
          str += chars[Math.floor(Math.random() * 16)];
        }
        return str;
      };
      storedDeviceIds = {
        deviceId: randHex(32),
        uniqueId: randHex(64),
      };
      localStorage.setItem(`carx_device_ids_${email}`, JSON.stringify(storedDeviceIds));
    }

    let finalEmail = email.trim();
    if (mode === "register" && finalEmail && !finalEmail.includes("@")) {
      finalEmail = `${finalEmail}@carxming.com`;
    }
    const finalPassword = password.trim() || (mode === "register" ? "CARXMING" : "");

    const payload = {
      email: finalEmail,
      password: finalPassword,
      userToken,
      deviceId: storedDeviceIds.deviceId,
      uniqueId: storedDeviceIds.uniqueId,
    };

    if (mode === "login") {
      login.mutate({ data: payload });
    } else if (mode === "register") {
      register.mutate({ data: payload });
    }
  };

  const handleModeChange = (m: "login" | "register" | "restore" | "clone" | "delete" | "bulk") => {
    setMode(m);
    if (m === "register" || (m === "restore" && restoreAuthMode === "register") || (m === "clone" && cloneTargetMode === "register")) {
      if (!password) setPassword("CARXMING");
      if (!email) {
        const rand = Math.floor(100000 + Math.random() * 900000);
        setEmail(`driver${rand}@carxming.com`);
      }
    }
  };

  const isPending = login.isPending || register.isPending || deleteAcc.isPending || restoreAcc.isPending || cloneAcc.isPending;

  if (mode === "bulk") {
    return (
      <div>
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 p-1.5 bg-black/60 rounded-2xl mb-4 border border-zinc-800">
          {(["login", "register", "restore", "clone", "delete", "bulk"] as const).map((m) => (
            <button
              key={m}
              onClick={() => handleModeChange(m)}
              className={`flex items-center gap-1 justify-center py-2 px-1.5 rounded-xl text-[11px] sm:text-xs font-gaming font-bold uppercase tracking-wider transition-all cursor-pointer ${
                mode === m
                  ? (m === "delete"
                      ? "bg-red-600 text-white shadow-[0_0_15px_rgba(239,68,68,0.4)]"
                      : m === "restore"
                      ? "bg-cyan-500 text-black shadow-[0_0_15px_rgba(6,182,212,0.4)]"
                      : m === "clone"
                      ? "bg-purple-500 text-white shadow-[0_0_15px_rgba(168,85,247,0.4)]"
                      : "bg-emerald-500 text-black shadow-[0_0_15px_rgba(16,185,129,0.4)]")
                  : "text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800/40"
              }`}
            >
              {m === "login" ? <User className="w-3.5 h-3.5" /> : m === "register" ? <UserPlus className="w-3.5 h-3.5" /> : m === "restore" ? <RefreshCw className="w-3.5 h-3.5" /> : m === "clone" ? <Copy className="w-3.5 h-3.5" /> : m === "delete" ? <Trash2 className="w-3.5 h-3.5 text-red-400" /> : <Users className="w-3.5 h-3.5" />}
              {m === "login" ? "Login" : m === "register" ? "Register" : m === "restore" ? "Restore" : m === "clone" ? "Clone" : m === "delete" ? "Purge" : "Batch"}
            </button>
          ))}
        </div>
        <BatchForm userToken={userToken} />
      </div>
    );
  }

  return (
    <div className="cyber-card rounded-3xl p-4 sm:p-7 border border-zinc-800 space-y-5">
      {/* Mode Navigation Tabs */}
      <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 p-1.5 bg-black/70 rounded-2xl border border-zinc-800/80">
        {(["login", "register", "restore", "clone", "delete", "bulk"] as const).map((m) => (
          <button
            key={m}
            onClick={() => handleModeChange(m)}
            className={`flex items-center gap-1 justify-center py-2 px-1.5 rounded-xl text-[11px] sm:text-xs font-gaming font-bold uppercase tracking-wider transition-all cursor-pointer ${
              mode === m
                ? (m === "delete"
                    ? "bg-red-600 text-white shadow-[0_0_20px_rgba(239,68,68,0.5)] border border-red-400/50"
                    : m === "restore"
                    ? "bg-gradient-to-r from-cyan-500 to-emerald-400 text-black shadow-[0_0_20px_rgba(6,182,212,0.5)] font-extrabold"
                    : m === "clone"
                    ? "bg-gradient-to-r from-purple-500 to-fuchsia-500 text-white shadow-[0_0_20px_rgba(168,85,247,0.5)] font-extrabold"
                    : m === "register"
                    ? "bg-gradient-to-r from-cyan-500 to-teal-400 text-black shadow-[0_0_20px_rgba(6,182,212,0.4)] font-extrabold"
                    : "bg-gradient-to-r from-amber-500 to-yellow-400 text-black shadow-[0_0_20px_rgba(245,158,11,0.4)] font-extrabold")
                : "text-zinc-500 hover:text-zinc-300 hover:bg-zinc-900/50"
            }`}
          >
            {m === "login" ? <User className="w-3.5 h-3.5" /> : m === "register" ? <UserPlus className="w-3.5 h-3.5" /> : m === "restore" ? <RefreshCw className="w-3.5 h-3.5" /> : m === "clone" ? <Copy className="w-3.5 h-3.5" /> : m === "delete" ? <Trash2 className="w-3.5 h-3.5 text-red-400" /> : <Users className="w-3.5 h-3.5" />}
            {m === "login" ? "Login" : m === "register" ? "Register" : m === "restore" ? "Restore" : m === "clone" ? "Clone" : m === "delete" ? "Purge" : "Batch"}
          </button>
        ))}
      </div>

      {mode === "delete" && (
        <motion.div
          initial={{ opacity: 0, y: -5 }}
          animate={{ opacity: 1, y: 0 }}
          className="p-3.5 bg-red-950/40 border border-red-500/40 rounded-2xl text-xs text-red-300 font-chakra flex items-center gap-2.5"
        >
          <span className="text-base">⚠️</span>
          <div>
            <span className="font-bold">FAST ACCOUNT PURGE:</span> Immediate unbind and token purge protocol to erase account from CarX servers.
          </div>
        </motion.div>
      )}

      {mode === "restore" && (
        <motion.div
          initial={{ opacity: 0, y: -5 }}
          animate={{ opacity: 1, y: 0 }}
          className="p-4 bg-cyan-950/30 border border-cyan-500/40 rounded-2xl text-xs font-chakra space-y-3 text-cyan-100"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-cyan-300 font-gaming font-bold uppercase tracking-wider text-[11px]">
              <RefreshCw className="w-4 h-4 shrink-0" />
              <span>RESTORE &amp; MULTI-INJECT STUDIO (NRE-SAFE V76 SYNC)</span>
            </div>
            <div className="flex gap-1.5 bg-black/60 p-1 rounded-xl border border-zinc-800">
              <button
                type="button"
                onClick={() => setRestoreAuthMode("login")}
                className={`px-2.5 py-1 rounded-lg text-[10px] font-gaming font-bold uppercase cursor-pointer transition-all ${
                  restoreAuthMode === "login" ? "bg-amber-500 text-black" : "text-zinc-400 hover:text-white"
                }`}
              >
                🔓 Login Account
              </button>
              <button
                type="button"
                onClick={() => {
                  setRestoreAuthMode("register");
                  if (!password) setPassword("CARXMING");
                  if (!email) {
                    const rand = Math.floor(100000 + Math.random() * 900000);
                    setEmail(`driver${rand}@carxming.com`);
                  }
                }}
                className={`px-2.5 py-1 rounded-lg text-[10px] font-gaming font-bold uppercase cursor-pointer transition-all ${
                  restoreAuthMode === "register" ? "bg-cyan-400 text-black" : "text-zinc-400 hover:text-white"
                }`}
              >
                🔑 Register New
              </button>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {[
              { id: "account", label: "☁️ Live / Fresh Base" },
              { id: "server_backup", label: "💾 Server Backup JSON" },
              { id: "upload_json", label: "📂 Upload .JSON File" },
            ].map((src) => (
              <button
                key={src.id}
                type="button"
                onClick={() => setRestoreSource(src.id as any)}
                className={`py-1.5 px-2 rounded-xl text-[10px] font-mono font-bold border cursor-pointer transition-all ${
                  restoreSource === src.id
                    ? "bg-cyan-500/20 border-cyan-400 text-white"
                    : "bg-black/50 border-zinc-800 text-zinc-400 hover:border-zinc-600"
                }`}
              >
                {src.label}
              </button>
            ))}
          </div>

          {restoreSource === "upload_json" && (
            <div className="flex items-center gap-2 bg-black/50 p-2 rounded-xl border border-zinc-800">
              <input
                type="file"
                accept=".json,application/json"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const reader = new FileReader();
                  reader.onload = () => {
                    try {
                      const parsed = JSON.parse(String(reader.result || ""));
                      setUploadedBackupJson(parsed);
                      setUploadedBackupName(f.name);
                      toast({ title: "Backup JSON Loaded", description: f.name });
                    } catch {
                      toast({ title: "Invalid JSON", description: "Please choose a valid CarX profile .json file.", variant: "destructive" });
                    }
                  };
                  reader.readAsText(f);
                }}
                className="text-[11px] font-mono text-zinc-300 file:mr-2 file:py-1 file:px-2.5 file:rounded-lg file:border-0 file:bg-cyan-500/20 file:text-cyan-300 cursor-pointer w-full"
              />
              {uploadedBackupName && <span className="text-[10px] text-emerald-400 font-mono shrink-0">✓ {uploadedBackupName}</span>}
            </div>
          )}

          <div className="space-y-1.5">
            <div className="text-[10px] font-mono uppercase text-zinc-400 font-bold">Select Everything To Inject At Once:</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              <Toggle label="🔥 Extreme Pro Cars (117 Stage-5)" checked={rsExtremeCars} onChange={setRsExtremeCars} accent="bg-rose-500/15 border-rose-500 text-rose-300" />
              <Toggle label="🗺️ All 7 Maps (Airport + Fixed Maps + DLCs)" checked={rsMaps} onChange={setRsMaps} accent="bg-cyan-500/15 border-cyan-500 text-cyan-300" />
              <Toggle label="🏠 53 Real Estates & Properties" checked={rsRealEstates} onChange={setRsRealEstates} accent="bg-emerald-500/15 border-emerald-500 text-emerald-300" />
              <Toggle label="🏁 All 22 Racing Clubs & Bosses" checked={rsClubs} onChange={setRsClubs} accent="bg-teal-500/15 border-teal-500 text-teal-300" />
              <Toggle label="🎭 22 Avatars, Banners & 318 Cosmetics" checked={rsAvatars} onChange={setRsAvatars} accent="bg-pink-500/15 border-pink-500 text-pink-300" />
              <Toggle label="🔧 99x Tire Armory & Parts" checked={rsArmory} onChange={setRsArmory} accent="bg-amber-500/15 border-amber-500 text-amber-300" />
              <Toggle label="🌈 RGB + Animated Neons & All Car Parts" checked={rsNeons} onChange={setRsNeons} accent="bg-purple-500/15 border-purple-500 text-purple-300" />
              <Toggle label="🎟️ StreetPass 1.25 (Pass Only · No EP)" checked={rsStreetPass} onChange={setRsStreetPass} accent="bg-yellow-500/15 border-yellow-500 text-yellow-300" />
            </div>
            <div className="pt-1">
              <div className="text-[10px] font-mono uppercase text-zinc-400 font-bold mb-1">💰 Currency Preset:</div>
              <div className="grid grid-cols-4 gap-1.5">
                {[
                  { id: "medium", label: "🥈 Medium (10M/5K)" },
                  { id: "max", label: "💎 Max (50M/9.9K)" },
                  { id: "safe", label: "🛡️ Safe (+50K/5K)" },
                  { id: "none", label: "🚫 Keep Existing" },
                ].map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setRsCurrencyMode(c.id as any)}
                    className={`py-1.5 px-1 rounded-xl text-[10px] font-mono font-bold border cursor-pointer transition-all ${
                      rsCurrencyMode === c.id
                        ? "bg-amber-500 text-black border-amber-400"
                        : "bg-black/50 text-zinc-400 border-zinc-800 hover:border-zinc-600"
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </motion.div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        {mode === "clone" && (
          <motion.div
            initial={{ opacity: 0, y: -5 }}
            animate={{ opacity: 1, y: 0 }}
            className="p-4 bg-purple-950/30 border border-purple-500/40 rounded-2xl text-xs font-chakra space-y-3 text-purple-100"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-purple-300 font-gaming font-bold uppercase tracking-wider text-[11px]">
                <Copy className="w-4 h-4 shrink-0" />
                <span>MASTER ACCOUNT TO CLONE FROM</span>
              </div>
              <div className="flex items-center gap-1 bg-black/60 p-1 rounded-xl border border-zinc-800">
                <button
                  type="button"
                  onClick={() => {
                    setCloneTargetMode("register");
                    if (!password) setPassword("CARXMING");
                    if (!email) {
                      const rand = Math.floor(100000 + Math.random() * 900000);
                      setEmail(`driver${rand}@carxming.com`);
                    }
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-mono font-bold cursor-pointer transition-all ${cloneTargetMode === "register" ? "bg-purple-500 text-white" : "text-zinc-400 hover:text-white"}`}
                >
                  🔑 Register Target
                </button>
                <button
                  type="button"
                  onClick={() => setCloneTargetMode("login")}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-mono font-bold cursor-pointer transition-all ${cloneTargetMode === "login" ? "bg-amber-500 text-black" : "text-zinc-400 hover:text-white"}`}
                >
                  👤 Login Target
                </button>
              </div>
            </div>
            <p className="text-[11px] text-zinc-300/80">
              Logs into your Master account, downloads its full save (cars, tunes, maps, houses, clubs &amp; currency), then clones it into a {cloneTargetMode === "register" ? "freshly registered" : "logged-in"} Target account.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label className="text-[10px] font-mono font-bold text-purple-300 uppercase mb-1 block">Master Email</label>
                <input
                  data-testid="input-clone-master-email"
                  type="email"
                  value={masterEmail}
                  onChange={(e) => setMasterEmail(e.target.value)}
                  placeholder="master@email.com"
                  className="w-full bg-zinc-900/90 border border-purple-500/40 rounded-xl px-3.5 py-2 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-purple-400 font-mono"
                />
              </div>
              <div>
                <label className="text-[10px] font-mono font-bold text-purple-300 uppercase mb-1 block">Master Password</label>
                <div className="relative">
                  <input
                    data-testid="input-clone-master-password"
                    type={showMasterPw ? "text" : "password"}
                    value={masterPassword}
                    onChange={(e) => setMasterPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full bg-zinc-900/90 border border-purple-500/40 rounded-xl px-3.5 py-2 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-purple-400 font-mono pr-9"
                  />
                  <button
                    type="button"
                    onClick={() => setShowMasterPw(!showMasterPw)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-300 cursor-pointer"
                  >
                    {showMasterPw ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        )}

        <div>
          <label className="text-[11px] font-chakra font-bold text-zinc-400 mb-1.5 flex items-center justify-between uppercase tracking-wider">
            <span>{mode === "clone" ? `TARGET DESTINATION EMAIL (${cloneTargetMode === "register" ? "NEW REGISTER" : "EXISTING LOGIN"})` : "DRIVER IDENTIFIER // EMAIL"}</span>
            {(mode === "register" || (mode === "restore" && restoreAuthMode === "register") || (mode === "clone" && cloneTargetMode === "register")) && (
              <button
                type="button"
                onClick={() => {
                  const rand = Math.floor(100000 + Math.random() * 900000);
                  setEmail(`driver${rand}@carxming.com`);
                }}
                className="text-[10px] text-cyan-400 hover:text-cyan-300 cursor-pointer font-mono font-bold"
              >
                + Auto-Generate
              </button>
            )}
          </label>
          <div className="relative">
            <input
              data-testid="input-carx-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={mode === "register" || (mode === "clone" && cloneTargetMode === "register") ? "driver@carxming.com" : "your@email.com"}
              className="w-full bg-zinc-900/90 border border-zinc-700/80 rounded-xl px-4 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-amber-400 focus:shadow-[0_0_15px_rgba(245,158,11,0.25)] transition-all font-mono"
            />
          </div>
        </div>

        <div>
          <label className="text-[11px] font-chakra font-bold text-zinc-400 mb-1.5 flex items-center justify-between uppercase tracking-wider">
            <span>{mode === "clone" ? "TARGET PASSWORD" : "SECURITY KEY // PASSWORD"}</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (!password) {
                    toast({ title: "No Password", description: "Type a password to save.", variant: "destructive" });
                    return;
                  }
                  saveCredsMutation.mutate({
                    data: { default_password: password }
                  }, {
                    onSuccess: () => {
                      toast({ title: "Password Saved! 🔑", description: "Saved to saved_credentials.json. Persists across updates." });
                    },
                    onError: () => {
                      toast({ title: "Saved to Browser 🔑", description: "Saved to local browser storage." });
                    }
                  });
                  localStorage.setItem("carx_default_password", password);
                }}
                title="Save as permanent default password"
                className="text-[10px] text-emerald-400 hover:text-emerald-300 cursor-pointer font-mono font-bold flex items-center gap-1 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/30"
              >
                <Bookmark className="w-3 h-3" />
                <span>Save Password</span>
              </button>
              {(mode === "register" || (mode === "restore" && restoreAuthMode === "register") || (mode === "clone" && cloneTargetMode === "register")) && (
                <button
                  type="button"
                  onClick={() => setPassword("CARXMING")}
                  className="text-[10px] text-amber-400 hover:text-amber-300 cursor-pointer font-mono font-bold"
                >
                  + Default CARXMING
                </button>
              )}
            </div>
          </label>
          <div className="relative">
            <input
              data-testid="input-carx-password"
              type={showPw ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full bg-zinc-900/90 border border-zinc-700/80 rounded-xl px-4 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-amber-400 focus:shadow-[0_0_15px_rgba(245,158,11,0.25)] transition-all font-mono pr-10"
            />
            <button
              type="button"
              onClick={() => setShowPw(!showPw)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-300 transition-colors cursor-pointer"
            >
              {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {restoreStatus.length > 0 && mode === "restore" && (
          <div className="p-3 rounded-xl bg-black/60 border border-cyan-500/30 space-y-1.5 font-mono text-[11px]">
            <div className="text-cyan-400 font-bold uppercase text-[10px] flex items-center gap-1.5">
              <RefreshCw className={`w-3 h-3 ${restoreAcc.isPending ? "animate-spin" : ""} text-cyan-400`} />
              <span>Restore &amp; Multi-Inject Execution:</span>
            </div>
            {restoreStatus.map((step, idx) => (
              <div key={idx} className="flex items-center gap-1.5 text-zinc-300">
                <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                <span>{step}</span>
              </div>
            ))}
          </div>
        )}

        {cloneStatus.length > 0 && mode === "clone" && (
          <div className="p-3 rounded-xl bg-black/60 border border-purple-500/30 space-y-1.5 font-mono text-[11px]">
            <div className="text-purple-400 font-bold uppercase text-[10px] flex items-center gap-1.5">
              <RefreshCw className={`w-3 h-3 ${cloneAcc.isPending ? "animate-spin" : ""} text-purple-400`} />
              <span>Master Clone Execution:</span>
            </div>
            {cloneStatus.map((step, idx) => (
              <div key={idx} className="flex items-center gap-1.5 text-zinc-300">
                <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                <span>{step}</span>
              </div>
            ))}
          </div>
        )}

        {mode === "delete" ? (
          <button
            data-testid="button-carx-delete"
            type="submit"
            disabled={isPending || !email || !password}
            className="w-full py-3.5 rounded-xl font-gaming font-bold text-xs tracking-widest uppercase bg-gradient-to-r from-red-600 via-rose-600 to-red-600 text-white hover:from-red-500 hover:to-rose-500 disabled:opacity-40 disabled:cursor-not-allowed transition-all shadow-[0_0_25px_rgba(220,38,38,0.4)] flex items-center justify-center gap-2 cursor-pointer"
          >
            {deleteAcc.isPending ? (
              <span className="flex items-center justify-center gap-2">
                <RefreshCw className="w-4 h-4 animate-spin" />
                PURGING ACCOUNT RECORD...
              </span>
            ) : (
              <>
                <Trash2 className="w-4 h-4" />
                PERMANENTLY PURGE ACCOUNT
              </>
            )}
          </button>
        ) : mode === "restore" ? (
          <button
            data-testid="button-carx-restore"
            type="submit"
            disabled={isPending || !email || !password}
            className="w-full py-3.5 rounded-xl font-gaming font-bold text-xs tracking-widest uppercase bg-gradient-to-r from-cyan-500 via-teal-400 to-emerald-400 text-black hover:from-cyan-400 hover:to-emerald-300 disabled:opacity-40 disabled:cursor-not-allowed transition-all shadow-[0_0_25px_rgba(6,182,212,0.4)] flex items-center justify-center gap-2 cursor-pointer"
          >
            {restoreAcc.isPending ? (
              <span className="flex items-center justify-center gap-2">
                <RefreshCw className="w-4 h-4 animate-spin" />
                RESTORING &amp; INJECTING SELECTED (V76 SYNC)...
              </span>
            ) : (
              <>
                <RefreshCw className="w-4 h-4" />
                {restoreAuthMode === "register" ? "REGISTER, RESTORE & INJECT SELECTED" : "LOGIN, RESTORE & INJECT SELECTED"}
              </>
            )}
          </button>
        ) : mode === "clone" ? (
          <button
            data-testid="button-carx-clone"
            type="submit"
            disabled={isPending || !masterEmail || !masterPassword || !email || !password}
            className="w-full py-3.5 rounded-xl font-gaming font-bold text-xs tracking-widest uppercase bg-gradient-to-r from-purple-600 via-fuchsia-500 to-purple-500 text-white hover:from-purple-500 hover:to-fuchsia-400 disabled:opacity-40 disabled:cursor-not-allowed transition-all shadow-[0_0_25px_rgba(168,85,247,0.4)] flex items-center justify-center gap-2 cursor-pointer"
          >
            {cloneAcc.isPending ? (
              <span className="flex items-center justify-center gap-2">
                <RefreshCw className="w-4 h-4 animate-spin" />
                CLONING MASTER ACCOUNT (V76 SYNC)...
              </span>
            ) : (
              <>
                <Copy className="w-4 h-4" />
                {cloneTargetMode === "register" ? "CLONE MASTER -> REGISTER TARGET" : "CLONE MASTER -> LOGIN TARGET"}
              </>
            )}
          </button>
        ) : (
          <div className="space-y-2.5 pt-1">
            <button
              data-testid="button-carx-submit"
              type="submit"
              disabled={isPending || !email || !password}
              className={`w-full py-3.5 rounded-xl font-gaming font-bold text-xs tracking-widest uppercase transition-all disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${
                mode === "login"
                  ? "bg-gradient-to-r from-amber-500 via-amber-400 to-yellow-400 text-black hover:from-amber-400 hover:to-yellow-300 shadow-[0_0_25px_rgba(245,158,11,0.35)] hover:shadow-[0_0_35px_rgba(245,158,11,0.5)]"
                  : "bg-gradient-to-r from-cyan-500 via-teal-400 to-emerald-400 text-black hover:from-cyan-400 hover:to-emerald-300 shadow-[0_0_25px_rgba(6,182,212,0.35)] hover:shadow-[0_0_35px_rgba(6,182,212,0.5)]"
              }`}
            >
              {isPending ? (
                <span className="flex items-center justify-center gap-2">
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  {mode === "login" ? "LINKING DRIVER TELEMETRY..." : "INITIALIZING DRIVER ACCOUNT..."}
                </span>
              ) : mode === "login" ? (
                "IGNITE ENGINE // LOGIN TO CARX"
              ) : (
                "CREATE ACCOUNT // REGISTER"
              )}
            </button>

            {/* Quick Fast Delete Emergency Option */}
            <button
              type="button"
              disabled={isPending || !email || !password}
              onClick={handleDelete}
              className="w-full py-2 rounded-xl text-[11px] font-chakra font-bold text-red-400/80 hover:text-red-300 hover:bg-red-950/30 border border-red-500/20 transition-all flex items-center justify-center gap-1.5 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {deleteAcc.isPending ? "Purging Account..." : "Fast Purge Account (Using Above Credentials)"}
            </button>
          </div>
        )}
      </form>
    </div>
  );
}

function InjectionPanel({ session, userToken, onDisconnect, onUpdateSession }: { session: CarXSession; userToken: string; onDisconnect: () => void; onUpdateSession?: (s: CarXSession) => void }) {
  const { toast } = useToast();
  const [profile, setProfile] = useState<ProfileStats | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);

  const [currencyPreset, setCurrencyPreset] = useState<string>("max");
  const [customSilver, setCustomSilver] = useState("50000000");
  const [customGold, setCustomGold] = useState("9999");
  const [customXp, setCustomXp] = useState("999999");

  const [carsMode, setCarsMode] = useState<string>(CarsInjectInputMode.all);
  const [customCarCount, setCustomCarCount] = useState("50");

  const [selectedMap, setSelectedMap] = useState<string>("next");
  const [cosmeticsMode, setCosmeticsMode] = useState<string>("next");
  const [customCosmeticCount, setCustomCosmeticCount] = useState<string>("1");
  const [selectedCosmeticSet, setSelectedCosmeticSet] = useState<number>(1);

  const [tokenToProbe, setTokenToProbe] = useState(session.token || "");
  const [refreshingAcc, setRefreshingAcc] = useState(false);
  const [banCheckResult, setBanCheckResult] = useState<{
    checked: boolean;
    isBanned: boolean;
    banReason?: string;
    statusText?: string;
    checkedToken?: string;
    timestamp?: string;
    steps?: Array<{ step: string; ok: boolean; detail: string }>;
  } | null>(null);
  const [banModalOpen, setBanModalOpen] = useState(false);
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [copiedBanEmail, setCopiedBanEmail] = useState(false);
  const [copiedBanToken, setCopiedBanToken] = useState(false);

  const [results, setResults] = useState<Record<string, { ok: boolean; msg: string }>>({});

  const [activeTier, setActiveTier] = useState<"normal" | "special" | "extreme" | "elite" | "overdrive" | "tuning">("normal");

  // ── Pro Dyno Tuning Studio & Dump Utilities State ─────────────────────────
  const [tuneTargetCarId, setTuneTargetCarId] = useState<string>("__CURRENT__");
  const [garageSearch, setGarageSearch] = useState<string>("");
  const [tuneEngineCat, setTuneEngineCat] = useState<string>("all");
  const [tuneEngineSearch, setTuneEngineSearch] = useState<string>("");
  const [selectedEngineId, setSelectedEngineId] = useState<string>("");
  const [selectedUpgradeCats, setSelectedUpgradeCats] = useState<string[]>(["engine", "body", "transmission", "suspension", "wheels"]);
  const [selectedDrivetrain, setSelectedDrivetrain] = useState<string>("");
  const [selectedTireSet, setSelectedTireSet] = useState<string>("");
  const [selectedSelfTune, setSelectedSelfTune] = useState<"drifting" | "racing" | "balanced" | "drag" | "touge" | "">("drifting");
  const [autoUpgradeForSelfTune, setAutoUpgradeForSelfTune] = useState<boolean>(true);
  const [overclockTankInTune, setOverclockTankInTune] = useState<boolean>(true);

  const [cardNickname, setCardNickname] = useState<string>("");
  const [cardAvatar, setCardAvatar] = useState<string>("avatar_18");
  const [cardBanner, setCardBanner] = useState<string>("banner_18");
  const [cardFrame, setCardFrame] = useState<string>("frame_18");
  const [cardAchievement, setCardAchievement] = useState<string>("achievement_leaderboard_rang_10");
  const [customVinylCategories, setCustomVinylCategories] = useState<string>("");
  const [vipDays, setVipDays] = useState<string>("365");

  // ── Neon, Paint & Visual Styling Studio State ─────────────────────────────
  const [styleNeonEnabled, setStyleNeonEnabled] = useState<boolean>(true);
  const [styleNeonMain, setStyleNeonMain] = useState<string>("#00F0FF");
  const [styleNeonSecondary, setStyleNeonSecondary] = useState<string>("#FF007F");
  const [styleSmokeColor, setStyleSmokeColor] = useState<string>("#00F0FF");
  const [styleHeadlightColor, setStyleHeadlightColor] = useState<string>("#00F0FF");
  const [styleTailColor, setStyleTailColor] = useState<string>("#FF0055");
  const [styleWindowTint, setStyleWindowTint] = useState<string>("#050510D8");
  const [styleApplyBodyPaint, setStyleApplyBodyPaint] = useState<boolean>(true);
  const [styleBodyColor, setStyleBodyColor] = useState<string>("#0B1226");
  const [styleBodyMaterial, setStyleBodyMaterial] = useState<number>(6);
  const [styleApplyRimPaint, setStyleApplyRimPaint] = useState<boolean>(true);
  const [styleRimId, setStyleRimId] = useState<string>("");
  const [styleTireSidewallId, setStyleTireSidewallId] = useState<string>("");
  const [styleAnimatedNeonId, setStyleAnimatedNeonId] = useState<string>("neon_front_static");
  const [styleShifterId, setStyleShifterId] = useState<string>("");
  const [styleSteeringId, setStyleSteeringId] = useState<string>("");
  const [styleRimColor, setStyleRimColor] = useState<string>("#00F0FF");
  const [styleSpokesColor, setStyleSpokesColor] = useState<string>("#111827");
  const [styleRimMaterial, setStyleRimMaterial] = useState<number>(6);
  const [styleCaliperColor, setStyleCaliperColor] = useState<string>("#FF007F");
  const [styleRotorId, setStyleRotorId] = useState<string>("brake_rotor_5");
  const [styleBackfireId, setStyleBackfireId] = useState<string>("exhaust_flame_back_fire_9");
  const [styleNitroId, setStyleNitroId] = useState<string>("exhaust_flame_nitro_3");
  const [stylePlateId, setStylePlateId] = useState<string>("number_plate_akuma_black");
  const [styleCloneLivery, setStyleCloneLivery] = useState<boolean>(false);

  // ── Stance, Auto-Park, Duplicate Cleaner & Build Cloner State ─────────────
  const [stanceFrontCamber, setStanceFrontCamber] = useState<number>(-4.5);
  const [stanceRearCamber, setStanceRearCamber] = useState<number>(-3.5);
  const [stanceDrop, setStanceDrop] = useState<number>(-0.02);
  const [stanceSpacer, setStanceSpacer] = useState<number>(0.04);
  const [cloneSourceId, setCloneSourceId] = useState<string>("");
  const [cloneTargetId, setCloneTargetId] = useState<string>("__CURRENT__");
  const [cloneCopyLivery, setCloneCopyLivery] = useState<boolean>(true);
  const [cloneCopyStyling, setCloneCopyStyling] = useState<boolean>(true);
  const [cloneCopyTuning, setCloneCopyTuning] = useState<boolean>(false);

  const [selectedEpTarget, setSelectedEpTarget] = useState<number>(500);
  const [epResetCooldowns, setEpResetCooldowns] = useState<boolean>(true);

  // ── Sequential One-Car-at-a-Time Neon/Styling Cycle State ─────────────────
  const [carCycleJob, setCarCycleJob] = useState<{
    jobId: string;
    mode: string;
    resultKey: string;
    status: "running" | "completed" | "cancelled" | "failed";
    progress: number;
    total: number;
    completed: number;
    succeeded: number;
    failed: number;
    phase: string;
    currentCarLabel: string;
    logs: string[];
    error?: string;
  } | null>(null);
  const carCycleTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    return () => {
      if (carCycleTimerRef.current) {
        clearInterval(carCycleTimerRef.current);
        carCycleTimerRef.current = null;
      }
    };
  }, []);

  const [fleetModalOpen, setFleetModalOpen] = useState(false);
  const [fleetSearch, setFleetSearch] = useState("");

  const [customFleetMode, setCustomFleetMode] = useState<string>("all");
  const [customFleetCarCount, setCustomFleetCarCount] = useState("50");
  const [customFleetModalOpen, setCustomFleetModalOpen] = useState(false);
  const [customFleetSearch, setCustomFleetSearch] = useState("");

  const [extremeFleetMode, setExtremeFleetMode] = useState<string>("all");
  const [extremeFleetCarCount, setExtremeFleetCarCount] = useState("50");
  const [extremeFleetModalOpen, setExtremeFleetModalOpen] = useState(false);
  const [extremeFleetSearch, setExtremeFleetSearch] = useState("");
  const [inspectExtremeCar, setInspectExtremeCar] = useState<any>(null);

  const deleteAcc = useDeleteCarX({
    mutation: {
      onSuccess: (d) => {
        if (d.success) {
          toast({ title: "Account Deleted! 🗑️", description: d.message || "CarX account has been purged successfully." });
          onDisconnect();
        } else {
          toast({ title: "Delete Failed", description: d.message || "Failed to delete account.", variant: "destructive" });
        }
      },
      onError: (err) => {
        const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
        toast({ title: "Delete Failed", description: msg || "Request failed", variant: "destructive" });
      }
    }
  });

  const restoreDashboardAcc = useRestoreAccount({
    mutation: {
      onSuccess: (d: any) => {
        if (d.success) {
          toast({
            title: "Restore Complete! 🔄",
            description: d.message || "Backup / Bundle restored and synced cleanly!"
          });
          fetchProfile();
        } else {
          toast({
            title: "Restore Notice",
            description: d.message || "Restore encountered an issue.",
            variant: "destructive"
          });
        }
      },
      onError: (err: any) => {
        const msg = err?.response?.data?.message || err?.message || "Restore failed";
        toast({ title: "Restore Error", description: msg, variant: "destructive" });
      }
    }
  });

  const handleDeleteCurrentAccount = () => {
    if (!window.confirm(`⚠️ DANGER: Are you sure you want to permanently delete this CarX account (${session.email})?\nAll progress, cars, and data will be erased forever on CarX servers!`)) {
      return;
    }
    const pw = session.password || localStorage.getItem("carx_default_password") || "CARXMING";
    deleteAcc.mutate({
      data: {
        email: session.email,
        password: pw,
        token: session.token,
        deviceId: session.deviceId,
        userToken
      }
    });
  };

  const handleQuickRestoreCurrentAccount = () => {
    const pw = session.password || localStorage.getItem("carx_default_password") || "CARXMING";
    if (!window.confirm(`Restore & inject selected bundle on ${session.email} (Extreme Pro Cars + All 6 Fixed Maps + 52 Real Estates + 20 Clubs + Medium Currency) via NRE-Safe v76 Sync?`)) {
      return;
    }
    restoreDashboardAcc.mutate({
      data: {
        auth_mode: "session",
        email: session.email,
        password: pw,
        token: session.token,
        userId: session.carxId,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        use_backup_file: false,
        include_extreme_cars: true,
        include_maps: true,
        include_real_estates: true,
        include_clubs: true,
        currency_mode: "medium",
        userToken
      }
    });
  };

  const getProfile = useGetProfile({
    mutation: {
      onSuccess: (d) => {
        if (d.success && d.stats) {
          const isBannedAcc = Boolean(d.stats.isBanned ?? d.isBanned);
          const banReasonText = d.stats.banReason || d.banReason;
          setProfile({
            silver: d.stats.cash !== undefined ? d.stats.cash : 0,
            gold: d.stats.gold !== undefined ? d.stats.gold : 0,
            xp: d.stats.exp !== undefined ? d.stats.exp : 0,
            level: d.stats.level !== undefined ? d.stats.level : 0,
            cars: d.stats.cars || d.stats.cars_count || 0,
            clubs_count: d.stats.clubs_count || 0,
            real_estates_count: d.stats.real_estates_count || 0,
            maps_count: d.stats.maps_count !== undefined ? d.stats.maps_count : 0,
            unlocked_maps: d.stats.unlocked_maps || [],
            current_car: d.stats.current_car || "toyotasupra2020",
            current_car_id: d.stats.current_car_id || "",
            current_car_name: d.stats.current_car_name || "",
            current_car_image: d.stats.current_car_image || "",
            streetPass: !!d.stats.street_pass,
            ep: d.stats.ep !== undefined ? d.stats.ep : 0,
            premium: true,
            isVerified: !!d.stats.isVerified,
            isBanned: isBannedAcc,
            banReason: banReasonText,
            name: d.stats.name,
            avatars_count: d.stats.avatars_count !== undefined ? d.stats.avatars_count : 0,
            frames_count: d.stats.frames_count !== undefined ? d.stats.frames_count : 0,
            banners_count: d.stats.banners_count !== undefined ? d.stats.banners_count : 0,
            cars_list: d.stats.cars_list || [],
            favorite_achievements: d.stats.favorite_achievements || [],
            fast_travel_usage_count: d.stats.fast_travel_usage_count || 0,
            ad_reward_cooldowns_count: d.stats.ad_reward_cooldowns_count || 0,
            vip_subscription_active: !!d.stats.vip_subscription_active,
          });
          if (d.stats.name && !cardNickname) setCardNickname(String(d.stats.name));
          if (d.stats.avatar) setCardAvatar(String(d.stats.avatar));
          if (d.stats.banner) setCardBanner(String(d.stats.banner));
          if (d.stats.frame) setCardFrame(String(d.stats.frame));
          if (isBannedAcc) {
            toast({
              title: "🚨 Ban Detected!",
              description: banReasonText || "CarX anti-cheat has flagged or restricted this account.",
              variant: "destructive"
            });
          }
        }
        setLoadingProfile(false);
      },
      onError: () => { setLoadingProfile(false); toast({ title: "Error", description: "Failed to fetch profile", variant: "destructive" }); },
    },
  });

  const extractErrMsg = (err: unknown, fallback = "Failed") => {
    const data = (err as { response?: { data?: { message?: string; error?: string } } })?.response?.data;
    return data?.message || data?.error || (err as { message?: string })?.message || fallback;
  };

  const injectCurrency = useInjectCurrency({
    mutation: {
      onSuccess: (d: any) => {
        setResults(r => ({ ...r, currency: { ok: true, msg: d.message || "Done" } }));
        if (d.stats) {
          setProfile(p => p ? ({
            ...p,
            silver: d.stats.cash !== undefined ? d.stats.cash : p.silver,
            gold: d.stats.gold !== undefined ? d.stats.gold : p.gold,
            xp: d.stats.exp !== undefined ? d.stats.exp : p.xp,
            level: d.stats.level !== undefined ? d.stats.level : p.level,
          }) : null);
        }
        toast({ title: "Currency Injected!", description: d.message || "Resources updated on CarX server." });
        fetchProfile();
      },
      onError: (err) => {
        const msg = extractErrMsg(err, "Failed to inject currency");
        setResults(r => ({ ...r, currency: { ok: false, msg } }));
        toast({ title: "Injection Failed", description: msg, variant: "destructive" });
      },
    },
  });

  const unlockMaps = useUnlockMaps({
    mutation: {
      onSuccess: (d: any) => {
        setResults(r => ({ ...r, maps: { ok: true, msg: d.message || "Done" } }));
        if (d.stats) {
          setProfile(p => p ? ({
            ...p,
            maps_count: d.stats.maps_count !== undefined ? d.stats.maps_count : p.maps_count,
            unlocked_maps: d.stats.unlocked_maps || p.unlocked_maps,
          }) : null);
        }
        fetchProfile();
      },
      onError: (err) => {
        const msg = extractErrMsg(err, "Failed to unlock maps");
        setResults(r => ({ ...r, maps: { ok: false, msg } }));
        toast({ title: "Injection Failed", description: msg, variant: "destructive" });
      },
    },
  });

  const unlockClubs = useUnlockClubs({
    mutation: {
      onSuccess: (d) => {
        setResults(r => ({ ...r, clubs: { ok: true, msg: d.message || "Done" } }));
        fetchProfile();
      },
      onError: (err) => {
        const msg = extractErrMsg(err, "Failed to unlock clubs");
        setResults(r => ({ ...r, clubs: { ok: false, msg } }));
        toast({ title: "Injection Failed", description: msg, variant: "destructive" });
      },
    },
  });

  const unlockMapsHouses = useUnlockMapsHouses({
    mutation: {
      onSuccess: (d: any) => {
        setResults(r => ({ ...r, mapsHouses: { ok: true, msg: d.message || "Maps & Real Estate Unlocked!" } }));
        if (d.stats) {
          setProfile(p => p ? ({
            ...p,
            maps_count: d.stats.maps_count !== undefined ? d.stats.maps_count : p.maps_count,
            unlocked_maps: d.stats.unlocked_maps || p.unlocked_maps,
            clubs_count: d.stats.clubs_count !== undefined ? d.stats.clubs_count : p.clubs_count,
            real_estates_count: d.stats.real_estates_count !== undefined ? d.stats.real_estates_count : p.real_estates_count,
          }) : null);
        }
        toast({ title: "Unlocked!", description: d.message || "All maps & houses unlocked sequentially." });
        fetchProfile();
      },
      onError: (err: any) => {
        const msg = extractErrMsg(err, "Failed to unlock maps & houses");
        setResults(r => ({ ...r, mapsHouses: { ok: false, msg } }));
        toast({ title: "Unlock Failed", description: msg, variant: "destructive" });
      },
    },
  });

  const checkBan = useCheckBan({
    mutation: {
      onSuccess: (d: any) => {
        const isBanned = Boolean(d.isBanned || d.banned);
        const reason = d.banReason || d.message || (isBanned ? "Account flagged as banned/restricted" : "Passed 4/4 Game-Open checks cleanly");
        if (d.token && d.token !== session.token && onUpdateSession) {
          onUpdateSession({
            ...session,
            token: d.token,
            carxId: d.userId || session.carxId,
            deviceId: d.deviceId || session.deviceId,
            uniqueId: d.uniqueId || session.uniqueId,
          });
          setTokenToProbe(d.token);
        }
        if (d.stats) {
          setProfile(p => p ? ({
            ...p,
            silver: d.stats.cash !== undefined ? d.stats.cash : p.silver,
            gold: d.stats.gold !== undefined ? d.stats.gold : p.gold,
            level: d.stats.level !== undefined ? d.stats.level : p.level,
            xp: d.stats.exp !== undefined ? d.stats.exp : p.xp,
            ep: d.stats.ep !== undefined ? d.stats.ep : p.ep,
            cars: d.stats.cars || d.stats.cars_count || p.cars,
            isBanned,
            banReason: isBanned ? reason : undefined,
          }) : null);
        }
        setBanCheckResult({
          checked: true,
          isBanned,
          banReason: reason,
          statusText: d.statusText || (isBanned ? "BANNED" : "CLEAN / ACTIVE"),
          checkedToken: d.token || tokenToProbe,
          timestamp: new Date().toLocaleTimeString(),
          steps: Array.isArray(d.steps) ? d.steps : undefined,
        });
        setBanModalOpen(true);
        if (isBanned) {
          toast({
            title: "🚨 BAN DETECTED (GAME-OPEN TEST)!",
            description: reason,
            variant: "destructive",
          });
        } else {
          toast({
            title: "🛡️ ACCOUNT CLEAN (4/4 GAME-OPEN)!",
            description: d.refreshed ? "Fresh re-login + session + profile + remote rewards passed cleanly." : reason,
          });
        }
      },
      onError: (err: any) => {
        const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message || "Failed to probe ban status";
        toast({ title: "Ban Check Failed", description: msg, variant: "destructive" });
      }
    }
  });

  const handleRunBanCheck = (targetToken?: string) => {
    const t = (targetToken || tokenToProbe || session.token || "").trim();
    const pw = session.password || localStorage.getItem("carx_default_password") || "";
    if (!t && !(session.email && pw)) {
      toast({ title: "Token or Login Required", description: "Please log in or provide an active token to test.", variant: "destructive" });
      return;
    }
    checkBan.mutate({
      data: {
        token: t,
        email: session.email,
        password: pw || undefined,
        userId: session.carxId,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        forceRelogin: Boolean(session.email && pw),
        userToken
      }
    });
  };

  const handleRefreshAccount = async () => {
    const pw = session.password || localStorage.getItem("carx_default_password") || "";
    const devTok = (() => { try { return localStorage.getItem("carx_device_token") || ""; } catch { return ""; } })();
    setRefreshingAcc(true);
    try {
      const res = await fetch("/api/carx/refresh-account", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${userToken}`,
          ...(devTok ? { "x-device-token": devTok } : {}),
        },
        body: JSON.stringify({
          token: session.token,
          email: session.email,
          password: pw || undefined,
          userId: session.carxId,
          deviceId: session.deviceId,
          uniqueId: session.uniqueId,
          forceRelogin: true,
          userToken,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok && !d.isBanned) {
        toast({ title: "Refresh Failed", description: d.message || "Could not refresh account session.", variant: "destructive" });
        return;
      }
      if (d.token && onUpdateSession) {
        onUpdateSession({
          ...session,
          token: d.token,
          carxId: d.userId || session.carxId,
          deviceId: d.deviceId || session.deviceId,
          uniqueId: d.uniqueId || session.uniqueId,
        });
        setTokenToProbe(d.token);
      }
      if (d.isBanned) {
        setBanCheckResult({
          checked: true,
          isBanned: true,
          banReason: d.banReason || "Banned during Game-Open Refresh",
          statusText: d.statusText || "BANNED",
          checkedToken: d.token || session.token,
          timestamp: new Date().toLocaleTimeString(),
          steps: Array.isArray(d.steps) ? d.steps : undefined,
        });
        setBanModalOpen(true);
        toast({ title: "🚨 Account Banned on Re-Login!", description: d.banReason || "Banned", variant: "destructive" });
        return;
      }
      fetchProfile();
      toast({
        title: d.refreshed ? "🔄 Account Re-Logged In Clean!" : "🔄 Session Refreshed Clean!",
        description: d.refreshed ? "Fresh CarX login + game session + remote rewards verified." : "Session & stats refreshed cleanly (re-login requires saved password).",
      });
    } catch (err: any) {
      toast({ title: "Refresh Failed", description: err?.message || "Network error", variant: "destructive" });
    } finally {
      setRefreshingAcc(false);
    }
  };

  const injectCars = useInjectCars({
    mutation: {
      onSuccess: (d: any) => {
        setResults(r => ({ ...r, cars: { ok: true, msg: d.message || "Done" } }));
        if (d.stats) {
          setProfile(p => p ? ({
            ...p,
            cars: d.stats.cars || d.stats.cars_count || p.cars,
            current_car: d.stats.current_car || p.current_car,
            current_car_id: d.stats.current_car_id || p.current_car_id,
            cars_list: d.stats.cars_list || p.cars_list,
            favorite_achievements: d.stats.favorite_achievements || p.favorite_achievements,
            fast_travel_usage_count: d.stats.fast_travel_usage_count !== undefined ? d.stats.fast_travel_usage_count : p.fast_travel_usage_count,
            ad_reward_cooldowns_count: d.stats.ad_reward_cooldowns_count !== undefined ? d.stats.ad_reward_cooldowns_count : p.ad_reward_cooldowns_count,
            vip_subscription_active: d.stats.vip_subscription_active !== undefined ? d.stats.vip_subscription_active : p.vip_subscription_active,
          }) : null);
        }
        fetchProfile();
      },
      onError: (err) => {
        const msg = extractErrMsg(err, "Failed to inject cars");
        setResults(r => ({ ...r, cars: { ok: false, msg } }));
        toast({ title: "Injection Failed", description: msg, variant: "destructive" });
      },
    },
  });

  const injectCustomCars = useInjectCars({
    mutation: {
      onSuccess: (d: any) => {
        setResults(r => ({ ...r, customCars: { ok: true, msg: d.message || "Done" } }));
        if (d.stats) {
          setProfile(p => p ? ({
            ...p,
            cars: d.stats.cars || d.stats.cars_count || p.cars,
            current_car: d.stats.current_car || p.current_car,
            current_car_id: d.stats.current_car_id || p.current_car_id,
            cars_list: d.stats.cars_list || p.cars_list,
            favorite_achievements: d.stats.favorite_achievements || p.favorite_achievements,
            fast_travel_usage_count: d.stats.fast_travel_usage_count !== undefined ? d.stats.fast_travel_usage_count : p.fast_travel_usage_count,
            ad_reward_cooldowns_count: d.stats.ad_reward_cooldowns_count !== undefined ? d.stats.ad_reward_cooldowns_count : p.ad_reward_cooldowns_count,
            vip_subscription_active: d.stats.vip_subscription_active !== undefined ? d.stats.vip_subscription_active : p.vip_subscription_active,
          }) : null);
        }
        fetchProfile();
      },
      onError: (err) => {
        const msg = extractErrMsg(err, "Failed to inject custom cars");
        setResults(r => ({ ...r, customCars: { ok: false, msg } }));
        toast({ title: "Injection Failed", description: msg, variant: "destructive" });
      },
    },
  });

  const injectCustomPerk = useInjectCars({
    mutation: {
      onSuccess: (d: any, vars: any) => {
        const sType = vars?.data?.service_type || "perk";
        setResults(r => ({ ...r, [sType]: { ok: true, msg: d.message || "Done" } }));
        if (d.stats) {
          setProfile(p => p ? ({
            ...p,
            cash: d.stats.cash !== undefined ? d.stats.cash : p.cash,
            gold: d.stats.gold !== undefined ? d.stats.gold : p.gold,
            level: d.stats.level !== undefined ? d.stats.level : p.level,
            exp: d.stats.exp !== undefined ? d.stats.exp : p.exp,
            ep: d.stats.ep !== undefined ? d.stats.ep : p.ep,
            cars: d.stats.cars || d.stats.cars_count || p.cars,
            maps_count: d.stats.maps_count !== undefined ? d.stats.maps_count : p.maps_count,
            unlocked_maps: d.stats.unlocked_maps || p.unlocked_maps,
            real_estates_count: d.stats.real_estates_count !== undefined ? d.stats.real_estates_count : p.real_estates_count,
            clubs_count: d.stats.clubs_count !== undefined ? d.stats.clubs_count : p.clubs_count,
            current_car: d.stats.current_car || p.current_car,
            current_car_id: d.stats.current_car_id || p.current_car_id,
            cars_list: d.stats.cars_list || p.cars_list,
            favorite_achievements: d.stats.favorite_achievements || p.favorite_achievements,
            fast_travel_usage_count: d.stats.fast_travel_usage_count !== undefined ? d.stats.fast_travel_usage_count : p.fast_travel_usage_count,
            ad_reward_cooldowns_count: d.stats.ad_reward_cooldowns_count !== undefined ? d.stats.ad_reward_cooldowns_count : p.ad_reward_cooldowns_count,
            vip_subscription_active: d.stats.vip_subscription_active !== undefined ? d.stats.vip_subscription_active : p.vip_subscription_active,
          }) : null);
        }
        if (["fix_maps", "remove_maps", "step_ep", "tune_studio", "style_studio", "stance_studio", "auto_park_garages", "clean_garage", "clone_car_build", "reset_fast_travel_ads", "customize_profile_card", "unlock_vinyl_packs_custom", "inject_vip_subscription"].includes(sType)) {
          toast({ title: "NRE Sync Complete!", description: d.message || "Operation synced cleanly." });
        }
        fetchProfile();
      },
      onError: (err, vars: any) => {
        const sType = vars?.data?.service_type || "perk";
        const msg = extractErrMsg(err, "Injection failed");
        setResults(r => ({ ...r, [sType]: { ok: false, msg } }));
        toast({ title: "Injection Failed", description: msg, variant: "destructive" });
      },
    },
  });

  const unlockStreetPass = useUnlockStreetPass({
    mutation: {
      onSuccess: (d: any) => {
        setResults(r => ({ ...r, streetPass: { ok: true, msg: d.message || "Done" } }));
        if (d.stats) {
          setProfile(p => p ? ({ ...p, streetPass: true, premium: true }) : null);
        }
        toast({ title: "StreetPass Unlocked!", description: d.message || "StreetPass synced via NRE-Safe v76 pipeline." });
        fetchProfile();
      },
      onError: (err) => {
        const msg = extractErrMsg(err, "Failed to unlock Street Pass");
        setResults(r => ({ ...r, streetPass: { ok: false, msg } }));
        toast({ title: "Injection Failed", description: msg, variant: "destructive" });
      },
    },
  });

  const unlockProfileStyle = useUnlockProfileStyle({
    mutation: {
      onSuccess: (d: any) => {
        setResults(r => ({ ...r, profileStyle: { ok: true, msg: d.message || "Avatars & Frames Unlocked!" } }));
        if (d.stats) {
          setProfile(p => p ? ({
            ...p,
            avatar: d.stats.avatar || p.avatar,
            avatars_count: d.stats.avatars_count !== undefined ? d.stats.avatars_count : p.avatars_count,
            frames_count: d.stats.frames_count !== undefined ? d.stats.frames_count : p.frames_count,
            banners_count: d.stats.banners_count !== undefined ? d.stats.banners_count : p.banners_count,
          }) : null);
        }
        fetchProfile();
      },
      onError: (err: any) => {
        const msg = extractErrMsg(err, "Failed to unlock avatars");
        setResults(r => ({ ...r, profileStyle: { ok: false, msg } }));
        toast({ title: "Injection Failed", description: msg, variant: "destructive" });
      },
    },
  });

  const injectAll = useInjectAll({
    mutation: {
      onSuccess: (d: any) => {
        const r = d as { currency?: boolean; maps?: boolean; cars?: number; streetPass?: boolean; message?: string; stats?: any };
        setResults({
          currency: { ok: !!r.currency, msg: "Currency injected" },
          maps: { ok: !!r.maps, msg: "Maps unlocked" },
          cars: { ok: r.cars !== undefined && r.cars > 0, msg: `${r.cars} cars added` },
          streetPass: { ok: !!r.streetPass, msg: r.streetPass ? "Street Pass activated" : "Skipped" },
        });
        if (d.stats) {
          const s = d.stats;
          setProfile(p => p ? ({
            ...p,
            silver: s.cash !== undefined ? s.cash : p.silver,
            gold: s.gold !== undefined ? s.gold : p.gold,
            xp: s.exp !== undefined ? s.exp : p.xp,
            level: s.level || p.level,
            cars: s.cars || s.cars_count || p.cars,
            clubs_count: s.clubs_count || p.clubs_count,
            real_estates_count: s.real_estates_count || p.real_estates_count,
            current_car: s.current_car || p.current_car,
            current_car_id: s.current_car_id || p.current_car_id,
            cars_list: s.cars_list || p.cars_list,
          }) : null);
        }
        toast({ title: "Inject All Complete!", description: r.message });
        fetchProfile();
      },
      onError: (err) => {
        const msg = extractErrMsg(err, "Failed to inject package");
        toast({ title: "Inject All Failed", description: msg, variant: "destructive" });
      },
    },
  });

  const safeRepair = useSafeRepair({
    mutation: {
      onSuccess: (d: any) => {
        setResults(r => ({ ...r, safeRepair: { ok: true, msg: d.message || "Safe Repair Complete!" } }));
        toast({ title: "Safe Repair Complete", description: d.message });
        fetchProfile();
      },
      onError: (err: any) => {
        const msg = extractErrMsg(err, "Failed to repair account");
        setResults(r => ({ ...r, safeRepair: { ok: false, msg } }));
        toast({ title: "Safe Repair Failed", description: msg, variant: "destructive" });
      },
    },
  });

  const carsQuery = useGetCars(
    { userToken },
    { query: { queryKey: getGetCarsQueryKey({ userToken }), enabled: true } }
  );

  const totalCars = carsQuery.data?.total || 98;

  const fetchProfile = () => {
    setLoadingProfile(true);
    getProfile.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        userToken
      }
    });
  };

  // Auto-load profile on mount (same as Replit2 — loads immediately on login/register)
  useEffect(() => {
    fetchProfile();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.token]);

  const handleInjectCurrency = (forced?: { service_type?: string; cash?: number; gold?: number; exp?: number }) => {
    let service = "custom_resource";
    let cashVal: number | undefined = 50000000;
    let goldVal: number | undefined = 9999;
    let expVal: number | undefined = 999999;
    let overwriteResources = true;

    if (forced) {
      if (forced.service_type) service = forced.service_type;
      cashVal = forced.cash !== undefined ? forced.cash : 0;
      goldVal = forced.gold !== undefined ? forced.gold : 0;
      expVal = forced.exp !== undefined ? forced.exp : 0;
      overwriteResources = false;
    } else if (currencyPreset === CurrencyInputPreset.custom) {
      service = "custom_resource";
      cashVal = customSilver.trim() !== "" ? (Number(customSilver) || 0) : undefined;
      goldVal = customGold.trim() !== "" ? (Number(customGold) || 0) : undefined;
      expVal = customXp.trim() !== "" ? (Number(customXp) || 0) : undefined;
      overwriteResources = true;
    } else if (currencyPreset === "max" || currencyPreset === CurrencyInputPreset.max) {
      service = "inject_max";
      cashVal = 50000000;
      goldVal = 9999;
      expVal = 999999;
    } else if (currencyPreset === "medium" || currencyPreset === CurrencyInputPreset.medium) {
      service = "inject_med";
      cashVal = 10000000;
      goldVal = 5000;
      expVal = 100000;
    } else {
      service = "inject_step";
      cashVal = 1000;
      goldVal = 1000;
      expVal = 100;
      overwriteResources = false;
    }

    injectCurrency.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        email: session.email,
        password: session.password || localStorage.getItem("carx_default_password") || "CARXMING",
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: service,
        cash: cashVal,
        gold: goldVal,
        exp: expVal,
        overwrite_resources: overwriteResources,
        custom_amount: service === "cash" ? cashVal : (service === "gold" ? goldVal : (service === "exp" ? expVal : undefined)),
        userToken
      },
    });
  };

  const handleInjectCars = () => {
    let service = "get_all_cars";
    let countVal = 10;
    if (carsMode === "mega216") {
      service = "inject_mega_fleet_216";
    } else if (carsMode === "first50") {
      service = "inject_random_cars";
      countVal = 50;
    } else if (carsMode === "random10") {
      service = "inject_random_cars";
      countVal = 10;
    } else if (carsMode === "custom") {
      service = "inject_random_cars";
      countVal = Number(customCarCount) || 10;
    }

    injectCars.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: service,
        random_cars_count: countVal,
        userToken
      }
    });
  };

  const anyPending =
    injectCurrency.isPending || unlockMaps.isPending || unlockClubs.isPending || unlockMapsHouses.isPending ||
    injectCars.isPending || injectCustomCars.isPending || injectCustomPerk.isPending || unlockStreetPass.isPending || unlockProfileStyle.isPending || injectAll.isPending || safeRepair.isPending || checkBan.isPending || refreshingAcc || carCycleJob?.status === "running";

  const customCarsQuery = useGetCustomCars({ query: { queryKey: getGetCustomCarsQueryKey(), enabled: true } });
  const totalCustomCars = customCarsQuery.data?.total || 117;
  const customCarsFleet = (customCarsQuery.data?.cars || []) as Array<{ id: string; descId: string }>;

  const filteredCustomFleet = customCarsFleet.filter(c =>
    (c.descId || "").toLowerCase().includes(customFleetSearch.toLowerCase()) ||
    (c.id || "").toString().includes(customFleetSearch.toLowerCase())
  );

  const CUSTOM_FLEET_MODES = [
    { v: "all", l: `All (${totalCustomCars} Cars)`, sub: `Only ${totalCustomCars} custom fleet cars` },
    { v: "mega216", l: "⚡ 216 Mega Fleet", sub: "117 Custom + 99 Base Cars" },
    { v: "first50", l: "First 50", sub: "50 custom cars" },
    { v: "random10", l: "Random 10", sub: "10 custom cars" },
    { v: "custom", l: "Custom", sub: "Pick count" },
  ];

  const handleInjectCustomFleet = () => {
    let service = "inject_custom_fleet";
    let countVal = totalCustomCars;
    if (customFleetMode === "mega216") {
      service = "inject_mega_fleet_216";
    } else if (customFleetMode === "first50") {
      countVal = 50;
    } else if (customFleetMode === "random10") {
      countVal = 10;
    } else if (customFleetMode === "custom") {
      countVal = Number(customFleetCarCount) || 10;
    }

    injectCustomCars.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: service,
        random_cars_count: countVal,
        userToken
      }
    });
  };

  const handleInjectCustomTreasury = () => {
    injectCustomPerk.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        email: session.email,
        password: session.password || localStorage.getItem("carx_default_password") || "CARXMING",
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "inject_custom_treasury",
        userToken
      }
    });
  };

  const handleInjectCustomRealEstate = () => {
    injectCustomPerk.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "inject_custom_real_estate",
        userToken
      }
    });
  };

  const handleRemoveMaps = () => {
    injectCustomPerk.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        email: session.email,
        password: session.password || localStorage.getItem("carx_default_password") || "CARXMING",
        service_type: "remove_maps",
        startingMap: "suburb",
        userToken
      }
    });
  };

  const handleFixMaps = () => {
    injectCustomPerk.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        email: session.email,
        password: session.password || localStorage.getItem("carx_default_password") || "CARXMING",
        service_type: "fix_maps",
        userToken
      }
    });
  };

  const handleInjectCustomVanity = () => {
    startCarCycleSync("custom_vanity", "inject_custom_vanity");
  };

  const handleInjectCustomArmory = () => {
    injectCustomPerk.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "inject_custom_armory",
        userToken
      }
    });
  };

  const handleInjectCustomClubs = () => {
    injectCustomPerk.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "inject_custom_clubs",
        userToken
      }
    });
  };

  const extremeCarsQuery = useGetExtremeCars({ query: { queryKey: getGetExtremeCarsQueryKey(), enabled: true } });
  const totalExtremeCars = extremeCarsQuery.data?.total || 117;
  const extremeCarsFleet = (extremeCarsQuery.data?.cars || []) as Array<{
    id: string;
    descId: string;
    tuningCells?: number;
    vinyls?: number;
    bodyKit?: string;
  }>;

  const filteredExtremeFleet = extremeCarsFleet.filter(c =>
    (c.descId || "").toLowerCase().includes(extremeFleetSearch.toLowerCase()) ||
    (c.id || "").toString().includes(extremeFleetSearch.toLowerCase())
  );

  const EXTREME_FLEET_MODES = [
    { v: "all", l: `All (${totalExtremeCars} Pro Cars)`, sub: `Only ${totalExtremeCars} pro-tuned cars` },
    { v: "mega216", l: "⚡ 216 Mega Fleet", sub: "117 Extreme + 99 Base Cars" },
    { v: "first50", l: "First 50", sub: "50 pro cars" },
    { v: "random10", l: "Random 10", sub: "10 pro cars" },
    { v: "custom", l: "Custom", sub: "Pick count" },
  ];

  const handleInjectExtremeFleet = () => {
    let service = "inject_extreme_fleet";
    let countVal = totalExtremeCars;
    if (extremeFleetMode === "mega216") {
      service = "inject_mega_fleet_216";
    } else if (extremeFleetMode === "first50") {
      countVal = 50;
    } else if (extremeFleetMode === "random10") {
      countVal = 10;
    } else if (extremeFleetMode === "custom") {
      countVal = Number(extremeFleetCarCount) || 10;
    }

    injectCustomCars.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: service,
        random_cars_count: countVal,
        userToken
      }
    });
  };

  const handleInjectExtremeCarSingle = (descId: string) => {
    injectCustomCars.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "inject_car",
        inject_car: descId,
        userToken
      }
    });
  };

  const handleInjectExtremeShopPacks = () => {
    injectCustomPerk.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "inject_extreme_shop_packs",
        userToken
      }
    });
  };

  const handleInjectExtremeVanity = () => {
    startCarCycleSync("extreme_vanity", "inject_extreme_vanity");
  };

  const handleInjectExtremeArmory = () => {
    injectCustomPerk.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "inject_extreme_armory",
        userToken
      }
    });
  };

  const handleInjectExtremeClubs = () => {
    injectCustomPerk.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "inject_extreme_clubs",
        userToken
      }
    });
  };

  const handleInjectExtremeCollectables = () => {
    injectCustomPerk.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "inject_extreme_collectables",
        userToken
      }
    });
  };

  const startCarCycleSync = async (
    mode: "elite_neon" | "style_studio" | "extreme_vanity" | "custom_vanity" | "stance_studio" | "ep_rounds",
    resultKey: string,
    studioOpts?: Record<string, any>
  ) => {
    if (carCycleJob?.status === "running") {
      toast({ title: "Cycle Already Running", description: "Wait for or stop the active car-by-car cycle first.", variant: "destructive" });
      return;
    }
    if (carCycleTimerRef.current) {
      clearInterval(carCycleTimerRef.current);
      carCycleTimerRef.current = null;
    }

    const pw = session.password || localStorage.getItem("carx_default_password") || "CARXMING";
    const devTok = (() => { try { return localStorage.getItem("carx_device_token") || ""; } catch { return ""; } })();
    const reqHeaders: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${userToken}`,
      ...(devTok ? { "x-device-token": devTok } : {}),
    };

    setCarCycleJob({
      jobId: "starting",
      mode,
      resultKey,
      status: "running",
      progress: 2,
      total: 0,
      completed: 0,
      succeeded: 0,
      failed: 0,
      phase: mode === "ep_rounds" ? "Step 1: Reading current EP & starting +500 EP round..." : "Step 1/3: Building & syncing Master Car #1...",
      currentCarLabel: "",
      logs: [mode === "ep_rounds" ? `🎫 Starting 500-EP Round Cycle up to ${Number(studioOpts?.targetEp || 4000).toLocaleString()} EP...` : `🚀 Starting Master Car #1 -> Copy All -> Fast Restore Sync (${mode})...`],
    });

    try {
      const startRes = await fetch("/api/carx/car-cycle-start", {
        method: "POST",
        headers: reqHeaders,
        body: JSON.stringify({
          token: session.token,
          userId: session.carxId,
          email: session.email,
          password: pw,
          deviceId: session.deviceId,
          uniqueId: session.uniqueId,
          userToken,
          mode,
          studioOpts: studioOpts || {},
        }),
      });
      const startData = await startRes.json().catch(() => ({}));
      if (!startRes.ok || !startData.jobId) {
        const msg = startData.message || `Failed to start car cycle (HTTP ${startRes.status})`;
        setCarCycleJob(prev => prev ? { ...prev, status: "failed", phase: "Failed to start", error: msg, logs: [...prev.logs, `❌ ${msg}`] } : null);
        setResults(r => ({ ...r, [resultKey]: { ok: false, msg } }));
        toast({ title: "Cycle Failed", description: msg, variant: "destructive" });
        return;
      }

      const jobId = startData.jobId as string;
      const pollCycle = async () => {
        try {
          const stRes = await fetch(`/api/carx/car-cycle-status/${jobId}`, {
            headers: reqHeaders,
          });
          const stData = await stRes.json().catch(() => ({}));
          if (!stData.success || !stData.job) return;
          const j = stData.job;
          setCarCycleJob({
            jobId,
            mode: j.mode,
            resultKey,
            status: j.status,
            progress: typeof j.progress === "number" ? j.progress : 0,
            total: j.total || 0,
            completed: j.completed || 0,
            succeeded: j.succeeded || 0,
            failed: j.failed || 0,
            phase: j.phase || "",
            currentCarLabel: j.currentCarLabel || "",
            logs: Array.isArray(j.logs) ? j.logs : [],
            error: j.error,
          });

          if (j.status === "completed" || j.status === "cancelled" || j.status === "failed") {
            if (carCycleTimerRef.current) {
              clearInterval(carCycleTimerRef.current);
              carCycleTimerRef.current = null;
            }
            const ok = j.status === "completed" && (j.failed === 0 || j.succeeded > 0);
            const summaryMsg = j.status === "completed"
              ? `✅ Synced ${j.succeeded}/${j.total} car(s) one-by-one${j.failed ? ` (${j.failed} skipped)` : ""}!`
              : j.status === "cancelled"
              ? `⏹ Stopped cleanly (${j.succeeded}/${j.total} completed cars saved).`
              : `❌ ${j.error || "Car cycle failed"}`;
            setResults(r => ({ ...r, [resultKey]: { ok, msg: summaryMsg } }));
            toast({
              title: j.status === "completed" ? "Neon Cycle Complete!" : j.status === "cancelled" ? "Cycle Stopped" : "Cycle Failed",
              description: summaryMsg,
              variant: j.status === "failed" ? "destructive" : "default",
            });
            fetchProfile();
          }
        } catch {
          // ignore transient poll error
        }
      };

      await pollCycle();
      carCycleTimerRef.current = setInterval(pollCycle, 600);
    } catch (err: any) {
      const msg = err?.message || "Network error starting car cycle";
      setCarCycleJob(prev => prev ? { ...prev, status: "failed", error: msg, logs: [...prev.logs, `❌ ${msg}`] } : null);
      setResults(r => ({ ...r, [resultKey]: { ok: false, msg } }));
      toast({ title: "Cycle Failed", description: msg, variant: "destructive" });
    }
  };

  const cancelCarCycleSync = async () => {
    if (!carCycleJob || carCycleJob.status !== "running" || carCycleJob.jobId === "starting") return;
    const devTok = (() => { try { return localStorage.getItem("carx_device_token") || ""; } catch { return ""; } })();
    try {
      await fetch(`/api/carx/car-cycle-cancel/${carCycleJob.jobId}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${userToken}`,
          ...(devTok ? { "x-device-token": devTok } : {}),
        },
      });
    } catch {
      // ignore
    }
  };

  const handleInjectEliteNeon = () => {
    startCarCycleSync("elite_neon", "inject_elite_neon");
  };

  const handleInjectElitePack = () => {
    injectCustomPerk.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "inject_elite_pack",
        userToken
      }
    });
  };

  const handleUnlockStreetPass = (includeRewards = false) => {
    const pw = session.password || localStorage.getItem("carx_default_password") || "CARXMING";
    unlockStreetPass.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        email: session.email,
        password: pw,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "battlepass",
        includeRewards,
        userToken
      }
    });
  };

  const handleStepEpSingle = (epMode: "add_round" | "set_step", targetEpVal?: number) => {
    const pw = session.password || localStorage.getItem("carx_default_password") || "CARXMING";
    injectCustomPerk.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        email: session.email,
        password: pw,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "step_ep",
        epMode,
        targetEp: targetEpVal ?? selectedEpTarget,
        resetCooldowns: epResetCooldowns,
        userToken
      }
    });
  };

  const handleStartEpRoundCycle = () => {
    const capped = Math.min(4000, Math.max(500, Math.round(selectedEpTarget / 500) * 500));
    startCarCycleSync("ep_rounds", "step_ep", { targetEp: capped, resetCooldowns: epResetCooldowns });
  };

  const handleInjectExtremeTreasury = () => {
    injectCustomPerk.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        email: session.email,
        password: session.password || localStorage.getItem("carx_default_password") || "CARXMING",
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "inject_extreme_treasury",
        userToken
      }
    });
  };

  const handleInjectFreerideStunts = () => {
    injectCustomPerk.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "inject_freeride_stunts",
        userToken
      }
    });
  };

  const handleInjectBusinessDeliveries = () => {
    injectCustomPerk.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "inject_business_deliveries",
        userToken
      }
    });
  };

  const handleInjectFleetOverclock = () => {
    injectCustomPerk.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "inject_fleet_overclock",
        userToken
      }
    });
  };

  const handleInjectLeaderboardAchievements = () => {
    injectCustomPerk.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "inject_leaderboard_achievements",
        userToken
      }
    });
  };

  const handleInjectQuestsComplete = () => {
    injectCustomPerk.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "inject_quests_complete",
        userToken
      }
    });
  };

  const handleInjectMegaFleet216 = () => {
    injectCars.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "inject_mega_fleet_216",
        userToken
      }
    });
  };

  const handleInjectTuningWarehouse = () => {
    injectCustomPerk.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "inject_tuning_warehouse",
        userToken
      }
    });
  };

  const handleInjectEventCollectables = () => {
    injectCustomPerk.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "inject_event_collectables",
        userToken
      }
    });
  };

  const handleInjectSyndicateVault = () => {
    injectCustomPerk.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "inject_syndicate_vault",
        userToken
      }
    });
  };

  // ── Tuning Studio & Dump Utilities Catalog + Handlers ─────────────────────
  const tuningCatalogQuery = useGetTuningCatalog({ query: { queryKey: getGetTuningCatalogQueryKey(), enabled: true } });
  const carCatalog = (tuningCatalogQuery.data?.carCatalog || {}) as Record<string, {
    id: string;
    name: string;
    brand: string;
    year: string;
    image: string;
  }>;
  const resolveCarVisual = (descId?: string, carRow?: { carName?: string; carBrand?: string; carYear?: string; carImage?: string }) => {
    const clean = String(descId || "").replace(/^car_/, "").replace(/_sp[12]/g, "");
    const meta = carCatalog[String(descId || "")] || carCatalog[clean];
    return {
      name: carRow?.carName || meta?.name || clean || "Unknown Car",
      brand: carRow?.carBrand || meta?.brand || "CarX",
      year: carRow?.carYear || meta?.year || "",
      image: carRow?.carImage || meta?.image || "",
    };
  };
  const catalogEngines = (tuningCatalogQuery.data?.engines || []) as Array<{
    id: string;
    label: string;
    category: string;
    sourceCar: string;
    sourceCarName?: string;
    sourceCarImage?: string;
    brand?: string;
    partsCount: number;
  }>;
  const catalogTireSets = (tuningCatalogQuery.data?.tireSets || [
    { id: "wheel_tires_set_0", label: "Street Compound", desc: "Balanced street durability" },
    { id: "wheel_tires_set_1", label: "Sport Compound", desc: "Responsive street grip" },
    { id: "wheel_tires_set_2", label: "Sport+ Drift", desc: "Smooth predictable drift transitions" },
    { id: "wheel_tires_set_3", label: "Racing Semi-Slick", desc: "High cornering grip & launch bite" },
    { id: "wheel_tires_set_4", label: "Pro Racing / Drag", desc: "Maximum mechanical grip" },
  ]) as Array<{ id: string; label: string; desc: string }>;
  const catalogAchievements = (tuningCatalogQuery.data?.achievements || [
    { id: "statistic_cars_count", label: "Car Collector" },
    { id: "achievement_leaderboard_rang_10", label: "Top 10 World Leaderboard" },
    { id: "achievement_leaderboard_rang_50", label: "Top 50 Leaderboard" },
    { id: "statistic_club_elite_races_compeleted", label: "Club Elite Races" },
    { id: "statistic_duel_won", label: "Duel Champion" },
    { id: "statistic_car_published", label: "Car Market Creator" },
    { id: "statistic_livery_published", label: "Livery Artist" },
  ]) as Array<{ id: string; label: string }>;
  const stylingThemes = (tuningCatalogQuery.data?.stylingThemes || []) as Array<any>;
  const stylingWheelRims = (tuningCatalogQuery.data?.wheelRims || []) as string[];
  const stylingTireSidewalls = (tuningCatalogQuery.data?.tireSidewalls || []) as Array<{ id: string; label: string }>;
  const stylingAnimatedNeons = (tuningCatalogQuery.data?.animatedNeons || []) as Array<{ id: string; label: string }>;
  const stylingShifters = (tuningCatalogQuery.data?.shifters || []) as Array<{ id: string; label: string }>;
  const stylingSteeringWheels = (tuningCatalogQuery.data?.steeringWheels || []) as Array<{ id: string; label: string }>;
  const stancePresets = (tuningCatalogQuery.data?.stancePresets || []) as Array<any>;
  const stylingBackfires = (tuningCatalogQuery.data?.backfireFlames || []) as string[];
  const stylingNitros = (tuningCatalogQuery.data?.nitroFlames || []) as string[];
  const stylingPlates = (tuningCatalogQuery.data?.licensePlates || []) as Array<{ id: string; label: string }>;

  const applyShowcarTheme = (theme: any) => {
    setStyleNeonEnabled(true);
    setStyleNeonMain(theme.neonMain);
    setStyleNeonSecondary(theme.neonSecondary);
    setStyleSmokeColor(theme.smokeColor);
    setStyleHeadlightColor(theme.headlightColor);
    setStyleTailColor(theme.tailColor);
    setStyleWindowTint(theme.windowTint);
    setStyleApplyBodyPaint(true);
    setStyleBodyColor(theme.bodyColor);
    setStyleBodyMaterial(theme.bodyMaterial);
    setStyleApplyRimPaint(true);
    setStyleRimColor(theme.rimColor);
    setStyleSpokesColor(theme.spokesColor);
    setStyleRimMaterial(theme.rimMaterial);
    setStyleCaliperColor(theme.caliperColor);
    setStyleBackfireId(theme.backfireId);
    setStyleNitroId(theme.nitroId);
    setStyleRotorId(theme.rotorId);
    setStylePlateId(theme.plateId);
  };

  const handleApplyStance = (presetId?: string) => {
    const pw = session.password || localStorage.getItem("carx_default_password") || "CARXMING";
    const stancePayload = presetId
      ? { targetCarId: tuneTargetCarId, preset: presetId }
      : {
          targetCarId: tuneTargetCarId,
          frontCamber: stanceFrontCamber,
          rearCamber: stanceRearCamber,
          frontDrop: stanceDrop,
          rearDrop: stanceDrop,
          frontSpacer: stanceSpacer,
          rearSpacer: stanceSpacer,
        };
    if (tuneTargetCarId === "__ALL__") {
      startCarCycleSync("stance_studio", "stance_studio", stancePayload);
      return;
    }
    injectCustomPerk.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        email: session.email,
        password: pw,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "stance_studio",
        ...stancePayload,
        userToken
      }
    });
  };

  const handleApplyStyleStudio = (forceMasterAll = false) => {
    const pw = session.password || localStorage.getItem("carx_default_password") || "CARXMING";
    const studioPayload = {
      targetCarId: forceMasterAll ? "__ALL__" : tuneTargetCarId,
      masterCarId: tuneTargetCarId,
      neonEnabled: styleNeonEnabled,
      animatedNeonId: styleAnimatedNeonId,
      neonMain: styleNeonMain,
      neonSecondary: styleNeonSecondary,
      smokeColor: styleSmokeColor,
      headlightColor: styleHeadlightColor,
      tailColor: styleTailColor,
      windowTint: styleWindowTint,
      applyBodyPaint: styleApplyBodyPaint,
      bodyColor: styleBodyColor,
      bodyMaterial: styleBodyMaterial,
      applyRimPaint: styleApplyRimPaint,
      rimId: styleRimId || undefined,
      tireSidewallId: styleTireSidewallId || undefined,
      shifterId: styleShifterId || undefined,
      steeringWheelId: styleSteeringId || undefined,
      rimColor: styleRimColor,
      spokesColor: styleSpokesColor,
      rimMaterial: styleRimMaterial,
      caliperColor: styleCaliperColor,
      rotorId: styleRotorId || undefined,
      backfireId: styleBackfireId || undefined,
      nitroId: styleNitroId || undefined,
      plateId: stylePlateId || undefined,
      cloneLiveryFromExtreme: styleCloneLivery,
    };

    if (forceMasterAll || tuneTargetCarId === "__ALL__") {
      startCarCycleSync("style_studio", "style_studio", studioPayload);
      return;
    }

    injectCustomPerk.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        email: session.email,
        password: pw,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "style_studio",
        ...studioPayload,
        userToken
      }
    });
  };

  const filteredCatalogEngines = catalogEngines.filter(e => {
    const matchCat = tuneEngineCat === "all" || e.category === tuneEngineCat;
    const q = tuneEngineSearch.toLowerCase().trim();
    const matchSearch = !q ||
      e.label.toLowerCase().includes(q) ||
      e.id.toLowerCase().includes(q) ||
      e.sourceCar.toLowerCase().includes(q) ||
      (e.sourceCarName || "").toLowerCase().includes(q) ||
      (e.brand || "").toLowerCase().includes(q);
    return matchCat && matchSearch;
  });

  const filteredGarageCars = (profile?.cars_list || []).filter(c => {
    const q = garageSearch.toLowerCase().trim();
    if (!q) return true;
    const vis = resolveCarVisual(c.descId, c);
    return vis.name.toLowerCase().includes(q) ||
      vis.brand.toLowerCase().includes(q) ||
      (c.descId || "").toLowerCase().includes(q) ||
      (c.engineLabel || "").toLowerCase().includes(q);
  });

  const toggleUpgradeCategory = (cat: string) => {
    setSelectedUpgradeCats(prev =>
      prev.includes(cat) ? prev.filter(c => c !== cat) : [...prev, cat]
    );
  };

  const runTuneStudio = (overrides?: {
    engineId?: string;
    upgradeCategories?: string[];
    drivetrain?: string;
    tireSet?: string;
    selfTune?: "drifting" | "racing" | "balanced" | "drag" | "touge" | "";
    autoUpgradeForSelfTune?: boolean;
    overclockTank?: boolean;
  }) => {
    const pw = session.password || localStorage.getItem("carx_default_password") || "CARXMING";
    injectCustomPerk.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        email: session.email,
        password: pw,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "tune_studio",
        targetCarId: tuneTargetCarId,
        engineId: overrides?.engineId !== undefined ? overrides.engineId : (selectedEngineId || undefined),
        upgradeCategories: overrides?.upgradeCategories !== undefined ? overrides.upgradeCategories : selectedUpgradeCats,
        drivetrain: overrides?.drivetrain !== undefined ? overrides.drivetrain : (selectedDrivetrain || undefined),
        tireSet: overrides?.tireSet !== undefined ? overrides.tireSet : (selectedTireSet || undefined),
        selfTune: overrides?.selfTune !== undefined ? overrides.selfTune : (selectedSelfTune || undefined),
        autoUpgradeForSelfTune: overrides?.autoUpgradeForSelfTune ?? autoUpgradeForSelfTune,
        overclockTank: overrides?.overclockTank ?? overclockTankInTune,
        userToken
      }
    });
  };

  const handleResetFastTravelAds = () => {
    const pw = session.password || localStorage.getItem("carx_default_password") || "CARXMING";
    injectCustomPerk.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        email: session.email,
        password: pw,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "reset_fast_travel_ads",
        userToken
      }
    });
  };

  const handleCustomizeProfileCard = () => {
    const pw = session.password || localStorage.getItem("carx_default_password") || "CARXMING";
    injectCustomPerk.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        email: session.email,
        password: pw,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "customize_profile_card",
        nickname: cardNickname,
        avatar: cardAvatar,
        banner: cardBanner,
        frame: cardFrame,
        favoriteAchievement: cardAchievement,
        userToken
      }
    });
  };

  const handleUnlockVinylPacksCustom = () => {
    const pw = session.password || localStorage.getItem("carx_default_password") || "CARXMING";
    injectCustomPerk.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        email: session.email,
        password: pw,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "unlock_vinyl_packs_custom",
        targetCarId: tuneTargetCarId,
        customCategories: customVinylCategories,
        userToken
      }
    });
  };

  const handleInjectVipSubscription = () => {
    const pw = session.password || localStorage.getItem("carx_default_password") || "CARXMING";
    injectCustomPerk.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        email: session.email,
        password: pw,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "inject_vip_subscription",
        days: Number(vipDays) || 365,
        userToken
      }
    });
  };

  const handleInjectAddEverything = (tier: "normal" | "special" | "extreme" | "elite" | "overdrive") => {
    const service = tier === "normal"
      ? "inject_everything_normal"
      : tier === "special"
        ? "inject_everything_special"
        : tier === "extreme"
          ? "inject_everything_extreme"
          : "inject_everything_overdrive";

    injectAll.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: service,
        userToken
      }
    });
  };

  const CURRENCY_PRESETS = [
    { v: "max", l: "💎 Max", sub: "50M / 9,999 / 999K XP" },
    { v: "medium", l: "🥈 Medium", sub: "10M / 5,000 / 100K XP" },
    { v: CurrencyInputPreset.custom, l: "✍️ Custom", sub: "Set Silver / Gold / XP" },
  ];

  const CAR_MODES = [
    { v: CarsInjectInputMode.all, l: "All (98 Cars)", sub: "All 98 original cars" },
    { v: "mega216", l: "⚡ 216 Mega Fleet", sub: "99 Base + 117 Custom Cars" },
    { v: CarsInjectInputMode.first50, l: "First 50", sub: "50 cars" },
    { v: CarsInjectInputMode.random10, l: "Random 10", sub: "10 cars" },
    { v: CarsInjectInputMode.custom, l: "Custom", sub: "Pick count" },
  ];

  const handleInjectProfileStyle = () => {
    let modeVal = cosmeticsMode;
    let countVal = 1;
    let setId: number | undefined = undefined;

    if (cosmeticsMode === "all") {
      modeVal = "all";
    } else if (cosmeticsMode === "next") {
      modeVal = "next";
      countVal = 1;
    } else if (cosmeticsMode === "custom") {
      modeVal = "custom_count";
      countVal = Math.min(22, Math.max(1, Number(customCosmeticCount) || 1));
    } else if (cosmeticsMode === "specific") {
      modeVal = "specific";
      setId = selectedCosmeticSet;
    }

    unlockProfileStyle.mutate({
      data: {
        token: session.token,
        userId: session.carxId,
        deviceId: session.deviceId,
        uniqueId: session.uniqueId,
        service_type: "unlock_profile_style",
        cosmetic_mode: modeVal,
        custom_count: countVal,
        set_id: setId,
        userToken
      }
    });
  };

  const COSMETICS_MODES = [
    { v: "next", l: "Next (+1)", sub: "One by One" },
    { v: "custom", l: "Custom", sub: "Add X Sets" },
    { v: "specific", l: "Specific", sub: "Pick Set 1-22" },
    { v: "all", l: "All Sets + Parts", sub: "22 Sets · 318 Items · All Cars" },
  ];

  const COSMETIC_SETS_OPTIONS = [
    { id: 1, label: "Set 1 (Avatar 1 / Frame 1)" },
    { id: 2, label: "Set 2 (Avatar 2 / Frame 2)" },
    { id: 3, label: "Set 3 (Avatar 3 / Frame 3)" },
    { id: 4, label: "Set 4 (Avatar 4 / Frame 4)" },
    { id: 5, label: "Set 5 (Avatar 5 / Frame 5)" },
    { id: 6, label: "Set 6 (Avatar 6 / Frame 6)" },
    { id: 7, label: "Set 7 (Avatar 7 / Frame 7)" },
    { id: 8, label: "Set 8 (Avatar 8 / Frame 8)" },
    { id: 9, label: "Set 9 (Avatar 9 / Frame 9)" },
    { id: 10, label: "Set 10 (Avatar 10 / Frame 10)" },
    { id: 11, label: "Set 11 (Avatar 11 / Frame 11)" },
    { id: 12, label: "Set 12 (Avatar 12 / Frame 12)" },
    { id: 13, label: "Set 13 (Avatar 13 / Frame 13)" },
    { id: 14, label: "Set 14 (Avatar 14 / Frame 14)" },
    { id: 15, label: "Set 15 (Avatar 15 / Frame 15)" },
    { id: 16, label: "Set 16 (Avatar 16 / Frame 16)" },
    { id: 17, label: "Set 17 (Avatar 17 / Frame 17)" },
    { id: 18, label: "Set 18 (Avatar 18 / Frame 18)" },
    { id: 19, label: "Champion 1 (Golden Cup 1)" },
    { id: 20, label: "Champion 2 (Golden Cup 2)" },
    { id: 21, label: "Champion 3 (Golden Cup 3)" },
    { id: 22, label: "Champion 4 (Crown Champ 4)" },
  ];

  const filteredFleet = (profile?.cars_list || []).filter(c =>
    !fleetSearch || c.descId.toLowerCase().includes(fleetSearch.toLowerCase()) || c.id.includes(fleetSearch)
  );

  return (
    <div className="space-y-4">
      {/* Fleet Modal */}
      {fleetModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fade-in">
          <div className="cyber-card rounded-3xl max-w-2xl w-full max-h-[85vh] flex flex-col shadow-2xl border border-purple-500/40 overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-800 bg-zinc-900/80">
              <div className="flex items-center gap-3">
                <span className="text-2xl">🏎️</span>
                <div>
                  <h3 className="text-sm font-gaming font-bold text-white tracking-wide">
                    GARAGE FLEET INSPECTOR ({profile?.cars || 0} CARS)
                  </h3>
                  <p className="text-[11px] font-chakra text-purple-400">
                    Live database of cars parked in account garages
                  </p>
                </div>
              </div>
              <button
                onClick={() => setFleetModalOpen(false)}
                className="w-8 h-8 rounded-full bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer text-sm"
              >
                ✕
              </button>
            </div>

            <div className="p-4 border-b border-zinc-800 bg-black/40">
              <input
                type="text"
                value={fleetSearch}
                onChange={(e) => setFleetSearch(e.target.value)}
                placeholder="Search car model or slot ID..."
                className="w-full bg-zinc-900 border border-zinc-700/80 rounded-xl px-4 py-2 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-purple-400 font-mono"
              />
            </div>

            <div className="p-4 overflow-y-auto flex-1 space-y-2 bg-black/80">
              {filteredFleet.length === 0 ? (
                <div className="text-center py-12 text-zinc-500 text-xs font-chakra">
                  No cars matching search filter
                </div>
              ) : (
                filteredFleet.map((c, idx) => (
                  <div
                    key={`${c.id}-${idx}`}
                    className={`flex items-center justify-between p-3 rounded-xl border transition-all ${
                      c.id === profile?.current_car_id || c.descId === profile?.current_car
                        ? "bg-purple-950/40 border-purple-500/60 shadow-[0_0_15px_rgba(168,85,247,0.2)]"
                        : "bg-zinc-900/60 border-zinc-800 hover:border-zinc-700"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <span className="text-lg">🏎️</span>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold text-white uppercase">{c.descId}</span>
                          {(c.id === profile?.current_car_id || c.descId === profile?.current_car) && (
                            <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/40 font-bold">
                              ACTIVE RIDE
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-[10px] text-zinc-500">Slot #{c.id}</span>
                      </div>
                    </div>
                    {c.rating !== undefined && c.rating > 0 && (
                      <span className="font-mono text-xs text-amber-400 font-bold">
                        ⭐ {c.rating} PR
                      </span>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="px-6 py-3 border-t border-zinc-800 bg-zinc-900/80 flex items-center justify-between text-[11px] font-chakra text-zinc-500">
              <span>Showing {filteredFleet.length} of {profile?.cars || 0} cars</span>
              <button
                onClick={() => setFleetModalOpen(false)}
                className="text-purple-400 hover:text-purple-300 font-bold uppercase cursor-pointer"
              >
                CLOSE
              </button>
            </div>
          </div>
        </div>
      )}

      {customFleetModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fade-in">
          <div className="cyber-card rounded-3xl max-w-2xl w-full max-h-[85vh] flex flex-col shadow-2xl border border-cyan-500/40 overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-800 bg-zinc-900/80">
              <div className="flex items-center gap-3">
                <span className="text-2xl">🏎️</span>
                <div>
                  <h3 className="text-sm font-gaming font-bold text-white tracking-wide">
                    CUSTOM FLEET INSPECTOR ({totalCustomCars} CARS)
                  </h3>
                  <p className="text-[11px] font-chakra text-cyan-400">
                    Dedicated custom car catalog parsed from uploaded fleet build
                  </p>
                </div>
              </div>
              <button
                onClick={() => setCustomFleetModalOpen(false)}
                className="w-8 h-8 rounded-full bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer text-sm"
              >
                ✕
              </button>
            </div>

            <div className="p-4 border-b border-zinc-800 bg-black/40">
              <input
                type="text"
                value={customFleetSearch}
                onChange={(e) => setCustomFleetSearch(e.target.value)}
                placeholder="Search custom car model or ID..."
                className="w-full bg-zinc-900 border border-zinc-700/80 rounded-xl px-4 py-2 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-cyan-400 font-mono"
              />
            </div>

            <div className="p-4 overflow-y-auto flex-1 space-y-2 bg-black/80">
              {filteredCustomFleet.length === 0 ? (
                <div className="text-center py-12 text-zinc-500 text-xs font-chakra">
                  No cars matching search filter
                </div>
              ) : (
                filteredCustomFleet.map((c, idx) => (
                  <div
                    key={`custom-${c.id}-${idx}`}
                    className="flex items-center justify-between p-3 rounded-xl border bg-zinc-900/60 border-zinc-800 hover:border-cyan-500/50 transition-all"
                  >
                    <div className="flex items-center gap-3">
                      <span className="text-lg">🏎️</span>
                      <div>
                        <span className="font-mono text-xs font-bold text-white uppercase">{c.descId}</span>
                        <div className="font-mono text-[10px] text-zinc-500">Fleet ID #{c.id}</div>
                      </div>
                    </div>
                    <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-bold uppercase">
                      CUSTOM BUILD
                    </span>
                  </div>
                ))
              )}
            </div>

            <div className="px-6 py-3 border-t border-zinc-800 bg-zinc-900/80 flex items-center justify-between text-[11px] font-chakra text-zinc-500">
              <span>Showing {filteredCustomFleet.length} of {totalCustomCars} cars</span>
              <button
                onClick={() => setCustomFleetModalOpen(false)}
                className="text-cyan-400 hover:text-cyan-300 font-bold uppercase cursor-pointer"
              >
                CLOSE
              </button>
            </div>
          </div>
        </div>
      )}

      {extremeFleetModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fade-in">
          <div className="cyber-card rounded-3xl max-w-2xl w-full max-h-[85vh] flex flex-col shadow-2xl border border-rose-500/50 overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-800 bg-zinc-900/90">
              <div className="flex items-center gap-3">
                <span className="text-2xl">🔥</span>
                <div>
                  <h3 className="text-sm font-gaming font-bold text-white tracking-wide">
                    EXTREME PRO-TUNED FLEET ({totalExtremeCars} CARS)
                  </h3>
                  <p className="text-[11px] font-chakra text-rose-400">
                    Stage-5 Pro Builds with Engine Swaps, Turbos & Dyno Cells
                  </p>
                </div>
              </div>
              <button
                onClick={() => setExtremeFleetModalOpen(false)}
                className="w-8 h-8 rounded-full bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer text-sm"
              >
                ✕
              </button>
            </div>

            <div className="p-4 border-b border-zinc-800 bg-black/40 flex items-center gap-2">
              <input
                type="text"
                value={extremeFleetSearch}
                onChange={(e) => setExtremeFleetSearch(e.target.value)}
                placeholder="Search extreme car model or ID..."
                className="w-full bg-zinc-900 border border-zinc-700/80 rounded-xl px-4 py-2 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-rose-400 font-mono"
              />
            </div>

            <div className="p-4 overflow-y-auto flex-1 space-y-2 bg-black/80">
              {filteredExtremeFleet.length === 0 ? (
                <div className="text-center py-12 text-zinc-500 text-xs font-chakra">
                  No cars matching search filter
                </div>
              ) : (
                filteredExtremeFleet.map((c, idx) => (
                  <div
                    key={`extreme-${c.id}-${idx}`}
                    className="flex items-center justify-between p-3 rounded-xl border bg-zinc-900/60 border-zinc-800 hover:border-rose-500/50 transition-all"
                  >
                    <div className="flex items-center gap-3">
                      <span className="text-lg">🏎️</span>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold text-white uppercase">{c.descId}</span>
                          <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/40 font-bold uppercase">
                            STAGE-5 PRO
                          </span>
                        </div>
                        <div className="font-mono text-[10px] text-zinc-500 flex items-center gap-2 mt-0.5">
                          <span>Fleet ID #{c.id}</span>
                          <span>·</span>
                          <span className="text-amber-400">{c.tuningCells || 8} Tuning Cells</span>
                          <span>·</span>
                          <span className="text-purple-400">{c.vinyls ? `${c.vinyls} Vinyls` : "Livery"}</span>
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={anyPending}
                      onClick={() => handleInjectExtremeCarSingle(c.descId)}
                      className="px-3 py-1.5 rounded-lg bg-rose-600/30 hover:bg-rose-600 border border-rose-500/50 text-rose-200 hover:text-white font-gaming text-[10px] font-bold uppercase transition-all cursor-pointer"
                    >
                      Inject Car
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="px-6 py-3 border-t border-zinc-800 bg-zinc-900/80 flex items-center justify-between text-[11px] font-chakra text-zinc-500">
              <span>Showing {filteredExtremeFleet.length} of {totalExtremeCars} pro-tuned cars</span>
              <button
                onClick={() => setExtremeFleetModalOpen(false)}
                className="text-rose-400 hover:text-rose-300 font-bold uppercase cursor-pointer"
              >
                CLOSE
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Logged in Header & Profile Dashboard */}
      <div className="cyber-card rounded-3xl p-3.5 sm:p-5 shadow-xl border border-zinc-800 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-zinc-800/80">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]" />
              <div className="text-[10px] font-mono text-zinc-400 uppercase tracking-widest">CONNECTED ACCOUNT</div>
            </div>
            <div className="flex items-center gap-2 mt-1 flex-wrap">
              <span className="text-xs sm:text-sm font-bold font-mono text-white select-all break-all">
                {session.email}
              </span>
              <button
                type="button"
                onClick={() => {
                  if (session.email) {
                    navigator.clipboard.writeText(session.email);
                    setCopiedEmail(true);
                    setTimeout(() => setCopiedEmail(false), 2000);
                  }
                }}
                className="px-2 py-0.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white text-[10px] font-mono flex items-center gap-1 border border-zinc-700 transition-all cursor-pointer shadow-sm"
                title="Copy Email"
              >
                {copiedEmail ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3 text-zinc-400" />}
                <span className={copiedEmail ? "text-emerald-400 font-bold" : ""}>
                  {copiedEmail ? "Copied!" : "Copy Email"}
                </span>
              </button>
            </div>
            <div className="flex items-center gap-3 mt-1 flex-wrap">
              {session.carxId && (
                <div className="text-[11px] font-mono text-zinc-400">
                  CarX ID: <span className="text-amber-400 font-bold select-all">{session.carxId}</span>
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 self-end sm:self-center flex-wrap">
            <button
              onClick={handleQuickRestoreCurrentAccount}
              disabled={restoreDashboardAcc.isPending}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-gradient-to-r from-cyan-500/20 to-emerald-500/20 hover:from-cyan-500/30 hover:to-emerald-500/30 border border-cyan-500/40 text-cyan-300 font-mono text-[10px] uppercase tracking-wider rounded-xl transition-all cursor-pointer shadow-sm disabled:opacity-40"
              title="Inject Extreme Cars + 7 Fixed Maps (incl. Airport) + 53 Real Estates + 22 Clubs + Medium Currency at once"
            >
              <RefreshCw className={`h-3.5 w-3.5 text-cyan-400 ${restoreDashboardAcc.isPending ? "animate-spin" : ""}`} />
              {restoreDashboardAcc.isPending ? "Restoring..." : "Restore Pack"}
            </button>
            <button
              onClick={handleRefreshAccount}
              disabled={refreshingAcc || checkBan.isPending}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-gradient-to-r from-indigo-500/20 to-purple-500/20 hover:from-indigo-500/30 hover:to-purple-500/30 border border-indigo-500/40 text-indigo-300 font-mono text-[10px] uppercase tracking-wider rounded-xl transition-all cursor-pointer shadow-sm disabled:opacity-40"
              title="Re-login to CarX ID, mint fresh game session & check profile cleanly"
            >
              <RefreshCw className={`h-3.5 w-3.5 text-indigo-400 ${refreshingAcc ? "animate-spin" : ""}`} />
              {refreshingAcc ? "Re-Logging In..." : "Refresh Account"}
            </button>
            <button
              onClick={() => handleRunBanCheck()}
              disabled={checkBan.isPending || refreshingAcc}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-gradient-to-r from-red-500/20 to-rose-500/20 hover:from-red-500/30 hover:to-rose-500/30 border border-red-500/40 text-red-300 font-mono text-[10px] uppercase tracking-wider rounded-xl transition-all cursor-pointer shadow-sm disabled:opacity-40"
              title="Simulates full Game Launch: Auth Re-Login -> Session Mint -> Profile Load -> Remote Rewards Check"
            >
              <ShieldAlert className="h-3.5 w-3.5 text-red-400" />
              {checkBan.isPending ? "Game-Open Check..." : "Test Game-Open Ban"}
            </button>
            <button
              onClick={fetchProfile}
              disabled={loadingProfile}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-300 font-mono text-[10px] uppercase tracking-wider rounded-xl transition-all disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingProfile ? "animate-spin" : ""}`} />
              {loadingProfile ? "Syncing..." : "Sync Stats"}
            </button>
            <button
              onClick={handleDeleteCurrentAccount}
              disabled={deleteAcc.isPending}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-red-600/30 hover:bg-red-600 border border-red-500/60 text-red-200 font-mono text-[10px] uppercase tracking-wider rounded-xl transition-all cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5 text-red-300" />
              {deleteAcc.isPending ? "Deleting..." : "Delete Account"}
            </button>
            <button
              onClick={onDisconnect}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-red-950/20 hover:bg-red-950/40 border border-red-500/30 hover:border-red-400 text-red-400 font-mono text-[10px] uppercase tracking-wider rounded-xl transition-all cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              Disconnect
            </button>
          </div>
        </div>

        {/* Anti-Cheat Ban Alert Banner */}
        {profile?.isBanned && (
          <motion.div
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            className="p-4 rounded-2xl bg-gradient-to-r from-red-950/80 via-red-900/60 to-rose-950/80 border-2 border-red-500/80 shadow-[0_0_25px_rgba(239,68,68,0.3)] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-red-200"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-600/30 border border-red-500/50 flex items-center justify-center shrink-0">
                <ShieldAlert className="w-6 h-6 text-red-400 animate-pulse" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-red-600 text-white animate-pulse">
                    BANNED / RESTRICTED
                  </span>
                  <span className="text-xs text-red-300 font-bold">CarX Anti-Cheat Detection</span>
                </div>
                <p className="text-xs text-red-300/80 mt-1">
                  {profile.banReason || "This account has been flagged or blocked by CarX active security policies."}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <button
                onClick={handleQuickRestoreCurrentAccount}
                disabled={restoreDashboardAcc.isPending}
                className="px-4 py-2 bg-gradient-to-r from-cyan-500 to-emerald-400 hover:from-cyan-400 hover:to-emerald-300 text-black rounded-xl text-xs font-gaming font-bold uppercase tracking-wider transition-all shadow-[0_0_15px_rgba(6,182,212,0.4)] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${restoreDashboardAcc.isPending ? "animate-spin" : ""}`} />
                {restoreDashboardAcc.isPending ? "Restoring..." : "Restore Profile Bundle"}
              </button>
              <button
                onClick={handleDeleteCurrentAccount}
                disabled={deleteAcc.isPending}
                className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white rounded-xl text-xs font-bold uppercase tracking-wider transition-all shadow-md shrink-0 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {deleteAcc.isPending ? "Purging..." : "Purge Account"}
              </button>
            </div>
          </motion.div>
        )}

        {/* Live Profile Stats Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3">
          <StatBadge
            label="Cash (Silver)"
            value={profile ? `$${profile.silver.toLocaleString()}` : "Loading..."}
            icon="💵"
            accent="border-emerald-500/40 bg-emerald-950/20"
          />
          <StatBadge
            label="Gold Currency"
            value={profile ? `${profile.gold.toLocaleString()}` : "Loading..."}
            icon="🪙"
            accent="border-amber-500/40 bg-amber-950/20"
          />
          <StatBadge
            label="Player Level"
            value={profile ? `Lv ${profile.level} · ${profile.xp.toLocaleString()} XP` : "Loading..."}
            icon="⚡"
            accent="border-blue-500/40 bg-blue-950/20"
          />
          <StatBadge
            label="Battle Pass EP"
            value={profile ? "Server-Side · Timer Reset" : "Loading..."}
            icon="🎫"
            accent="border-pink-500/40 bg-pink-950/20"
          />
          <StatBadge
            label="Garage Cars"
            value={profile ? `${profile.cars} Cars` : "Loading..."}
            icon="🏎️"
            accent="border-purple-500/40 bg-purple-950/20"
            extraBtn={
              profile && profile.cars > 0 ? (
                <button
                  type="button"
                  onClick={() => setFleetModalOpen(true)}
                  className="text-[9px] font-chakra font-bold text-purple-400 hover:text-purple-200 underline cursor-pointer"
                >
                  VIEW FLEET
                </button>
              ) : undefined
            }
          />
          <StatBadge
            label="Houses & Clubs"
            value={profile ? `${profile.real_estates_count} Garages · ${profile.clubs_count} Clubs` : "Loading..."}
            icon="🏠"
            accent="border-cyan-500/40 bg-cyan-950/20"
          />
          <StatBadge
            label="Maps Unlocked"
            value={profile ? `${profile.maps_count ?? 0}/7 Maps` : "Loading..."}
            icon="🗺️"
            accent="border-teal-500/40 bg-teal-950/20"
          />
        </div>

        {profile?.current_car && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-2.5 rounded-xl bg-black/60 border border-purple-500/30 text-xs font-chakra">
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 min-w-0">
              <span className="text-base">🏎️</span>
              <span className="text-zinc-400">ACTIVE RIDE:</span>
              <strong className="text-purple-300 font-mono uppercase">{profile.current_car}</strong>
              {profile.current_car_id && (
                <span className="text-zinc-500 font-mono">(Slot #{profile.current_car_id})</span>
              )}
            </div>
            <button
              onClick={() => setFleetModalOpen(true)}
              className="text-[11px] font-chakra font-bold text-purple-400 hover:text-purple-300 uppercase underline cursor-pointer"
            >
              Browse Garage Fleet →
            </button>
          </div>
        )}
      </div>

      {/* ── 5-TIER NAVIGATION SWITCHER ── */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 sm:gap-4 p-3 sm:p-4 rounded-3xl bg-zinc-950/80 border border-zinc-800 backdrop-blur-xl">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 shrink-0 rounded-2xl bg-gradient-to-br from-purple-500 to-cyan-500 flex items-center justify-center shadow-lg shadow-purple-500/20">
            <Layers className="w-5 h-5 text-white" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-gaming font-bold text-white tracking-wider uppercase">INJECTION TIERS</h2>
            <p className="text-[11px] font-chakra text-zinc-400">Select injection category · Normal, Special, Extreme, Elite & Overdrive</p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center xl:justify-end gap-1.5 sm:gap-2 w-full xl:w-auto p-1.5 rounded-2xl bg-zinc-900/90 border border-zinc-800">
          <button
            type="button"
            onClick={() => setActiveTier("normal")}
            className={`px-2.5 sm:px-3.5 py-2 sm:py-2.5 rounded-xl text-[11px] sm:text-xs font-gaming font-bold tracking-wider uppercase transition-all cursor-pointer flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 whitespace-nowrap ${
              activeTier === "normal"
                ? "bg-gradient-to-r from-purple-600 to-indigo-600 text-white shadow-[0_0_20px_rgba(168,85,247,0.4)] border border-purple-400/40"
                : "text-zinc-400 hover:text-white hover:bg-zinc-800/60"
            }`}
          >
            <span>🟢 NORMAL</span>
            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-black/40 text-purple-200">98 CARS</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTier("special")}
            className={`px-2.5 sm:px-3.5 py-2 sm:py-2.5 rounded-xl text-[11px] sm:text-xs font-gaming font-bold tracking-wider uppercase transition-all cursor-pointer flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 whitespace-nowrap ${
              activeTier === "special"
                ? "bg-gradient-to-r from-amber-600 to-pink-600 text-white shadow-[0_0_20px_rgba(245,158,11,0.4)] border border-amber-400/40"
                : "text-zinc-400 hover:text-white hover:bg-zinc-800/60"
            }`}
          >
            <span>⭐ SPECIAL</span>
            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-black/40 text-amber-200">117 FLEET</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTier("extreme")}
            className={`px-2.5 sm:px-3.5 py-2 sm:py-2.5 rounded-xl text-[11px] sm:text-xs font-gaming font-bold tracking-wider uppercase transition-all cursor-pointer flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 whitespace-nowrap ${
              activeTier === "extreme"
                ? "bg-gradient-to-r from-red-600 via-rose-600 to-purple-600 text-white shadow-[0_0_25px_rgba(239,68,68,0.5)] border border-rose-400/40 animate-pulse"
                : "text-zinc-400 hover:text-white hover:bg-zinc-800/60"
            }`}
          >
            <span>🔥 EXTREME</span>
            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-black/40 text-rose-200">STAGE-5 PRO</span>
          </button>

          <button
            type="button"
            data-testid="tab-elite-pack"
            onClick={() => setActiveTier("elite")}
            className={`px-2.5 sm:px-3.5 py-2 sm:py-2.5 rounded-xl text-[11px] sm:text-xs font-gaming font-bold tracking-wider uppercase transition-all cursor-pointer flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 whitespace-nowrap ${
              activeTier === "elite"
                ? "bg-gradient-to-r from-cyan-500 via-teal-500 to-emerald-500 text-black font-black shadow-[0_0_25px_rgba(6,182,212,0.5)] border border-cyan-300"
                : "text-zinc-400 hover:text-white hover:bg-zinc-800/60"
            }`}
          >
            <span>👑 ELITE PACK</span>
            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-black/40 text-cyan-200">ALL UNLOCKS</span>
          </button>

          <button
            type="button"
            data-testid="tab-overdrive-tier"
            onClick={() => setActiveTier("overdrive")}
            className={`px-2.5 sm:px-3.5 py-2 sm:py-2.5 rounded-xl text-[11px] sm:text-xs font-gaming font-bold tracking-wider uppercase transition-all cursor-pointer flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 whitespace-nowrap ${
              activeTier === "overdrive"
                ? "bg-gradient-to-r from-amber-500 via-orange-500 to-red-500 text-black font-black shadow-[0_0_25px_rgba(245,158,11,0.6)] border border-amber-300 animate-pulse"
                : "text-zinc-400 hover:text-white hover:bg-zinc-800/60"
            }`}
          >
            <span>☣️ OVERDRIVE</span>
            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-amber-950/80 text-amber-300 border border-amber-500/50 font-bold">⚠️ HAS FLAWS</span>
          </button>

          <button
            type="button"
            data-testid="tab-tuning-studio"
            onClick={() => setActiveTier("tuning")}
            className={`col-span-2 sm:col-span-1 px-2.5 sm:px-3.5 py-2 sm:py-2.5 rounded-xl text-[11px] sm:text-xs font-gaming font-bold tracking-wider uppercase transition-all cursor-pointer flex flex-row items-center justify-center gap-2 whitespace-nowrap ${
              activeTier === "tuning"
                ? "bg-gradient-to-r from-sky-500 via-cyan-400 to-emerald-400 text-black font-black shadow-[0_0_28px_rgba(56,189,248,0.65)] border border-sky-200"
                : "text-zinc-300 hover:text-white hover:bg-sky-500/15 border border-sky-500/25"
            }`}
          >
            <span>🔧 TUNING STUDIO</span>
            <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-black/60 text-sky-300 border border-sky-400/40 font-bold">DYNO + SELF-TUNE</span>
          </button>
        </div>
      </div>

      {/* ── SEQUENTIAL ONE-CAR-AT-A-TIME NEON CYCLE MONITOR ── */}
      {carCycleJob && (
        <div className={`cyber-card rounded-3xl p-4 sm:p-5 space-y-3 border-2 ${
          carCycleJob.status === "running"
            ? "border-cyan-500/60 bg-gradient-to-br from-cyan-950/40 via-zinc-950 to-fuchsia-950/30 shadow-[0_0_28px_rgba(6,182,212,0.28)]"
            : carCycleJob.status === "completed"
            ? "border-emerald-500/50 bg-emerald-950/20"
            : "border-amber-500/50 bg-zinc-950/80"
        }`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              {carCycleJob.status === "running" ? (
                <RefreshCw className="w-4 h-4 text-cyan-400 animate-spin shrink-0" />
              ) : carCycleJob.status === "completed" ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
              )}
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-xs font-gaming font-black text-white uppercase tracking-wider">
                    {carCycleJob.mode === "ep_rounds"
                      ? `STEP EP ROUND SYNC (${carCycleJob.completed}/${carCycleJob.total || "?"} ROUNDS)`
                      : `CAR-BY-CAR NEON SYNC (${carCycleJob.completed}/${carCycleJob.total || "?"} CARS)`}
                  </h4>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-bold">
                    {carCycleJob.progress}%
                  </span>
                </div>
                <p className="text-[11px] font-chakra text-zinc-300 truncate">{carCycleJob.phase}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-mono text-emerald-400 font-bold">OK: {carCycleJob.succeeded}</span>
              {carCycleJob.failed > 0 && (
                <span className="text-[10px] font-mono text-red-400 font-bold">ERR: {carCycleJob.failed}</span>
              )}
              {carCycleJob.status === "running" ? (
                <button
                  type="button"
                  onClick={cancelCarCycleSync}
                  className="px-3 py-1 rounded-xl bg-red-600/25 hover:bg-red-600/40 border border-red-500/50 text-red-300 font-gaming font-bold text-[10px] uppercase cursor-pointer"
                >
                  Stop Cycle
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setCarCycleJob(null)}
                  className="px-3 py-1 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-300 font-gaming font-bold text-[10px] uppercase cursor-pointer"
                >
                  Dismiss
                </button>
              )}
            </div>
          </div>

          <div className="w-full h-2.5 rounded-full bg-zinc-900 border border-zinc-800 overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                carCycleJob.status === "completed"
                  ? "bg-gradient-to-r from-emerald-500 to-teal-400"
                  : carCycleJob.status === "failed"
                  ? "bg-gradient-to-r from-red-500 to-amber-500"
                  : "bg-gradient-to-r from-cyan-500 via-sky-400 to-fuchsia-500"
              }`}
              style={{ width: `${Math.max(2, Math.min(100, carCycleJob.progress))}%` }}
            />
          </div>

          {carCycleJob.logs.length > 0 && (
            <div className="p-2.5 rounded-xl bg-black/50 border border-zinc-800/90 max-h-28 overflow-y-auto space-y-0.5 font-mono text-[10px] text-zinc-300">
              {carCycleJob.logs.slice(-6).map((line, i) => (
                <div key={i} className="truncate">{line}</div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── NORMAL TIER SECTION ── */}
      {activeTier === "normal" && (
        <div className="space-y-4">
          {/* Normal Hero: Inject Add Everything */}
          <div className="cyber-card rounded-3xl p-4 sm:p-6 border-2 border-purple-500/50 bg-gradient-to-br from-purple-950/40 via-zinc-950 to-indigo-950/40 shadow-[0_0_35px_rgba(168,85,247,0.25)] space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-purple-500/30">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 shrink-0 rounded-2xl bg-purple-500/20 border border-purple-500/40 flex items-center justify-center text-xl">
                  🚀
                </div>
                <div className="min-w-0">
                  <h3 className="text-xs sm:text-sm font-gaming font-black text-white tracking-wider uppercase flex flex-wrap items-center gap-2">
                    <span>INJECT ADD EVERYTHING (NORMAL TIER)</span>
                    <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/40 font-bold uppercase">
                      ALL-IN-ONE
                    </span>
                  </h3>
                  <p className="text-xs font-chakra text-purple-300/80">
                    98 Base Cars · All 6 World Maps · 20 Racing Clubs · Profile Style & Cosmetics · Safe Currency (+50K Cash, +5K Gold, 93,060 EXP Lv. 50)
                  </p>
                </div>
              </div>
              <span className="text-[10px] font-mono px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-bold uppercase shrink-0">
                🛡️ 100% Anti-Ban Safe · No StreetPass
              </span>
            </div>

            <p className="text-xs font-chakra text-zinc-300 leading-relaxed">
              Injects everything available in the Normal section at once: all 98 standard vehicles into raw inventory, beats and unlocks all 20 Racing Clubs, unlocks full cosmetics sets, and applies safe modest currency with exactly 93,060 EXP (Level 50 cap).
            </p>

            <button
              onClick={() => handleInjectAddEverything("normal")}
              disabled={anyPending}
              className="w-full py-4 rounded-2xl font-gaming font-black text-xs sm:text-sm tracking-widest uppercase bg-gradient-to-r from-purple-500 via-indigo-500 to-purple-600 hover:from-purple-400 hover:to-indigo-400 text-white disabled:opacity-40 transition-all shadow-[0_0_25px_rgba(168,85,247,0.35)] hover:shadow-[0_0_40px_rgba(168,85,247,0.55)] cursor-pointer"
            >
              {injectAll.isPending ? (
                <span className="flex items-center justify-center gap-2">
                  <RefreshCw className="w-4 h-4 animate-spin" /> INJECTING NORMAL EVERYTHING...
                </span>
              ) : (
                "🚀 INJECT ADD EVERYTHING (NORMAL TIER)"
              )}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {/* Currency Module */}
        <div className="cyber-card cyber-card-glow-amber rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-amber-500/30">
          <div className="space-y-3.5">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center">
                  <DollarSign className="w-4 h-4 text-amber-400" />
                </div>
                <div>
                  <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">RESOURCE ENGINE</h3>
                  <p className="text-[10px] font-chakra text-amber-300/80">Cash · Gold · EXP</p>
                </div>
              </div>
              <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 font-bold uppercase">
                Anti-Ban Safe
              </span>
            </div>

            <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
              Inject safe increments directly to account database. Rapid 1-click steppers for fast top-ups.
            </p>

            {/* 1-At-A-Time Safe Steppers (+1 Silver / +1 Gold) */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={anyPending}
                onClick={() => handleInjectCurrency({ service_type: "cash", cash: 1 })}
                className="flex flex-col items-center justify-center p-2.5 rounded-xl bg-emerald-950/60 hover:bg-emerald-900/70 border border-emerald-400/50 text-emerald-200 font-bold transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_15px_rgba(16,185,129,0.2)] hover:scale-[1.02]"
              >
                <span className="text-xs font-mono font-black">💵 +1 Silver</span>
                <span className="text-[9px] font-chakra text-emerald-300/90 uppercase font-bold mt-0.5">1 at a time · Bot Sync</span>
              </button>
              <button
                type="button"
                disabled={anyPending}
                onClick={() => handleInjectCurrency({ service_type: "gold", gold: 1 })}
                className="flex flex-col items-center justify-center p-2.5 rounded-xl bg-amber-950/60 hover:bg-amber-900/70 border border-amber-400/50 text-amber-200 font-bold transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_15px_rgba(245,158,11,0.2)] hover:scale-[1.02]"
              >
                <span className="text-xs font-mono font-black">🪙 +1 Gold</span>
                <span className="text-[9px] font-chakra text-amber-300/90 uppercase font-bold mt-0.5">1 at a time · Bot Sync</span>
              </button>
            </div>

            {/* Quick 1-Click Steppers */}
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                disabled={anyPending}
                onClick={() => handleInjectCurrency({ service_type: "cash", cash: 1000 })}
                className="flex flex-col items-center justify-center p-2.5 rounded-xl bg-emerald-950/40 hover:bg-emerald-900/60 border border-emerald-500/40 text-emerald-300 font-bold transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_15px_rgba(16,185,129,0.15)] hover:scale-[1.02]"
              >
                <span className="text-xs font-mono font-black">💵 +1,000</span>
                <span className="text-[9px] font-chakra text-emerald-400/90 uppercase font-bold mt-0.5">Cash</span>
              </button>
              <button
                type="button"
                disabled={anyPending}
                onClick={() => handleInjectCurrency({ service_type: "gold", gold: 1000 })}
                className="flex flex-col items-center justify-center p-2.5 rounded-xl bg-amber-950/40 hover:bg-amber-900/60 border border-amber-500/40 text-amber-300 font-bold transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_15px_rgba(245,158,11,0.15)] hover:scale-[1.02]"
              >
                <span className="text-xs font-mono font-black">🪙 +1,000</span>
                <span className="text-[9px] font-chakra text-amber-400/90 uppercase font-bold mt-0.5">Gold</span>
              </button>
              <button
                type="button"
                disabled={anyPending}
                onClick={() => handleInjectCurrency({ service_type: "exp", exp: 100 })}
                className="flex flex-col items-center justify-center p-2.5 rounded-xl bg-cyan-950/40 hover:bg-cyan-900/60 border border-cyan-500/40 text-cyan-300 font-bold transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_15px_rgba(6,182,212,0.15)] hover:scale-[1.02]"
              >
                <span className="text-xs font-mono font-black">⚡ +100</span>
                <span className="text-[9px] font-chakra text-cyan-400/90 uppercase font-bold mt-0.5">EXP</span>
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1.5 pt-1">
              {CURRENCY_PRESETS.map(({ v, l, sub }) => (
                <button
                  key={v}
                  onClick={() => setCurrencyPreset(v)}
                  className={`flex flex-col items-center py-2 px-1 rounded-xl text-center transition-all border cursor-pointer ${
                    currencyPreset === v
                      ? "bg-amber-500 border-amber-400 text-black font-bold shadow-[0_0_15px_rgba(245,158,11,0.4)]"
                      : "bg-zinc-900/80 border-zinc-800 text-zinc-400 hover:bg-zinc-800"
                  }`}
                >
                  <span className="text-xs font-chakra">{l}</span>
                  <span className={`text-[9px] font-mono mt-0.5 ${currencyPreset === v ? "text-black/80 font-bold" : "text-zinc-500"}`}>{sub}</span>
                </button>
              ))}
            </div>

            <AnimatePresence>
              {currencyPreset === CurrencyInputPreset.custom && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  className="overflow-hidden space-y-2 pt-1"
                >
                  <NumInput label="Cash (Silver)" value={customSilver} onChange={setCustomSilver} min={0} max={999999999} placeholder="50000000" icon="🪙" accent="text-zinc-300" />
                  <NumInput label="Gold Coins" value={customGold} onChange={setCustomGold} min={0} max={999999999} placeholder="9999" icon="💰" accent="text-amber-400" />
                  <NumInput label="Player EXP" value={customXp} onChange={setCustomXp} min={0} max={999999999} placeholder="999999" icon="⚡" accent="text-cyan-400" />
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div className="space-y-2 pt-2 border-t border-zinc-800/80">
            <button
              data-testid="button-inject-currency"
              onClick={() => handleInjectCurrency()}
              disabled={anyPending}
              className="w-full py-3 px-3 rounded-xl bg-gradient-to-r from-amber-500 to-yellow-400 hover:from-amber-400 hover:to-yellow-300 text-black font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_20px_rgba(245,158,11,0.25)] hover:shadow-[0_0_30px_rgba(245,158,11,0.4)]"
            >
              {injectCurrency.isPending ? (
                <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> INJECTING RESOURCES...</span>
              ) : currencyPreset === "max" ? (
                "💎 INJECT MAX (50M SILVER · 9,999 GOLD · 999K XP)"
              ) : currencyPreset === "medium" ? (
                "🥈 INJECT MEDIUM (10M SILVER · 5K GOLD · 100K XP)"
              ) : (
                "✍️ INJECT CUSTOM CURRENCY"
              )}
            </button>
            {results.currency && (
              <div className={`flex items-center gap-1.5 text-xs font-mono ${results.currency.ok ? "text-emerald-400" : "text-red-400"}`}>
                {results.currency.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                {results.currency.msg}
              </div>
            )}
          </div>
        </div>
                        {/* Maps & Real Estate Module */}
        <div className="cyber-card cyber-card-glow-cyan rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-cyan-500/30">
          <div className="space-y-3.5">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center">
                  <Map className="w-4 h-4 text-cyan-400" />
                </div>
                <div>
                  <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">WORLD MAP &amp; REAL ESTATE</h3>
                  <p className="text-[10px] font-chakra text-cyan-300/80">7 Zones (incl. Airport) · 53 Garages · 22 Clubs</p>
                </div>
              </div>
              <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 font-bold uppercase">
                1-Click Unlock
              </span>
            </div>

            <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
              Unlocks Airport, Mountain, Sunset, Port, Suburb, Industrial &amp; Midtown map zones plus all 53 houses and 22 clubs safely without slot corruption.
            </p>

            <div className="grid grid-cols-2 gap-2 py-1">
              <div className="bg-black/60 border border-cyan-500/30 rounded-xl p-3 text-center">
                <div className="text-[10px] font-chakra font-bold text-zinc-400 uppercase tracking-wider">World Maps</div>
                <div className="text-base font-black text-cyan-300 font-mono mt-0.5">
                  {profile ? `${profile.maps_count ?? 0} / 7 Active` : "7 Zones"}
                </div>
              </div>
              <div className="bg-black/60 border border-purple-500/30 rounded-xl p-3 text-center">
                <div className="text-[10px] font-chakra font-bold text-zinc-400 uppercase tracking-wider">Garages &amp; Clubs</div>
                <div className="text-base font-black text-purple-300 font-mono mt-0.5">
                  {profile ? `${profile.real_estates_count}H · ${profile.clubs_count}C` : "53H · 22C"}
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-zinc-800/80">
            <button
              data-testid="button-unlock-maps-houses"
              onClick={() => unlockMapsHouses.mutate({
                data: {
                  token: session.token,
                  userId: session.carxId,
                  deviceId: session.deviceId,
                  uniqueId: session.uniqueId,
                  service_type: "unlock_maps_houses",
                  unlock_houses: true,
                  unlock_maps: true,
                  userToken
                }
              })}
              disabled={anyPending}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-cyan-500 via-teal-400 to-cyan-400 hover:from-cyan-400 hover:to-teal-300 text-black font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 shadow-[0_0_20px_rgba(6,182,212,0.25)] hover:shadow-[0_0_30px_rgba(6,182,212,0.4)] cursor-pointer"
            >
              {unlockMapsHouses.isPending ? (
                <span className="flex items-center justify-center gap-1.5">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" /> UNLOCKING MAPS & HOUSES...
                </span>
              ) : (
                "🗺️ UNLOCK ALL MAPS & HOUSES (1-CLICK)"
              )}
            </button>
            {results.mapsHouses && (
              <div className={`flex items-center gap-1.5 text-xs font-mono ${results.mapsHouses.ok ? "text-emerald-400" : "text-red-400"}`}>
                {results.mapsHouses.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                {results.mapsHouses.msg}
              </div>
            )}
          </div>
        </div>

        {/* Custom Real Estate Portfolio Section */}
        <div className="cyber-card cyber-card-glow-blue rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-blue-500/30">
          <div className="space-y-3.5">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-blue-500/10 border border-blue-500/30 flex items-center justify-center">
                  <Bookmark className="w-4 h-4 text-blue-400" />
                </div>
                <div>
                  <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">CUSTOM REAL ESTATE PORTFOLIO (53 ESTATES)</h3>
                  <p className="text-[10px] font-chakra text-blue-300/80">53 Estates (incl. Airport Apt 1) · 159 Garage Slots</p>
                </div>
              </div>
              <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-300 border border-blue-500/40 font-bold uppercase">
                53 HOUSES
              </span>
            </div>

            <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
              Unlocks all 53 luxury apartments across Airport, Midtown, Mountain, Speedway, and Industrial with 100% purchased status and active garage slots.
            </p>

            <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
              <div className="flex justify-between text-zinc-400">
                <span>Midtown &amp; Airport:</span>
                <span className="text-blue-400 font-bold">13 Properties</span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>Mountain Villas:</span>
                <span className="text-blue-400 font-bold">19 Properties</span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>Speedway &amp; Suburb:</span>
                <span className="text-blue-400 font-bold">15 Properties</span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>Industrial Condos:</span>
                <span className="text-blue-400 font-bold">6 Properties</span>
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-zinc-800/80">
            <button
              onClick={handleInjectCustomRealEstate}
              disabled={anyPending}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-500 hover:from-blue-500 hover:to-indigo-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 shadow-[0_0_20px_rgba(59,130,246,0.25)] hover:shadow-[0_0_30px_rgba(59,130,246,0.4)] cursor-pointer"
            >
              {injectCustomPerk.isPending ? (
                <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> UNLOCKING ESTATES...</span>
              ) : "🏠 UNLOCK ALL 53 REAL ESTATES & SLOTS"}
            </button>
            {results.inject_custom_real_estate && (
              <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_custom_real_estate.ok ? "text-emerald-400" : "text-red-400"}`}>
                {results.inject_custom_real_estate.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                {results.inject_custom_real_estate.msg}
              </div>
            )}
          </div>
        </div>

        {/* Vehicles Injection */}
        <div className="cyber-card cyber-card-glow-purple rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-purple-500/30">
          <div className="space-y-3.5">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-purple-500/10 border border-purple-500/30 flex items-center justify-center">
                  <Car className="w-4 h-4 text-purple-400" />
                </div>
                <div>
                  <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">VEHICLE FLEET DECK (98 CARS)</h3>
                  <p className="text-[10px] font-chakra text-purple-300/80">Original 98 Meta Cars · Pro Tunes</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setFleetModalOpen(true)}
                className="text-[9px] font-chakra font-bold text-purple-400 hover:text-purple-200 underline cursor-pointer uppercase"
              >
                Browse Fleet ({profile?.cars || 0}) →
              </button>
            </div>

            <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
              Injects the original 98 CarX meta vehicles into account garage slots with verified CarX physics & ratings.
            </p>

            <div className="grid grid-cols-2 gap-1.5">
              {CAR_MODES.map(({ v, l, sub }) => (
                <button
                  key={v}
                  onClick={() => setCarsMode(v)}
                  className={`flex flex-col items-center py-2 px-1 rounded-xl text-center transition-all border cursor-pointer ${
                    carsMode === v
                      ? "bg-purple-600 border-purple-400 text-white font-bold shadow-[0_0_15px_rgba(168,85,247,0.3)]"
                      : "bg-zinc-900/80 border-zinc-800 text-zinc-400 hover:bg-zinc-800"
                  }`}
                >
                  <span className="text-xs font-chakra">{l}</span>
                  <span className={`text-[9px] font-mono mt-0.5 ${carsMode === v ? "text-purple-200" : "text-zinc-500"}`}>{sub}</span>
                </button>
              ))}
            </div>

            <AnimatePresence>
              {carsMode === CarsInjectInputMode.custom && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  className="overflow-hidden pt-1"
                >
                  <NumInput
                    label="Car Count to Inject"
                    value={customCarCount}
                    onChange={setCustomCarCount}
                    min={1}
                    max={totalCars || 89}
                    placeholder="50"
                    icon="🏎️"
                    accent="text-purple-300"
                  />
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div className="space-y-2 pt-2 border-t border-zinc-800/80">
            <button
              data-testid="button-inject-cars"
              onClick={handleInjectCars}
              disabled={anyPending}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-purple-600 via-fuchsia-600 to-purple-500 hover:from-purple-500 hover:to-fuchsia-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 shadow-[0_0_20px_rgba(168,85,247,0.25)] hover:shadow-[0_0_30px_rgba(168,85,247,0.4)] cursor-pointer"
            >
              {injectCars.isPending ? (
                <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> INJECTING VEHICLES...</span>
              ) : carsMode === "mega216" ? "⚡ INJECT 216 MEGA FLEET TO GARAGE (99 BASE + 117 CUSTOM)" : carsMode === CarsInjectInputMode.all ? "🚗 INJECT ALL 98 CARS TO GARAGE" : "🚗 INJECT CARS TO GARAGE"}
            </button>
            {results.cars && (
              <div className={`flex items-center gap-1.5 text-xs font-mono ${results.cars.ok ? "text-emerald-400" : "text-red-400"}`}>
                {results.cars.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                {results.cars.msg}
              </div>
            )}
          </div>
        </div>
            {/* Custom Racing Clubs Syndicate Section */}
        <div className="cyber-card cyber-card-glow-teal rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-teal-500/30">
          <div className="space-y-3.5">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-teal-500/10 border border-teal-500/30 flex items-center justify-center">
                  <Users className="w-4 h-4 text-teal-400" />
                </div>
                <div>
                  <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">CUSTOM CLUBS SYNDICATE (22 CLUBS)</h3>
                  <p className="text-[10px] font-chakra text-teal-300/80">22 Racing Clubs (incl. Evil Head &amp; Cold Start)</p>
                </div>
              </div>
              <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-teal-500/20 text-teal-300 border border-teal-500/40 font-bold uppercase">
                22 CLUBS
              </span>
            </div>

            <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
              Unlocks complete membership and boss challenge progress for all 22 street clubs (including Evil Head, Cold Start, Burnout Rangers, Spitfire, Emeralds, White Tigers).
            </p>

            <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
              <div className="flex justify-between text-zinc-400">
                <span>Tier 1-3 Clubs:</span>
                <span className="text-teal-400 font-bold">White Tigers, Pythons, Spitfire</span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>New &amp; Elite Clubs:</span>
                <span className="text-teal-400 font-bold">Evil Head, Cold Start, Emeralds</span>
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-zinc-800/80">
            <button
              onClick={handleInjectCustomClubs}
              disabled={anyPending}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-teal-600 via-emerald-600 to-teal-500 hover:from-teal-500 hover:to-emerald-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 shadow-[0_0_20px_rgba(20,184,166,0.25)] hover:shadow-[0_0_30px_rgba(20,184,166,0.4)] cursor-pointer"
            >
              {injectCustomPerk.isPending ? (
                <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> UNLOCKING CLUBS...</span>
              ) : "🏆 UNLOCK ALL 22 RACING CLUBS"}
            </button>
            {results.inject_custom_clubs && (
              <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_custom_clubs.ok ? "text-emerald-400" : "text-red-400"}`}>
                {results.inject_custom_clubs.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                {results.inject_custom_clubs.msg}
              </div>
            )}
          </div>
        </div>
            {/* Cosmetics Module */}
        <div className="cyber-card cyber-card-glow-pink rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-pink-500/30">
          <div className="space-y-3.5">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-pink-500/10 border border-pink-500/30 flex items-center justify-center">
                  <User className="w-4 h-4 text-pink-400" />
                </div>
                <div>
                  <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">DRIVER IDENTITY & STYLE</h3>
                  <p className="text-[10px] font-chakra text-pink-300/80">Avatars · Frames · Banners</p>
                </div>
              </div>
              <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-pink-500/20 text-pink-300 border border-pink-500/30 font-bold uppercase">
                {profile ? `${profile.avatars_count ?? 0}/22 Sets` : "22 Sets"}
              </span>
            </div>

            <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
              Inject profile avatars 1-18, champion sets &amp; frames one-by-one, or unlock all 318 PDV-81 rewards + add all new parts to every garage car.
            </p>

            <div className="grid grid-cols-2 gap-1.5">
              {COSMETICS_MODES.map(({ v, l, sub }) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setCosmeticsMode(v)}
                  className={`flex flex-col items-center py-2 px-1 rounded-xl text-center transition-all border cursor-pointer ${
                    cosmeticsMode === v
                      ? "bg-pink-600 border-pink-400 text-white font-bold shadow-[0_0_15px_rgba(236,72,153,0.3)]"
                      : "bg-zinc-900/80 border-zinc-800 text-zinc-400 hover:bg-zinc-800"
                  }`}
                >
                  <span className="text-xs font-chakra">{l}</span>
                  <span className={`text-[9px] font-mono mt-0.5 ${cosmeticsMode === v ? "text-pink-200" : "text-zinc-500"}`}>{sub}</span>
                </button>
              ))}
            </div>

            <AnimatePresence>
              {cosmeticsMode === "custom" && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  className="overflow-hidden pt-1"
                >
                  <NumInput
                    label="Sets Count to Unlock"
                    value={customCosmeticCount}
                    onChange={setCustomCosmeticCount}
                    min={1}
                    max={22}
                    placeholder="1"
                    icon="🎨"
                    accent="text-pink-300"
                  />
                </motion.div>
              )}

              {cosmeticsMode === "specific" && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  className="overflow-hidden space-y-1 pt-1"
                >
                  <label className="text-[11px] font-chakra font-bold text-zinc-400 flex items-center justify-between uppercase tracking-wider">
                    <span>🎯 Choose Specific Set</span>
                  </label>
                  <select
                    value={selectedCosmeticSet}
                    onChange={(e) => setSelectedCosmeticSet(Number(e.target.value))}
                    className="w-full bg-zinc-900/90 border border-zinc-700/80 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-pink-500/80 transition-all font-mono cursor-pointer"
                  >
                    {COSMETIC_SETS_OPTIONS.map(opt => (
                      <option key={opt.id} value={opt.id} className="bg-zinc-900 text-white">
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div className="space-y-2 pt-2 border-t border-zinc-800/80">
            <button
              data-testid="button-unlock-avatars"
              onClick={handleInjectProfileStyle}
              disabled={anyPending}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-pink-600 via-rose-500 to-pink-500 hover:from-pink-500 hover:to-rose-400 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_20px_rgba(236,72,153,0.25)] hover:shadow-[0_0_30px_rgba(236,72,153,0.4)]"
            >
              {unlockProfileStyle.isPending ? (
                <span className="flex items-center justify-center gap-1.5">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  {cosmeticsMode === "next" ? "UNLOCKING NEXT SET..." : "INJECTING COSMETICS..."}
                </span>
              ) : (
                cosmeticsMode === "next"
                  ? "👤 UNLOCK NEXT AVATAR & FRAME (+1)"
                  : cosmeticsMode === "custom"
                  ? `👤 INJECT ${customCosmeticCount || 1} SETS (ONE-BY-ONE)`
                  : cosmeticsMode === "specific"
                  ? `👤 EQUIP SET #${selectedCosmeticSet}`
                  : "👤 UNLOCK 22 SETS + 318 REWARDS & CAR PARTS"
              )}
            </button>
            {results.profileStyle && (
              <div className={`flex items-center gap-1.5 text-xs font-mono ${results.profileStyle.ok ? "text-emerald-400" : "text-red-400"}`}>
                {results.profileStyle.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                {results.profileStyle.msg}
              </div>
            )}
          </div>
        </div>
            {/* Safe Repair Module */}
        <div className="cyber-card cyber-card-glow-emerald rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-emerald-500/30">
          <div className="space-y-3.5">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center">
                  <RefreshCw className="w-4 h-4 text-emerald-400" />
                </div>
                <div>
                  <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">PIT-STOP SAFE REPAIR</h3>
                  <p className="text-[10px] font-chakra text-emerald-300/80">Fix "Checking Profile" · Reset Slot Tables</p>
                </div>
              </div>
              <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold uppercase">
                Diagnostic
              </span>
            </div>
            <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
              Repairs corrupt garage slots, unbinds conflicting ghost cars, and repairs game account tables back to safe verified database defaults.
            </p>
          </div>

          <div className="space-y-2 pt-2 border-t border-zinc-800/80">
            <button
              data-testid="button-safe-repair"
              onClick={() => {
                if (window.confirm("🩹 WARNING: This will reset your garage to 1 starting car, beat all clubs, and repair all slot tables to 100% valid game database values. Use this if your game is stuck on 'Checking profile'. Proceed?")) {
                  safeRepair.mutate({
                    data: {
                      token: session.token,
                      userId: session.carxId,
                      deviceId: session.deviceId,
                      uniqueId: session.uniqueId,
                      service_type: "safe_repair",
                      userToken
                    }
                  });
                }
              }}
              disabled={anyPending}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 hover:from-emerald-500 hover:to-teal-400 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 shadow-[0_0_20px_rgba(16,185,129,0.25)] hover:shadow-[0_0_30px_rgba(16,185,129,0.4)] cursor-pointer"
            >
              {safeRepair.isPending ? (
                <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> REPAIRING ACCOUNT...</span>
              ) : "🔧 FIX STUCK / SAFE REPAIR"}
            </button>
            {results.safeRepair && (
              <div className={`flex items-center gap-1.5 text-xs font-mono ${results.safeRepair.ok ? "text-emerald-400" : "text-red-400"}`}>
                {results.safeRepair.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                {results.safeRepair.msg}
              </div>
            )}
          </div>
        </div>
          </div>
        </div>
      )}

      {/* ── SPECIAL TIER SECTION ── */}
      {activeTier === "special" && (
        <div className="space-y-4">
          {/* Special Hero: Inject Add Everything */}
          <div className="cyber-card rounded-3xl p-6 border-2 border-amber-500/50 bg-gradient-to-br from-amber-950/40 via-zinc-950 to-pink-950/40 shadow-[0_0_35px_rgba(245,158,11,0.25)] space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-amber-500/30">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-xl">
                  ⭐
                </div>
                <div>
                  <h3 className="text-sm font-gaming font-black text-white tracking-wider uppercase flex items-center gap-2">
                    <span>INJECT ADD EVERYTHING (SPECIAL TIER)</span>
                    <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 font-bold uppercase">
                      CUSTOM FLEET
                    </span>
                  </h3>
                  <p className="text-xs font-chakra text-amber-300/80">
                    117 Custom Fleet Cars · All 6 World Maps · 115+ Vanity Vault · 99x Tires & Armory · 20 Clubs · Safe Currency (+50K / +5K / 93,060 EXP)
                  </p>
                </div>
              </div>
              <span className="text-[10px] font-mono px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-bold uppercase shrink-0">
                🛡️ Safe Profile Sync · No StreetPass
              </span>
            </div>

            <p className="text-xs font-chakra text-zinc-300 leading-relaxed">
              Injects all exclusive Custom Fleet perks: 117 custom vehicles, 115+ rare championship and event vanity plates/avatars, 99x tire sets, full tuning armory stock, 20 racing clubs, and safe modest bank additions with exact 93,060 EXP (Lv. 50).
            </p>

            <button
              onClick={() => handleInjectAddEverything("special")}
              disabled={anyPending}
              className="w-full py-4 rounded-2xl font-gaming font-black text-xs sm:text-sm tracking-widest uppercase bg-gradient-to-r from-amber-500 via-yellow-500 to-amber-600 hover:from-amber-400 hover:to-yellow-400 text-black disabled:opacity-40 transition-all shadow-[0_0_25px_rgba(245,158,11,0.35)] hover:shadow-[0_0_40px_rgba(245,158,11,0.55)] cursor-pointer"
            >
              {injectAll.isPending ? (
                <span className="flex items-center justify-center gap-2">
                  <RefreshCw className="w-4 h-4 animate-spin" /> INJECTING SPECIAL EVERYTHING...
                </span>
              ) : (
                "⭐ INJECT ADD EVERYTHING (SPECIAL TIER)"
              )}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {/* Custom Vehicles Fleet Injection Section */}
        <div className="cyber-card cyber-card-glow-cyan rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-cyan-500/30">
          <div className="space-y-3.5">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center">
                  <Car className="w-4 h-4 text-cyan-400" />
                </div>
                <div>
                  <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">CUSTOM FLEET DECK ({totalCustomCars} CARS)</h3>
                  <p className="text-[10px] font-chakra text-cyan-300/80">Special Extended Fleet · Verified Pro Builds</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCustomFleetModalOpen(true)}
                className="text-[9px] font-chakra font-bold text-cyan-400 hover:text-cyan-200 underline cursor-pointer uppercase"
              >
                Browse Fleet ({totalCustomCars}) →
              </button>
            </div>

            <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
              Injects the dedicated {totalCustomCars}-car custom fleet into your account while keeping all existing cars completely intact.
            </p>

            <div className="grid grid-cols-2 gap-1.5">
              {CUSTOM_FLEET_MODES.map(({ v, l, sub }) => (
                <button
                  key={v}
                  onClick={() => setCustomFleetMode(v)}
                  className={`flex flex-col items-center py-2 px-1 rounded-xl text-center transition-all border cursor-pointer ${
                    customFleetMode === v
                      ? "bg-cyan-600 border-cyan-400 text-white font-bold shadow-[0_0_15px_rgba(6,182,212,0.3)]"
                      : "bg-zinc-900/80 border-zinc-800 text-zinc-400 hover:bg-zinc-800"
                  }`}
                >
                  <span className="text-xs font-chakra">{l}</span>
                  <span className={`text-[9px] font-mono mt-0.5 ${customFleetMode === v ? "text-cyan-200" : "text-zinc-500"}`}>{sub}</span>
                </button>
              ))}
            </div>

            <AnimatePresence>
              {customFleetMode === "custom" && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  className="overflow-hidden pt-1"
                >
                  <NumInput
                    label="Car Count to Inject"
                    value={customFleetCarCount}
                    onChange={setCustomFleetCarCount}
                    min={1}
                    max={totalCustomCars}
                    placeholder="50"
                    icon="🏎️"
                    accent="text-cyan-300"
                  />
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div className="space-y-2 pt-2 border-t border-zinc-800/80">
            <button
              data-testid="button-inject-custom-fleet"
              onClick={handleInjectCustomFleet}
              disabled={anyPending}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-cyan-600 via-teal-600 to-cyan-500 hover:from-cyan-500 hover:to-teal-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 shadow-[0_0_20px_rgba(6,182,212,0.25)] hover:shadow-[0_0_30px_rgba(6,182,212,0.4)] cursor-pointer"
            >
              {injectCustomCars.isPending ? (
                <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> INJECTING VEHICLES...</span>
              ) : customFleetMode === "mega216" ? "⚡ INJECT 216 MEGA FLEET TO GARAGE (117 CUSTOM + 99 BASE)" : customFleetMode === "all" ? `🚗 INJECT ONLY ${totalCustomCars} CUSTOM FLEET CARS` : "🚗 INJECT CUSTOM CARS TO GARAGE"}
            </button>
            {results.customCars && (
              <div className={`flex items-center gap-1.5 text-xs font-mono ${results.customCars.ok ? "text-emerald-400" : "text-red-400"}`}>
                {results.customCars.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                {results.customCars.msg}
              </div>
            )}
          </div>
        </div>
                        {/* Maps & Real Estate Module */}
        <div className="cyber-card cyber-card-glow-cyan rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-cyan-500/30">
          <div className="space-y-3.5">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center">
                  <Map className="w-4 h-4 text-cyan-400" />
                </div>
                <div>
                  <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">WORLD MAP &amp; REAL ESTATE</h3>
                  <p className="text-[10px] font-chakra text-cyan-300/80">7 Zones (incl. Airport) · 53 Garages · 22 Clubs</p>
                </div>
              </div>
              <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 font-bold uppercase">
                1-Click Unlock
              </span>
            </div>

            <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
              Unlocks Airport, Mountain, Sunset, Port, Suburb, Industrial &amp; Midtown map zones plus all 53 houses and 22 clubs safely without slot corruption.
            </p>

            <div className="grid grid-cols-2 gap-2 py-1">
              <div className="bg-black/60 border border-cyan-500/30 rounded-xl p-3 text-center">
                <div className="text-[10px] font-chakra font-bold text-zinc-400 uppercase tracking-wider">World Maps</div>
                <div className="text-base font-black text-cyan-300 font-mono mt-0.5">
                  {profile ? `${profile.maps_count ?? 0} / 7 Active` : "7 Zones"}
                </div>
              </div>
              <div className="bg-black/60 border border-purple-500/30 rounded-xl p-3 text-center">
                <div className="text-[10px] font-chakra font-bold text-zinc-400 uppercase tracking-wider">Garages &amp; Clubs</div>
                <div className="text-base font-black text-purple-300 font-mono mt-0.5">
                  {profile ? `${profile.real_estates_count}H · ${profile.clubs_count}C` : "53H · 22C"}
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-zinc-800/80">
            <button
              data-testid="button-unlock-maps-houses"
              onClick={() => unlockMapsHouses.mutate({
                data: {
                  token: session.token,
                  userId: session.carxId,
                  deviceId: session.deviceId,
                  uniqueId: session.uniqueId,
                  service_type: "unlock_maps_houses",
                  unlock_houses: true,
                  unlock_maps: true,
                  userToken
                }
              })}
              disabled={anyPending}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-cyan-500 via-teal-400 to-cyan-400 hover:from-cyan-400 hover:to-teal-300 text-black font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 shadow-[0_0_20px_rgba(6,182,212,0.25)] hover:shadow-[0_0_30px_rgba(6,182,212,0.4)] cursor-pointer"
            >
              {unlockMapsHouses.isPending ? (
                <span className="flex items-center justify-center gap-1.5">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" /> UNLOCKING MAPS & HOUSES...
                </span>
              ) : (
                "🗺️ UNLOCK ALL MAPS & HOUSES (1-CLICK)"
              )}
            </button>
            {results.mapsHouses && (
              <div className={`flex items-center gap-1.5 text-xs font-mono ${results.mapsHouses.ok ? "text-emerald-400" : "text-red-400"}`}>
                {results.mapsHouses.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                {results.mapsHouses.msg}
              </div>
            )}
          </div>
        </div>

        {/* Custom Fleet Treasury Section */}
        <div className="cyber-card cyber-card-glow-amber rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-amber-500/30">
          <div className="space-y-3.5">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center">
                  <DollarSign className="w-4 h-4 text-amber-400" />
                </div>
                <div>
                  <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">CUSTOM FLEET TREASURY (SAFE PRESET)</h3>
                  <p className="text-[10px] font-chakra text-amber-300/80">Full Profile Bank · Level 50 EXP (93,060)</p>
                </div>
              </div>
              <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 font-bold uppercase">
                MAX TIER
              </span>
            </div>

            <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
              Injects the full custom bank vault directly: +50,000 Soft Cash, +5,000 Gold, and safe 93,060 EXP (Lv. 50).
            </p>

            <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
              <div className="flex justify-between text-zinc-400">
                <span>Soft Cash:</span>
                <span className="text-emerald-400 font-bold">+50,000</span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>Gold Coins:</span>
                <span className="text-amber-400 font-bold">+5,000</span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>Driver EXP:</span>
                <span className="text-purple-400 font-bold">93,060 (Lv. 50)</span>
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-zinc-800/80">
            <button
              onClick={handleInjectCustomTreasury}
              disabled={anyPending}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-amber-600 via-yellow-600 to-amber-500 hover:from-amber-500 hover:to-yellow-500 text-black font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 shadow-[0_0_20px_rgba(245,158,11,0.25)] hover:shadow-[0_0_30px_rgba(245,158,11,0.4)] cursor-pointer"
            >
              {injectCustomPerk.isPending ? (
                <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> INJECTING TREASURY...</span>
              ) : "💰 INJECT SAFE CASH, GOLD & LV. 50 (93,060 EXP)"}
            </button>
            {results.inject_custom_treasury && (
              <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_custom_treasury.ok ? "text-emerald-400" : "text-red-400"}`}>
                {results.inject_custom_treasury.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                {results.inject_custom_treasury.msg}
              </div>
            )}
          </div>
        </div>

        {/* Custom Real Estate Portfolio Section */}
        <div className="cyber-card cyber-card-glow-blue rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-blue-500/30">
          <div className="space-y-3.5">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-blue-500/10 border border-blue-500/30 flex items-center justify-center">
                  <Bookmark className="w-4 h-4 text-blue-400" />
                </div>
                <div>
                  <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">CUSTOM REAL ESTATE PORTFOLIO (53 ESTATES)</h3>
                  <p className="text-[10px] font-chakra text-blue-300/80">53 Estates (incl. Airport Apt 1) · 159 Garage Slots</p>
                </div>
              </div>
              <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-300 border border-blue-500/40 font-bold uppercase">
                53 HOUSES
              </span>
            </div>

            <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
              Unlocks all 53 luxury apartments across Airport, Midtown, Mountain, Speedway, and Industrial with 100% purchased status and active garage slots.
            </p>

            <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
              <div className="flex justify-between text-zinc-400">
                <span>Midtown &amp; Airport:</span>
                <span className="text-blue-400 font-bold">13 Properties</span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>Mountain Villas:</span>
                <span className="text-blue-400 font-bold">19 Properties</span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>Speedway &amp; Suburb:</span>
                <span className="text-blue-400 font-bold">15 Properties</span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>Industrial Condos:</span>
                <span className="text-blue-400 font-bold">6 Properties</span>
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-zinc-800/80">
            <button
              onClick={handleInjectCustomRealEstate}
              disabled={anyPending}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-500 hover:from-blue-500 hover:to-indigo-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 shadow-[0_0_20px_rgba(59,130,246,0.25)] hover:shadow-[0_0_30px_rgba(59,130,246,0.4)] cursor-pointer"
            >
              {injectCustomPerk.isPending ? (
                <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> UNLOCKING ESTATES...</span>
              ) : "🏠 UNLOCK ALL 53 REAL ESTATES & SLOTS"}
            </button>
            {results.inject_custom_real_estate && (
              <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_custom_real_estate.ok ? "text-emerald-400" : "text-red-400"}`}>
                {results.inject_custom_real_estate.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                {results.inject_custom_real_estate.msg}
              </div>
            )}
          </div>
        </div>

        {/* Custom Vanity & Battle Pass Vault Section */}
        <div className="cyber-card cyber-card-glow-purple rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-fuchsia-500/30">
          <div className="space-y-3.5">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-fuchsia-500/10 border border-fuchsia-500/30 flex items-center justify-center">
                  <Trophy className="w-4 h-4 text-fuchsia-400" />
                </div>
                <div>
                  <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">CUSTOM VANITY &amp; CAR PARTS (318 REWARDS)</h3>
                  <p className="text-[10px] font-chakra text-fuchsia-300/80">3-Way RGB Neons · 78 Verified Rims · Plates · 1-18 Avatars</p>
                </div>
              </div>
              <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-fuchsia-500/20 text-fuchsia-300 border border-fuchsia-500/40 font-bold uppercase">
                318 ITEMS
              </span>
            </div>

            <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
              Unlocks all 318 Battle Pass cosmetics (animated neons, wheel rims, bubble vinyls, plates, tire sidewalls, shifters, steering wheels &amp; avatars 1-18) and applies verified crash-free parts to every car.
            </p>

            <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
              <div className="flex justify-between text-zinc-400">
                <span>Account Unlocks:</span>
                <span className="text-fuchsia-400 font-bold">318 Rewards (Bubble, Gymkhana, Lunar)</span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>Vanity Sets:</span>
                <span className="text-fuchsia-400 font-bold">Avatars 1-18, Banners &amp; Frames</span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>Added To Cars:</span>
                <span className="text-fuchsia-400 font-bold">3-Way RGB Neons · 78 Rims · Donuts Sidewall</span>
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-zinc-800/80">
            <button
              onClick={handleInjectCustomVanity}
              disabled={anyPending}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-fuchsia-600 via-pink-600 to-fuchsia-500 hover:from-fuchsia-500 hover:to-pink-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 shadow-[0_0_20px_rgba(217,70,239,0.25)] hover:shadow-[0_0_30px_rgba(217,70,239,0.4)] cursor-pointer"
            >
              {injectCustomPerk.isPending ? (
                <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> UNLOCKING VANITY &amp; CAR PARTS...</span>
              ) : "🎖️ UNLOCK 318 VANITY ITEMS + ALL CAR PARTS"}
            </button>
            {results.inject_custom_vanity && (
              <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_custom_vanity.ok ? "text-emerald-400" : "text-red-400"}`}>
                {results.inject_custom_vanity.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                {results.inject_custom_vanity.msg}
              </div>
            )}
          </div>
        </div>
            {/* Custom Tuning Armory & Tires Section */}
        <div className="cyber-card cyber-card-glow-orange rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-orange-500/30">
          <div className="space-y-3.5">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-orange-500/10 border border-orange-500/30 flex items-center justify-center">
                  <Wrench className="w-4 h-4 text-orange-400" />
                </div>
                <div>
                  <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">CUSTOM ARMORY (99x TIRES & PRO NODES)</h3>
                  <p className="text-[10px] font-chakra text-orange-300/80">99x Sets 1-4 Tires · 29+ T5 Engine/Trans/Suspension Parts</p>
                </div>
              </div>
              <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-orange-500/20 text-orange-300 border border-orange-500/40 font-bold uppercase">
                PRO STOCK
              </span>
            </div>

            <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
              Refills your account inventory with 99x of each tire tier (Stock, Sets 1-4) plus 29+ top-tier engine blocks, gearboxes, ECUs, and aero parts.
            </p>

            <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
              <div className="flex justify-between text-zinc-400">
                <span>Tire Sets:</span>
                <span className="text-orange-400 font-bold">99x Stock, Set 1, 2, 3, 4</span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>Tuning Parts:</span>
                <span className="text-orange-400 font-bold">29 Pro Parts (ECU 6, Block 4, etc.)</span>
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-zinc-800/80">
            <button
              onClick={handleInjectCustomArmory}
              disabled={anyPending}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-orange-600 via-amber-600 to-orange-500 hover:from-orange-500 hover:to-amber-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 shadow-[0_0_20px_rgba(249,115,22,0.25)] hover:shadow-[0_0_30px_rgba(249,115,22,0.4)] cursor-pointer"
            >
              {injectCustomPerk.isPending ? (
                <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> STOCKING ARMORY...</span>
              ) : "🔧 STOCK 99x TIRES & 29+ PRO TUNING PARTS"}
            </button>
            {results.inject_custom_armory && (
              <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_custom_armory.ok ? "text-emerald-400" : "text-red-400"}`}>
                {results.inject_custom_armory.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                {results.inject_custom_armory.msg}
              </div>
            )}
          </div>
        </div>
            {/* Custom Racing Clubs Syndicate Section */}
        <div className="cyber-card cyber-card-glow-teal rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-teal-500/30">
          <div className="space-y-3.5">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-teal-500/10 border border-teal-500/30 flex items-center justify-center">
                  <Users className="w-4 h-4 text-teal-400" />
                </div>
                <div>
                  <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">CUSTOM CLUBS SYNDICATE (22 CLUBS)</h3>
                  <p className="text-[10px] font-chakra text-teal-300/80">22 Racing Clubs (incl. Evil Head &amp; Cold Start)</p>
                </div>
              </div>
              <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-teal-500/20 text-teal-300 border border-teal-500/40 font-bold uppercase">
                22 CLUBS
              </span>
            </div>

            <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
              Unlocks complete membership and boss challenge progress for all 22 street clubs (including Evil Head, Cold Start, Burnout Rangers, Spitfire, Emeralds, White Tigers).
            </p>

            <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
              <div className="flex justify-between text-zinc-400">
                <span>Tier 1-3 Clubs:</span>
                <span className="text-teal-400 font-bold">White Tigers, Pythons, Spitfire</span>
              </div>
              <div className="flex justify-between text-zinc-400">
                <span>New &amp; Elite Clubs:</span>
                <span className="text-teal-400 font-bold">Evil Head, Cold Start, Emeralds</span>
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-zinc-800/80">
            <button
              onClick={handleInjectCustomClubs}
              disabled={anyPending}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-teal-600 via-emerald-600 to-teal-500 hover:from-teal-500 hover:to-emerald-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 shadow-[0_0_20px_rgba(20,184,166,0.25)] hover:shadow-[0_0_30px_rgba(20,184,166,0.4)] cursor-pointer"
            >
              {injectCustomPerk.isPending ? (
                <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> UNLOCKING CLUBS...</span>
              ) : "🏆 UNLOCK ALL 22 RACING CLUBS"}
            </button>
            {results.inject_custom_clubs && (
              <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_custom_clubs.ok ? "text-emerald-400" : "text-red-400"}`}>
                {results.inject_custom_clubs.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                {results.inject_custom_clubs.msg}
              </div>
            )}
          </div>
        </div>
          </div>
        </div>
      )}

      {/* ── EXTREME TIER SECTION ── */}
      {activeTier === "extreme" && (
        <div className="space-y-4">
          {/* Extreme Hero: Inject Add Everything */}
          <div className="cyber-card rounded-3xl p-6 border-2 border-rose-500/60 bg-gradient-to-br from-red-950/50 via-zinc-950 to-purple-950/50 shadow-[0_0_40px_rgba(244,63,94,0.3)] space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-rose-500/30">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-rose-500/20 border border-rose-500/40 flex items-center justify-center text-xl animate-pulse">
                  🔥
                </div>
                <div>
                  <h3 className="text-sm font-gaming font-black text-white tracking-wider uppercase flex items-center gap-2">
                    <span>INJECT ADD EVERYTHING (EXTREME PRO TIER)</span>
                    <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/40 font-bold uppercase">
                      AUTHENTIC PRO PROFILE
                    </span>
                  </h3>
                  <p className="text-xs font-chakra text-rose-300/80">
                    117 Stage-5 Cars · All 6 World Maps · 90 Shop Packs · 128 Vanity · 99x Tires & Armory · 20 Clubs · Collectables · Safe Currency
                  </p>
                </div>
              </div>
              <span className="text-[10px] font-mono px-2.5 py-1 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/40 font-bold uppercase shrink-0">
                🔥 Full Pro Sync · No StreetPass
              </span>
            </div>

            <p className="text-xs font-chakra text-zinc-300 leading-relaxed">
              Injects the full authentic Extreme build: all 117 vehicles with verified Stage-5 engine swaps and dyno tuning cells, 90 special shop-owned packs, 128 battle pass/vanity rewards, 5 sets of 99x tires, 29 tuning inventory collections, 20 clubs with boss records, Halloween 2026 & First Event collectables, quick emojis, and safe currency with exact 93,060 EXP.
            </p>

            <button
              onClick={() => handleInjectAddEverything("extreme")}
              disabled={anyPending}
              className="w-full py-4 rounded-2xl font-gaming font-black text-xs sm:text-sm tracking-widest uppercase bg-gradient-to-r from-red-600 via-rose-600 to-purple-600 hover:from-red-500 hover:to-purple-500 text-white disabled:opacity-40 transition-all shadow-[0_0_30px_rgba(244,63,94,0.4)] hover:shadow-[0_0_50px_rgba(244,63,94,0.65)] cursor-pointer"
            >
              {injectAll.isPending ? (
                <span className="flex items-center justify-center gap-2">
                  <RefreshCw className="w-4 h-4 animate-spin" /> INJECTING EXTREME EVERYTHING...
                </span>
              ) : (
                "🔥 INJECT ADD EVERYTHING (EXTREME PRO TIER)"
              )}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {/* Extreme Vehicles Fleet Module */}
            <div className="cyber-card cyber-card-glow-red rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-rose-500/30">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-center">
                      <Flame className="w-4 h-4 text-rose-400" />
                    </div>
                    <div>
                      <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">EXTREME FLEET DECK ({totalExtremeCars} CARS)</h3>
                      <p className="text-[10px] font-chakra text-rose-300/80">Stage-5 Pro Tunes · Engine Swaps</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setExtremeFleetModalOpen(true)}
                    className="text-[9px] font-chakra font-bold text-rose-400 hover:text-rose-200 underline cursor-pointer uppercase"
                  >
                    Inspect ({totalExtremeCars}) →
                  </button>
                </div>

                <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
                  Injects the 117 pro-tuned vehicles from the extreme profile with complete tuning cell hierarchies, engine swaps, turbos, and custom liveries.
                </p>

                <div className="grid grid-cols-2 gap-1.5">
                  {EXTREME_FLEET_MODES.map(({ v, l, sub }) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setExtremeFleetMode(v)}
                      className={`flex flex-col items-center py-2 px-1 rounded-xl text-center transition-all border cursor-pointer ${
                        extremeFleetMode === v
                          ? "bg-rose-600 border-rose-400 text-white font-bold shadow-[0_0_15px_rgba(244,63,94,0.3)]"
                          : "bg-zinc-900/80 border-zinc-800 text-zinc-400 hover:bg-zinc-800"
                      }`}
                    >
                      <span className="text-xs font-chakra">{l}</span>
                      <span className={`text-[9px] font-mono mt-0.5 ${extremeFleetMode === v ? "text-rose-200" : "text-zinc-500"}`}>{sub}</span>
                    </button>
                  ))}
                </div>

                {extremeFleetMode === "custom" && (
                  <div className="pt-1">
                    <NumInput
                      label="Custom Car Count"
                      value={extremeFleetCarCount}
                      onChange={setExtremeFleetCarCount}
                      min={1}
                      max={totalExtremeCars}
                      placeholder="10"
                      icon="🏎️"
                      accent="text-rose-300"
                    />
                  </div>
                )}
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                <button
                  onClick={handleInjectExtremeFleet}
                  disabled={anyPending}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-red-600 via-rose-600 to-purple-600 hover:from-red-500 hover:to-purple-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 shadow-[0_0_20px_rgba(244,63,94,0.25)] hover:shadow-[0_0_30px_rgba(244,63,94,0.4)] cursor-pointer"
                >
                  {injectCustomCars.isPending ? (
                    <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> INJECTING EXTREME FLEET...</span>
                  ) : extremeFleetMode === "mega216" ? "⚡ INJECT 216 MEGA FLEET TO GARAGE (117 EXTREME + 99 BASE)" : `🔥 INJECT ONLY EXTREME FLEET (${extremeFleetMode === "all" ? totalExtremeCars : (extremeFleetMode === "first50" ? 50 : (extremeFleetMode === "random10" ? 10 : extremeFleetCarCount))} CARS)`}
                </button>
                {results.customCars && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.customCars.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.customCars.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    {results.customCars.msg}
                  </div>
                )}
              </div>
            </div>

                        {/* Maps & Real Estate Module */}
        <div className="cyber-card cyber-card-glow-cyan rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-cyan-500/30">
          <div className="space-y-3.5">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center">
                  <Map className="w-4 h-4 text-cyan-400" />
                </div>
                <div>
                  <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">WORLD MAP &amp; REAL ESTATE</h3>
                  <p className="text-[10px] font-chakra text-cyan-300/80">7 Zones (incl. Airport) · 53 Garages · 22 Clubs</p>
                </div>
              </div>
              <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 font-bold uppercase">
                1-Click Unlock
              </span>
            </div>

            <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
              Unlocks Airport, Mountain, Sunset, Port, Suburb, Industrial &amp; Midtown map zones plus all 53 houses and 22 clubs safely without slot corruption.
            </p>

            <div className="grid grid-cols-2 gap-2 py-1">
              <div className="bg-black/60 border border-cyan-500/30 rounded-xl p-3 text-center">
                <div className="text-[10px] font-chakra font-bold text-zinc-400 uppercase tracking-wider">World Maps</div>
                <div className="text-base font-black text-cyan-300 font-mono mt-0.5">
                  {profile ? `${profile.maps_count ?? 0} / 7 Active` : "7 Zones"}
                </div>
              </div>
              <div className="bg-black/60 border border-purple-500/30 rounded-xl p-3 text-center">
                <div className="text-[10px] font-chakra font-bold text-zinc-400 uppercase tracking-wider">Garages &amp; Clubs</div>
                <div className="text-base font-black text-purple-300 font-mono mt-0.5">
                  {profile ? `${profile.real_estates_count}H · ${profile.clubs_count}C` : "53H · 22C"}
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-zinc-800/80">
            <button
              data-testid="button-unlock-maps-houses"
              onClick={() => unlockMapsHouses.mutate({
                data: {
                  token: session.token,
                  userId: session.carxId,
                  deviceId: session.deviceId,
                  uniqueId: session.uniqueId,
                  service_type: "unlock_maps_houses",
                  unlock_houses: true,
                  unlock_maps: true,
                  userToken
                }
              })}
              disabled={anyPending}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-cyan-500 via-teal-400 to-cyan-400 hover:from-cyan-400 hover:to-teal-300 text-black font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 shadow-[0_0_20px_rgba(6,182,212,0.25)] hover:shadow-[0_0_30px_rgba(6,182,212,0.4)] cursor-pointer"
            >
              {unlockMapsHouses.isPending ? (
                <span className="flex items-center justify-center gap-1.5">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" /> UNLOCKING MAPS & HOUSES...
                </span>
              ) : (
                "🗺️ UNLOCK ALL MAPS & HOUSES (1-CLICK)"
              )}
            </button>
            {results.mapsHouses && (
              <div className={`flex items-center gap-1.5 text-xs font-mono ${results.mapsHouses.ok ? "text-emerald-400" : "text-red-400"}`}>
                {results.mapsHouses.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                {results.mapsHouses.msg}
              </div>
            )}
          </div>
        </div>

        {/* Extreme Shop Owned Packs */}
            <div className="cyber-card cyber-card-glow-amber rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-amber-500/30">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center">
                      <ShoppingBag className="w-4 h-4 text-amber-400" />
                    </div>
                    <div>
                      <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">EXTREME SHOP PACKS (90 PACKS)</h3>
                      <p className="text-[10px] font-chakra text-amber-300/80">Special Shop Bundles · Store Unlocks</p>
                    </div>
                  </div>
                  <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 font-bold uppercase">
                    90 PACKS
                  </span>
                </div>

                <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
                  Unlocks all 90 exclusive in-game store packs and special bundles directly into account ownership keys.
                </p>

                <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between text-zinc-400">
                    <span>Special Bundles:</span>
                    <span className="text-amber-400 font-bold">special_1 to special_90</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Ownership Keys:</span>
                    <span className="text-emerald-400 font-bold">90 Packs Verified</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                <button
                  onClick={handleInjectExtremeShopPacks}
                  disabled={anyPending}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-amber-600 via-yellow-600 to-amber-500 hover:from-amber-500 hover:to-yellow-500 text-black font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 shadow-[0_0_20px_rgba(245,158,11,0.25)] hover:shadow-[0_0_30px_rgba(245,158,11,0.4)] cursor-pointer"
                >
                  {injectCustomPerk.isPending ? (
                    <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> UNLOCKING PACKS...</span>
                  ) : "🛍️ UNLOCK ALL 90 SHOP OWNED PACKS"}
                </button>
                {results.inject_extreme_shop_packs && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_extreme_shop_packs.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.inject_extreme_shop_packs.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    {results.inject_extreme_shop_packs.msg}
                  </div>
                )}
              </div>
            </div>

            {/* Extreme Vanity Vault */}
            <div className="cyber-card cyber-card-glow-purple rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-fuchsia-500/30">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-fuchsia-500/10 border border-fuchsia-500/30 flex items-center justify-center">
                      <Trophy className="w-4 h-4 text-fuchsia-400" />
                    </div>
                    <div>
                      <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">EXTREME VANITY &amp; PARTS (318 ITEMS)</h3>
                      <p className="text-[10px] font-chakra text-fuchsia-300/80">3-Way RGB Neons · 78 Verified Rims · 318 Rewards</p>
                    </div>
                  </div>
                  <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-fuchsia-500/20 text-fuchsia-300 border border-fuchsia-500/40 font-bold uppercase">
                    318 KEYS
                  </span>
                </div>

                <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
                  Unlocks all 318 Battle Pass &amp; PDV-81 rewards (animated neons, wheel rims, bubble vinyls, tire sidewalls, shifters, plates &amp; avatars 1-18) and applies verified crash-free parts onto every car.
                </p>

                <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between text-zinc-400">
                    <span>Reward Keys:</span>
                    <span className="text-fuchsia-400 font-bold">318 Unlocks + All Cars Updated</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Avatar / Banner:</span>
                    <span className="text-fuchsia-400 font-bold">Avatar 18 / Banner 18</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                <button
                  onClick={handleInjectExtremeVanity}
                  disabled={anyPending}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-fuchsia-600 via-pink-600 to-purple-600 hover:from-fuchsia-500 hover:to-purple-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 shadow-[0_0_20px_rgba(217,70,239,0.25)] hover:shadow-[0_0_30px_rgba(217,70,239,0.4)] cursor-pointer"
                >
                  {injectCustomPerk.isPending ? (
                    <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> UNLOCKING VANITY &amp; CAR PARTS...</span>
                  ) : "👑 UNLOCK 318 REWARDS + ADD PARTS TO ALL CARS"}
                </button>
                {results.inject_extreme_vanity && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_extreme_vanity.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.inject_extreme_vanity.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    {results.inject_extreme_vanity.msg}
                  </div>
                )}
              </div>
            </div>

            {/* Extreme Armory & 99x Tires */}
            <div className="cyber-card cyber-card-glow-cyan rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-cyan-500/30">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center">
                      <Wrench className="w-4 h-4 text-cyan-400" />
                    </div>
                    <div>
                      <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">EXTREME ARMORY & 99x TIRES</h3>
                      <p className="text-[10px] font-chakra text-cyan-300/80">5x 99 Wheel Tires · 29 Parts Collections</p>
                    </div>
                  </div>
                  <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-bold uppercase">
                    MAX STOCK
                  </span>
                </div>

                <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
                  Stocks consumable wheel tires to 99 sets across all tire categories and synchronizes 29 tuning inventory collection parts.
                </p>

                <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between text-zinc-400">
                    <span>Wheel Tire Sets:</span>
                    <span className="text-cyan-400 font-bold">5 Types x 99 Quantity</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Tuning Collections:</span>
                    <span className="text-cyan-400 font-bold">29 Parts Inventories</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                <button
                  onClick={handleInjectExtremeArmory}
                  disabled={anyPending}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-cyan-600 via-teal-600 to-cyan-500 hover:from-cyan-500 hover:to-teal-500 text-black font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 shadow-[0_0_20px_rgba(6,182,212,0.25)] hover:shadow-[0_0_30px_rgba(6,182,212,0.4)] cursor-pointer"
                >
                  {injectCustomPerk.isPending ? (
                    <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> STOCKING ARMORY...</span>
                  ) : "🛞 STOCK 99x TIRES & 29 TUNING COLLECTIONS"}
                </button>
                {results.inject_extreme_armory && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_extreme_armory.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.inject_extreme_armory.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    {results.inject_extreme_armory.msg}
                  </div>
                )}
              </div>
            </div>

            {/* Extreme Racing Clubs Syndicate */}
            <div className="cyber-card cyber-card-glow-emerald rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-teal-500/30">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-teal-500/10 border border-teal-500/30 flex items-center justify-center">
                      <Users className="w-4 h-4 text-teal-400" />
                    </div>
                    <div>
                      <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">EXTREME CLUBS (22 CLUBS &amp; BOSSES)</h3>
                      <p className="text-[10px] font-chakra text-teal-300/80">22 Racing Clubs (incl. Evil Head &amp; Cold Start)</p>
                    </div>
                  </div>
                  <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-teal-500/20 text-teal-300 border border-teal-500/40 font-bold uppercase">
                    22 CLUBS
                  </span>
                </div>

                <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
                  Unlocks all 22 Racing Clubs (including Evil Head &amp; Cold Start) with authentic leader progression, completed boss battles, trophies, and elite club triggers.
                </p>

                <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between text-zinc-400">
                    <span>Clubs Total:</span>
                    <span className="text-teal-400 font-bold">22 Official Clubs</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Boss Victories:</span>
                    <span className="text-teal-400 font-bold">100% Completed</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                <button
                  onClick={handleInjectExtremeClubs}
                  disabled={anyPending}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-teal-600 via-emerald-600 to-teal-500 hover:from-teal-500 hover:to-emerald-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 shadow-[0_0_20px_rgba(20,184,166,0.25)] hover:shadow-[0_0_30px_rgba(20,184,166,0.4)] cursor-pointer"
                >
                  {injectCustomPerk.isPending ? (
                    <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> UNLOCKING CLUBS...</span>
                  ) : "🏆 UNLOCK 22 CLUBS & BOSS RECORDS"}
                </button>
                {results.inject_extreme_clubs && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_extreme_clubs.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.inject_extreme_clubs.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    {results.inject_extreme_clubs.msg}
                  </div>
                )}
              </div>
            </div>

            {/* Extreme Event Collectables & Emojis */}
            <div className="cyber-card cyber-card-glow-purple rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-purple-500/30">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-purple-500/10 border border-purple-500/30 flex items-center justify-center">
                      <Gift className="w-4 h-4 text-purple-400" />
                    </div>
                    <div>
                      <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">EVENT COLLECTABLES &amp; NEW YEAR 2027</h3>
                      <p className="text-[10px] font-chakra text-purple-300/80">New Year 2027 + Ramps · Halloween 2026 · Emojis</p>
                    </div>
                  </div>
                  <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/40 font-bold uppercase">
                    7 EVENTS
                  </span>
                </div>

                <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
                  Injects exclusive event collectables records including New Year 2027 (+ 4 ramp challenges), Halloween 2026, First Event items, and equipped quick emojis.
                </p>

                <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between text-zinc-400">
                    <span>Events:</span>
                    <span className="text-purple-400 font-bold">halloween_2026, first_event</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Equipped Emojis:</span>
                    <span className="text-purple-400 font-bold">emoji_1, 2, 3, 4</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                <button
                  onClick={handleInjectExtremeCollectables}
                  disabled={anyPending}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-purple-600 via-indigo-600 to-purple-500 hover:from-purple-500 hover:to-indigo-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 shadow-[0_0_20px_rgba(168,85,247,0.25)] hover:shadow-[0_0_30px_rgba(168,85,247,0.4)] cursor-pointer"
                >
                  {injectCustomPerk.isPending ? (
                    <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> UNLOCKING EVENTS...</span>
                  ) : "🎃 UNLOCK COLLECTABLES & EMOJIS"}
                </button>
                {results.inject_extreme_collectables && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_extreme_collectables.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.inject_extreme_collectables.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    {results.inject_extreme_collectables.msg}
                  </div>
                )}
              </div>
            </div>

            {/* Extreme Treasury */}
            <div className="cyber-card cyber-card-glow-amber rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-amber-500/30">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center">
                      <DollarSign className="w-4 h-4 text-amber-400" />
                    </div>
                    <div>
                      <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">EXTREME SAFE TREASURY</h3>
                      <p className="text-[10px] font-chakra text-amber-300/80">Safe Cash · Safe Gold · Level 50 (93,060 EXP)</p>
                    </div>
                  </div>
                  <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 font-bold uppercase">
                    ANTI-BAN SAFE
                  </span>
                </div>

                <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
                  Safely adds +50,000 Soft Cash, +5,000 Gold, and synchronizes driver experience exactly to 93,060 (Level 50 max cap).
                </p>

                <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between text-zinc-400">
                    <span>Soft Cash:</span>
                    <span className="text-emerald-400 font-bold">+50,000</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Gold Coins:</span>
                    <span className="text-amber-400 font-bold">+5,000</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Driver EXP:</span>
                    <span className="text-purple-400 font-bold">93,060 (Lv. 50 Cap)</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                <button
                  onClick={handleInjectExtremeTreasury}
                  disabled={anyPending}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-amber-600 via-yellow-600 to-amber-500 hover:from-amber-500 hover:to-yellow-500 text-black font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 shadow-[0_0_20px_rgba(245,158,11,0.25)] hover:shadow-[0_0_30px_rgba(245,158,11,0.4)] cursor-pointer"
                >
                  {injectCustomPerk.isPending ? (
                    <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> INJECTING SAFE TREASURY...</span>
                  ) : "💰 INJECT +50K CASH, +5K GOLD & LV. 50 (93,060 EXP)"}
                </button>
                {results.inject_extreme_treasury && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_extreme_treasury.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.inject_extreme_treasury.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    {results.inject_extreme_treasury.msg}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── ELITE PACK TIER SECTION ── */}
      {activeTier === "elite" && (
        <div className="space-y-4">
          {/* TOP OPTION IN ELITE PACK: World Map & Real Estate (macjs-main_1 Maps + NRE-Safe v76 Sync) */}
          <div className="cyber-card cyber-card-glow-cyan rounded-3xl p-6 space-y-4 border-2 border-cyan-400/60 bg-gradient-to-br from-cyan-950/45 via-slate-950/80 to-zinc-900/90 shadow-[0_0_30px_rgba(6,182,212,0.22)]">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-cyan-500/30">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-cyan-500/20 border border-cyan-400/40 flex items-center justify-center">
                  <Map className="w-5 h-5 text-cyan-300" />
                </div>
                <div>
                  <h3 className="text-sm font-gaming font-black text-white tracking-wider uppercase flex flex-wrap items-center gap-2">
                    <span>🗺️ WORLD MAPS, 53 PROPERTIES &amp; AIRPORT ZONE</span>
                    <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-400/40 font-bold uppercase">
                      7 ZONES · 53 HOUSES · 57 NEW PINS · 22 CLUBS
                    </span>
                  </h3>
                  <p className="text-xs font-chakra text-cyan-300/80">
                    Unlocks Airport + all 6 zones, Mountain &amp; Sunset DLC packs, 53 houses (159 slots), 9 styling shops, 15 tuning shops, 40 gas stations, ice/drag/king-of-hill pins &amp; New Year 2027
                  </p>
                </div>
              </div>
              <span className="text-[10px] font-mono px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-bold uppercase tracking-wider shrink-0">
                ⚡ NRE-Safe v76 Sync
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-7 gap-2">
              {([
                { id: "industrial", label: "🏭 Industrial" },
                { id: "midtown", label: "🌆 Midtown" },
                { id: "airport", label: "✈️ Airport" },
                { id: "suburb", label: "🏘️ Suburb" },
                { id: "port", label: "⚓ Port" },
                { id: "mountain", label: "⛰️ Mountain" },
                { id: "sunset", label: "🌅 Sunset" },
              ] as const).map((zone) => {
                const isUnlocked = Array.isArray(profile?.unlocked_maps) && profile.unlocked_maps.includes(zone.id);
                return (
                  <button
                    key={zone.id}
                    type="button"
                    onClick={() => setSelectedMap(zone.id)}
                    className={`p-2.5 rounded-xl border text-center transition-all cursor-pointer ${
                      selectedMap === zone.id
                        ? "bg-cyan-500/25 border-cyan-400 text-white shadow-[0_0_12px_rgba(6,182,212,0.3)]"
                        : isUnlocked
                          ? "bg-emerald-500/10 border-emerald-500/40 text-emerald-300"
                          : "bg-black/50 border-zinc-800 text-zinc-400 hover:border-zinc-600"
                    }`}
                  >
                    <div className="text-[11px] font-gaming font-bold truncate">{zone.label}</div>
                    <div className="text-[9px] font-mono mt-0.5">{isUnlocked ? "UNLOCKED" : "LOCKED"}</div>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-stretch pt-1">
              <div className="lg:col-span-4 grid grid-cols-2 gap-2">
                <div className="bg-black/60 border border-cyan-500/30 rounded-xl p-2.5 text-center">
                  <div className="text-[10px] font-chakra font-bold text-zinc-400 uppercase">World Maps</div>
                  <div className="text-sm font-black text-cyan-300 font-mono">
                    {profile ? `${profile.maps_count ?? 0} / 7 Active` : "7 Zones"}
                  </div>
                </div>
                <div className="bg-black/60 border border-purple-500/30 rounded-xl p-2.5 text-center">
                  <div className="text-[10px] font-chakra font-bold text-zinc-400 uppercase">Houses &amp; Clubs</div>
                  <div className="text-sm font-black text-purple-300 font-mono">
                    {profile ? `${profile.real_estates_count}H · ${profile.clubs_count}C` : "53H · 22C"}
                  </div>
                </div>
              </div>

              <div className="lg:col-span-4 flex gap-2">
                <select
                  value={selectedMap}
                  onChange={(e) => setSelectedMap(e.target.value)}
                  className="px-2.5 py-3 rounded-xl bg-zinc-900 border border-zinc-700 text-xs font-mono text-white min-w-0 flex-1"
                >
                  <option value="next">Next Locked Map</option>
                  <option value="airport">✈️ Airport (New Map)</option>
                  <option value="industrial">Industrial</option>
                  <option value="midtown">Midtown</option>
                  <option value="suburb">Suburb</option>
                  <option value="port">Port</option>
                  <option value="mountain">Mountain</option>
                  <option value="sunset">Sunset Speedway</option>
                </select>
                <button
                  type="button"
                  disabled={anyPending}
                  onClick={() => unlockMaps.mutate({
                    data: {
                      token: session.token,
                      userId: session.carxId,
                      email: session.email,
                      password: session.password || localStorage.getItem("carx_default_password") || "CARXMING",
                      deviceId: session.deviceId,
                      uniqueId: session.uniqueId,
                      service_type: "unlock_maps",
                      oneByOne: true,
                      mapName: selectedMap,
                      userToken
                    }
                  })}
                  className="px-3.5 py-3 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-cyan-500/40 text-cyan-300 font-gaming font-bold text-[11px] uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shrink-0"
                >
                  {unlockMaps.isPending ? "SYNCING..." : "1-BY-1 ZONE"}
                </button>
              </div>

              <button
                type="button"
                data-testid="button-unlock-maps-houses"
                onClick={() => unlockMapsHouses.mutate({
                  data: {
                    token: session.token,
                    userId: session.carxId,
                    email: session.email,
                    password: session.password || localStorage.getItem("carx_default_password") || "CARXMING",
                    deviceId: session.deviceId,
                    uniqueId: session.uniqueId,
                    service_type: "unlock_maps_houses",
                    unlock_houses: true,
                    unlock_maps: true,
                    userToken
                  }
                })}
                disabled={anyPending}
                className="lg:col-span-4 py-3 px-4 rounded-xl bg-gradient-to-r from-cyan-500 via-teal-400 to-emerald-400 hover:from-cyan-400 hover:to-emerald-300 text-black font-gaming font-black text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_20px_rgba(6,182,212,0.3)]"
              >
                {unlockMapsHouses.isPending ? (
                  <span className="flex items-center justify-center gap-1.5">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" /> UNLOCKING MAPS &amp; HOUSES...
                  </span>
                ) : (
                  "🗺️ UNLOCK ALL MAPS & PROPERTIES"
                )}
              </button>
            </div>

            {/* Fix Maps All-In-One: Combines every map fixer (All 7 zones incl. Airport, Mountain/Sunset DLCs, 53 Estates, 159 Slots, Shops, 57 New Pins & 22 Clubs) */}
            <div className="p-3.5 rounded-2xl bg-emerald-950/35 border border-emerald-500/45 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h4 className="text-xs font-gaming font-bold text-emerald-200 uppercase tracking-wider flex items-center gap-1.5">
                  <span>🛠️</span> FIX MAPS (ALL-IN-ONE COMPLETE MAP FIXER)
                </h4>
                <p className="text-[11px] font-chakra text-emerald-300/85 mt-0.5">
                  Runs every Fixed Maps feature together: all 7 zones (incl. Airport), Mountain &amp; Sunset DLCs, 53 properties (159 repaired slots), 57 PDV-81 ice/drag/drift/king-of-hill pins, New Year 2027 &amp; 22 clubs.
                </p>
              </div>
              <button
                type="button"
                data-testid="button-fix-maps"
                onClick={handleFixMaps}
                disabled={anyPending}
                className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 via-teal-400 to-cyan-400 hover:from-emerald-400 hover:to-cyan-300 text-black font-gaming font-black text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shrink-0 shadow-[0_0_18px_rgba(16,185,129,0.35)]"
              >
                {injectCustomPerk.isPending ? "FIXING MAPS..." : "🛠️ FIX MAPS (ALL IN ONE)"}
              </button>
            </div>

            {/* Map Remove: Reset unlocked zones back to Starting Map only (Suburb) */}
            <div className="p-3.5 rounded-2xl bg-red-950/30 border border-red-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h4 className="text-xs font-gaming font-bold text-red-200 uppercase tracking-wider flex items-center gap-1.5">
                  <span>🗑️</span> MAP REMOVE (RESET TO STARTING MAP)
                </h4>
                <p className="text-[11px] font-chakra text-red-300/80 mt-0.5">
                  Removes Industrial, Midtown, Airport, Port, Mountain &amp; Sunset DLC maps and leaves only the starting map (Suburb · 1/7 Active).
                </p>
              </div>
              <button
                type="button"
                data-testid="button-remove-maps"
                onClick={handleRemoveMaps}
                disabled={anyPending}
                className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-red-600 via-rose-600 to-red-500 hover:from-red-500 hover:to-rose-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shrink-0 shadow-[0_0_16px_rgba(239,68,68,0.28)]"
              >
                {injectCustomPerk.isPending ? "REMOVING MAPS..." : "🗑️ REMOVE EXTRA MAPS"}
              </button>
            </div>

            {(results.fix_maps || results.mapsHouses || results.maps || results.remove_maps) && (
              <div className="space-y-1">
                {results.fix_maps && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.fix_maps.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.fix_maps.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
                    <span>{results.fix_maps.msg}</span>
                  </div>
                )}
                {results.mapsHouses && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.mapsHouses.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.mapsHouses.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
                    <span>{results.mapsHouses.msg}</span>
                  </div>
                )}
                {results.maps && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.maps.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.maps.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
                    <span>{results.maps.msg}</span>
                  </div>
                )}
                {results.remove_maps && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.remove_maps.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.remove_maps.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
                    <span>{results.remove_maps.msg}</span>
                  </div>
                )}
              </div>
            )}

            {/* Side-by-Side Real Estates, Properties & Racing Clubs inside Elite Pack Tier */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-cyan-500/20">
              {/* Real Estates & 53 Properties Fixer */}
              <div className="p-4 rounded-2xl bg-black/50 border border-emerald-500/40 flex flex-col justify-between gap-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-gaming font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
                      <span>🏠</span> 53 REAL ESTATES &amp; 159 SLOTS
                    </h4>
                    <p className="text-[11px] font-chakra text-emerald-300/80 mt-0.5">
                      Repairs orphan slot pointers &amp; unlocks Airport Apartment 1 + every apartment, gas station, styling &amp; tuning property
                    </p>
                  </div>
                  <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-bold shrink-0">
                    53 HOUSES
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleInjectCustomRealEstate}
                  disabled={anyPending}
                  className="w-full py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-500 hover:from-emerald-500 hover:to-teal-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_18px_rgba(16,185,129,0.25)]"
                >
                  {injectCustomPerk.isPending ? "SYNCING ESTATES..." : "🏠 UNLOCK ALL 53 REAL ESTATES & PROPERTIES"}
                </button>
                {results.inject_custom_real_estate && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_custom_real_estate.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.inject_custom_real_estate.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
                    <span>{results.inject_custom_real_estate.msg}</span>
                  </div>
                )}
              </div>

              {/* 22 Racing Clubs & Elite Bosses right next to Real Estates & Properties */}
              <div className="p-4 rounded-2xl bg-black/50 border border-teal-500/40 flex flex-col justify-between gap-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-gaming font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
                      <span>🏁</span> 22 RACING CLUBS &amp; ELITE BOSSES
                    </h4>
                    <p className="text-[11px] font-chakra text-teal-300/80 mt-0.5">
                      Unlocks all 22 clubs (incl. Evil Head &amp; Cold Start, Burnout Rangers, White Tigers) &amp; elite boss records
                    </p>
                  </div>
                  <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-teal-500/20 text-teal-300 border border-teal-500/40 font-bold shrink-0">
                    22 CLUBS
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleInjectExtremeClubs}
                  disabled={anyPending}
                  className="w-full py-2.5 rounded-xl bg-gradient-to-r from-teal-600 via-cyan-600 to-teal-500 hover:from-teal-500 hover:to-cyan-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_18px_rgba(20,184,166,0.25)]"
                >
                  {injectCustomPerk.isPending ? "UNLOCKING CLUBS..." : "🏆 UNLOCK 22 RACING CLUBS & ELITE BOSSES"}
                </button>
                {results.inject_extreme_clubs && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_extreme_clubs.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.inject_extreme_clubs.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
                    <span>{results.inject_extreme_clubs.msg}</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Elite Pack Hero: Inject Complete Elite Pack */}
          <div className="cyber-card rounded-3xl p-6 border-2 border-cyan-500/60 bg-gradient-to-br from-cyan-950/40 via-teal-950/20 to-zinc-900/90 shadow-[0_0_35px_rgba(6,182,212,0.2)]">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-cyan-500/30">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-cyan-500/20 border border-cyan-500/40 flex items-center justify-center text-lg shadow-[0_0_15px_rgba(6,182,212,0.3)]">
                  👑
                </div>
                <div>
                  <h3 className="text-sm font-gaming font-black text-white tracking-wider uppercase flex items-center gap-2">
                    <span>INJECT COMPLETE ELITE PACK (ALL-IN-ONE)</span>
                    <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 font-bold">
                      MASTER ELITE UNLOCK
                    </span>
                  </h3>
                  <p className="text-xs font-chakra text-cyan-300/80">
                    StreetPass (1.25.0.1017 Only) · Airport + 7 Maps · 53 Estates · 22 Clubs · 3-Way RGB Neons · 78 Verified Rims · 318 Rewards &amp; Safe Car Parts
                  </p>
                </div>
              </div>
              <span className="text-[10px] font-mono px-2.5 py-1 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-bold uppercase tracking-wider">
                ⚡ Clean JSON Overwrite
              </span>
            </div>

            <p className="text-xs font-chakra text-zinc-300 leading-relaxed py-2">
              Injects the complete Elite Pack, PDV-81 unlocks &amp; StreetPass (1.25.0.1017 ownership only, EP untouched) via clean JSON overwrite (no starter blueprint dump): unlocks Airport, 53 houses, 22 clubs, New Year 2027, 90 shop packs, 318 rewards, and attaches 3-way RGB neons, 78 verified crash-free rims, Donuts tire sidewalls, plates, shifters, steering wheels &amp; flames onto EVERY car.
            </p>

            <button
              onClick={handleInjectElitePack}
              disabled={anyPending}
              className="w-full py-4 rounded-2xl font-gaming font-black text-xs sm:text-sm tracking-widest uppercase transition-all bg-gradient-to-r from-cyan-500 via-teal-500 to-emerald-500 hover:from-cyan-400 hover:to-emerald-400 text-black shadow-[0_0_30px_rgba(6,182,212,0.4)] hover:shadow-[0_0_40px_rgba(6,182,212,0.6)] cursor-pointer disabled:opacity-40"
            >
              {injectCustomPerk.isPending ? (
                <span className="flex items-center justify-center gap-2">
                  <RefreshCw className="w-4 h-4 animate-spin" /> INJECTING COMPLETE ELITE PACK...
                </span>
              ) : (
                "👑 INJECT COMPLETE ELITE PACK (+ AIRPORT · 318 COSMETICS · ALL CAR PARTS)"
              )}
            </button>
            {results.inject_elite_pack && (
              <div className={`mt-2 flex items-center gap-1.5 text-xs font-mono ${results.inject_elite_pack.ok ? "text-emerald-400" : "text-red-400"}`}>
                {results.inject_elite_pack.ok ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
                {results.inject_elite_pack.msg}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {/* Card 1: Ultimate Neons, Liveries & Pro Styling */}
            <div className="cyber-card cyber-card-glow-cyan rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-cyan-500/30">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-sm">
                      🌈
                    </div>
                    <div>
                      <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">NEONS, COSMETICS &amp; ALL CAR PARTS</h3>
                      <p className="text-[10px] font-chakra text-cyan-300/80">3-Way RGB Neons · 78 Verified Rims · Auto-Healed · All Cars</p>
                    </div>
                  </div>
                  <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 font-bold uppercase">
                    CRASH-FREE PARTS
                  </span>
                </div>

                <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
                  Adds verified PDV-81 parts onto EACH AND ALL cars cleanly (auto-healing broken c4/c5 wheel &amp; unlock IDs): 3-Way RGB Neons, 78 Verified Wheel Rims, Donuts Sidewalls, 9 Plates, 6 Shifters, 7 Steering Wheels, 8 Vinyl Packs, 16,000+ Liveries, Drift Smoke &amp; Exhaust Flames.
                </p>

                <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between text-zinc-400">
                    <span>Neons (All Cars):</span>
                    <span className="text-cyan-400 font-bold">3-Way RGB Static + 318 BP Unlocks</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Rims &amp; Sidewalls:</span>
                    <span className="text-cyan-400 font-bold">78 Verified Rims · Donuts Sidewall</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Plates &amp; Vinyls:</span>
                    <span className="text-cyan-400 font-bold">9 Safe Plates · 8 Vinyl Packs</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Interior &amp; Exhausts:</span>
                    <span className="text-cyan-400 font-bold">6 Shifters · 7 Wheels · Flames</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                <button
                  onClick={handleInjectEliteNeon}
                  disabled={anyPending}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-cyan-600 via-teal-600 to-cyan-500 hover:from-cyan-500 hover:to-teal-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_20px_rgba(6,182,212,0.25)]"
                >
                  {injectCustomPerk.isPending || (carCycleJob?.status === "running" && carCycleJob.mode === "elite_neon") ? (
                    <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> CYCLING {carCycleJob?.completed || 0}/{carCycleJob?.total || "?"} CARS...</span>
                  ) : "⚡ ADD ALL NEONS & PARTS (1-BY-1 CAR CYCLE)"}
                </button>
                {results.inject_elite_neon && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_elite_neon.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.inject_elite_neon.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    {results.inject_elite_neon.msg}
                  </div>
                )}
              </div>
            </div>

            {/* Card 2: Elite License Plates & Vanity */}
            <div className="cyber-card cyber-card-glow-purple rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-purple-500/30">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-purple-500/10 border border-purple-500/30 flex items-center justify-center text-sm">
                      🏆
                    </div>
                    <div>
                      <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">PLATES, RIMS &amp; VANITY (318 ITEMS)</h3>
                      <p className="text-[10px] font-chakra text-purple-300/80">318 BP Unlocks · 18 Avatars · 78 Verified Rims · RGB Neons</p>
                    </div>
                  </div>
                  <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/30 font-bold uppercase">
                    318 ITEMS
                  </span>
                </div>

                <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
                  Unlocks all 318 PDV-81 &amp; Battle Pass rewards cleanly on the account (animated neons, bubble plates, Gymkhana Fest, 18 avatars/frames/banners) and attaches verified crash-free rims, RGB neons &amp; parts to every car.
                </p>

                <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between text-zinc-400">
                    <span>Battle Pass Unlocks:</span>
                    <span className="text-purple-400 font-bold">318 Rare &amp; Bubble/Gymkhana Keys</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Driver Style:</span>
                    <span className="text-purple-400 font-bold">18 Avatars · Frames · Banners</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Applied To Cars:</span>
                    <span className="text-purple-400 font-bold">78 Safe Rims · RGB Neons · Parts</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                <button
                  onClick={handleInjectExtremeVanity}
                  disabled={anyPending}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-purple-600 via-fuchsia-600 to-purple-500 hover:from-purple-500 hover:to-fuchsia-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_20px_rgba(168,85,247,0.25)]"
                >
                  {injectCustomPerk.isPending ? (
                    <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> UNLOCKING 318 ITEMS &amp; CAR PARTS...</span>
                  ) : "🎖️ UNLOCK 76 PLATES, 318 VANITY & ALL CAR PARTS"}
                </button>
                {results.inject_extreme_vanity && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_extreme_vanity.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.inject_extreme_vanity.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    {results.inject_extreme_vanity.msg}
                  </div>
                )}
              </div>
            </div>

            {/* Card 3: Elite Shop Packs */}
            <div className="cyber-card cyber-card-glow-amber rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-amber-500/30">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-sm">
                      🛍️
                    </div>
                    <div>
                      <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">ELITE SHOP PACKS (90 PACKS)</h3>
                      <p className="text-[10px] font-chakra text-amber-300/80">90 Special Shop DLCs · Mountain & Sunset Expansions</p>
                    </div>
                  </div>
                  <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 font-bold uppercase">
                    90 PACKS
                  </span>
                </div>

                <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
                  Unlocks all 90 official in-game store special packs (special_1 to special_90) plus the full Mountain and Sunset IAP map expansion packs.
                </p>

                <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between text-zinc-400">
                    <span>Store Packs:</span>
                    <span className="text-amber-400 font-bold">special_1 ... special_90 (All 90)</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>DLC Map Expansions:</span>
                    <span className="text-amber-400 font-bold">Mountain & Sunset IAP Full</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                <button
                  onClick={handleInjectExtremeShopPacks}
                  disabled={anyPending}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-amber-600 via-orange-600 to-amber-500 hover:from-amber-500 hover:to-orange-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_20px_rgba(245,158,11,0.25)]"
                >
                  {injectCustomPerk.isPending ? (
                    <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> UNLOCKING SHOP PACKS...</span>
                  ) : "🛍️ UNLOCK ALL 90 SPECIAL SHOP PACKS"}
                </button>
                {results.inject_extreme_shop_packs && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_extreme_shop_packs.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.inject_extreme_shop_packs.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    {results.inject_extreme_shop_packs.msg}
                  </div>
                )}
              </div>
            </div>

            {/* Card 4: Elite Armory & 99x Tires */}
            <div className="cyber-card cyber-card-glow-rose rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-rose-500/30">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-center text-sm">
                      🏎️
                    </div>
                    <div>
                      <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">ELITE ARMORY & 99x TIRES</h3>
                      <p className="text-[10px] font-chakra text-rose-300/80">99x Wheel Tires · 29 Legendary Tuning Parts</p>
                    </div>
                  </div>
                  <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30 font-bold uppercase">
                    MAX ARMORED
                  </span>
                </div>

                <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
                  Stocks your consumables inventory with 99x of every tire set compound plus 29 high-performance tuning parts in your player collection.
                </p>

                <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between text-zinc-400">
                    <span>Consumable Tires:</span>
                    <span className="text-rose-400 font-bold">99x Stock, Sets 1, 2, 3, 4</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Tuning Inventory:</span>
                    <span className="text-rose-400 font-bold">29 Parts (ECU, Gearbox, Exhaust)</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                <button
                  onClick={handleInjectExtremeArmory}
                  disabled={anyPending}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-rose-600 via-pink-600 to-rose-500 hover:from-rose-500 hover:to-pink-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_20px_rgba(244,63,94,0.25)]"
                >
                  {injectCustomPerk.isPending ? (
                    <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> STOCKING ARMORY...</span>
                  ) : "🔧 UNLOCK 99x TIRES & 29 TUNING PARTS"}
                </button>
                {results.inject_extreme_armory && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_extreme_armory.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.inject_extreme_armory.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    {results.inject_extreme_armory.msg}
                  </div>
                )}
              </div>
            </div>

            {/* Card 5: Elite Freeride Stunts & Collectables */}
            <div className="cyber-card cyber-card-glow-cyan rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-cyan-500/30">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-sm">
                      ⚡
                    </div>
                    <div>
                      <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">FREERIDE STUNTS & COLLECTABLES</h3>
                      <p className="text-[10px] font-chakra text-cyan-300/80">3-Star Radars · Drift Zones · Donuts · Gift Boxes</p>
                    </div>
                  </div>
                  <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 font-bold uppercase">
                    3-STAR ELITE
                  </span>
                </div>

                <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
                  Injects instant 3-star records across all open-world speed radars, average speed cameras, drift zones, donut pads, plus event gift boxes and emojis.
                </p>

                <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between text-zinc-400">
                    <span>Speed Radars:</span>
                    <span className="text-cyan-400 font-bold">12 Radars (165-230 km/h)</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Drift & Donuts:</span>
                    <span className="text-cyan-400 font-bold">30,000 Pts / 8,000 Pts</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                <button
                  onClick={handleInjectFreerideStunts}
                  disabled={anyPending}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-cyan-600 via-teal-600 to-cyan-500 hover:from-cyan-500 hover:to-teal-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_20px_rgba(6,182,212,0.25)]"
                >
                  {injectCustomPerk.isPending ? (
                    <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> INJECTING STUNTS...</span>
                  ) : "⭐ INJECT 3-STAR OPEN WORLD STUNTS & GIFTS"}
                </button>
                {results.inject_freeride_stunts && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_freeride_stunts.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.inject_freeride_stunts.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    {results.inject_freeride_stunts.msg}
                  </div>
                )}
              </div>
            </div>

            {/* Card 8: Business Delivery Reset */}
            <div className="cyber-card cyber-card-glow-amber rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-amber-500/30">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center">
                      <ShoppingBag className="w-4 h-4 text-amber-400" />
                    </div>
                    <div>
                      <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">BUSINESS DELIVERY RESET</h3>
                      <p className="text-[10px] font-chakra text-amber-300/80">Car & Parts Deliveries · Zero Cooldown</p>
                    </div>
                  </div>
                  <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 font-bold uppercase">
                    INSTANT PAYOUTS
                  </span>
                </div>

                <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
                  Clears the wait timers for Low, Mid, and High-tier Car & Parts delivery business activities so you can instantly collect payouts without cooldowns.
                </p>

                <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between text-zinc-400">
                    <span>Car Deliveries:</span>
                    <span className="text-amber-400 font-bold">Low / Mid / High (Ready)</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Part Deliveries:</span>
                    <span className="text-amber-400 font-bold">Low / Mid / High (Ready)</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                <button
                  onClick={handleInjectBusinessDeliveries}
                  disabled={anyPending}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-amber-600 via-orange-600 to-amber-500 hover:from-amber-500 hover:to-orange-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_20px_rgba(245,158,11,0.25)]"
                >
                  {injectCustomPerk.isPending ? (
                    <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> RESETTING TIMERS...</span>
                  ) : "📦 ZERO COOLDOWN CAR & PARTS DELIVERIES"}
                </button>
                {results.inject_business_deliveries && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_business_deliveries.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.inject_business_deliveries.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    {results.inject_business_deliveries.msg}
                  </div>
                )}
              </div>
            </div>

            {/* Card 9: Fleet Overclock */}
            <div className="cyber-card cyber-card-glow-purple rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-purple-500/30">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-purple-500/10 border border-purple-500/30 flex items-center justify-center">
                      <Fuel className="w-4 h-4 text-purple-400" />
                    </div>
                    <div>
                      <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">FLEET FUEL & NITRO OVERCLOCK</h3>
                      <p className="text-[10px] font-chakra text-purple-300/80">100L Max Tanks · Zero Engine Damage</p>
                    </div>
                  </div>
                  <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/30 font-bold uppercase">
                    100L TANKS
                  </span>
                </div>

                <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
                  Overclocks every vehicle in your inventory to 100L Fuel, 100L Nitro, clears all wear-and-tear engine damage, and optimizes fuel consumption.
                </p>

                <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between text-zinc-400">
                    <span>Gasoline Tank:</span>
                    <span className="text-purple-400 font-bold">100 / 100 Liters (Full)</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Nitro Booster:</span>
                    <span className="text-purple-400 font-bold">100 / 100 Liters (Max)</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Engine Damage:</span>
                    <span className="text-emerald-400 font-bold">0% (Flawless Mint)</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                <button
                  onClick={handleInjectFleetOverclock}
                  disabled={anyPending}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-purple-600 via-indigo-600 to-purple-500 hover:from-purple-500 hover:to-indigo-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_20px_rgba(168,85,247,0.25)]"
                >
                  {injectCustomPerk.isPending ? (
                    <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> OVERCLOCKING FLEET...</span>
                  ) : "⛽ 100L FUEL & NITRO OVERCLOCK ALL CARS"}
                </button>
                {results.inject_fleet_overclock && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_fleet_overclock.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.inject_fleet_overclock.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    {results.inject_fleet_overclock.msg}
                  </div>
                )}
              </div>
            </div>

            {/* Card 10: Elite Top-10 Leaderboards & Stunts */}
            <div className="cyber-card cyber-card-glow-amber rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-amber-500/30">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center">
                      <Trophy className="w-4 h-4 text-amber-400" />
                    </div>
                    <div>
                      <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">LEADERBOARD BADGES & STUNTS</h3>
                      <p className="text-[10px] font-chakra text-amber-300/80">Top 10 Global Records · Stunt Trophies</p>
                    </div>
                  </div>
                  <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 font-bold uppercase">
                    RANK #1
                  </span>
                </div>

                <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
                  Injects top-10 leaderboard drift records, maximum stunt scores across all city courses, and unlocks high-tier driver achievement trophies.
                </p>

                <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between text-zinc-400">
                    <span>Global Drift Leaderboard:</span>
                    <span className="text-amber-400 font-bold">Top 10 Master Drift</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Stunt Trophies:</span>
                    <span className="text-amber-400 font-bold">Gold Cups Unlocked</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                <button
                  onClick={handleInjectLeaderboardAchievements}
                  disabled={anyPending}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-amber-600 via-yellow-600 to-amber-500 hover:from-amber-500 hover:to-yellow-500 text-black font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_20px_rgba(245,158,11,0.25)]"
                >
                  {injectCustomPerk.isPending ? (
                    <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> INJECTING LEADERBOARDS...</span>
                  ) : "🏆 UNLOCK TOP 10 LEADERBOARDS & STUNTS"}
                </button>
                {results.inject_leaderboard_achievements && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_leaderboard_achievements.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.inject_leaderboard_achievements.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    {results.inject_leaderboard_achievements.msg}
                  </div>
                )}
              </div>
            </div>

            {/* Card 11: Story & Career Quests Auto-Complete */}
            <div className="cyber-card cyber-card-glow-teal rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-teal-500/30">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-teal-500/10 border border-teal-500/30 flex items-center justify-center">
                      <Sparkles className="w-4 h-4 text-teal-400" />
                    </div>
                    <div>
                      <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">STORY & CAREER QUESTS</h3>
                      <p className="text-[10px] font-chakra text-teal-300/80">Intro Quests · Chapter Milestones · All Rewards</p>
                    </div>
                  </div>
                  <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-teal-500/20 text-teal-300 border border-teal-500/30 font-bold uppercase">
                    100% DONE
                  </span>
                </div>

                <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
                  Automatically flags all story intro quests, tuning tutorials, apartment unlocks, and chapter progression milestones as 100% finished with all rewards claimed.
                </p>

                <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between text-zinc-400">
                    <span>Tutorial & Intro:</span>
                    <span className="text-teal-400 font-bold">Fully Completed</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Quest Rewards:</span>
                    <span className="text-teal-400 font-bold">Collected & Deposited</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                <button
                  onClick={handleInjectQuestsComplete}
                  disabled={anyPending}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-teal-600 via-emerald-600 to-teal-500 hover:from-teal-500 hover:to-emerald-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_20px_rgba(20,184,166,0.25)]"
                >
                  {injectCustomPerk.isPending ? (
                    <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> COMPLETING QUESTS...</span>
                  ) : "📜 AUTO-COMPLETE ALL CAREER & STORY QUESTS"}
                </button>
                {results.inject_quests_complete && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_quests_complete.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.inject_quests_complete.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    {results.inject_quests_complete.msg}
                  </div>
                )}
              </div>
            </div>

            {/* Card 8: Syndicate Vault, Paints & Rental Slots */}
            <div className="cyber-card cyber-card-glow-amber rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-amber-500/30">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-sm">
                      👑
                    </div>
                    <div>
                      <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">SYNDICATE VAULT & PAINTS</h3>
                      <p className="text-[10px] font-chakra text-amber-300/80">10x Paint Presets · Driver Suits · 8x Rental Slots</p>
                    </div>
                  </div>
                  <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 font-bold uppercase">
                    SYNDICATE BOSS
                  </span>
                </div>

                <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
                  Unlocks 10 custom candy & chrome paint recipes in your paint booth, unlocks pro carbon helmets and racing suits, conquers all 20 club bosses with 50K rep, and activates 8 car rental slots for passive income.
                </p>

                <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between text-zinc-400">
                    <span>Custom Paint Presets:</span>
                    <span className="text-amber-400 font-bold">10 Saved Palettes (Candy/Chrome)</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Driver Suits & Helmets:</span>
                    <span className="text-amber-400 font-bold">Carbon Helmets & Pro Suits</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Club Boss Dominance:</span>
                    <span className="text-amber-400 font-bold">All 20 Clubs 100% Conquered</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Car Rental Slots:</span>
                    <span className="text-amber-400 font-bold">8 Slots Active (Passive Cash)</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                <button
                  onClick={handleInjectSyndicateVault}
                  disabled={anyPending}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-amber-600 via-orange-600 to-amber-500 hover:from-amber-500 hover:to-orange-500 text-black font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_20px_rgba(245,158,11,0.25)]"
                >
                  {injectCustomPerk.isPending ? (
                    <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> UNLOCKING SYNDICATE VAULT...</span>
                  ) : "👑 UNLOCK SYNDICATE VAULT, PAINTS & RENTALS"}
                </button>
                {results.inject_syndicate_vault && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_syndicate_vault.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.inject_syndicate_vault.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    {results.inject_syndicate_vault.msg}
                  </div>
                )}
              </div>
            </div>

            {/* Card 12: 216 Mega Fleet Master Pack */}
            <div className="cyber-card cyber-card-glow-rose rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-rose-500/30">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-center">
                      <Car className="w-4 h-4 text-rose-400" />
                    </div>
                    <div>
                      <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">216 MEGA FLEET MASTER</h3>
                      <p className="text-[10px] font-chakra text-rose-300/80">99 Base + 117 Custom Cars · All Garage Slots</p>
                    </div>
                  </div>
                  <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30 font-bold uppercase">
                    216 CARS
                  </span>
                </div>

                <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
                  Injects the entire 216-car master fleet in one click: all 99 original base game cars plus all 117 custom-tuned fleet vehicles pre-loaded with custom liveries, 3-way RGB neons, and pro tuning directly into your garage.
                </p>

                <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between text-zinc-400">
                    <span>Base Authentic Cars:</span>
                    <span className="text-rose-400 font-bold">99 Base Models</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Custom Fleet Builds:</span>
                    <span className="text-rose-400 font-bold">117 Custom Cars</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                <button
                  onClick={handleInjectMegaFleet216}
                  disabled={anyPending}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-rose-600 via-pink-600 to-rose-500 hover:from-rose-500 hover:to-pink-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_20px_rgba(244,63,94,0.25)]"
                >
                  {injectCars.isPending ? (
                    <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> INJECTING 216 CARS...</span>
                  ) : "⚡ INJECT 216 MEGA FLEET (99 BASE + 117 CUSTOM)"}
                </button>
                {results.cars && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.cars.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.cars.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    {results.cars.msg}
                  </div>
                )}
              </div>
            </div>

            {/* Unified Card 13+14: Street Pass & Safe EP Solutions (3 Direct Options in One Section) */}
            <div className="md:col-span-2 cyber-card cyber-card-glow-amber rounded-3xl p-5 space-y-4 border border-yellow-500/40 bg-gradient-to-br from-yellow-950/15 via-zinc-950/90 to-pink-950/15">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-zinc-800/80">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-yellow-500/20 to-pink-500/20 border border-yellow-500/40 flex items-center justify-center text-base">
                    🎟️
                  </div>
                  <div>
                    <h3 className="text-xs sm:text-sm font-gaming font-bold text-white tracking-wider uppercase">
                      STREET PASS &amp; EP SAFE SOLUTIONS
                    </h3>
                    <p className="text-[10px] font-chakra text-zinc-400">
                      Choose Street Pass Only, Street Pass + All Tier Rewards, or Zero-Cooldown 500 EP Farm — all 3 run anti-ban clean via NRE-Safe v76 Sync.
                    </p>
                  </div>
                </div>
                <span className="self-start sm:self-center text-[9px] font-mono px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-bold uppercase shrink-0">
                  3 SAFE OPTIONS · ANTI-BAN CLEAN
                </span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                {/* OPTION 1: Street Pass Only */}
                <div className="p-4 rounded-2xl bg-zinc-950/75 border border-yellow-500/35 flex flex-col justify-between space-y-3">
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-yellow-500/20 text-yellow-300 border border-yellow-500/30 font-bold uppercase">
                        OPTION 1 · PASS ONLY
                      </span>
                      <span className="text-[10px] font-mono text-yellow-400 font-bold">v1.25.0.1017</span>
                    </div>
                    <h4 className="text-xs font-gaming font-bold text-white uppercase tracking-wider">
                      🎟️ ONLY STREET PASS (0 EP)
                    </h4>
                    <p className="text-[11px] font-chakra text-zinc-400 leading-relaxed">
                      Verifies `com.carxtech.sr.bank.event.bp` on CarX servers and sets Street Pass ownership (`is_pass_owned`, `has_premium`) without adding EP keys or touching cosmetics.
                    </p>
                  </div>

                  <div className="space-y-2 pt-2 border-t border-zinc-800/70">
                    <button
                      data-testid="button-unlock-streetpass-only"
                      type="button"
                      onClick={() => handleUnlockStreetPass(false)}
                      disabled={anyPending}
                      className="w-full py-3 rounded-xl bg-gradient-to-r from-yellow-500 via-amber-500 to-yellow-400 hover:from-yellow-400 hover:to-amber-400 text-black font-gaming font-bold text-[11px] uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_20px_rgba(234,179,8,0.22)]"
                    >
                      {unlockStreetPass.isPending ? (
                        <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> SYNCING PASS...</span>
                      ) : "🎟️ UNLOCK STREET PASS ONLY"}
                    </button>
                  </div>
                </div>

                {/* OPTION 2: Street Pass + All Tier Rewards */}
                <div className="p-4 rounded-2xl bg-zinc-950/75 border border-amber-500/35 flex flex-col justify-between space-y-3">
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 font-bold uppercase">
                        OPTION 2 · PASS + REWARDS
                      </span>
                      <span className="text-[10px] font-mono text-amber-400 font-bold">All Cosmetics</span>
                    </div>
                    <h4 className="text-xs font-gaming font-bold text-white uppercase tracking-wider">
                      🎁 STREET PASS + ALL TIER REWARDS
                    </h4>
                    <p className="text-[11px] font-chakra text-zinc-400 leading-relaxed">
                      Activates Street Pass and unlocks all Battle Pass rewards (`battle_pass_event_rewards`: avatars, frames, banners, plates, rims, neons &amp; vinyls) with 0 risky EP keys.
                    </p>
                  </div>

                  <div className="space-y-2 pt-2 border-t border-zinc-800/70">
                    <button
                      data-testid="button-unlock-streetpass"
                      type="button"
                      onClick={() => handleUnlockStreetPass(true)}
                      disabled={anyPending}
                      className="w-full py-3 rounded-xl bg-gradient-to-r from-amber-500 via-orange-500 to-yellow-500 hover:from-amber-400 hover:to-orange-400 text-black font-gaming font-bold text-[11px] uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_20px_rgba(245,158,11,0.22)]"
                    >
                      {unlockStreetPass.isPending ? (
                        <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> SYNCING REWARDS...</span>
                      ) : "🎁 UNLOCK PASS + ALL REWARDS"}
                    </button>
                  </div>
                </div>

                {/* OPTION 3: Zero-Cooldown 500 EP Farm + Anti-Ban Cleaner */}
                <div className="p-4 rounded-2xl bg-zinc-950/75 border border-pink-500/35 flex flex-col justify-between space-y-3">
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-pink-500/20 text-pink-300 border border-pink-500/30 font-bold uppercase">
                        OPTION 3 · 8×500 EP FARM
                      </span>
                      <span className="text-[10px] font-mono text-emerald-400 font-bold">0 Ban Risk</span>
                    </div>
                    <h4 className="text-xs font-gaming font-bold text-white uppercase tracking-wider">
                      🏁 ZERO-COOLDOWN RACE RESET
                    </h4>
                    <p className="text-[11px] font-chakra text-zinc-400 leading-relaxed">
                      Strips banned client-JSON `ep`/`bp` keys and resets `races_ts`, `event_ts`, and `race_generators` timers to `0` so 8 quick 500 EP rounds run back-to-back in-game.
                    </p>
                    <label className="flex items-center gap-2 text-[11px] font-chakra text-pink-200/90 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={epResetCooldowns}
                        onChange={(e) => setEpResetCooldowns(e.target.checked)}
                        className="accent-pink-500 w-3.5 h-3.5 cursor-pointer"
                      />
                      <span>Reset `races_ts` &amp; `event_ts` timers</span>
                    </label>
                  </div>

                  <div className="space-y-2 pt-2 border-t border-zinc-800/70">
                    <button
                      type="button"
                      onClick={() => handleStepEpSingle("set_step", 0)}
                      disabled={anyPending}
                      className="w-full py-3 rounded-xl bg-gradient-to-r from-pink-600 via-fuchsia-600 to-rose-500 hover:from-pink-500 hover:to-rose-400 text-white font-gaming font-bold text-[11px] uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_20px_rgba(236,72,153,0.22)]"
                    >
                      {injectCustomPerk.isPending ? (
                        <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> RESETTING TIMERS...</span>
                      ) : "🏁 CLEAN EP KEYS & RESET TIMERS"}
                    </button>
                  </div>
                </div>
              </div>

              {(results.streetPass || results.step_ep) && (
                <div className="space-y-1.5 pt-2 border-t border-zinc-800/70">
                  {results.streetPass && (
                    <div className={`flex items-center gap-1.5 text-xs font-mono ${results.streetPass.ok ? "text-emerald-400" : "text-red-400"}`}>
                      {results.streetPass.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
                      <span>{results.streetPass.msg}</span>
                    </div>
                  )}
                  {results.step_ep && (
                    <div className={`flex items-center gap-1.5 text-xs font-mono ${results.step_ep.ok ? "text-emerald-400" : "text-red-400"}`}>
                      {results.step_ep.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
                      <span>{results.step_ep.msg}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── OVERDRIVE EXPERIMENTAL TIER SECTION (WARNING: HAS FLAWS) ── */}
      {activeTier === "overdrive" && (
        <div className="space-y-4">
          {/* Overdrive Warning Hero & Master Button */}
          <div className="cyber-card rounded-3xl p-6 border-2 border-amber-500/60 bg-gradient-to-br from-amber-950/40 via-zinc-950 to-orange-950/40 shadow-[0_0_35px_rgba(245,158,11,0.3)] space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-amber-500/40">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-500/20 border border-amber-500/50 flex items-center justify-center text-xl">
                  ☣️
                </div>
                <div>
                  <h3 className="text-sm font-gaming font-black text-white tracking-wider uppercase flex items-center gap-2">
                    <span>OVERDRIVE EXPERIMENTAL TIER</span>
                    <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-amber-500/30 text-amber-300 border border-amber-500/50 font-bold uppercase">
                      ⚠️ UNSTABLE · HAS FLAWS
                    </span>
                  </h3>
                  <p className="text-xs font-chakra text-amber-300/80">
                    Freeride Stunts · Tuning Warehouse & Swaps · Event Collectables · Top-10 Leaderboard · Instant Deliveries · 100L Fleet Overclock
                  </p>
                </div>
              </div>
              <span className="text-[10px] font-mono px-2.5 py-1 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 font-bold uppercase shrink-0 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400" /> READ WARNINGS BEFORE INJECTING
              </span>
            </div>

            {/* Prominent Warnings & Known Flaws */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
              <div className="p-3.5 rounded-2xl bg-black/60 border border-amber-500/30 space-y-1">
                <div className="flex items-center gap-2 text-amber-400 font-gaming text-xs font-bold uppercase">
                  <AlertCircle className="w-4 h-4 shrink-0" /> 1. Permanent Stunt Records
                </div>
                <p className="text-[11px] font-chakra text-zinc-400 leading-relaxed">
                  Injects 3-Star high-speed records on all 20+ Radars, Speed Cameras, and Donut Zones on your account. These records write permanently to your save and cannot be cleared or reset back to zero.
                </p>
              </div>

              <div className="p-3.5 rounded-2xl bg-black/60 border border-amber-500/30 space-y-1">
                <div className="flex items-center gap-2 text-amber-400 font-gaming text-xs font-bold uppercase">
                  <AlertCircle className="w-4 h-4 shrink-0" /> 2. Public Leaderboard Visibility
                </div>
                <p className="text-[11px] font-chakra text-zinc-400 leading-relaxed">
                  Unlocks the Top-10 in the World global rank badge (Rang 10) and 999+ duel wins. Other players and club leaders will see this prestigious badge on your public player card in multiplayer rooms.
                </p>
              </div>

              <div className="p-3.5 rounded-2xl bg-black/60 border border-amber-500/30 space-y-1">
                <div className="flex items-center gap-2 text-amber-400 font-gaming text-xs font-bold uppercase">
                  <AlertCircle className="w-4 h-4 shrink-0" /> 3. Ghost Seasonal Event Collectables
                </div>
                <p className="text-[11px] font-chakra text-zinc-400 leading-relaxed">
                  Forces Halloween 2026 and First Event secret trophies into your inventory. Because these events are seasonal, map markers may remain dormant until the official event calendars activate in-game.
                </p>
              </div>

              <div className="p-3.5 rounded-2xl bg-black/60 border border-amber-500/30 space-y-1">
                <div className="flex items-center gap-2 text-amber-400 font-gaming text-xs font-bold uppercase">
                  <AlertCircle className="w-4 h-4 shrink-0" /> 4. App Force-Restart Required
                </div>
                <p className="text-[11px] font-chakra text-zinc-400 leading-relaxed">
                  Tuning warehouse parts and engine swap crates require a complete force-quit and restart of the CarX Drift Racing 2 game client for the dyno workshop to detect and populate the newly injected crates.
                </p>
              </div>
            </div>

            {/* Master Overdrive Button */}
            <button
              onClick={() => handleInjectAddEverything("overdrive")}
              disabled={anyPending}
              className="w-full py-4 rounded-2xl font-gaming font-black text-xs sm:text-sm tracking-widest uppercase bg-gradient-to-r from-amber-600 via-orange-600 to-red-600 hover:from-amber-500 hover:to-red-500 text-white disabled:opacity-40 transition-all shadow-[0_0_25px_rgba(245,158,11,0.4)] hover:shadow-[0_0_40px_rgba(245,158,11,0.6)] cursor-pointer"
            >
              {injectAll.isPending ? (
                <span className="flex items-center justify-center gap-2">
                  <RefreshCw className="w-4 h-4 animate-spin" /> INJECTING OVERDRIVE EXPERIMENTAL...
                </span>
              ) : (
                "☣️ INJECT ALL OVERDRIVE EXPERIMENTAL FEATURES (1-CLICK MASTER)"
              )}
            </button>
          </div>

          {/* Modular Grid of Overdrive Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {/* Card 1: 3-Star Freeride Stunts & World Records */}
            <div className="cyber-card cyber-card-glow-amber rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-amber-500/30">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-sm">
                      ⚡
                    </div>
                    <div>
                      <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">3-STAR FREERIDE STUNTS</h3>
                      <p className="text-[10px] font-chakra text-amber-300/80">Radars · Speed Traps · Donut Zones · Drift Sectors</p>
                    </div>
                  </div>
                  <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 font-bold uppercase">
                    3-STAR RECORDS
                  </span>
                </div>

                <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
                  Injects 3-star high-speed records on all speed cameras and radars across Sunset City and Mountain, plus all donut stunt pads and street drift zones.
                </p>

                <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between text-zinc-400">
                    <span>Speed Radars:</span>
                    <span className="text-amber-400 font-bold">All 12+ Radars 3-Star High Speed</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Donut & Drift Zones:</span>
                    <span className="text-amber-400 font-bold">Max Points Recorded</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                <button
                  onClick={handleInjectFreerideStunts}
                  disabled={anyPending}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-amber-600 to-yellow-600 hover:from-amber-500 hover:to-yellow-500 text-black font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_20px_rgba(245,158,11,0.25)]"
                >
                  {injectCustomPerk.isPending ? (
                    <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> INJECTING 3-STAR STUNTS...</span>
                  ) : "⚡ INJECT 3-STAR FREERIDE STUNTS"}
                </button>
                {results.inject_freeride_stunts && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_freeride_stunts.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.inject_freeride_stunts.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    {results.inject_freeride_stunts.msg}
                  </div>
                )}
              </div>
            </div>

            {/* Card 2: Top-10 Global Leaderboard Badges */}
            <div className="cyber-card cyber-card-glow-red rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-red-500/30">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-red-500/10 border border-red-500/30 flex items-center justify-center text-sm">
                      🥇
                    </div>
                    <div>
                      <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">TOP-10 GLOBAL LEADERBOARD</h3>
                      <p className="text-[10px] font-chakra text-red-300/80">Rang 10 World Honors · 999+ Duels Won</p>
                    </div>
                  </div>
                  <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-red-500/20 text-red-300 border border-red-500/30 font-bold uppercase">
                    RANG 10
                  </span>
                </div>

                <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
                  Unlocks Top-10 in the World global rank badge (Rang 10), Top 50, Top 100 badges, 9,999,999 drift score honor, and 999+ multiplayer duel victories on your profile card.
                </p>

                <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between text-zinc-400">
                    <span>World Rank Badge:</span>
                    <span className="text-red-400 font-bold">Top-10 in the World (Rang 10)</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Duels & Stunts:</span>
                    <span className="text-red-400 font-bold">999+ Wins · 150+ Activities</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                <button
                  onClick={handleInjectLeaderboardAchievements}
                  disabled={anyPending}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-500 hover:to-rose-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_20px_rgba(239,68,68,0.25)]"
                >
                  {injectCustomPerk.isPending ? (
                    <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> INJECTING TOP-10 BADGES...</span>
                  ) : "🥇 UNLOCK TOP-10 LEADERBOARD BADGES"}
                </button>
                {results.inject_leaderboard_achievements && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_leaderboard_achievements.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.inject_leaderboard_achievements.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    {results.inject_leaderboard_achievements.msg}
                  </div>
                )}
              </div>
            </div>

            {/* Card 3: Player Armory & Crate Engine Swaps */}
            <div className="cyber-card cyber-card-glow-cyan rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-cyan-500/30">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-sm">
                      🧰
                    </div>
                    <div>
                      <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">TUNING ARMORY & ENGINE SWAPS</h3>
                      <p className="text-[10px] font-chakra text-cyan-300/80">Spare Stage-5 Parts · 5x Crate Engine Swaps</p>
                    </div>
                  </div>
                  <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 font-bold uppercase">
                    SWAP CRATES
                  </span>
                </div>

                <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
                  Stocks your player inventory with Stage-5 racing engine blocks, twin-turbos, racing camshafts, and sports coilover suspensions, plus 5x ready-to-drop crate engines and transmissions.
                </p>

                <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between text-zinc-400">
                    <span>Stage-5 Parts:</span>
                    <span className="text-cyan-400 font-bold">10x Each Component Stocked</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Swap Crates:</span>
                    <span className="text-cyan-400 font-bold">5x Engines · 5x Transmissions</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                <button
                  onClick={handleInjectTuningWarehouse}
                  disabled={anyPending}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-cyan-600 to-teal-600 hover:from-cyan-500 hover:to-teal-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_20px_rgba(6,182,212,0.25)]"
                >
                  {injectCustomPerk.isPending ? (
                    <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> STOCKING ARMORY...</span>
                  ) : "🧰 STOCK TUNING ARMORY & CRATE SWAPS"}
                </button>
                {results.inject_tuning_warehouse && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_tuning_warehouse.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.inject_tuning_warehouse.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    {results.inject_tuning_warehouse.msg}
                  </div>
                )}
              </div>
            </div>

            {/* Card 4: Secret Event Collectables & Map Trophies */}
            <div className="cyber-card cyber-card-glow-orange rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-orange-500/30">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-orange-500/10 border border-orange-500/30 flex items-center justify-center text-sm">
                      🎃
                    </div>
                    <div>
                      <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">SECRET EVENT COLLECTABLES</h3>
                      <p className="text-[10px] font-chakra text-orange-300/80">Halloween 2026 · First Event Secret Trophies</p>
                    </div>
                  </div>
                  <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-orange-500/20 text-orange-300 border border-orange-500/30 font-bold uppercase">
                    ALL TROPHIES
                  </span>
                </div>

                <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
                  Automatically finds and marks all hidden holiday pumpkins, secret tokens, and map trophies across Sunset City, Industrial, and Mountain as collected.
                </p>

                <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between text-zinc-400">
                    <span>Halloween 2026:</span>
                    <span className="text-orange-400 font-bold">All 10 Pumpkins Collected</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>First Event:</span>
                    <span className="text-orange-400 font-bold">All 10 Secret Trophies Claimed</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                <button
                  onClick={handleInjectEventCollectables}
                  disabled={anyPending}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-orange-600 to-amber-600 hover:from-orange-500 hover:to-amber-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_20px_rgba(249,115,22,0.25)]"
                >
                  {injectCustomPerk.isPending ? (
                    <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> CLAIMING EVENT TROPHIES...</span>
                  ) : "🎃 UNLOCK ALL SECRET MAP TROPHIES"}
                </button>
                {results.inject_event_collectables && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_event_collectables.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.inject_event_collectables.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    {results.inject_event_collectables.msg}
                  </div>
                )}
              </div>
            </div>

            {/* Card 5: Instant Business Delivery Timers */}
            <div className="cyber-card cyber-card-glow-purple rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-purple-500/30">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-purple-500/10 border border-purple-500/30 flex items-center justify-center text-sm">
                      ⏱️
                    </div>
                    <div>
                      <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">INSTANT BUSINESS DELIVERIES</h3>
                      <p className="text-[10px] font-chakra text-purple-300/80">Zero Cooldown Timers · Car & Part Deliveries</p>
                    </div>
                  </div>
                  <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 border border-purple-500/30 font-bold uppercase">
                    0 COOLDOWN
                  </span>
                </div>

                <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
                  Bypasses the 12–24 hour waiting periods on low, middle, and high car and part delivery contracts, letting you collect instant cash and gold business payouts.
                </p>

                <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between text-zinc-400">
                    <span>Car Deliveries:</span>
                    <span className="text-purple-400 font-bold">Low / Mid / High Timer Reset</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Part Deliveries:</span>
                    <span className="text-purple-400 font-bold">Instant Payout Available</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                <button
                  onClick={handleInjectBusinessDeliveries}
                  disabled={anyPending}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_20px_rgba(168,85,247,0.25)]"
                >
                  {injectCustomPerk.isPending ? (
                    <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> RESETTING DELIVERY TIMERS...</span>
                  ) : "⏱️ RESET BUSINESS DELIVERY TIMERS"}
                </button>
                {results.inject_business_deliveries && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_business_deliveries.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.inject_business_deliveries.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    {results.inject_business_deliveries.msg}
                  </div>
                )}
              </div>
            </div>

            {/* Card 6: 100L Fuel & Nitro Fleet Overclock */}
            <div className="cyber-card cyber-card-glow-rose rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-rose-500/30">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-center text-sm">
                      ⛽
                    </div>
                    <div>
                      <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">FLEET TANK OVERCLOCK</h3>
                      <p className="text-[10px] font-chakra text-rose-300/80">100L Fuel · 100L Nitro · 0 Engine Wear</p>
                    </div>
                  </div>
                  <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30 font-bold uppercase">
                    100L OVERCLOCK
                  </span>
                </div>

                <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
                  Overclocks every single car in your account garage with 100L maximum fuel tanks, 100L super nitro bottles, and eliminates engine wear and repair limits.
                </p>

                <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between text-zinc-400">
                    <span>Fuel & Nitro Tanks:</span>
                    <span className="text-rose-400 font-bold">100L Max Capacity (All Cars)</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Engine Durability:</span>
                    <span className="text-rose-400 font-bold">100% Mint · 0% Wear</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                <button
                  onClick={handleInjectFleetOverclock}
                  disabled={anyPending}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-rose-600 to-pink-600 hover:from-rose-500 hover:to-pink-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_20px_rgba(244,63,94,0.25)]"
                >
                  {injectCustomPerk.isPending ? (
                    <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> OVERCLOCKING FLEET...</span>
                  ) : "⛽ OVERCLOCK ALL CARS WITH 100L FUEL & NITRO"}
                </button>
                {results.inject_fleet_overclock && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_fleet_overclock.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.inject_fleet_overclock.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    {results.inject_fleet_overclock.msg}
                  </div>
                )}
              </div>
            </div>

            {/* Card 7: Story & Career Quests Auto-Complete */}
            <div className="cyber-card cyber-card-glow-emerald rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-emerald-500/30">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-sm">
                      📜
                    </div>
                    <div>
                      <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">CAREER & STORY QUESTS</h3>
                      <p className="text-[10px] font-chakra text-emerald-300/80">All Story Progression Quests Completed</p>
                    </div>
                  </div>
                  <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold uppercase">
                    ALL QUESTS
                  </span>
                </div>

                <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
                  Marks all intro, prologue, and story career quests as completed with rewards collected, eliminating tutorial popups and unlocking career gates.
                </p>

                <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between text-zinc-400">
                    <span>Story Quests:</span>
                    <span className="text-emerald-400 font-bold">Intro & Career 100% Completed</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Quest Rewards:</span>
                    <span className="text-emerald-400 font-bold">All XP & Bonuses Collected</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                <button
                  onClick={handleInjectQuestsComplete}
                  disabled={anyPending}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_20px_rgba(168,85,247,0.25)]"
                >
                  {injectCustomPerk.isPending ? (
                    <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> COMPLETING QUESTS...</span>
                  ) : "📜 AUTO-COMPLETE ALL CAREER & STORY QUESTS"}
                </button>
                {results.inject_quests_complete && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_quests_complete.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.inject_quests_complete.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    {results.inject_quests_complete.msg}
                  </div>
                )}
              </div>
            </div>

            {/* Card 8: Syndicate Vault, Paints & Rental Slots */}
            <div className="cyber-card cyber-card-glow-amber rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-amber-500/30">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-sm">
                      👑
                    </div>
                    <div>
                      <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">SYNDICATE VAULT & PAINTS</h3>
                      <p className="text-[10px] font-chakra text-amber-300/80">10x Paint Presets · Driver Suits · 8x Rental Slots</p>
                    </div>
                  </div>
                  <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 font-bold uppercase">
                    SYNDICATE BOSS
                  </span>
                </div>

                <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
                  Unlocks 10 custom candy & chrome paint recipes in your paint booth, unlocks pro carbon helmets and racing suits, conquers all 20 club bosses with 50K rep, and activates 8 car rental slots for passive income.
                </p>

                <div className="p-3 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between text-zinc-400">
                    <span>Custom Paint Presets:</span>
                    <span className="text-amber-400 font-bold">10 Saved Palettes (Candy/Chrome)</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Driver Suits & Helmets:</span>
                    <span className="text-amber-400 font-bold">Carbon Helmets & Pro Suits</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Club Boss Dominance:</span>
                    <span className="text-amber-400 font-bold">All 20 Clubs 100% Conquered</span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Car Rental Slots:</span>
                    <span className="text-amber-400 font-bold">8 Slots Active (Passive Cash)</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                <button
                  onClick={handleInjectSyndicateVault}
                  disabled={anyPending}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-amber-600 via-orange-600 to-amber-500 hover:from-amber-500 hover:to-orange-500 text-black font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_20px_rgba(245,158,11,0.25)]"
                >
                  {injectCustomPerk.isPending ? (
                    <span className="flex items-center justify-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> UNLOCKING SYNDICATE VAULT...</span>
                  ) : "👑 UNLOCK SYNDICATE VAULT, PAINTS & RENTALS"}
                </button>
                {results.inject_syndicate_vault && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_syndicate_vault.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.inject_syndicate_vault.ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertCircle className="w-3.5 h-3.5" />}
                    {results.inject_syndicate_vault.msg}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── TUNING STUDIO & PROFILE LAB TIER SECTION ── */}
      {activeTier === "tuning" && (
        <div className="space-y-4">
          {/* Tuning Studio Hero Banner */}
          <div className="cyber-card rounded-3xl p-5 sm:p-6 border-2 border-sky-400/50 bg-gradient-to-br from-sky-950/40 via-zinc-950 to-emerald-950/35 shadow-[0_0_40px_rgba(56,189,248,0.22)] space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-sky-500/30">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-sky-500/20 border border-sky-400/50 flex items-center justify-center text-sky-300 shadow-[0_0_18px_rgba(56,189,248,0.35)]">
                  <Gauge className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-gaming font-black text-white tracking-wider uppercase flex flex-wrap items-center gap-2">
                    <span>PRO DYNO & SELF-TUNING STUDIO</span>
                    <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-sky-500/25 text-sky-300 border border-sky-400/40 font-bold uppercase">
                      {catalogEngines.length || 108} ENGINES · 5 AUTO-TUNES · NRE-SAFE
                    </span>
                  </h3>
                  <p className="text-xs font-chakra text-sky-200/75">
                    Swap Engines · Upgrade Individual Categories · Select Tire Compounds · Axiom Auto-Tune (Drifting / Racing / Drag / Touge / Balanced)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={fetchProfile}
                disabled={loadingProfile}
                className="px-3 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/40 text-sky-300 text-[11px] font-mono font-bold flex items-center gap-1.5 transition-all cursor-pointer shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingProfile ? "animate-spin" : ""}`} />
                REFRESH GARAGE ({profile?.cars_list?.length || profile?.cars || 0})
              </button>
            </div>

            {/* Target Car Picker */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-[11px] font-gaming font-bold text-sky-300 uppercase tracking-wider flex items-center gap-1.5">
                  <Car className="w-3.5 h-3.5" /> 1. SELECT TARGET CAR(S) TO BUILD & TUNE
                </label>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setTuneTargetCarId("__CURRENT__")}
                    className={`px-3 py-1.5 rounded-xl text-[11px] font-mono font-bold border transition-all cursor-pointer flex items-center gap-2 ${
                      tuneTargetCarId === "__CURRENT__"
                        ? "bg-sky-500 text-black border-sky-300 shadow-[0_0_15px_rgba(56,189,248,0.45)]"
                        : "bg-zinc-900/80 text-zinc-300 border-zinc-700 hover:border-sky-400/50"
                    }`}
                  >
                    {resolveCarVisual(profile?.current_car).image && (
                      <img
                        src={resolveCarVisual(profile?.current_car).image}
                        alt={resolveCarVisual(profile?.current_car).name}
                        className="w-6 h-4 rounded object-cover border border-black/30"
                      />
                    )}
                    <span>🎯 Active: {profile?.current_car_name || resolveCarVisual(profile?.current_car).name || "Auto"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTuneTargetCarId("__ALL__")}
                    className={`px-3 py-1.5 rounded-xl text-[11px] font-mono font-bold border transition-all cursor-pointer ${
                      tuneTargetCarId === "__ALL__"
                        ? "bg-emerald-500 text-black border-emerald-300 shadow-[0_0_15px_rgba(16,185,129,0.45)]"
                        : "bg-zinc-900/80 text-zinc-300 border-zinc-700 hover:border-emerald-400/50"
                    }`}
                  >
                    🌐 Entire Garage ({profile?.cars_list?.length || 0} Cars)
                  </button>
                </div>
              </div>

              {profile?.cars_list && profile.cars_list.length > 0 && (
                <input
                  type="text"
                  value={garageSearch}
                  onChange={(e) => setGarageSearch(e.target.value)}
                  placeholder="Filter your garage by real car name, brand, or code (e.g. Supra, BMW, Skyline, Porsche)..."
                  className="w-full px-3.5 py-2 rounded-xl bg-zinc-900/90 border border-zinc-700/80 text-xs font-mono text-white placeholder:text-zinc-500"
                />
              )}

              {/* Live Garage Car Inspector Cards with Photos & Real Car Names */}
              {profile?.cars_list && profile.cars_list.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5 max-h-80 overflow-y-auto pr-1">
                  {filteredGarageCars.map((c) => {
                    const isSelected = tuneTargetCarId === String(c.id);
                    const isCurrent = String(c.id) === String(profile.current_car_id || "");
                    const vis = resolveCarVisual(c.descId, c);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setTuneTargetCarId(String(c.id))}
                        className={`p-2 rounded-2xl border text-left transition-all cursor-pointer flex flex-col gap-2 overflow-hidden ${
                          isSelected
                            ? "bg-sky-500/20 border-sky-400 shadow-[0_0_18px_rgba(56,189,248,0.35)]"
                            : "bg-zinc-900/80 border-zinc-800 hover:border-zinc-600"
                        }`}
                      >
                        <div className="relative w-full h-24 rounded-xl overflow-hidden bg-zinc-950 border border-white/10">
                          {vis.image ? (
                            <img
                              src={vis.image}
                              alt={vis.name}
                              loading="lazy"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-zinc-600">
                              <Car className="w-8 h-8" />
                            </div>
                          )}
                          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent" />
                          <div className="absolute top-1.5 left-1.5 flex items-center gap-1">
                            <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-black/75 text-sky-300 border border-sky-400/30">
                              {vis.brand}{vis.year ? ` '${vis.year.slice(-2)}` : ""}
                            </span>
                          </div>
                          <div className="absolute top-1.5 right-1.5 flex items-center gap-1">
                            {isCurrent && (
                              <span className="text-[8px] font-mono px-1.5 py-0.5 rounded bg-amber-500 text-black font-bold">
                                ACTIVE
                              </span>
                            )}
                            {c.hasSelfTune && (
                              <span className="text-[8px] font-mono px-1.5 py-0.5 rounded bg-emerald-500 text-black font-bold">
                                TUNED
                              </span>
                            )}
                          </div>
                          <div className="absolute bottom-1.5 left-2 right-2">
                            <div className="text-xs font-gaming font-bold text-white truncate drop-shadow">
                              {vis.name}
                            </div>
                          </div>
                        </div>

                        <div className="px-1 space-y-0.5">
                          <div className="text-[10px] font-mono text-zinc-400 truncate">
                            Eng: <span className="text-sky-300 font-bold">{c.engineLabel || (c.engineId ? c.engineId.replace(/^engine_/, "") : "Stock")}</span>
                          </div>
                          <div className="flex items-center justify-between text-[9px] font-mono text-zinc-500">
                            <span>{c.drivetrain ? c.drivetrain.replace("transmission_gear_drive_", "").replace("_stock", "").toUpperCase() : "STOCK"} · {c.tireSet ? c.tireSet.replace("wheel_tires_set_", "Tire S") : "Stock"}</span>
                            <span>{c.descId}</span>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="p-3 rounded-2xl bg-black/50 border border-zinc-800 text-xs font-mono text-zinc-400">
                  Tip: Click "REFRESH GARAGE" to inspect every car in your garage with photos &amp; real car names, or leave 🎯 Active Car selected.
                </div>
              )}
            </div>

            {/* Axiom Master Action Bar */}
            <div className="pt-2 flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between border-t border-sky-500/25">
              <div className="text-[11px] font-mono text-zinc-300 space-y-1 flex-1 min-w-0">
                <div>
                  Target: <span className="text-sky-300 font-bold">{tuneTargetCarId === "__CURRENT__" ? "Active Car" : tuneTargetCarId === "__ALL__" ? "ALL Garage Cars" : `Car #${tuneTargetCarId}`}</span>
                  {" · "}Engine: <span className="text-amber-300 font-bold">{selectedEngineId ? selectedEngineId.replace(/^engine_/, "").toUpperCase() : "Keep Current"}</span>
                  {" · "}Self-Tune: <span className="text-emerald-300 font-bold">{selectedSelfTune ? selectedSelfTune.toUpperCase() : "None"}</span>
                </div>
                <div className="text-zinc-500 text-[10px]">
                  Categories ({selectedUpgradeCats.length}): {selectedUpgradeCats.join(", ") || "None"}
                  {selectedTireSet ? ` · Tire: ${selectedTireSet}` : ""}
                  {selectedDrivetrain ? ` · Drive: ${selectedDrivetrain.toUpperCase()}` : ""}
                </div>
              </div>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                <select
                  value={selectedSelfTune}
                  onChange={(e) => setSelectedSelfTune(e.target.value as any)}
                  className="px-3 py-3 rounded-2xl bg-zinc-900 border border-emerald-500/50 text-xs font-mono font-bold text-emerald-300 cursor-pointer"
                >
                  <option value="">Self-Tune: Off (None)</option>
                  <option value="drifting">🔥 Self-Tune: Drifting Pro</option>
                  <option value="racing">🏁 Self-Tune: Racing Time-Attack</option>
                  <option value="drag">🚀 Self-Tune: Drag / Top Speed</option>
                  <option value="touge">⛰️ Self-Tune: Touge Club Grip</option>
                  <option value="balanced">⚖️ Self-Tune: Balanced Street</option>
                </select>
                <button
                  type="button"
                  onClick={() => runTuneStudio()}
                  disabled={anyPending}
                  className="px-6 py-3.5 rounded-2xl font-gaming font-black text-xs sm:text-sm tracking-wider uppercase bg-gradient-to-r from-sky-500 via-cyan-400 to-emerald-400 hover:from-sky-400 hover:to-emerald-300 text-black disabled:opacity-40 transition-all shadow-[0_0_25px_rgba(56,189,248,0.45)] cursor-pointer shrink-0"
                >
                  {injectCustomPerk.isPending ? (
                    <span className="flex items-center justify-center gap-2"><RefreshCw className="w-4 h-4 animate-spin" /> SYNCING DYNO BUILD...</span>
                  ) : `🚀 APPLY BUILD${selectedSelfTune ? ` (${selectedSelfTune.toUpperCase()})` : ""}`}
                </button>
              </div>
            </div>
            {results.tune_studio && (
              <div className={`flex items-center gap-2 text-xs font-mono p-3 rounded-2xl border ${results.tune_studio.ok ? "bg-emerald-500/10 border-emerald-500/40 text-emerald-300" : "bg-red-500/10 border-red-500/40 text-red-400"}`}>
                {results.tune_studio.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
                <span>{results.tune_studio.msg}</span>
              </div>
            )}
          </div>

          {/* 3-Column Modular Car Tuning Studio */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Column 1: AXIOM SELF-TUNING (Drifting / Racing / Balanced) */}
            <div className="cyber-card rounded-3xl p-5 space-y-4 border border-emerald-500/35 bg-gradient-to-b from-emerald-950/20 to-zinc-950 flex flex-col justify-between">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center text-emerald-400">
                      <Sliders className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-xs font-gaming font-bold text-white uppercase tracking-wider">AXIOM SELF-TUNING DYNO</h4>
                      <p className="text-[10px] font-chakra text-emerald-300/80">Physics stat_tunes calibrated like a pro mechanic</p>
                    </div>
                  </div>
                </div>

                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                  {[
                    {
                      id: "drifting" as const,
                      title: "🔥 DRIFTING PRO TUNE (CAR-ADAPTIVE)",
                      badge: "LIGHTWEIGHT + WELDED",
                      color: "border-orange-500/60 bg-orange-500/15 text-orange-200",
                      specs: "-75/-95kg Mass Strip · Low F / High R Tire PSI · Ackermann -50 · -5°/0° Camber · Welded Diff · Stage-5 Engine & Nitro"
                    },
                    {
                      id: "racing" as const,
                      title: "🏁 RACING TIME-ATTACK (CAR-ADAPTIVE)",
                      badge: "GRIP + AERO + AWD/RWD",
                      color: "border-sky-500/60 bg-sky-500/15 text-sky-200",
                      specs: "Max Lightweight · +3 F/R Aero · Grip Race PSI & Semi-Slicks · 4000Nm Brakes · 2-Way Clutch LSD · Chassis Springs"
                    },
                    {
                      id: "drag" as const,
                      title: "🚀 DRAG / TOP SPEED (CAR-ADAPTIVE)",
                      badge: "SPRINT + LAUNCH BITE",
                      color: "border-rose-500/60 bg-rose-500/15 text-rose-200",
                      specs: "-95kg Mass Strip · Low Aero Drag · Soft Rear Launch PSI · Hard Launch Diff · Long High-Speed Gears + Nitro"
                    },
                    {
                      id: "touge" as const,
                      title: "⛰️ TOUGE / CLUB GRIP (CAR-ADAPTIVE)",
                      badge: "CORNER ATTACK",
                      color: "border-indigo-500/60 bg-indigo-500/15 text-indigo-200",
                      specs: "Lightweight Turn-In · Close Switchback Gears · +10° Lock · Ackermann -25 · 4000Nm Brakes · Chassis ARBs"
                    },
                    {
                      id: "balanced" as const,
                      title: "⚖️ BALANCED STREET (CAR-ADAPTIVE)",
                      badge: "DAILY + CLUB",
                      color: "border-emerald-500/60 bg-emerald-500/15 text-emerald-200",
                      specs: "Lightweight Street Strip · Clean Midrange ECU · Predictable 2-Way Diff · Balanced Street/Track Tire PSI"
                    },
                  ].map((mode) => {
                    const active = selectedSelfTune === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => setSelectedSelfTune(active ? "" : mode.id)}
                        className={`w-full p-2.5 rounded-2xl border text-left transition-all cursor-pointer space-y-1 ${
                          active ? `${mode.color} shadow-[0_0_20px_rgba(16,185,129,0.2)]` : "bg-zinc-900/60 border-zinc-800 text-zinc-300 hover:border-zinc-600"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-gaming font-bold">{mode.title}</span>
                          <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-black/50 border border-white/10">{mode.badge}</span>
                        </div>
                        <p className="text-[10px] font-mono opacity-80 leading-relaxed">{mode.specs}</p>
                      </button>
                    );
                  })}
                </div>

                {/* Auto-upgrade toggle + Tire & Drivetrain */}
                <label className="flex items-center justify-between p-2.5 rounded-xl bg-zinc-900/70 border border-zinc-800 cursor-pointer">
                  <span className="text-[11px] font-chakra text-zinc-300">Auto-upgrade required parts to Pro/S5 so all sliders unlock</span>
                  <input
                    type="checkbox"
                    checked={autoUpgradeForSelfTune}
                    onChange={(e) => setAutoUpgradeForSelfTune(e.target.checked)}
                    className="accent-emerald-400 w-4 h-4 cursor-pointer"
                  />
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Tire Compound</label>
                    <select
                      value={selectedTireSet}
                      onChange={(e) => setSelectedTireSet(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-[11px] font-mono text-white"
                    >
                      <option value="">Keep Existing Tire</option>
                      {catalogTireSets.map(t => (
                        <option key={t.id} value={t.id}>{t.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Drivetrain Swap</label>
                    <select
                      value={selectedDrivetrain}
                      onChange={(e) => setSelectedDrivetrain(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-[11px] font-mono text-white"
                    >
                      <option value="">Keep Drivetrain</option>
                      <option value="rwd">RWD (Drift / Rear)</option>
                      <option value="awd">AWD (Track Grip)</option>
                      <option value="fwd">FWD (Front Drive)</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  disabled={anyPending || !selectedSelfTune}
                  onClick={() => runTuneStudio({
                    engineId: "",
                    upgradeCategories: [],
                    selfTune: selectedSelfTune,
                    tireSet: selectedTireSet || undefined,
                    drivetrain: selectedDrivetrain || undefined,
                  })}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-black font-gaming font-black text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer"
                >
                  🎛️ APPLY SELECTED SELF-TUNE ({selectedSelfTune ? selectedSelfTune.toUpperCase() : "PICK MODE"})
                </button>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                  {[
                    { id: "drifting" as const, label: "🔥 Drift", cls: "bg-orange-500/20 border-orange-500/40 text-orange-300 hover:bg-orange-500/30" },
                    { id: "racing" as const, label: "🏁 Racing", cls: "bg-sky-500/20 border-sky-500/40 text-sky-300 hover:bg-sky-500/30" },
                    { id: "drag" as const, label: "🚀 Drag", cls: "bg-rose-500/20 border-rose-500/40 text-rose-300 hover:bg-rose-500/30" },
                    { id: "touge" as const, label: "⛰️ Touge", cls: "bg-indigo-500/20 border-indigo-500/40 text-indigo-300 hover:bg-indigo-500/30" },
                    { id: "balanced" as const, label: "⚖️ Street", cls: "bg-emerald-500/20 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/30" },
                  ].map((q) => (
                    <button
                      key={q.id}
                      type="button"
                      disabled={anyPending}
                      onClick={() => {
                        setSelectedSelfTune(q.id);
                        runTuneStudio({
                          engineId: "",
                          upgradeCategories: [],
                          selfTune: q.id,
                          tireSet: selectedTireSet || undefined,
                          drivetrain: selectedDrivetrain || undefined,
                        });
                      }}
                      className={`py-2 px-2 rounded-xl border text-[10px] font-gaming font-bold uppercase transition-all disabled:opacity-40 cursor-pointer ${q.cls}`}
                    >
                      {q.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Column 2: ENGINE SWAP STUDIO (103 Verified Engines by Category) */}
            <div className="cyber-card rounded-3xl p-5 space-y-3.5 border border-amber-500/35 bg-gradient-to-b from-amber-950/20 to-zinc-950 flex flex-col justify-between">
              <div className="space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center text-amber-400">
                      <Cog className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-xs font-gaming font-bold text-white uppercase tracking-wider">ENGINE SWAP STUDIO</h4>
                      <p className="text-[10px] font-chakra text-amber-300/80">{catalogEngines.length} Authentic Donor Engine Stacks</p>
                    </div>
                  </div>
                  {selectedEngineId && (
                    <button
                      type="button"
                      onClick={() => setSelectedEngineId("")}
                      className="text-[10px] font-mono text-zinc-400 hover:text-white underline cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>

                {/* Engine Category Pills */}
                <div className="flex flex-wrap gap-1">
                  {[
                    { k: "all", l: "ALL" },
                    { k: "jdm", l: "🇯🇵 JDM" },
                    { k: "euro", l: "🇩🇪 EURO" },
                    { k: "muscle", l: "🇺🇸 V8/MUSCLE" },
                    { k: "supercar", l: "🏎️ SUPER" },
                    { k: "other", l: "📦 OTHER" },
                  ].map(cat => (
                    <button
                      key={cat.k}
                      type="button"
                      onClick={() => setTuneEngineCat(cat.k)}
                      className={`px-2 py-1 rounded-lg text-[10px] font-mono font-bold border cursor-pointer transition-all ${
                        tuneEngineCat === cat.k
                          ? "bg-amber-500 text-black border-amber-300"
                          : "bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-white"
                      }`}
                    >
                      {cat.l}
                    </button>
                  ))}
                </div>

                <input
                  type="text"
                  value={tuneEngineSearch}
                  onChange={(e) => setTuneEngineSearch(e.target.value)}
                  placeholder="Search engine (e.g. 2jz, m5, r35, aventador)..."
                  className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs font-mono text-white placeholder:text-zinc-500"
                />

                {/* Engine Picker List with Donor Car Photos & Names */}
                <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
                  {filteredCatalogEngines.map(eng => {
                    const active = selectedEngineId === eng.id;
                    const thumb = eng.sourceCarImage || resolveCarVisual(eng.sourceCar).image;
                    const donorName = eng.sourceCarName || resolveCarVisual(eng.sourceCar).name;
                    return (
                      <button
                        key={eng.id}
                        type="button"
                        onClick={() => setSelectedEngineId(active ? "" : eng.id)}
                        className={`w-full p-2 rounded-xl border text-left transition-all cursor-pointer flex items-center justify-between gap-2.5 ${
                          active
                            ? "bg-amber-500/20 border-amber-400 text-white shadow-[0_0_12px_rgba(245,158,11,0.3)]"
                            : "bg-zinc-900/60 border-zinc-800 text-zinc-300 hover:border-zinc-600"
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {thumb ? (
                            <img
                              src={thumb}
                              alt={donorName}
                              loading="lazy"
                              className="w-12 h-9 rounded-lg object-cover border border-white/10 shrink-0"
                            />
                          ) : (
                            <div className="w-12 h-9 rounded-lg bg-zinc-950 border border-zinc-800 flex items-center justify-center shrink-0">
                              <Cog className="w-4 h-4 text-amber-400" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="text-[11px] font-gaming font-bold truncate">{eng.label}</div>
                            <div className="text-[9px] font-mono text-zinc-400 truncate">From: {donorName}</div>
                          </div>
                        </div>
                        <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-black/50 text-amber-300 border border-amber-500/30 shrink-0">
                          {eng.partsCount} upg
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="button"
                disabled={anyPending || !selectedEngineId}
                onClick={() => runTuneStudio({ engineId: selectedEngineId, upgradeCategories: [], selfTune: "" })}
                className="w-full py-3 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-black font-gaming font-black text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer"
              >
                🔧 SWAP ENGINE NOW ({selectedEngineId ? selectedEngineId.replace(/^engine_/, "").toUpperCase() : "SELECT ENGINE"})
              </button>
            </div>

            {/* Column 3: PART UPGRADE CATEGORIES */}
            <div className="cyber-card rounded-3xl p-5 space-y-3.5 border border-purple-500/35 bg-gradient-to-b from-purple-950/20 to-zinc-950 flex flex-col justify-between">
              <div className="space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-purple-500/15 border border-purple-500/40 flex items-center justify-center text-purple-400">
                      <Layers className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-xs font-gaming font-bold text-white uppercase tracking-wider">UPGRADE CATEGORIES</h4>
                      <p className="text-[10px] font-chakra text-purple-300/80">Max Verified Stage Parts Without Wiping Paint</p>
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  {[
                    { id: "engine", title: "⚡ Engine Internals", desc: "Block S4 · Cams S9 · Head S8 · ECU S9 · Intake S7 · Turbo S4 · Nitro S2" },
                    { id: "body", title: "🪶 Body & Aero", desc: "Weight Reduction S5 · Front & Rear Aero S5 · Fuel Tank S5" },
                    { id: "transmission", title: "⚙️ Transmission & Diff", desc: "Sequential Gearbox S5 · Clutch S5 · 2-Way Clutch LSD" },
                    { id: "suspension", title: "🔩 Suspension & Brakes", desc: "Springs/Shocks/Arms/Stabs S5 · Racing Brakes S4" },
                    { id: "wheels", title: "🛞 Wheels, Spacers & Tires", desc: "Wide Spacers S9 · High-Grip Tyres S14 · Selected Compound" },
                  ].map(cat => {
                    const checked = selectedUpgradeCats.includes(cat.id);
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => toggleUpgradeCategory(cat.id)}
                        className={`w-full p-2.5 rounded-2xl border text-left transition-all cursor-pointer flex items-start gap-2.5 ${
                          checked ? "bg-purple-500/15 border-purple-400 text-white" : "bg-zinc-900/60 border-zinc-800 text-zinc-400 hover:border-zinc-600"
                        }`}
                      >
                        <div className={`w-4 h-4 mt-0.5 rounded flex items-center justify-center border text-[10px] shrink-0 ${
                          checked ? "bg-purple-500 border-purple-300 text-black font-bold" : "border-zinc-600"
                        }`}>
                          {checked ? "✓" : ""}
                        </div>
                        <div>
                          <div className="text-[11px] font-gaming font-bold">{cat.title}</div>
                          <div className="text-[9px] font-mono opacity-80">{cat.desc}</div>
                        </div>
                      </button>
                    );
                  })}

                  <label className="flex items-center justify-between p-2.5 rounded-xl bg-zinc-900/70 border border-zinc-800 cursor-pointer">
                    <span className="text-[11px] font-chakra text-zinc-300">Refill 100L Gas & Nitro + Zero Engine Wear</span>
                    <input
                      type="checkbox"
                      checked={overclockTankInTune}
                      onChange={(e) => setOverclockTankInTune(e.target.checked)}
                      className="accent-purple-400 w-4 h-4 cursor-pointer"
                    />
                  </label>
                </div>
              </div>

              <button
                type="button"
                disabled={anyPending || selectedUpgradeCats.length === 0}
                onClick={() => runTuneStudio({ engineId: "", selfTune: "" })}
                className="w-full py-3 rounded-xl bg-gradient-to-r from-purple-600 to-fuchsia-600 hover:from-purple-500 hover:to-fuchsia-500 text-white font-gaming font-black text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer"
              >
                ⬆️ UPGRADE SELECTED CATEGORIES ({selectedUpgradeCats.length})
              </button>
            </div>
          </div>

          {/* 🌈 NEON, PAINT & VISUAL STYLING LAB */}
          <div className="cyber-card rounded-3xl p-5 sm:p-6 border-2 border-fuchsia-500/45 bg-gradient-to-br from-fuchsia-950/30 via-zinc-950 to-cyan-950/25 shadow-[0_0_35px_rgba(217,70,239,0.2)] space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-fuchsia-500/30">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-fuchsia-500/20 border border-fuchsia-400/50 flex items-center justify-center text-fuchsia-300">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-gaming font-black text-white tracking-wider uppercase flex flex-wrap items-center gap-2">
                    <span>🌈 NEON, PAINT &amp; SHOWCAR STYLING LAB</span>
                    <span className="text-[9px] font-mono px-2 py-0.5 rounded-full bg-fuchsia-500/20 text-fuchsia-300 border border-fuchsia-400/40 font-bold uppercase">
                      {tuneTargetCarId === "__CURRENT__" ? "MASTER: ACTIVE CAR" : tuneTargetCarId === "__ALL__" ? "ALL CARS (MASTER #1 -> COPY)" : `MASTER: CAR #${tuneTargetCarId}`}
                    </span>
                  </h3>
                  <p className="text-xs font-chakra text-fuchsia-200/75">
                    3-Way Underglow Neons · Candy/Chrome Paint · Drift Tire Smoke · Headlight/Glass Tints · Wheel Rims &amp; Calipers · Flames &amp; Event Plates
                  </p>
                </div>
              </div>
              <label className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-zinc-900/80 border border-fuchsia-500/30 cursor-pointer shrink-0">
                <span className="text-[11px] font-mono font-bold text-fuchsia-300">3-Way Neon ON</span>
                <input
                  type="checkbox"
                  checked={styleNeonEnabled}
                  onChange={(e) => setStyleNeonEnabled(e.target.checked)}
                  className="accent-fuchsia-400 w-4 h-4 cursor-pointer"
                />
              </label>
            </div>

            {/* 1-Click Showcar Visual Themes */}
            {stylingThemes.length > 0 && (
              <div className="space-y-1.5">
                <label className="text-[10px] font-mono text-fuchsia-300 uppercase tracking-wider font-bold block">
                  1-Click Pro Showcar Presets (Loads All Colors, Lights, Smoke, Flames &amp; Plate)
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                  {stylingThemes.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => applyShowcarTheme(t)}
                      className="p-2.5 rounded-2xl bg-zinc-900/80 hover:bg-zinc-800 border border-zinc-700 hover:border-fuchsia-400/60 text-left transition-all cursor-pointer space-y-1.5"
                    >
                      <div className="text-[11px] font-gaming font-bold text-white truncate">{t.name}</div>
                      <div className="flex items-center gap-1">
                        <span className="w-4 h-4 rounded-full border border-white/30" style={{ backgroundColor: t.bodyColor }} title="Body Paint" />
                        <span className="w-4 h-4 rounded-full border border-white/30" style={{ backgroundColor: t.neonMain }} title="Neon Primary" />
                        <span className="w-4 h-4 rounded-full border border-white/30" style={{ backgroundColor: t.neonSecondary }} title="Neon Secondary" />
                        <span className="w-4 h-4 rounded-full border border-white/30" style={{ backgroundColor: t.caliperColor }} title="Caliper" />
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Color Pickers Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
              {[
                { label: "Neon Primary", val: styleNeonMain, set: setStyleNeonMain },
                { label: "Neon 2nd Glow", val: styleNeonSecondary, set: setStyleNeonSecondary },
                { label: "Drift Smoke", val: styleSmokeColor, set: setStyleSmokeColor },
                { label: "Headlights", val: styleHeadlightColor, set: setStyleHeadlightColor },
                { label: "Tail Tint", val: styleTailColor, set: setStyleTailColor },
                { label: "Body Paint", val: styleBodyColor, set: setStyleBodyColor },
                { label: "Rim Lip", val: styleRimColor, set: setStyleRimColor },
                { label: "Brake Caliper", val: styleCaliperColor, set: setStyleCaliperColor },
              ].map((cp) => (
                <div key={cp.label} className="p-2 rounded-2xl bg-zinc-900/75 border border-zinc-800 space-y-1">
                  <span className="text-[10px] font-mono text-zinc-400 block truncate">{cp.label}</span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="color"
                      value={cp.val.slice(0, 7)}
                      onChange={(e) => cp.set(e.target.value.toUpperCase())}
                      className="w-7 h-7 rounded-lg bg-transparent border-0 cursor-pointer shrink-0"
                    />
                    <span className="text-[9px] font-mono text-zinc-300 truncate">{cp.val.slice(0, 7)}</span>
                  </div>
                </div>
              ))}
            </div>

            {/* Materials, Tints, Wheel Rims, Flames & License Plates (spacious 3-col layout so labels never truncate) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Body Paint Finish</label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={styleApplyBodyPaint}
                    onChange={(e) => setStyleApplyBodyPaint(e.target.checked)}
                    className="accent-fuchsia-400 w-4 h-4 cursor-pointer shrink-0"
                    title="Enable Body Repaint"
                  />
                  <select
                    value={styleBodyMaterial}
                    onChange={(e) => setStyleBodyMaterial(Number(e.target.value))}
                    className="w-full px-2.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-[11px] font-mono text-white"
                  >
                    <option value={1}>Gloss Factory</option>
                    <option value={3}>Matte Stealth</option>
                    <option value={4}>Satin Metallic</option>
                    <option value={6}>Candy / Pearl</option>
                    <option value={7}>Mirror Chrome</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Wheel Rim &amp; Tire Sidewall ({stylingWheelRims.length})</label>
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={styleRimId}
                    onChange={(e) => setStyleRimId(e.target.value)}
                    className="px-2 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-[10px] font-mono text-white"
                  >
                    <option value="">Keep Rims</option>
                    {stylingWheelRims.map(r => (
                      <option key={r} value={r}>{r}</option>
                    ))}
                  </select>
                  <select
                    value={styleTireSidewallId}
                    onChange={(e) => setStyleTireSidewallId(e.target.value)}
                    className="px-2 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-[10px] font-mono text-white"
                  >
                    <option value="">Keep Sidewall</option>
                    {stylingTireSidewalls.map(t => (
                      <option key={t.id} value={t.id}>{t.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Backfire + Nitro Flames</label>
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={styleBackfireId}
                    onChange={(e) => setStyleBackfireId(e.target.value)}
                    className="px-2 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-[10px] font-mono text-white"
                  >
                    {stylingBackfires.map(b => (
                      <option key={b} value={b}>BF #{b.split("_").pop()}</option>
                    ))}
                  </select>
                  <select
                    value={styleNitroId}
                    onChange={(e) => setStyleNitroId(e.target.value)}
                    className="px-2 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-[10px] font-mono text-white"
                  >
                    {stylingNitros.map(n => (
                      <option key={n} value={n}>N2O #{n.split("_").pop()}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Window Tint &amp; Brake Rotor</label>
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={styleWindowTint}
                    onChange={(e) => setStyleWindowTint(e.target.value)}
                    className="px-2 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-[10px] font-mono text-white"
                  >
                    <option value="#000000EA">Limo 95%</option>
                    <option value="#050510D8">Dark Smoke</option>
                    <option value="#00F0FF70">Ice Blue</option>
                    <option value="#FF007F70">Sakura Pink</option>
                    <option value="#FFFFFF10">Clear Glass</option>
                  </select>
                  <select
                    value={styleRotorId}
                    onChange={(e) => setStyleRotorId(e.target.value)}
                    className="px-2 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-[10px] font-mono text-white"
                  >
                    {[1, 2, 3, 4, 5].map(n => (
                      <option key={n} value={`brake_rotor_${n}`}>Rotor S{n}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Animated Neon &amp; License Plate</label>
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={styleAnimatedNeonId}
                    onChange={(e) => setStyleAnimatedNeonId(e.target.value)}
                    className="px-2 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-[10px] font-mono text-white"
                  >
                    {stylingAnimatedNeons.map(n => (
                      <option key={n.id} value={n.id}>{n.label}</option>
                    ))}
                  </select>
                  <select
                    value={stylePlateId}
                    onChange={(e) => setStylePlateId(e.target.value)}
                    className="px-2 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-[10px] font-mono text-white"
                  >
                    {stylingPlates.map(p => (
                      <option key={p.id} value={p.id}>{p.label}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* Interior Shifter & Steering Wheel Selectors */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Interior Pro Shifter ({stylingShifters.length})</label>
                <select
                  value={styleShifterId}
                  onChange={(e) => setStyleShifterId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-[11px] font-mono text-white"
                >
                  <option value="">Keep Current Shifter</option>
                  {stylingShifters.map(s => (
                    <option key={s.id} value={s.id}>{s.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Steering Wheel ({stylingSteeringWheels.length})</label>
                <select
                  value={styleSteeringId}
                  onChange={(e) => setStyleSteeringId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-[11px] font-mono text-white"
                >
                  <option value="">Keep Current Steering Wheel</option>
                  {stylingSteeringWheels.map(w => (
                    <option key={w.id} value={w.id}>{w.label}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-2 border-t border-fuchsia-500/25">
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-2 text-xs font-chakra text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={styleApplyRimPaint}
                    onChange={(e) => setStyleApplyRimPaint(e.target.checked)}
                    className="accent-fuchsia-400 w-4 h-4 cursor-pointer"
                  />
                  <span>Paint Rim Lip + Spokes + Struts</span>
                </label>
                <label className="flex items-center gap-2 text-xs font-chakra text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={styleCloneLivery}
                    onChange={(e) => setStyleCloneLivery(e.target.checked)}
                    className="accent-fuchsia-400 w-4 h-4 cursor-pointer"
                  />
                  <span>Also Clone Pro Vinyl Livery (if available)</span>
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={anyPending}
                  onClick={() => handleApplyStyleStudio(false)}
                  className="px-5 py-3 rounded-2xl bg-gradient-to-r from-fuchsia-600 via-pink-500 to-cyan-500 hover:from-fuchsia-500 hover:to-cyan-400 text-white font-gaming font-black text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_24px_rgba(217,70,239,0.45)] shrink-0"
                >
                  {injectCustomPerk.isPending || (carCycleJob?.status === "running" && carCycleJob.mode === "style_studio") ? (
                    <span className="flex items-center justify-center gap-2"><RefreshCw className="w-4 h-4 animate-spin" /> {carCycleJob?.status === "running" ? `FORGING ${carCycleJob.completed}/${carCycleJob.total || "?"}...` : "SYNCING SHOWCAR STYLE..."}</span>
                  ) : tuneTargetCarId === "__ALL__" ? "✨ MASTER FORGE ALL CARS" : "✨ APPLY NEONS, PAINT & VISUAL STYLING"}
                </button>
                {tuneTargetCarId !== "__ALL__" && (
                  <button
                    type="button"
                    disabled={anyPending}
                    onClick={() => handleApplyStyleStudio(true)}
                    className="px-4 py-3 rounded-2xl bg-gradient-to-r from-amber-500 via-orange-500 to-pink-500 hover:from-amber-400 hover:to-pink-400 text-black font-gaming font-black text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer shadow-[0_0_20px_rgba(245,158,11,0.35)] shrink-0"
                    title="Forge this car as Master #1 via v76 sync, then copy its exact styling & parts to every other car and Fast Restore sync"
                  >
                    👑 MASTER FORGE -&gt; COPY TO ALL CARS
                  </button>
                )}
              </div>
            </div>
            {results.style_studio && (
              <div className={`flex items-center gap-2 text-xs font-mono p-3 rounded-2xl border ${results.style_studio.ok ? "bg-emerald-500/10 border-emerald-500/40 text-emerald-300" : "bg-red-500/10 border-red-500/40 text-red-400"}`}>
                {results.style_studio.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
                <span>{results.style_studio.msg}</span>
              </div>
            )}
          </div>

          {/* 📐 STANCE & FITMENT LAB + 🅿️ AUTO-PARK + 🧹 CLEANER + 🧬 BUILD CLONER */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* #2 Stance & Fitment Sliders & Presets */}
            <div className="cyber-card rounded-3xl p-5 space-y-3.5 border border-sky-500/35 bg-gradient-to-b from-sky-950/20 to-zinc-950 flex flex-col justify-between">
              <div className="space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800">
                  <div>
                    <h4 className="text-xs font-gaming font-bold text-white uppercase tracking-wider">📐 STANCE &amp; WHEEL FITMENT LAB</h4>
                    <p className="text-[10px] font-chakra text-sky-300/80">
                      Camber · Slam Drop · Spacer Flush · Target: {tuneTargetCarId === "__CURRENT__" ? "ACTIVE CAR" : tuneTargetCarId === "__ALL__" ? "ALL CARS" : `CAR #${tuneTargetCarId}`}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {stancePresets.map((sp) => (
                    <button
                      key={sp.id}
                      type="button"
                      disabled={anyPending}
                      onClick={() => {
                        setStanceFrontCamber(sp.frontCamber);
                        setStanceRearCamber(sp.rearCamber);
                        setStanceDrop(sp.frontDrop);
                        setStanceSpacer(sp.frontSpacer);
                        const pw = session.password; void pw;
                        handleApplyStance(sp.id);
                      }}
                      className="p-2 rounded-xl bg-zinc-900 hover:bg-sky-500/20 border border-zinc-700 hover:border-sky-400 text-[10px] font-gaming font-bold text-white transition-all cursor-pointer"
                    >
                      {sp.name}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px] font-mono">
                  <div className="p-2 rounded-xl bg-black/50 border border-zinc-800">
                    <div className="text-zinc-400">F Camber: <span className="text-sky-300">{stanceFrontCamber}°</span></div>
                    <input type="range" min={-12} max={2} step={0.5} value={stanceFrontCamber} onChange={e => setStanceFrontCamber(Number(e.target.value))} className="w-full accent-sky-400 cursor-pointer" />
                  </div>
                  <div className="p-2 rounded-xl bg-black/50 border border-zinc-800">
                    <div className="text-zinc-400">R Camber: <span className="text-sky-300">{stanceRearCamber}°</span></div>
                    <input type="range" min={-12} max={2} step={0.5} value={stanceRearCamber} onChange={e => setStanceRearCamber(Number(e.target.value))} className="w-full accent-sky-400 cursor-pointer" />
                  </div>
                  <div className="p-2 rounded-xl bg-black/50 border border-zinc-800">
                    <div className="text-zinc-400">Height Drop: <span className="text-sky-300">{stanceDrop}</span></div>
                    <input type="range" min={-0.035} max={0.015} step={0.002} value={stanceDrop} onChange={e => setStanceDrop(Number(e.target.value))} className="w-full accent-sky-400 cursor-pointer" />
                  </div>
                  <div className="p-2 rounded-xl bg-black/50 border border-zinc-800">
                    <div className="text-zinc-400">Spacer: <span className="text-sky-300">{stanceSpacer}</span></div>
                    <input type="range" min={-0.01} max={0.07} step={0.005} value={stanceSpacer} onChange={e => setStanceSpacer(Number(e.target.value))} className="w-full accent-sky-400 cursor-pointer" />
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-800">
                <button
                  type="button"
                  disabled={anyPending}
                  onClick={() => handleApplyStance()}
                  className="w-full py-2.5 rounded-xl bg-gradient-to-r from-sky-500 to-cyan-500 hover:from-sky-400 hover:to-cyan-400 text-black font-gaming font-black text-xs uppercase tracking-wider cursor-pointer disabled:opacity-40"
                >
                  {tuneTargetCarId === "__ALL__" ? "📐 APPLY STANCE TO ALL CARS (RESTORE COPY SYNC)" : "📐 APPLY CUSTOM STANCE & FITMENT"}
                </button>
                {results.stance_studio && (
                  <div className={`text-xs font-mono ${results.stance_studio.ok ? "text-emerald-400" : "text-red-400"}`}>{results.stance_studio.msg}</div>
                )}
              </div>
            </div>

            {/* #3 Auto-Park + #4 Garage Cleaner + #5 Build Cloner Stack */}
            <div className="space-y-4">
              {/* Auto-Park & Duplicate Cleaner */}
              <div className="cyber-card rounded-3xl p-5 space-y-3 border border-teal-500/35 bg-gradient-to-b from-teal-950/20 to-zinc-950">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800">
                  <div>
                    <h4 className="text-xs font-gaming font-bold text-white uppercase tracking-wider">🅿️ GARAGE SLOT PARKER &amp; DUPLICATE CLEANER</h4>
                    <p className="text-[10px] font-chakra text-teal-300/80">Park cars into 53 Houses (159 Slots) · Remove Duplicates / Delete Selected Car</p>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    disabled={anyPending}
                    onClick={() => {
                      const pw = session.password || localStorage.getItem("carx_default_password") || "CARXMING";
                      injectCustomPerk.mutate({
                        data: {
                          token: session.token, userId: session.carxId, email: session.email, password: pw,
                          deviceId: session.deviceId, uniqueId: session.uniqueId,
                          service_type: "auto_park_garages", userToken
                        }
                      });
                    }}
                    className="py-2.5 px-3 rounded-xl bg-gradient-to-r from-teal-500 to-emerald-500 hover:from-teal-400 hover:to-emerald-400 text-black font-gaming font-black text-[11px] uppercase cursor-pointer disabled:opacity-40"
                  >
                    🅿️ AUTO-PARK 159 SLOTS
                  </button>
                  <button
                    type="button"
                    disabled={anyPending}
                    onClick={() => {
                      const pw = session.password || localStorage.getItem("carx_default_password") || "CARXMING";
                      injectCustomPerk.mutate({
                        data: {
                          token: session.token, userId: session.carxId, email: session.email, password: pw,
                          deviceId: session.deviceId, uniqueId: session.uniqueId,
                          service_type: "clean_garage", cleanMode: "duplicates", userToken
                        }
                      });
                    }}
                    className="py-2.5 px-3 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/50 text-amber-200 font-gaming font-bold text-[11px] uppercase cursor-pointer disabled:opacity-40"
                  >
                    🧹 REMOVE DUPLICATES
                  </button>
                  <button
                    type="button"
                    disabled={anyPending || tuneTargetCarId === "__ALL__"}
                    onClick={() => {
                      const pw = session.password || localStorage.getItem("carx_default_password") || "CARXMING";
                      injectCustomPerk.mutate({
                        data: {
                          token: session.token, userId: session.carxId, email: session.email, password: pw,
                          deviceId: session.deviceId, uniqueId: session.uniqueId,
                          service_type: "clean_garage", cleanMode: "single", targetCarId: tuneTargetCarId, userToken
                        }
                      });
                    }}
                    className="py-2.5 px-3 rounded-xl bg-red-500/20 hover:bg-red-500/30 border border-red-500/50 text-red-200 font-gaming font-bold text-[11px] uppercase cursor-pointer disabled:opacity-40"
                  >
                    🗑️ DELETE SELECTED CAR
                  </button>
                </div>
                {(results.auto_park_garages || results.clean_garage) && (
                  <div className="space-y-1 text-xs font-mono">
                    {results.auto_park_garages && <div className={results.auto_park_garages.ok ? "text-emerald-400" : "text-red-400"}>{results.auto_park_garages.msg}</div>}
                    {results.clean_garage && <div className={results.clean_garage.ok ? "text-emerald-400" : "text-red-400"}>{results.clean_garage.msg}</div>}
                  </div>
                )}
              </div>

              {/* #5 1-Click Car-to-Car Build & Livery Cloner */}
              <div className="cyber-card rounded-3xl p-5 space-y-3 border border-purple-500/35 bg-gradient-to-b from-purple-950/20 to-zinc-950">
                <div className="pb-2 border-b border-zinc-800">
                  <h4 className="text-xs font-gaming font-bold text-white uppercase tracking-wider">🧬 1-CLICK LIVERY &amp; BUILD CLONER</h4>
                  <p className="text-[10px] font-chakra text-purple-300/80">Copy Vinyl Livery, Styling or Full Tune from any Garage / Extreme Donor onto target car(s)</p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Donor Car (From Garage)</label>
                    <select
                      value={cloneSourceId}
                      onChange={(e) => setCloneSourceId(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-[11px] font-mono text-white"
                    >
                      <option value="">Select Donor Car...</option>
                      {(profile?.cars_list || []).map((c: any) => (
                        <option key={c.id} value={c.id}>#{c.id} · {resolveCarVisual(c.descId, c).name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Target Car</label>
                    <select
                      value={cloneTargetId}
                      onChange={(e) => setCloneTargetId(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-[11px] font-mono text-white"
                    >
                      <option value="__CURRENT__">Active Garage Car</option>
                      <option value="__ALL__">ALL Cars in Garage</option>
                      {(profile?.cars_list || []).map((c: any) => (
                        <option key={c.id} value={c.id}>#{c.id} · {resolveCarVisual(c.descId, c).name}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="flex flex-wrap gap-3 text-[11px] font-chakra text-zinc-300">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={cloneCopyLivery} onChange={e => setCloneCopyLivery(e.target.checked)} className="accent-purple-400" /> Vinyl Livery
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={cloneCopyStyling} onChange={e => setCloneCopyStyling(e.target.checked)} className="accent-purple-400" /> Neon &amp; Paint Style
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={cloneCopyTuning} onChange={e => setCloneCopyTuning(e.target.checked)} className="accent-purple-400" /> Full Engine/Dyno Tune
                  </label>
                </div>
                <button
                  type="button"
                  disabled={anyPending || !cloneSourceId}
                  onClick={() => {
                    const pw = session.password || localStorage.getItem("carx_default_password") || "CARXMING";
                    injectCustomPerk.mutate({
                      data: {
                        token: session.token, userId: session.carxId, email: session.email, password: pw,
                        deviceId: session.deviceId, uniqueId: session.uniqueId,
                        service_type: "clone_car_build", sourceType: "garage",
                        sourceId: cloneSourceId, targetCarId: cloneTargetId,
                        copyLivery: cloneCopyLivery, copyStyling: cloneCopyStyling, copyTuning: cloneCopyTuning,
                        userToken
                      }
                    });
                  }}
                  className="w-full py-2.5 rounded-xl bg-gradient-to-r from-purple-600 to-fuchsia-600 hover:from-purple-500 hover:to-fuchsia-500 text-white font-gaming font-black text-xs uppercase tracking-wider cursor-pointer disabled:opacity-40"
                >
                  🧬 CLONE LIVERY &amp; BUILD NOW
                </button>
                {results.clone_car_build && (
                  <div className={`text-xs font-mono ${results.clone_car_build.ok ? "text-emerald-400" : "text-red-400"}`}>{results.clone_car_build.msg}</div>
                )}
              </div>
            </div>
          </div>

          {/* Profile Utilities & Dump Features Grid (#9, #10, #7, #4, #1) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* #10 Profile Card Customizer */}
            <div className="cyber-card rounded-3xl p-5 space-y-3.5 border border-cyan-500/35 flex flex-col justify-between">
              <div className="space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-zinc-800">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-cyan-500/15 border border-cyan-500/40 flex items-center justify-center text-cyan-400">
                      <Award className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-xs font-gaming font-bold text-white uppercase tracking-wider">PROFILE CARD CUSTOMIZER (#10)</h4>
                      <p className="text-[10px] font-chakra text-cyan-300/80">Nickname · Avatar · Banner · Frame · Pinned Badge</p>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Nickname</label>
                    <input
                      type="text"
                      value={cardNickname}
                      onChange={(e) => setCardNickname(e.target.value)}
                      placeholder={profile?.name || "carxming"}
                      className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Pinned Achievement</label>
                    <select
                      value={cardAchievement}
                      onChange={(e) => setCardAchievement(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs font-mono text-white"
                    >
                      {catalogAchievements.map(a => (
                        <option key={a.id} value={a.id}>{a.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Avatar</label>
                    <select
                      value={cardAvatar}
                      onChange={(e) => setCardAvatar(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs font-mono text-white"
                    >
                      <option value="avatar_default">avatar_default</option>
                      {Array.from({ length: 18 }, (_, i) => `avatar_${i + 1}`).map(v => (
                        <option key={v} value={v}>{v}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Banner</label>
                    <select
                      value={cardBanner}
                      onChange={(e) => setCardBanner(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs font-mono text-white"
                    >
                      <option value="banner_default">banner_default</option>
                      {Array.from({ length: 18 }, (_, i) => `banner_${i + 1}`).map(v => (
                        <option key={v} value={v}>{v}</option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="text-[10px] font-mono text-zinc-400 uppercase block mb-1">Profile Frame</label>
                    <select
                      value={cardFrame}
                      onChange={(e) => setCardFrame(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs font-mono text-white"
                    >
                      <option value="frame_default">frame_default</option>
                      {Array.from({ length: 18 }, (_, i) => `frame_${i + 1}`).map(v => (
                        <option key={v} value={v}>{v}</option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-zinc-800">
                <button
                  type="button"
                  disabled={anyPending}
                  onClick={handleCustomizeProfileCard}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer"
                >
                  🪪 SAVE & SYNC PROFILE CARD
                </button>
                {results.customize_profile_card && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.customize_profile_card.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.customize_profile_card.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
                    {results.customize_profile_card.msg}
                  </div>
                )}
              </div>
            </div>

            {/* Right Column Stack: #9 Fast Travel/Ad Reset + #7 Vinyls + #4 VIP Experimental + #1 Note */}
            <div className="space-y-4">
              {/* #9 Fast Travel & Ad-Reward Cooldown Reset */}
              <div className="cyber-card rounded-3xl p-5 space-y-3 border border-emerald-500/30">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="text-xs font-gaming font-bold text-white uppercase tracking-wider">⚡ FAST TRAVEL & AD COOLDOWN RESET (#9)</h4>
                    <p className="text-[10px] font-chakra text-zinc-400">
                      Clears fast_travel_usage, ad_reward_ts & ad_reward_claimed via NRE-Safe sync
                    </p>
                  </div>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                    FT: {profile?.fast_travel_usage_count ?? 0} · Ads: {profile?.ad_reward_cooldowns_count ?? 0}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={anyPending}
                  onClick={handleResetFastTravelAds}
                  className="w-full py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer"
                >
                  🔄 RESET FAST TRAVEL & AD COOLDOWNS
                </button>
                {results.reset_fast_travel_ads && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.reset_fast_travel_ads.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.reset_fast_travel_ads.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
                    {results.reset_fast_travel_ads.msg}
                  </div>
                )}
              </div>

              {/* #7 Vinyl Packs & Categories */}
              <div className="cyber-card rounded-3xl p-5 space-y-3 border border-pink-500/30">
                <div>
                  <h4 className="text-xs font-gaming font-bold text-white uppercase tracking-wider">🎨 VINYL PACKS & CATEGORIES (#7)</h4>
                  <p className="text-[10px] font-chakra text-zinc-400">
                    Equips styling_vinyl_hard_0..3 & soft_0..3 on cars + optional custom owned_styling_vinyls_categories keys
                  </p>
                </div>
                <input
                  type="text"
                  value={customVinylCategories}
                  onChange={(e) => setCustomVinylCategories(e.target.value)}
                  placeholder="Optional category keys (comma-separated)..."
                  className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs font-mono text-white placeholder:text-zinc-500"
                />
                <button
                  type="button"
                  disabled={anyPending}
                  onClick={handleUnlockVinylPacksCustom}
                  className="w-full py-2.5 rounded-xl bg-gradient-to-r from-pink-600 to-rose-600 hover:from-pink-500 hover:to-rose-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer"
                >
                  🎨 UNLOCK CAR VINYL PACKS & CATEGORIES
                </button>
                {results.unlock_vinyl_packs_custom && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.unlock_vinyl_packs_custom.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.unlock_vinyl_packs_custom.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
                    {results.unlock_vinyl_packs_custom.msg}
                  </div>
                )}
              </div>

              {/* #4 VIP Subscription Experimental + #1 Note */}
              <div className="cyber-card rounded-3xl p-5 space-y-2.5 border border-amber-500/30">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-gaming font-bold text-white uppercase tracking-wider">💳 VIP PROFILE FLAG (#4 EXPERIMENTAL)</h4>
                  <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40">
                    SERVER VALIDATED
                  </span>
                </div>
                <p className="text-[10px] font-chakra text-zinc-400">
                  Sets <code className="text-amber-300">subscriptions.premium</code> on profile. Note: SubscriptionApi &amp; StylingLiveriesApi (#1) validate receipts / paths server-side (not exposed in dump.cs).
                </p>
                <div className="flex gap-2">
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    value={vipDays}
                    onChange={(e) => setVipDays(e.target.value)}
                    className="w-24 px-2.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs font-mono text-white"
                  />
                  <button
                    type="button"
                    disabled={anyPending}
                    onClick={handleInjectVipSubscription}
                    className="flex-1 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-300 font-gaming font-bold text-xs uppercase cursor-pointer"
                  >
                    SET VIP FLAG ({vipDays}D)
                  </button>
                </div>
                {results.inject_vip_subscription && (
                  <div className={`flex items-center gap-1.5 text-xs font-mono ${results.inject_vip_subscription.ok ? "text-emerald-400" : "text-red-400"}`}>
                    {results.inject_vip_subscription.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
                    {results.inject_vip_subscription.msg}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── GLOBAL ACTIVE BAN DETECTOR ── */}
      <div className="pt-2">
        {/* Anti-Cheat & Active Token Ban Detector */}
        <div className="cyber-card cyber-card-glow-red rounded-3xl p-5 space-y-4 flex flex-col justify-between border border-red-500/30">
          <div className="space-y-3.5">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-800/80">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-red-500/10 border border-red-500/30 flex items-center justify-center">
                  <ShieldAlert className="w-4 h-4 text-red-400" />
                </div>
                <div>
                  <h3 className="text-xs font-gaming font-bold text-white tracking-wider uppercase">ANTI-CHEAT BAN DETECTOR</h3>
                  <p className="text-[10px] font-chakra text-red-300/80">Active Token Probe · Restriction Test</p>
                </div>
              </div>
              <span className={`text-[9px] font-mono px-2 py-0.5 rounded-full border font-bold uppercase ${
                profile?.isBanned || banCheckResult?.isBanned
                  ? "bg-red-500/20 text-red-300 border-red-500/40 animate-pulse"
                  : "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
              }`}>
                {profile?.isBanned || banCheckResult?.isBanned ? "🚨 BANNED" : "🛡️ ACTIVE / CLEAN"}
              </span>
            </div>

            <p className="text-xs font-chakra text-zinc-400 leading-relaxed">
              Test active CarX session token against anti-cheat servers to verify suspension flags, restriction status, and multiplayer matchmaking standing.
            </p>

            <div className="space-y-2">
              <label className="text-[11px] font-chakra font-bold text-zinc-400 flex items-center justify-between uppercase tracking-wider">
                <span>Active Token to Test</span>
                {session.token && (
                  <button
                    type="button"
                    onClick={() => setTokenToProbe(session.token)}
                    className="text-[10px] text-cyan-400 hover:text-cyan-300 font-mono font-bold cursor-pointer"
                  >
                    Use Current Session
                  </button>
                )}
              </label>
              <input
                type="text"
                value={tokenToProbe}
                onChange={(e) => setTokenToProbe(e.target.value)}
                placeholder="Paste active CarX session token..."
                className="w-full bg-zinc-900/90 border border-zinc-700/80 rounded-xl px-3 py-2 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-red-400 font-mono"
              />
            </div>

            {banCheckResult && (
              <motion.div
                initial={{ opacity: 0, scale: 0.98 }}
                animate={{ opacity: 1, scale: 1 }}
                className={`p-4 rounded-2xl border-2 text-xs font-chakra space-y-2.5 shadow-2xl ${
                  banCheckResult.isBanned
                    ? "bg-zinc-950 border-red-500 text-white shadow-[0_0_30px_rgba(239,68,68,0.45)] ring-1 ring-red-500/50"
                    : "bg-zinc-950 border-emerald-400 text-white shadow-[0_0_30px_rgba(52,211,153,0.35)] ring-1 ring-emerald-500/50"
                }`}
              >
                <div className="flex items-center justify-between font-bold pb-2 border-b border-zinc-800">
                  <span className="flex items-center gap-2 text-sm uppercase font-gaming tracking-wide">
                    {banCheckResult.isBanned ? (
                      <span className="text-red-400 flex items-center gap-1.5 font-black">
                        🚨 BANNED / RESTRICTED
                      </span>
                    ) : (
                      <span className="text-emerald-400 flex items-center gap-1.5 font-black">
                        🛡️ ACTIVE & CLEAN (SAFE)
                      </span>
                    )}
                  </span>
                  <span className="text-[10px] font-mono text-zinc-400 bg-zinc-900 px-2 py-0.5 rounded-md border border-zinc-800">
                    {banCheckResult.timestamp}
                  </span>
                </div>

                {/* Copyable Gmail in Result Box */}
                {session.email && (
                  <div className="flex items-center justify-between gap-2 p-2 rounded-xl bg-zinc-900/90 border border-zinc-700/80">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-xs">📧</span>
                      <span className="font-mono text-xs font-bold text-amber-300 truncate select-all">
                        {session.email}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(session.email);
                        setCopiedBanEmail(true);
                        setTimeout(() => setCopiedBanEmail(false), 2000);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 hover:text-amber-200 border border-amber-500/40 text-[10px] font-mono font-bold flex items-center gap-1 transition-all cursor-pointer shrink-0"
                    >
                      {copiedBanEmail ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                      {copiedBanEmail ? "Copied!" : "Copy Gmail"}
                    </button>
                  </div>
                )}

                <div className="text-xs font-mono text-zinc-100 bg-black/60 p-2.5 rounded-xl border border-zinc-800/80 leading-relaxed break-words">
                  <span className="text-[10px] font-chakra font-bold text-zinc-400 uppercase tracking-widest block mb-1">
                    DIAGNOSTIC REPORT:
                  </span>
                  {banCheckResult.banReason || (banCheckResult.isBanned ? "Account flagged by CarX anti-cheat security filters." : "No ban flags detected. Account active on game servers.")}
                </div>
              </motion.div>
            )}
          </div>

          <div className="space-y-2 pt-2 border-t border-zinc-800/80">
            <button
              onClick={() => handleRunBanCheck()}
              disabled={checkBan.isPending || !tokenToProbe.trim()}
              className="w-full py-3 rounded-xl bg-gradient-to-r from-red-600 via-rose-600 to-red-500 hover:from-red-500 hover:to-rose-500 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 shadow-[0_0_20px_rgba(239,68,68,0.25)] hover:shadow-[0_0_30px_rgba(239,68,68,0.4)] cursor-pointer"
            >
              {checkBan.isPending ? (
                <span className="flex items-center justify-center gap-1.5">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" /> PROBING ANTI-CHEAT STATUS...
                </span>
              ) : (
                "🛡️ TEST ACTIVE TOKEN BAN STATUS"
              )}
            </button>
          </div>
        </div>
      </div>

      {/* High-Visibility Ban Check Popup Modal */}
      {banModalOpen && banCheckResult && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fade-in">
          <div className={`cyber-card rounded-3xl max-w-lg w-full p-6 sm:p-7 shadow-[0_0_60px_rgba(0,0,0,0.95)] border-2 space-y-5 ${
            banCheckResult.isBanned
              ? "border-red-500 shadow-[0_0_45px_rgba(239,68,68,0.5)] bg-zinc-950"
              : "border-emerald-400 shadow-[0_0_45px_rgba(52,211,153,0.45)] bg-zinc-950"
          }`}>
            <div className="flex items-center justify-between pb-3 border-b border-zinc-800">
              <div className="flex items-center gap-3">
                <div className={`w-10 h-10 rounded-2xl flex items-center justify-center border ${
                  banCheckResult.isBanned ? "bg-red-500/20 border-red-500/50 text-red-400" : "bg-emerald-500/20 border-emerald-500/50 text-emerald-400"
                }`}>
                  {banCheckResult.isBanned ? <ShieldAlert className="w-6 h-6 animate-pulse" /> : <ShieldCheck className="w-6 h-6 text-emerald-400" />}
                </div>
                <div>
                  <h3 className="text-sm font-gaming font-bold text-white tracking-wider uppercase">
                    ANTI-CHEAT DIAGNOSTIC
                  </h3>
                  <p className="text-[10px] font-mono text-zinc-400">{banCheckResult.timestamp}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setBanModalOpen(false)}
                className="w-8 h-8 rounded-full bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer text-sm font-bold"
              >
                ✕
              </button>
            </div>

            {/* Status Banner */}
            <div className={`p-4 rounded-2xl border-2 flex items-center justify-between gap-3 ${
              banCheckResult.isBanned
                ? "bg-red-600/20 border-red-500 text-white shadow-[0_0_20px_rgba(239,68,68,0.3)]"
                : "bg-emerald-600/20 border-emerald-400 text-white shadow-[0_0_20px_rgba(52,211,153,0.3)]"
            }`}>
              <div className="flex items-center gap-2.5">
                <span className="text-2xl">{banCheckResult.isBanned ? "🚨" : "🛡️"}</span>
                <div>
                  <div className="text-xs font-gaming font-black tracking-wider uppercase">
                    {banCheckResult.isBanned ? "ACCOUNT IS BANNED / RESTRICTED" : "ACCOUNT IS 100% CLEAN & ACTIVE"}
                  </div>
                  <div className="text-[11px] text-zinc-300 font-mono mt-0.5">
                    {banCheckResult.isBanned ? "Flagged on CarX Anti-Cheat Telemetry" : "Safe for all multiplayer & event lobbies"}
                  </div>
                </div>
              </div>
              <span className={`px-2.5 py-1 rounded-xl text-[10px] font-black uppercase tracking-wider border ${
                banCheckResult.isBanned ? "bg-red-600 text-white border-red-400" : "bg-emerald-500 text-black border-emerald-300"
              }`}>
                {banCheckResult.statusText || (banCheckResult.isBanned ? "BANNED" : "CLEAN")}
              </span>
            </div>

            {banCheckResult.steps && banCheckResult.steps.length > 0 && (
              <div className="p-3 rounded-2xl bg-black/75 border border-zinc-800 space-y-1.5">
                <div className="text-[10px] font-mono uppercase text-zinc-400 font-bold">Game-Open Probe Sequence (4 Steps):</div>
                {banCheckResult.steps.map((st, idx) => (
                  <div key={idx} className="flex items-center justify-between gap-2 text-[11px] font-mono">
                    <span className={st.ok ? "text-emerald-400" : "text-red-400"}>
                      {st.ok ? "✅" : "🚨"} {st.step}
                    </span>
                    <span className="text-zinc-400 truncate max-w-[230px]" title={st.detail}>{st.detail}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Copyable Gmail / Email Box */}
            <div className="bg-black/90 border border-zinc-800 rounded-2xl p-4 space-y-2">
              <span className="text-[10px] font-chakra font-bold text-zinc-400 uppercase tracking-wider flex items-center justify-between">
                <span>ACCOUNT EMAIL // GMAIL</span>
                <span className="text-zinc-500 font-mono text-[9px]">Click button to copy</span>
              </span>
              <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-zinc-900 border border-zinc-700/80">
                <span className="font-mono text-xs font-bold text-amber-300 truncate select-all">
                  {session.email || "No email bound"}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (session.email) {
                      navigator.clipboard.writeText(session.email);
                      setCopiedBanEmail(true);
                      setTimeout(() => setCopiedBanEmail(false), 2000);
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 hover:text-amber-200 border border-amber-500/40 text-[11px] font-mono font-bold flex items-center gap-1.5 transition-all cursor-pointer shrink-0"
                >
                  {copiedBanEmail ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedBanEmail ? "Copied!" : "Copy Gmail"}
                </button>
              </div>
            </div>

            {/* Reason details */}
            <div className="bg-black/70 border border-zinc-800 rounded-2xl p-4 space-y-1.5">
              <span className="text-[10px] font-chakra font-bold text-zinc-400 uppercase tracking-wider">
                ANTI-CHEAT SERVER RESPONSE
              </span>
              <p className="text-xs font-mono text-zinc-200 leading-relaxed break-words">
                {banCheckResult.banReason || "No anti-cheat violations or active bans found on this account."}
              </p>
            </div>

            {/* Token preview */}
            {banCheckResult.checkedToken && (
              <div className="bg-black/70 border border-zinc-800 rounded-2xl p-4 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-chakra font-bold text-zinc-400 uppercase tracking-wider">
                    PROBED ACTIVE TOKEN
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (banCheckResult.checkedToken) {
                        navigator.clipboard.writeText(banCheckResult.checkedToken);
                        setCopiedBanToken(true);
                        setTimeout(() => setCopiedBanToken(false), 2000);
                      }
                    }}
                    className="text-[10px] text-cyan-400 hover:text-cyan-300 font-mono font-bold flex items-center gap-1 cursor-pointer"
                  >
                    {copiedBanToken ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    {copiedBanToken ? "Copied Token!" : "Copy Token"}
                  </button>
                </div>
                <div className="text-[11px] font-mono text-zinc-400 truncate select-all">
                  {banCheckResult.checkedToken}
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => setBanModalOpen(false)}
              className="w-full py-3.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-white font-gaming font-bold text-xs uppercase tracking-wider transition-all cursor-pointer shadow-md"
            >
              CLOSE DIAGNOSTIC
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function InjectSite({ adminOverrideToken, hideHeader }: { adminOverrideToken?: string; hideHeader?: boolean } = {}) {
  const { token, clearAuth } = useAuth();
  const [session, setSession] = useState<CarXSession | null>(() => {
    try {
      const saved = localStorage.getItem("connectedCarXSession");
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  const handleSetSession = (s: CarXSession | null) => {
    setSession(s);
    try {
      if (s) {
        localStorage.setItem("connectedCarXSession", JSON.stringify(s));
      } else {
        localStorage.removeItem("connectedCarXSession");
      }
    } catch {}
  };

  const userToken = adminOverrideToken || token || "";

  return (
    <div className={hideHeader ? "w-full" : "min-h-screen bg-[#030308] text-white relative overflow-x-hidden selection:bg-amber-500 selection:text-black"}>
      {!hideHeader && (
        <>
          <div className="cyber-grid-container opacity-40" />
          <div className="neon-orb orb-cyan" />
          <div className="neon-orb orb-fuchsia" />
          <div className="neon-orb orb-yellow" />
        </>
      )}

      <div className={`relative z-10 mx-auto w-full max-w-full overflow-x-hidden transition-all ${session ? "max-w-6xl" : "max-w-2xl"} ${hideHeader ? "py-2" : "px-3 sm:px-6 py-5 sm:py-8"}`}>
        {!hideHeader && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8 pb-5 border-b border-zinc-800/80">
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-2xl overflow-hidden border border-amber-500/50 flex items-center justify-center shadow-[0_0_25px_rgba(245,158,11,0.35)] bg-black shrink-0 relative group">
                <img src="/logo.jpg" alt="Logo" className="w-full h-full object-cover transition-transform group-hover:scale-110" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="text-xl sm:text-2xl font-gaming font-black text-white tracking-wide">
                    <span className="bg-gradient-to-r from-amber-400 via-yellow-300 to-amber-500 bg-clip-text text-transparent">CARX STREET</span>
                    <span className="text-white"> // INJECTOR</span>
                  </h1>
                  <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 text-[9px] font-mono font-bold uppercase tracking-wider">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    ONLINE
                  </span>
                </div>
                <p className="text-xs font-chakra text-zinc-400 mt-0.5">
                  Myanmar CarX Street Community Tool · High-Precision Telemetry Hub
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5 self-end sm:self-center">
              <button
                data-testid="button-logout"
                onClick={() => { setSession(null); clearAuth(); }}
                className="flex items-center gap-2 px-3.5 py-2 rounded-xl border border-zinc-800 bg-zinc-900/60 hover:bg-red-950/30 text-zinc-400 hover:text-red-400 hover:border-red-500/30 transition-all text-xs font-chakra font-bold cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          </div>
        )}

        <div className="mb-4">
          <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
            <div className={`flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-chakra font-bold border transition-all ${
              session
                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300 shadow-[0_0_15px_rgba(16,185,129,0.15)]"
                : "bg-zinc-900/80 border-zinc-800 text-zinc-500"
            }`}>
              <div className={`w-2 h-2 rounded-full ${session ? "bg-emerald-400 animate-pulse" : "bg-zinc-600"}`} />
              {session ? `DRIVER LINKED: ${session.email}` : "DRIVER DISCONNECTED // AWAITING TELEMETRY"}
            </div>
            {session && (
              <button
                onClick={() => handleSetSession(null)}
                className="text-xs font-chakra font-bold text-amber-400 hover:text-amber-300 transition-colors uppercase cursor-pointer flex items-center gap-1"
              >
                ⇄ Switch Account
              </button>
            )}
          </div>

          <AnimatePresence mode="wait">
            {!session ? (
              <motion.div
                key="login"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -20 }}
                className="max-w-2xl mx-auto"
              >
                <LoginForm userToken={userToken} onSuccess={handleSetSession} />
              </motion.div>
            ) : (
              <motion.div
                key="injection"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -20 }}
              >
                <InjectionPanel session={session} userToken={userToken} onDisconnect={() => handleSetSession(null)} onUpdateSession={handleSetSession} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
