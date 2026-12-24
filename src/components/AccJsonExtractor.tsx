import { useState, useRef, useEffect } from "react";
import {
  Upload, FileCode, Car, Sparkles,
  Download, Copy, Search, RefreshCw, Eye, Layers, X, Database, Clipboard, LogIn, Mail, Check, Key, CheckSquare, Square
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";

const PARTS_METADATA: Record<string, { desc: string; icon: string; path: string; altPaths?: string[] }> = {
  cars: { desc: "All cars, builds, vinyls & tunes", icon: "🚗", path: "cars.items", altPaths: ["cars"] },
  resources: { desc: "Silver (soft), Gold (hard), XP & Level", icon: "💰", path: "resources" },
  maps: { desc: "Unlocked world map regions", icon: "🗺️", path: "game_world_parts" },
  premium: { desc: "Street Pass VIP status", icon: "⭐", path: "has_premium", altPaths: ["is_pass_owned"] },
  tuning: { desc: "Armory & tuning inventory", icon: "🛠️", path: "tuning", altPaths: ["player_inventory"] },
  styling: { desc: "Custom paints & styling presets", icon: "🎨", path: "styling", altPaths: ["styling_custom_paints_presets", "owned_styling_vinyls_categories"] },
  real_estates: { desc: "Purchased properties & houses", icon: "🏢", path: "real_estates" },
  slots: { desc: "Garage vehicle slots mapping", icon: "📦", path: "real_estate_slots" },
  clubs: { desc: "Joined & completed racing clubs", icon: "🎯", path: "clubs" },
  battle_pass: { desc: "Battle pass rewards, frames & avatars", icon: "🎟️", path: "battle_pass_event_rewards" },
  stats: { desc: "Player career statistics", icon: "📊", path: "statistics" },
  quests: { desc: "Main & story quests progress", icon: "📜", path: "quests" },
  achievements: { desc: "Unlocked achievements & leaderboard", icon: "🏆", path: "achievements", altPaths: ["favorite_achievements"] },
  business: { desc: "Business deliveries completed", icon: "💼", path: "business_car_deliveries_completed" },
  locations: { desc: "Discovered map pins, shops & gas stations", icon: "📍", path: "locations" },
  shop_packs: { desc: "Owned shop DLC packs & bundles", icon: "🛍️", path: "shop_owned_packs" },
  unlocks: { desc: "Unlocked content & customization flags", icon: "🔓", path: "unlocks", altPaths: ["profile_customization_set"] },
  friends: { desc: "Social friends list", icon: "👥", path: "friends" },
  races: { desc: "Race generators & event timers", icon: "🏁", path: "race_generators" }
};

interface ExtractedCar {
  id: string;
  descId: string;
  isTuned: boolean;
  mileage?: number;
  tuningCellsCount?: number;
  partsCount?: number;
  details: any;
}

export interface ExtractedPartInfo {
  key: string;
  desc: string;
  icon: string;
  hasData: boolean;
  count: number;
  data: any;
}

export interface ExtractedAccountData {
  nickname: string;
  carxId: string;
  dataVersion?: number | string;
  rawCarsCount: number;
  uniqueModelsCount: number;
  carsDict: Record<string, any>;
  carsList: ExtractedCar[];
  resources?: {
    cash?: number;
    gold?: number;
    silver?: number;
    exp?: number;
    level?: number;
  };
  hasPremium?: boolean;
  mapsCount: number;
  mapsList: string[];
  realEstatesCount: number;
  clubsCount: number;
  compressedString?: string;
  fullProfile: any;
  parts: Record<string, ExtractedPartInfo>;
  fileName?: string;
  sourceType: "cloud_login" | "token_extract" | "compressed_string" | "file_upload" | "json_paste";
}

function calculateLevelFromExp(exp: number): number {
  if (exp <= 0) return 1;
  if (exp >= 93060) return 50;
  const lvl = Math.floor(Math.sqrt(exp / 37.224));
  return Math.max(1, Math.min(50, lvl));
}

function getNestedValue(data: any, path: string): any {
  if (!data || typeof data !== "object") return null;
  const keys = path.split(".");
  let val: any = data;
  for (const k of keys) {
    if (val && typeof val === "object" && k in val) {
      val = val[k];
    } else {
      return null;
    }
  }
  return val;
}

function unwrapEnvelope(raw: any): any {
  let current = raw;
  for (let i = 0; i < 4; i++) {
    if (!current || typeof current !== "object" || Array.isArray(current)) break;
    if (current.resources || current.cars || current.game_world_parts || current.real_estates) {
      return current;
    }
    if (current.profile && typeof current.profile === "object" && (current.profile.resources || current.profile.cars)) {
      current = current.profile;
    } else if (current.d && typeof current.d === "object") {
      current = current.d;
    } else if (current.data && typeof current.data === "object") {
      current = current.data;
    } else {
      break;
    }
  }
  return current;
}

export function extractAccountJson(
  profileInput: any,
  compressedString = "",
  sourceType: ExtractedAccountData["sourceType"] = "file_upload",
  fileName = "account.json",
  carxId = ""
): ExtractedAccountData {
  const profile = unwrapEnvelope(profileInput) || {};
  const carsObj = getNestedValue(profile, "cars.items") || (profile.cars && !profile.cars.items ? profile.cars : null) || profile.custom_cars_json || {};
  const carsDict: Record<string, any> = {};
  const carsList: ExtractedCar[] = [];
  const uniqueModels = new Set<string>();

  if (carsObj && typeof carsObj === "object") {
    for (const [id, val] of Object.entries(carsObj)) {
      if (!val || typeof val !== "object") continue;
      const car = val as any;
      const descId = String(car.__desc_id || car.descId || car.desc_id || car.model_id || id);
      const tuningCells = car.tuning?.cells && typeof car.tuning.cells === "object" ? Object.keys(car.tuning.cells).length : 0;
      const bodyParts = Array.isArray(car.body_part_set?.keys) ? car.body_part_set.keys.length : 0;
      const hasVinyls = Boolean(car.vinyls_slots && Object.keys(car.vinyls_slots).length > 0);
      const hasLegacyUpgrades = Boolean((car.upgrades && Object.keys(car.upgrades).length > 0) || (car.parts && Object.keys(car.parts).length > 0) || car.paint?.color);
      const isTuned = Boolean(car.customized || tuningCells > 0 || bodyParts > 0 || hasVinyls || hasLegacyUpgrades || (car.mileage && car.mileage > 0));

      carsDict[id] = car;
      carsList.push({
        id,
        descId,
        isTuned,
        mileage: typeof car.mileage === "number" ? car.mileage : undefined,
        tuningCellsCount: tuningCells,
        partsCount: bodyParts,
        details: car
      });
      uniqueModels.add(descId.toLowerCase());
    }
  }

  // Real CarX v76 resources + fallback aliases
  let resources: ExtractedAccountData["resources"] = undefined;
  const resObj = profile.resources || profile.profile?.resources;
  if (resObj && typeof resObj === "object") {
    const softRaw = resObj.soft?.amount ?? resObj.soft ?? resObj.cash ?? resObj.silver;
    const hardRaw = resObj.hard?.amount ?? resObj.hard ?? resObj.gold;
    const expRaw = resObj.experience?.amount ?? resObj.experience ?? resObj.exp;
    const cashVal = softRaw !== undefined ? Number(softRaw) : undefined;
    const goldVal = hardRaw !== undefined ? Number(hardRaw) : undefined;
    const expVal = expRaw !== undefined ? Number(expRaw) : undefined;
    const lvlVal = resObj.level !== undefined
      ? Number(resObj.level)
      : (expVal !== undefined && !Number.isNaN(expVal) ? calculateLevelFromExp(expVal) : undefined);

    resources = {
      cash: cashVal !== undefined && !Number.isNaN(cashVal) ? cashVal : undefined,
      silver: cashVal !== undefined && !Number.isNaN(cashVal) ? cashVal : undefined,
      gold: goldVal !== undefined && !Number.isNaN(goldVal) ? goldVal : undefined,
      exp: expVal !== undefined && !Number.isNaN(expVal) ? expVal : undefined,
      level: lvlVal
    };
  }

  const gwp = profile.game_world_parts && typeof profile.game_world_parts === "object" ? profile.game_world_parts : {};
  const mapsList = Object.entries(gwp)
    .filter(([, v]) => Boolean(v && (typeof v !== "object" || (v as any).unlocked !== false)))
    .map(([k]) => k);

  // Parse 19 subsystems cleanly with v76 altPath fallbacks
  const parts: Record<string, ExtractedPartInfo> = {};
  for (const [key, meta] of Object.entries(PARTS_METADATA)) {
    let data = getNestedValue(profile, meta.path);
    if ((data === null || data === undefined) && meta.altPaths) {
      for (const alt of meta.altPaths) {
        const cand = getNestedValue(profile, alt);
        if (cand !== null && cand !== undefined) {
          data = cand;
          break;
        }
      }
    }
    const hasData = data !== null && data !== undefined && (typeof data !== "object" || Object.keys(data).length > 0 || Array.isArray(data) && data.length > 0);
    let count = 0;
    if (data !== null && data !== undefined) {
      if (Array.isArray(data)) count = data.length;
      else if (typeof data === "object") count = Object.keys(data).length;
      else count = 1;
    }
    parts[key] = {
      key,
      desc: meta.desc,
      icon: meta.icon,
      hasData: Boolean(hasData || (data !== null && data !== undefined && typeof data !== "object")),
      count,
      data
    };
  }

  const hasPremium = Boolean(
    profile.has_premium ||
    profile.is_pass_owned ||
    profile.battlepass ||
    profile.battle_pass_premium ||
    (Array.isArray(profile.battle_pass_event_rewards?.keys) && profile.battle_pass_event_rewards.keys.length > 0)
  );

  const nickname = String(
    profile.profile?.nickname ||
    profile.profile?.name ||
    profile.nickname ||
    fileName.replace(/\.[^/.]+$/, "") ||
    "player"
  );
  const resolvedId = String(profile.account_id || profile.player_id || profile.carx_id || carxId || "unknown");

  return {
    nickname,
    carxId: resolvedId,
    dataVersion: profile.data_version ?? profile.playerDataVersion,
    rawCarsCount: Object.keys(carsDict).length,
    uniqueModelsCount: uniqueModels.size,
    carsDict,
    carsList,
    resources,
    hasPremium,
    mapsCount: mapsList.length,
    mapsList,
    realEstatesCount: Object.keys(profile.real_estates || {}).length,
    clubsCount: Object.keys(profile.clubs || {}).length,
    compressedString,
    fullProfile: profile,
    parts,
    fileName,
    sourceType
  };
}

interface AccJsonExtractorProps {
  adminToken: string;
  currentFleet?: Record<string, any>;
  initialFile?: File | null;
  connectedSession?: { email?: string; token?: string; carxId?: string; deviceId?: string; uniqueId?: string } | null;
  onAppliedSuccessfully?: () => void;
  onClose?: () => void;
}

export default function AccJsonExtractor({
  adminToken,
  initialFile,
  connectedSession,
  onClose
}: AccJsonExtractorProps) {
  const [activeTab, setActiveTab] = useState<"login" | "token" | "compressed" | "upload" | "paste">("login");
  const [loginEmail, setLoginEmail] = useState(connectedSession?.email || "");
  const [loginPassword, setLoginPassword] = useState("");
  const [rawTokenInput, setRawTokenInput] = useState(connectedSession?.token || "");
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingStatus, setProcessingStatus] = useState("");
  const [extractedData, setExtractedData] = useState<ExtractedAccountData | null>(null);
  const [selectedParts, setSelectedParts] = useState<Set<string>>(new Set(["cars", "resources", "maps", "real_estates", "clubs"]));
  const [inspectingPartModal, setInspectingPartModal] = useState<ExtractedPartInfo | null>(null);
  const [inspectingCar, setInspectingCar] = useState<ExtractedCar | null>(null);
  const [carSearch, setCarSearch] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const compressedTextareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();

  const authToken = adminToken || localStorage.getItem("carx_token") || "";
  const buildHeaders = () => ({
    "Content-Type": "application/json",
    ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
  });

  const downloadBlob = (content: string, filename: string, mimeType: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Cloud login & extract
  const handleCloudLoginExtract = async () => {
    if (!loginEmail.trim() || !loginPassword.trim()) {
      toast({ title: "Credentials Required", description: "Please enter CarX Email and Password.", variant: "destructive" });
      return;
    }

    try {
      setIsProcessing(true);
      setProcessingStatus(`Logging into CarX ID & downloading live save for ${loginEmail.trim()}...`);

      const res = await fetch("/api/carx/extract-account", {
        method: "POST",
        headers: buildHeaders(),
        body: JSON.stringify({ email: loginEmail.trim(), password: loginPassword.trim() })
      });

      const d = await res.json();
      if (!res.ok || !d.success) {
        throw new Error(d.message || "Failed to extract account from CarX servers.");
      }

      setProcessingStatus("Organizing full profile & 19 subsystems...");
      const extracted = extractAccountJson(
        d.profile,
        d.compressed_string || "",
        "cloud_login",
        `${d.nickname || "account"}_full.json`,
        d.carx_id
      );

      setExtractedData(extracted);
      toast({
        title: "Account JSON Extracted!",
        description: `Loaded ${extracted.nickname} (${extracted.rawCarsCount} cars · ${extracted.mapsCount}/6 maps · ${extracted.realEstatesCount} estates)`
      });
    } catch (err: any) {
      toast({
        title: "Extraction Failed",
        description: err.message || "Could not extract account from CarX.",
        variant: "destructive"
      });
    } finally {
      setIsProcessing(false);
      setProcessingStatus("");
    }
  };

  // Direct Token Extract
  const handleTokenExtract = async (overrideToken?: string) => {
    const tok = (overrideToken || rawTokenInput || "").trim();
    if (!tok) {
      toast({ title: "Token Required", description: "Paste an active CarX Bearer/JWT token.", variant: "destructive" });
      return;
    }
    try {
      setIsProcessing(true);
      setProcessingStatus("Minting session & downloading profile from active token...");
      const res = await fetch("/api/carx/extract-account", {
        method: "POST",
        headers: buildHeaders(),
        body: JSON.stringify({
          token: tok,
          userId: connectedSession?.carxId,
          deviceId: connectedSession?.deviceId,
          uniqueId: connectedSession?.uniqueId,
        })
      });
      const d = await res.json();
      if (!res.ok || !d.success) {
        throw new Error(d.message || "Failed to download save for this token.");
      }
      const extracted = extractAccountJson(
        d.profile,
        d.compressed_string || "",
        "token_extract",
        `${d.nickname || "token_account"}_full.json`,
        d.carx_id
      );
      setExtractedData(extracted);
      toast({
        title: "Token Save Extracted!",
        description: `Downloaded ${extracted.nickname} (${extracted.rawCarsCount} cars) — ready to inspect or download.`
      });
    } catch (err: any) {
      toast({ title: "Token Extract Error", description: err.message || "Token expired or invalid.", variant: "destructive" });
    } finally {
      setIsProcessing(false);
      setProcessingStatus("");
    }
  };

  // Compressed string extract
  const handleExtractFromCompressedString = async () => {
    const rawStr = compressedTextareaRef.current?.value.trim();
    if (!rawStr) {
      toast({ title: "Empty Payload", description: "Paste a base64 compressed string.", variant: "destructive" });
      return;
    }

    try {
      setIsProcessing(true);
      setProcessingStatus("Decompressing base64 save payload...");

      const res = await fetch("/api/carx/extract-account", {
        method: "POST",
        headers: buildHeaders(),
        body: JSON.stringify({ compressed_string: rawStr })
      });

      const d = await res.json();
      if (!res.ok || !d.success) {
        throw new Error(d.message || "Failed to decompress CarX payload.");
      }

      const extracted = extractAccountJson(
        d.profile,
        d.compressed_string || rawStr,
        "compressed_string",
        `${d.nickname || "save"}_compressed.json`,
        d.carx_id
      );

      setExtractedData(extracted);
      toast({
        title: "Decompressed & Extracted!",
        description: `Extracted ${extracted.rawCarsCount} cars & full profile JSON.`
      });
    } catch (err: any) {
      toast({
        title: "Decompress Error",
        description: err.message || "Invalid CarX compressed string format.",
        variant: "destructive"
      });
    } finally {
      setIsProcessing(false);
      setProcessingStatus("");
    }
  };

  // File Upload (.json / .txt compressed or raw)
  const handleFileUpload = async (file: File) => {
    if (!file) return;
    setIsProcessing(true);
    setProcessingStatus(`Reading ${(file.size / 1024 / 1024).toFixed(2)} MB file...`);

    try {
      const text = await file.text();
      const trimmed = text.trim();

      if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
        setProcessingStatus("Detected compressed string file. Decompressing...");
        const res = await fetch("/api/carx/extract-account", {
          method: "POST",
          headers: buildHeaders(),
          body: JSON.stringify({ compressed_string: trimmed })
        });
        const d = await res.json();
        if (!res.ok || !d.success) throw new Error(d.message || "Failed to decompress file");
        const extracted = extractAccountJson(d.profile, d.compressed_string || trimmed, "file_upload", file.name, d.carx_id);
        setExtractedData(extracted);
        toast({ title: "Extracted Compressed File", description: `Loaded ${extracted.rawCarsCount} cars from ${file.name}` });
        return;
      }

      setProcessingStatus("Parsing JSON payload...");
      const parsed = JSON.parse(trimmed);
      if (parsed?.compressed_data || parsed?.d?.compressed_data || parsed?.data?.compressed_data) {
        const res = await fetch("/api/carx/extract-account", {
          method: "POST",
          headers: buildHeaders(),
          body: JSON.stringify({ profile: parsed })
        });
        const d = await res.json();
        if (res.ok && d.success) {
          const extracted = extractAccountJson(d.profile, d.compressed_string || "", "file_upload", file.name, d.carx_id);
          setExtractedData(extracted);
          toast({ title: "Extracted Wrapped File", description: `Decompressed ${extracted.rawCarsCount} cars from ${file.name}` });
          return;
        }
      }

      const extracted = extractAccountJson(parsed, "", "file_upload", file.name);
      setExtractedData(extracted);
      toast({ title: "JSON Extracted", description: `Loaded ${extracted.rawCarsCount} cars from ${file.name}` });
    } catch (err: any) {
      toast({
        title: "File Parse Error",
        description: err.message || "Failed to process file.",
        variant: "destructive"
      });
    } finally {
      setIsProcessing(false);
      setProcessingStatus("");
    }
  };

  useEffect(() => {
    if (initialFile) handleFileUpload(initialFile);
  }, [initialFile]);

  const safeSlug = (s?: string) => (s || "player").replace(/[^a-zA-Z0-9_-]+/g, "_");

  // Download Whole Account JSON
  const handleDownloadFullJson = () => {
    if (!extractedData) return;
    downloadBlob(
      JSON.stringify(extractedData.fullProfile, null, 2),
      `${safeSlug(extractedData.nickname)}_full_account_${Date.now()}.json`,
      "application/json"
    );
    toast({ title: "Downloaded Full JSON", description: "Complete CarX account JSON saved cleanly." });
  };

  // Download Raw / Repacked Compressed String (.TXT)
  const handleDownloadCompressedTxt = async () => {
    if (!extractedData) return;
    let str = extractedData.compressedString || "";
    if (!str) {
      try {
        const res = await fetch("/api/carx/compress-part", {
          method: "POST",
          headers: buildHeaders(),
          body: JSON.stringify({ data: extractedData.fullProfile })
        });
        const d = await res.json();
        if (res.ok && d.compressed_string) str = d.compressed_string;
      } catch {}
    }
    if (!str) {
      toast({ title: "Compress Unavailable", description: "Could not compress JSON right now.", variant: "destructive" });
      return;
    }
    downloadBlob(str, `${safeSlug(extractedData.nickname)}_compressed_${Date.now()}.txt`, "text/plain");
    toast({ title: "Downloaded Compressed (.TXT)", description: "Saved [len+gzip] CarX save string." });
  };

  // Download Individual Part JSON
  const handleDownloadPartJson = (partInfo: ExtractedPartInfo, rawOnly = false) => {
    const payload = rawOnly
      ? partInfo.data
      : {
          part_type: partInfo.key,
          extracted_at: new Date().toISOString(),
          source_nickname: extractedData?.nickname,
          source_carx_id: extractedData?.carxId,
          data: partInfo.data
        };
    downloadBlob(
      JSON.stringify(payload, null, 2),
      `${partInfo.key}_${safeSlug(extractedData?.nickname)}_${Date.now()}.json`,
      "application/json"
    );
    toast({ title: `Downloaded ${partInfo.key.toUpperCase()} JSON` });
  };

  // Download Compressed .TXT for an individual part or bundle
  const handleDownloadPartCompressed = async (name: string, data: any) => {
    try {
      const res = await fetch("/api/carx/compress-part", {
        method: "POST",
        headers: buildHeaders(),
        body: JSON.stringify({ data })
      });
      const d = await res.json();
      if (!res.ok || !d.compressed_string) throw new Error(d.message || "Failed to compress part");
      downloadBlob(d.compressed_string, `${name}_${safeSlug(extractedData?.nickname)}_${Date.now()}.txt`, "text/plain");
      toast({ title: `Downloaded ${name.toUpperCase()} Compressed (.TXT)` });
    } catch (err: any) {
      toast({ title: "Compress Failed", description: err.message || "Unable to compress data", variant: "destructive" });
    }
  };

  // Download Multi-Part Bundle JSON
  const handleDownloadSelectedBundle = () => {
    if (!extractedData) return;
    const bundleParts: Record<string, any> = {};
    let included = 0;
    for (const key of selectedParts) {
      const info = extractedData.parts[key];
      if (info?.hasData) {
        bundleParts[key] = info.data;
        included++;
      }
    }
    if (included === 0) {
      toast({ title: "Nothing Selected", description: "Select at least one populated subsystem to download.", variant: "destructive" });
      return;
    }
    const payload = {
      extracted_at: new Date().toISOString(),
      source_nickname: extractedData.nickname,
      source_carx_id: extractedData.carxId,
      selected_parts: Object.keys(bundleParts),
      parts: bundleParts
    };
    downloadBlob(
      JSON.stringify(payload, null, 2),
      `bundle_${included}parts_${safeSlug(extractedData.nickname)}_${Date.now()}.json`,
      "application/json"
    );
    toast({ title: `Downloaded ${included}-Part JSON Bundle` });
  };

  const togglePartSelected = (key: string) => {
    setSelectedParts(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const copyToClipboard = (text: string, keyName: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(keyName);
    setTimeout(() => setCopiedKey(null), 2000);
    toast({ title: "Copied to Clipboard" });
  };

  const filteredCars = (extractedData?.carsList || []).filter(c => {
    if (!carSearch) return true;
    return c.descId.toLowerCase().includes(carSearch.toLowerCase()) || c.id.includes(carSearch);
  });

  return (
    <div className="space-y-6">
      <div className="cyber-card rounded-3xl p-6 shadow-2xl border border-amber-500/30 bg-gradient-to-b from-amber-500/5 via-black/50 to-black/90">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-zinc-800">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-2xl shadow-[0_0_20px_rgba(245,158,11,0.25)]">
              ⚡
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-gaming font-bold text-base text-white uppercase tracking-wider">
                  CARX STREET JSON EXTRACTOR PRO
                </h3>
                <span className="text-[10px] font-chakra font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                  EXTRACT &amp; DOWNLOAD · 19 SUBSYSTEMS
                </span>
              </div>
              <p className="text-xs font-chakra text-zinc-400 mt-0.5">
                Extract clean CarX saves via Email/Pass, Active Token, Compressed String, or Upload — inspect and download full JSON, bundles, or compressed strings.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {onClose && (
              <button
                onClick={onClose}
                className="w-8 h-8 rounded-full bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer text-sm"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Processing Spinner */}
        {isProcessing && (
          <div className="py-12 text-center space-y-3">
            <RefreshCw className="w-8 h-8 animate-spin mx-auto text-amber-400 shadow-glow" />
            <h4 className="text-sm font-gaming font-bold text-white uppercase tracking-wider">
              {processingStatus || "EXTRACTING CARX DATA..."}
            </h4>
            <p className="text-xs font-chakra text-zinc-400">
              Authenticating with CarX Street v76 endpoints &amp; unpacking binary save...
            </p>
          </div>
        )}

        {/* Input Methods Tabs */}
        {!isProcessing && !extractedData && (
          <div className="pt-4 space-y-4">
            <div className="flex flex-wrap gap-2 p-1 bg-black/60 border border-zinc-800 rounded-2xl">
              {[
                { id: "login", label: "🔑 Email + Password", icon: LogIn },
                { id: "token", label: "🪪 Active Token", icon: Key },
                { id: "compressed", label: "📦 Compressed String", icon: FileCode },
                { id: "upload", label: "📁 Upload .JSON / .TXT", icon: Upload },
                { id: "paste", label: "📋 Paste Raw JSON", icon: Clipboard }
              ].map(t => (
                <button
                  key={t.id}
                  onClick={() => setActiveTab(t.id as any)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-chakra font-bold flex items-center gap-2 transition-all cursor-pointer ${
                    activeTab === t.id ? "bg-amber-500 text-black shadow-md" : "text-zinc-400 hover:text-white"
                  }`}
                >
                  <t.icon className="w-3.5 h-3.5" />
                  {t.label}
                </button>
              ))}
            </div>

            {/* Tab 1: Live Cloud Account Login */}
            {activeTab === "login" && (
              <div className="p-6 rounded-2xl bg-black/40 border border-zinc-800 space-y-4">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 text-xs font-gaming font-bold text-amber-400 uppercase tracking-wider">
                    <Mail className="w-4 h-4" /> Direct CarX Account Extract (Login + Session + Profile)
                  </div>
                  {connectedSession?.token && (
                    <button
                      type="button"
                      onClick={() => handleTokenExtract(connectedSession.token)}
                      className="px-3 py-1 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/40 text-cyan-300 text-[11px] font-mono font-bold cursor-pointer"
                    >
                      ⚡ Extract Current Connected Session ({connectedSession.email || "Active"})
                    </button>
                  )}
                </div>
                <p className="text-xs font-chakra text-zinc-400">
                  Uses deterministic device IDs + fresh street-prod session minting to extract any account&apos;s live JSON &amp; compressed backup safely without modifying anything.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-chakra text-zinc-400 mb-1 block">CarX Account Email</label>
                    <input
                      value={loginEmail}
                      onChange={e => setLoginEmail(e.target.value)}
                      onKeyDown={e => e.key === "Enter" && handleCloudLoginExtract()}
                      placeholder="e.g. driver@carxming.com"
                      className="w-full px-4 py-2.5 bg-black/80 border border-zinc-800 focus:border-amber-400 rounded-xl text-xs text-white font-mono focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-chakra text-zinc-400 mb-1 block">CarX Account Password</label>
                    <input
                      type="password"
                      value={loginPassword}
                      onChange={e => setLoginPassword(e.target.value)}
                      onKeyDown={e => e.key === "Enter" && handleCloudLoginExtract()}
                      placeholder="••••••••••••"
                      className="w-full px-4 py-2.5 bg-black/80 border border-zinc-800 focus:border-amber-400 rounded-xl text-xs text-white font-mono focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <button
                    onClick={handleCloudLoginExtract}
                    disabled={!loginEmail.trim() || !loginPassword.trim()}
                    className="flex items-center gap-2 px-6 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-yellow-400 text-black font-gaming font-bold text-xs uppercase tracking-wider cursor-pointer hover:from-amber-400 hover:to-yellow-300 shadow-[0_0_20px_rgba(245,158,11,0.3)] disabled:opacity-50"
                  >
                    <Sparkles className="w-4 h-4" />
                    EXTRACT JSON FROM CLOUD
                  </button>
                </div>
              </div>
            )}

            {/* Tab 2: Active Token Extract */}
            {activeTab === "token" && (
              <div className="p-6 rounded-2xl bg-black/40 border border-zinc-800 space-y-4">
                <div className="flex items-center gap-2 text-xs font-gaming font-bold text-cyan-400 uppercase tracking-wider">
                  <Key className="w-4 h-4" /> Extract Using Existing JWT / Session Token
                </div>
                <textarea
                  value={rawTokenInput}
                  onChange={e => setRawTokenInput(e.target.value)}
                  placeholder="Paste CarX Bearer / JWT token..."
                  className="w-full h-28 bg-black/80 border border-zinc-800 focus:border-cyan-400 rounded-2xl p-4 text-xs font-mono text-cyan-200 focus:outline-none resize-none"
                />
                <div className="flex justify-end">
                  <button
                    onClick={() => handleTokenExtract()}
                    disabled={!rawTokenInput.trim()}
                    className="flex items-center gap-2 px-6 py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-black font-gaming font-bold text-xs uppercase tracking-wider cursor-pointer disabled:opacity-50"
                  >
                    <Download className="w-4 h-4" />
                    EXTRACT VIA TOKEN
                  </button>
                </div>
              </div>
            )}

            {/* Tab 3: Compressed String */}
            {activeTab === "compressed" && (
              <div className="p-6 rounded-2xl bg-black/40 border border-zinc-800 space-y-4">
                <div className="flex items-center gap-2 text-xs font-gaming font-bold text-purple-400 uppercase tracking-wider">
                  <FileCode className="w-4 h-4" /> Decompress Base64 Save String
                </div>
                <p className="text-xs font-chakra text-zinc-400">
                  Supports raw base64 `compressed_data`, plain `H4sI...` gzip base64, or wrapped JSON `{`{ d: { compressed_data } }`}`.
                </p>
                <textarea
                  ref={compressedTextareaRef}
                  placeholder="Paste base64 compressed data here..."
                  className="w-full h-36 bg-black/80 border border-zinc-800 focus:border-purple-400 rounded-2xl p-4 text-xs font-mono text-purple-200 focus:outline-none resize-none leading-relaxed"
                />
                <div className="flex justify-end">
                  <button
                    onClick={handleExtractFromCompressedString}
                    className="flex items-center gap-2 px-6 py-2.5 rounded-xl bg-purple-500 hover:bg-purple-400 text-black font-gaming font-bold text-xs uppercase tracking-wider cursor-pointer shadow-[0_0_20px_rgba(168,85,247,0.3)]"
                  >
                    <Sparkles className="w-4 h-4" />
                    DECOMPRESS &amp; EXTRACT JSON
                  </button>
                </div>
              </div>
            )}

            {/* Tab 4: Upload File */}
            {activeTab === "upload" && (
              <div className="border-2 border-dashed border-zinc-800 rounded-3xl p-10 text-center flex flex-col items-center justify-center bg-black/40">
                <div className="w-16 h-16 rounded-2xl bg-zinc-900 border border-zinc-700 flex items-center justify-center text-3xl mb-3 shadow-inner">
                  📁
                </div>
                <h4 className="text-sm font-gaming font-bold text-white uppercase tracking-wider">
                  Select Save File (.JSON or .TXT)
                </h4>
                <p className="text-xs font-chakra text-zinc-400 mt-1 max-w-md">
                  Supports full CarX account JSON dumps, compressed string `.txt` files, or API response envelopes up to 50MB.
                </p>
                <label className="mt-4 px-6 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-black font-gaming font-bold text-xs uppercase tracking-wider cursor-pointer shadow-[0_0_20px_rgba(245,158,11,0.3)] transition-all inline-flex items-center gap-2">
                  <Upload className="w-4 h-4" />
                  CHOOSE FILE
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,.txt,.save,application/json,text/plain,*/*"
                    className="hidden"
                    onChange={e => {
                      const file = e.target.files?.[0];
                      if (file) handleFileUpload(file);
                      e.target.value = "";
                    }}
                  />
                </label>
              </div>
            )}

            {/* Tab 5: Paste Raw JSON */}
            {activeTab === "paste" && (
              <div className="space-y-3">
                <textarea
                  ref={textareaRef}
                  placeholder="Paste complete CarX profile JSON (or { d: { compressed_data } }) here..."
                  className="w-full h-48 bg-black/90 border border-zinc-800 focus:border-amber-400 rounded-2xl p-4 text-xs font-mono text-zinc-300 focus:outline-none resize-none leading-relaxed"
                />
                <div className="flex justify-end">
                  <button
                    onClick={async () => {
                      const text = textareaRef.current?.value?.trim();
                      if (!text) return;
                      try {
                        const parsed = JSON.parse(text);
                        if (parsed?.compressed_data || parsed?.d?.compressed_data || parsed?.data?.compressed_data) {
                          setIsProcessing(true);
                          const res = await fetch("/api/carx/extract-account", {
                            method: "POST",
                            headers: buildHeaders(),
                            body: JSON.stringify({ profile: parsed })
                          });
                          const d = await res.json();
                          if (res.ok && d.success) {
                            setExtractedData(extractAccountJson(d.profile, d.compressed_string || "", "json_paste", "pasted_data.json", d.carx_id));
                            toast({ title: "Parsed & Decompressed JSON!" });
                            return;
                          }
                        }
                        const extracted = extractAccountJson(parsed, "", "json_paste", "pasted_data.json");
                        setExtractedData(extracted);
                        toast({ title: "Parsed JSON", description: `Extracted ${extracted.rawCarsCount} cars` });
                      } catch (err: any) {
                        toast({ title: "Invalid JSON", description: err.message, variant: "destructive" });
                      } finally {
                        setIsProcessing(false);
                      }
                    }}
                    className="flex items-center gap-2 px-6 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-yellow-400 text-black font-gaming font-bold text-xs uppercase tracking-wider cursor-pointer shadow-[0_0_20px_rgba(245,158,11,0.3)]"
                  >
                    <Sparkles className="w-4 h-4" />
                    EXTRACT FROM JSON
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Extracted Account Results & Download Dashboard */}
        {!isProcessing && extractedData && (
          <div className="pt-4 space-y-6">
            <div className="p-4 rounded-2xl bg-black/60 border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-xl">
                  👤
                </div>
                <div>
                  <div className="text-sm font-gaming font-bold text-white uppercase tracking-wider flex items-center gap-2 flex-wrap">
                    <span>{extractedData.nickname}</span>
                    <span className="text-amber-400 font-mono text-xs">ID: {extractedData.carxId}</span>
                    {extractedData.dataVersion && (
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/40">
                        PDV {extractedData.dataVersion}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-chakra text-zinc-400 mt-0.5">
                    {extractedData.rawCarsCount} Cars ({extractedData.uniqueModelsCount} Unique) · {extractedData.mapsCount}/6 Maps · {extractedData.realEstatesCount} Properties · {extractedData.clubsCount} Clubs
                  </div>
                </div>
              </div>

              <button
                onClick={() => setExtractedData(null)}
                className="px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-chakra font-bold text-xs transition-all cursor-pointer shrink-0"
              >
                EXTRACT ANOTHER
              </button>
            </div>

            {/* Metrics Overview */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-center">
                <span className="text-2xl">🏎️</span>
                <div className="text-xl font-mono font-bold text-amber-300 mt-0.5">{extractedData.rawCarsCount}</div>
                <div className="text-[10px] font-chakra text-amber-400 uppercase tracking-wider">Cars ({extractedData.uniqueModelsCount} Models)</div>
              </div>

              <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-center">
                <span className="text-2xl">💵</span>
                <div className="text-base font-mono font-bold text-emerald-300 mt-0.5 truncate">
                  {extractedData.resources?.cash !== undefined ? extractedData.resources.cash.toLocaleString() : "N/A"}
                </div>
                <div className="text-[10px] font-chakra text-emerald-400 uppercase tracking-wider">Silver Cash</div>
              </div>

              <div className="p-3.5 rounded-2xl bg-yellow-500/10 border border-yellow-500/30 text-center">
                <span className="text-2xl">🪙</span>
                <div className="text-base font-mono font-bold text-yellow-300 mt-0.5 truncate">
                  {extractedData.resources?.gold !== undefined ? extractedData.resources.gold.toLocaleString() : "N/A"}
                </div>
                <div className="text-[10px] font-chakra text-yellow-400 uppercase tracking-wider">Gold Coins</div>
              </div>

              <div className="p-3.5 rounded-2xl bg-cyan-500/10 border border-cyan-500/30 text-center">
                <span className="text-2xl">🗺️</span>
                <div className="text-xl font-mono font-bold text-cyan-300 mt-0.5">{extractedData.mapsCount}/6</div>
                <div className="text-[10px] font-chakra text-cyan-400 uppercase tracking-wider">{extractedData.realEstatesCount} Properties</div>
              </div>

              <div className="p-3.5 rounded-2xl bg-purple-500/10 border border-purple-500/30 text-center">
                <span className="text-2xl">⭐</span>
                <div className="text-xl font-mono font-bold text-purple-300 mt-0.5">
                  {extractedData.hasPremium ? "ACTIVE" : "INACTIVE"}
                </div>
                <div className="text-[10px] font-chakra text-purple-400 uppercase tracking-wider">
                  {extractedData.resources?.level ? `Lv.${extractedData.resources.level} · SP` : "Street Pass"}
                </div>
              </div>
            </div>

            {/* Download & Export Actions */}
            <div className="p-4 rounded-2xl bg-gradient-to-r from-amber-500/15 via-zinc-900 to-emerald-500/15 border border-amber-500/40 flex flex-col md:flex-row items-center justify-between gap-4 shadow-xl">
              <div>
                <h4 className="text-sm font-gaming font-bold text-white uppercase tracking-wider flex items-center gap-2">
                  <Database className="w-4 h-4 text-amber-400" /> DOWNLOAD FULL ACCOUNT SAVE
                </h4>
                <p className="text-xs font-chakra text-zinc-400 mt-0.5">
                  Download clean JSON (`{safeSlug(extractedData.nickname)}_full_account.json`) or compressed `.txt` string for backups &amp; restore.
                </p>
              </div>

              <div className="flex items-center gap-2 flex-wrap w-full md:w-auto">
                <button
                  onClick={handleDownloadFullJson}
                  data-testid="button-download-full-json"
                  className="flex-1 md:flex-none flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-400 text-black font-gaming font-bold text-xs uppercase tracking-wider cursor-pointer hover:from-emerald-400 hover:to-teal-300 shadow-[0_0_20px_rgba(16,185,129,0.3)]"
                >
                  <Download className="w-4 h-4" />
                  DOWNLOAD FULL .JSON
                </button>

                <button
                  onClick={handleDownloadCompressedTxt}
                  className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-purple-500/20 hover:bg-purple-500/30 text-purple-200 border border-purple-500/40 text-xs font-chakra font-bold cursor-pointer"
                >
                  <Download className="w-4 h-4 text-purple-300" />
                  COMPRESSED .TXT
                </button>

                <button
                  onClick={() => copyToClipboard(JSON.stringify(extractedData.fullProfile, null, 2), "full_json")}
                  className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border border-zinc-700 text-xs font-chakra font-bold cursor-pointer"
                >
                  {copiedKey === "full_json" ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                  COPY JSON
                </button>

                {extractedData.compressedString && (
                  <button
                    onClick={() => copyToClipboard(extractedData.compressedString!, "full_comp")}
                    className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border border-zinc-700 text-xs font-chakra font-bold cursor-pointer"
                  >
                    {copiedKey === "full_comp" ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                    COPY STRING
                  </button>
                )}
              </div>
            </div>

            {/* 19 Individual Subsystems Grid with Multi-Select Bundle Export */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-gaming font-bold text-amber-400 uppercase tracking-wider flex items-center gap-2">
                  <Layers className="w-4 h-4" /> 19 SUBSYSTEMS (SELECT &amp; DOWNLOAD INDIVIDUALLY OR BUNDLED)
                </h4>
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setSelectedParts(new Set(Object.values(extractedData.parts).filter(p => p.hasData).map(p => p.key)))}
                    className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-[11px] font-mono text-zinc-300 cursor-pointer"
                  >
                    Select All Populated
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedParts(new Set())}
                    className="px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-[11px] font-mono text-zinc-400 cursor-pointer"
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadSelectedBundle}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-black text-[11px] font-gaming font-bold cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    DOWNLOAD SELECTED ({selectedParts.size})
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {Object.values(extractedData.parts).map(part => {
                  const isChecked = selectedParts.has(part.key);
                  return (
                    <div
                      key={part.key}
                      className={`p-3.5 rounded-2xl border transition-all ${
                        part.hasData
                          ? isChecked
                            ? "bg-amber-500/10 border-amber-500/50"
                            : "bg-black/60 border-zinc-800 hover:border-amber-500/40"
                          : "bg-black/30 border-zinc-900 opacity-50"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2 min-w-0">
                          {part.hasData && (
                            <button
                              type="button"
                              onClick={() => togglePartSelected(part.key)}
                              className="mt-0.5 text-amber-400 hover:text-amber-300 cursor-pointer shrink-0"
                            >
                              {isChecked ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4 text-zinc-600" />}
                            </button>
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-base">{part.icon}</span>
                              <h5 className="text-xs font-gaming font-bold text-white uppercase">{part.key}</h5>
                              {part.hasData ? (
                                <span className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                                  {part.count}
                                </span>
                              ) : (
                                <span className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-zinc-800 text-zinc-500">Empty</span>
                              )}
                            </div>
                            <p className="text-[11px] font-chakra text-zinc-400 mt-1 truncate">{part.desc}</p>
                          </div>
                        </div>

                        {part.hasData && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              onClick={() => setInspectingPartModal(part)}
                              className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white transition-all cursor-pointer"
                              title={`Inspect ${part.key} JSON`}
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => handleDownloadPartJson(part)}
                              className="p-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 transition-all cursor-pointer"
                              title={`Download ${part.key}.json`}
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Extracted Garage Cars Section */}
            {extractedData.rawCarsCount > 0 && (
              <div className="space-y-3 pt-2">
                <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
                  <h4 className="text-xs font-gaming font-bold text-purple-400 uppercase tracking-wider flex items-center gap-2">
                    <Car className="w-4 h-4" /> EXTRACTED GARAGE VEHICLES ({extractedData.rawCarsCount})
                  </h4>
                  <div className="flex items-center gap-2 w-full sm:w-auto">
                    <div className="relative flex-1 sm:w-64">
                      <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
                      <input
                        value={carSearch}
                        onChange={e => setCarSearch(e.target.value)}
                        placeholder="Search model or ID..."
                        className="w-full pl-8 pr-3 py-1.5 bg-black/60 border border-zinc-800 rounded-xl text-xs text-white font-mono focus:outline-none focus:border-purple-400"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        downloadBlob(
                          JSON.stringify(extractedData.carsDict, null, 2),
                          `cars_dict_${safeSlug(extractedData.nickname)}_${Date.now()}.json`,
                          "application/json"
                        );
                        toast({ title: "Downloaded Garage Cars JSON" });
                      }}
                      className="px-3 py-1.5 rounded-xl bg-purple-500/20 hover:bg-purple-500/30 border border-purple-500/40 text-purple-200 text-xs font-chakra font-bold flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" /> CARS .JSON
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 max-h-[380px] overflow-y-auto pr-1">
                  {filteredCars.map(car => (
                    <div
                      key={car.id}
                      className={`cyber-card rounded-2xl p-3.5 border transition-all ${
                        car.isTuned ? "border-purple-500/30 bg-purple-500/5" : "border-zinc-800 bg-black/40"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-base">🏎️</span>
                            <h5 className="text-xs font-mono font-bold text-white truncate">{car.descId}</h5>
                          </div>
                          <div className="flex items-center gap-2 mt-1 flex-wrap">
                            <span className="text-[10px] font-mono text-zinc-500">#{car.id}</span>
                            <span
                              className={`text-[9px] font-chakra font-bold px-1.5 py-0.2 rounded border ${
                                car.isTuned ? "bg-purple-500/20 text-purple-300 border-purple-500/40" : "bg-zinc-800 text-zinc-500 border-zinc-700"
                              }`}
                            >
                              {car.isTuned ? "TUNED / BUILT" : "STOCK"}
                            </span>
                            {car.partsCount ? (
                              <span className="text-[9px] font-mono text-zinc-400">{car.partsCount}p</span>
                            ) : null}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            onClick={() => setInspectingCar(car)}
                            className="p-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-white transition-all cursor-pointer"
                            title="Inspect Car JSON"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => {
                              downloadBlob(
                                JSON.stringify({ [car.id]: car.details }, null, 2),
                                `car_${safeSlug(car.descId)}_${car.id}.json`,
                                "application/json"
                              );
                              toast({ title: `Downloaded ${car.descId}` });
                            }}
                            className="p-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-purple-300 hover:text-white transition-all cursor-pointer"
                            title="Download Car JSON"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Part Inspection Modal */}
      {inspectingPartModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
          <div className="cyber-card rounded-3xl max-w-3xl w-full max-h-[85vh] flex flex-col shadow-2xl border border-amber-500/40 overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-800 bg-zinc-900/90 flex-wrap gap-2">
              <div className="flex items-center gap-3">
                <span className="text-2xl">{inspectingPartModal.icon}</span>
                <div>
                  <h4 className="text-sm font-gaming font-bold text-white tracking-wide uppercase">
                    {inspectingPartModal.key} SUBSYSTEM
                  </h4>
                  <p className="text-[11px] font-chakra text-zinc-400">{inspectingPartModal.desc}</p>
                </div>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  onClick={() => handleDownloadPartJson(inspectingPartModal, false)}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 text-xs font-chakra font-bold cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> .JSON
                </button>
                <button
                  onClick={() => handleDownloadPartJson(inspectingPartModal, true)}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-chakra font-bold cursor-pointer"
                  title="Download raw data without wrapper metadata"
                >
                  <Download className="w-3.5 h-3.5" /> RAW .JSON
                </button>
                <button
                  onClick={() => handleDownloadPartCompressed(inspectingPartModal.key, inspectingPartModal.data)}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-purple-500/20 hover:bg-purple-500/30 text-purple-200 border border-purple-500/40 text-xs font-chakra font-bold cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> .TXT
                </button>
                <button
                  onClick={() => copyToClipboard(JSON.stringify(inspectingPartModal.data, null, 2), inspectingPartModal.key)}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-500/40 text-xs font-chakra font-bold cursor-pointer"
                >
                  {copiedKey === inspectingPartModal.key ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />} COPY
                </button>
                <button
                  onClick={() => setInspectingPartModal(null)}
                  className="w-8 h-8 rounded-full bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer text-sm ml-1"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-6 overflow-y-auto flex-1 bg-black/90 text-xs font-mono text-zinc-300">
              <pre className="whitespace-pre-wrap break-all select-text">
                {JSON.stringify(inspectingPartModal.data, null, 2)}
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* Car Inspection Modal */}
      {inspectingCar && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
          <div className="cyber-card rounded-3xl max-w-2xl w-full max-h-[80vh] flex flex-col shadow-2xl border border-purple-500/40 overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-800 bg-zinc-900/90">
              <div className="flex items-center gap-3">
                <span className="text-2xl">🏎️</span>
                <div>
                  <h4 className="text-sm font-gaming font-bold text-white tracking-wide">{inspectingCar.descId}</h4>
                  <p className="text-[11px] font-mono text-purple-400">Slot ID: #{inspectingCar.id}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    downloadBlob(
                      JSON.stringify({ [inspectingCar.id]: inspectingCar.details }, null, 2),
                      `car_${safeSlug(inspectingCar.descId)}_${inspectingCar.id}.json`,
                      "application/json"
                    );
                    toast({ title: `Downloaded ${inspectingCar.descId}` });
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-chakra font-bold text-xs cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> .JSON
                </button>
                <button
                  onClick={() => copyToClipboard(JSON.stringify(inspectingCar.details, null, 2), inspectingCar.id)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-purple-500/20 text-purple-300 border border-purple-500/40 font-chakra font-bold text-xs cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" /> COPY
                </button>
                <button
                  onClick={() => setInspectingCar(null)}
                  className="w-8 h-8 rounded-full bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer text-sm ml-2"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-6 overflow-y-auto flex-1 bg-black/90 text-xs font-mono text-purple-200">
              <pre className="whitespace-pre-wrap break-all select-text">
                {JSON.stringify(inspectingCar.details, null, 2)}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
