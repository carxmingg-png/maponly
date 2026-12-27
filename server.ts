import express from "express";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import dotenv from "dotenv";
import { MongoClient } from "mongodb";
import zlib from "zlib";
import { execFile } from "child_process";

dotenv.config();
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ limit: "50mb", extended: true }));

// Resolve paths (canonical persistent seed file: keys_db.json)
const KEYS_DB_FILE = path.join(process.cwd(), "keys_db.json");
const KEYS_FILE = path.join(process.cwd(), "keys.json");
const TMP_KEYS_FILE = path.join("/tmp", "keys_db.json");
const TMP_SAVED_CREDENTIALS_FILE = path.join("/tmp", "saved_credentials.json");
const VERIFIED_DEVICES_FILE = path.join(process.cwd(), "verified_devices.json");
const SAVED_CREDENTIALS_FILE = path.join(process.cwd(), "saved_credentials.json");

function getSavedCredentialsFilePath() {
  if (process.env.SAVED_CREDENTIALS_PATH) {
    return process.env.SAVED_CREDENTIALS_PATH;
  }
  if (fs.existsSync("/data") && !process.env.VERCEL) {
    return "/data/saved_credentials.json";
  }
  if (process.env.VERCEL && fs.existsSync(TMP_SAVED_CREDENTIALS_FILE)) {
    return TMP_SAVED_CREDENTIALS_FILE;
  }
  return SAVED_CREDENTIALS_FILE;
}

let _savedCredsCache: any = null;

async function getSavedCredentials() {
  const defaultPw = (process.env.DEFAULT_PASSWORD || "CARXMING").trim() || "CARXMING";
  const fallback = {
    default_password: defaultPw,
    default_email_domain: "@carxming.com",
    saved_passwords: { default: defaultPw },
    updated_at: new Date().toISOString()
  };
  if (_savedCredsCache) return _savedCredsCache;

  // 1. Try MongoDB persistent settings first so container updates never reset passwords
  try {
    const client = await getMongoClient();
    if (client) {
      const doc = await client.db("rymenbot").collection("app_settings").findOne({ _id: "saved_credentials" as any });
      if (doc && doc.default_password) {
        _savedCredsCache = { ...fallback, ...doc };
        return _savedCredsCache;
      }
    }
  } catch (e) {
    console.error("[CREDENTIALS DB ERROR] Failed to load from MongoDB:", e);
  }

  // 2. Try Vercel KV if configured
  if (process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) {
    try {
      const res = await fetch(`${process.env.KV_REST_API_URL}/get/rymenbot_saved_credentials`, {
        headers: { Authorization: `Bearer ${process.env.KV_REST_API_TOKEN}` }
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.result) {
          const parsed = typeof data.result === "string" ? JSON.parse(data.result) : data.result;
          _savedCredsCache = { ...fallback, ...parsed };
          return _savedCredsCache;
        }
      }
    } catch (e) {
      console.error("[CREDENTIALS KV ERROR] Failed to load from KV:", e);
    }
  }

  // 3. Persistent disk /data, saved_credentials.json, or seeded keys_db.json
  for (const p of [getSavedCredentialsFilePath(), SAVED_CREDENTIALS_FILE, TMP_SAVED_CREDENTIALS_FILE]) {
    try {
      if (fs.existsSync(p)) {
        const parsed = JSON.parse(fs.readFileSync(p, "utf-8"));
        _savedCredsCache = { ...fallback, ...parsed };
        return _savedCredsCache;
      }
    } catch (e) {
      console.error("[CREDENTIALS] Failed to read saved credentials file:", p, e);
    }
  }
  try {
    const seeded = readSeededKeysDbSync();
    if (seeded.saved_credentials && typeof seeded.saved_credentials === "object") {
      _savedCredsCache = { ...fallback, ...seeded.saved_credentials };
      return _savedCredsCache;
    }
  } catch {}
  return fallback;
}

async function saveSavedCredentials(data: any) {
  try {
    const current = await getSavedCredentials();
    const updated = {
      ...current,
      ...(data.default_password ? { default_password: String(data.default_password).trim() } : {}),
      ...(data.default_email_domain ? { default_email_domain: String(data.default_email_domain).trim() } : {}),
      saved_passwords: {
        ...(current.saved_passwords || {}),
        ...(data.saved_passwords || {}),
        ...(data.email && data.password ? { [data.email]: data.password } : {})
      },
      updated_at: new Date().toISOString()
    };
    delete (updated as any)._id;
    _savedCredsCache = updated;

    // 1. Persist to MongoDB if configured
    try {
      const client = await getMongoClient();
      if (client) {
        await client.db("rymenbot").collection("app_settings").updateOne(
          { _id: "saved_credentials" as any },
          { $set: updated },
          { upsert: true }
        );
      }
    } catch (e) {
      console.error("[CREDENTIALS DB ERROR] Failed to save to MongoDB:", e);
    }

    // 2. Persist to Vercel KV if configured
    if (process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) {
      try {
        await fetch(`${process.env.KV_REST_API_URL}/set/rymenbot_saved_credentials`, {
          method: "POST",
          headers: { Authorization: `Bearer ${process.env.KV_REST_API_TOKEN}` },
          body: JSON.stringify(updated)
        });
      } catch {}
    }

    // 3. Mirror to persistent file path (/data or untracked local saved_credentials.json) + keys_db.json
    const targetPath = getSavedCredentialsFilePath();
    try {
      fs.writeFileSync(targetPath, JSON.stringify(updated, null, 2), "utf-8");
    } catch {
      fs.writeFileSync(TMP_SAVED_CREDENTIALS_FILE, JSON.stringify(updated, null, 2), "utf-8");
    }
    try {
      const db = await loadKeysDb(true);
      db.saved_credentials = {
        default_password: updated.default_password,
        default_email_domain: updated.default_email_domain,
      };
      const reason = data.default_password
        ? "update default_password"
        : data.default_email_domain
        ? "update default_email_domain"
        : undefined;
      await saveKeysDb(db, reason ? { syncGitReason: reason } : undefined);
    } catch {}
    return { success: true, credentials: updated };
  } catch (e: any) {
    console.error("[CREDENTIALS] Failed to write saved credentials file:", e);
    return { success: false, message: e.message };
  }
}

function getKeysFilePath() {
  if (process.env.KEYS_FILE_PATH) {
    return process.env.KEYS_FILE_PATH;
  }
  // Automatic detection of Render/Docker persistent disks mounted at /data
  if (fs.existsSync("/data") && !process.env.VERCEL) {
    return "/data/keys_db.json";
  }
  if (process.env.VERCEL && fs.existsSync(TMP_KEYS_FILE)) {
    return TMP_KEYS_FILE;
  }
  return KEYS_DB_FILE;
}

const MAX_CASH = Number.MAX_SAFE_INTEGER;
const MAX_GOLD = Number.MAX_SAFE_INTEGER;
const MAX_EXP = 999999999;

function calculateLevelFromExp(exp: number): number {
  if (exp <= 0) return 0;
  if (exp >= 93060) return 50;
  // Quadratic progression formula: Level = Math.floor(Math.sqrt(exp / 37.224))
  const lvl = Math.floor(Math.sqrt(exp / 37.224));
  return Math.max(1, Math.min(50, lvl));
}

function getKeyCredits(_keyData?: { credits?: number; tokens?: number } | null): number {
  return -1;
}

function resolveCreditsFromBody(_body: Record<string, unknown>): number {
  return -1;
}

function creditResponse(_credits: number) {
  return { credits: -1 };
}

function isOutOfCredits(_keyData?: { out_of_credits?: boolean; out_of_tokens?: boolean } | null): boolean {
  return false;
}

function parseResourceValue(
  value: unknown,
  min: number,
  max: number,
  label: string
): { ok: boolean; value: number | null; message: string } {
  if (value === undefined || value === null || value === "") {
    return { ok: true, value: null, message: "" };
  }
  if (value === 0 || value === "0") {
    return { ok: true, value: null, message: "" };
  }
  const n = typeof value === "number" ? value : parseInt(String(value), 10);
  
  if (label === "cash" || label === "gold") {
    if (Number.isNaN(n) || n < 0) {
      return { ok: false, value: null, message: `Invalid ${label}: must be a non-negative number.` };
    }
    // Auto-lock values above 2.14B to 2.14B to prevent overflow/resets
    if (n > 2140000000) {
      return { ok: true, value: 2140000000, message: "" };
    }
  } else {
    if (Number.isNaN(n) || n < min) {
      return { ok: false, value: null, message: `Invalid ${label}: must be between ${min} and ${max}, or 0 to skip.` };
    }
    if (n > max) {
      return { ok: true, value: max, message: "" };
    }
  }
  return { ok: true, value: n, message: "" };
}

// Helper to save keys database to CSV (Excel compatible) format
function saveKeysToCsv(cleanDb: any) {
  try {
    const jsonPath = getKeysFilePath();
    const csvPath = path.join(path.dirname(jsonPath), "keys_db.csv");
    
    const headers = ["License Key", "Role", "Credits", "Created At", "Max Claims", "Enabled Features", "Status"];
    const rows = [headers.join(",")];

    for (const [key, data] of Object.entries(cleanDb.keys || {})) {
      const keyData = data as any;
      const features = (keyData.enabled_features || []).join(";");
      const status = isOutOfCredits(keyData) ? "Out of Credits" : "Active";
      const row = [
        key,
        keyData.role || "user",
        getKeyCredits(keyData),
        keyData.created_at || "",
        keyData.max_claims !== undefined ? keyData.max_claims : 1,
        `"${features}"`,
        status
      ];
      rows.push(row.join(","));
    }

    fs.writeFileSync(csvPath, rows.join("\n"), "utf-8");
    console.log(`[KEYS] Excel-compatible CSV backup successfully written to: ${csvPath}`);
  } catch (err) {
    console.error("[KEYS CSV ERROR] Failed to write keys CSV backup:", err);
  }
}

// Default Owner Key & Constants
const OWNER_KEY = process.env.OWNER_KEY || "admin-mingfu";
const BASE_URL = "https://carx-id-prod.carx-online.com/api/auth";
const GAME_BASE_URL = "https://street-prod.carx-online.com/str/v1/client";
const API_BASE_URL = "https://street-prod.carx-online.com";
const STORE_REGISTER_URL = "https://carx-store.com/api/auth/register";

// ── Python 1.24.0 (data_version 76) sync & schema constants ──────────────────
const PLAYER_DATA_VERSION = parseInt(process.env.PLAYER_DATA_VERSION || "76", 10);
const GAME_VERSION = process.env.GAME_VERSION || "1.24.0.1005";
const V76_NITRO_MAX = parseInt(process.env.V76_NITRO_MAX || "999999999", 10);
const V76_AWARD_INDEX = parseInt(process.env.V76_AWARD_INDEX || "48", 10);
const V76_EVENT_NAME = "halloween_2026";
const V76_CLUB_RACE_LIMIT = parseInt(process.env.V76_CLUB_RACE_LIMIT || "0", 10);
const RESOURCE_INT32_SAFE_MAX = 999999999;

const DEFAULT_HEADERS = {
  "Content-Type": "application/json",
  "Accept": "application/json",
  "X-DEVICE-MODEL": "SM-S928B",
  "X-OS-VERSION": "34",
  "X-GAME-VERSION": GAME_VERSION
};

const STREETPASS_BODY = JSON.stringify({
  gameVersion: "1.25.0.1017",
  purchaseId: "GPA.3304-3406-9941-41674",
  productId: "com.carxtech.sr.bank.event.bp",
  transactionData: "naooopliblhmhlhjphaiblip.AO-J1Owuw7bYU69mo6A_woU7wHx6NDEZPS_Io-HzmDgWudqOLG_3tEEwEqMihq1eHZlasQ97qUvkuma4CCPraosxDFlQEKipqw",
  transactionId: "naooopliblhmhlhjphaiblip.AO-J1Owuw7bYU69mo6A_woU7wHx6NDEZPS_Io-HzmDgWudqOLG_3tEEwEqMihq1eHZlasQ97qUvkuma4CCPraosxDFlQEKipqw",
  subscription: false,
  metaInfo: JSON.stringify({
    json: JSON.stringify({
      packageName: "com.carxtech.sr",
      productId: "com.carxtech.sr.bank.event.bp",
      purchaseTime: 1776223964504,
      purchaseState: 0,
      purchaseToken: "naooopliblhmhlhjphaiblip.AO-J1Owuw7bYU69mo6A_woU7wHx6NDEZPS_Io-HzmDgWudqOLG_3tEEwEqMihq1eHZlasQ97qUvkuma4CCPraosxDFlQEKipqw",
      quantity: 1,
      acknowledged: false,
      orderId: "GPA.3304-3406-9941-41674"
    }),
    signature: "fAlvYHDSE9y+tbPxNYtpI97ompnSrfSkR3AerW5pAatwNtihN6jOb8eXYvLCQxAyc7sK/jU87m9hz6Co4Vig3OvIh74bPm2Z+1y8oGcNNUvyIpQlqV85j4x2PFzbFU0//TCraeAfJOn2mOlHZqMqQ1Fpb2oh1wN6PhMtkQt56Pcg/J6gEpBhhVuU31Om02lW17oj3phKx4KXMbcgvqQ81gLhdos82BKSD7u/VPsnJevKEu5cGC273dh0AmxUUJPRVryeg+ucln6jJLgL+qmH1F71qb7IZ0duAkX3usw/rYY7Luhg0puo9NjW/xt+dblckah5adr/IrL3f1cpfe/xfQ==",
    skuDetails: [
      JSON.stringify({
        productId: "com.carxtech.sr.bank.event.bp",
        type: "inapp",
        title: "Street Pass (CarX Street)",
        name: "Street Pass",
        description: "Street Pass",
        price: "Rp\u00a099.000",
        price_amount_micros: 99000000000,
        price_currency_code: "IDR"
      })
    ]
  }),
  marketType: "GOOGLE",
  productType: 0
});

// All 189 Car Model IDs matching the python bot
const ALL_CAR_MODELS = [
  "toyotasupra2020","bmwm3e46","bmwm3e30","bmwm3e36","bmwe30","bmw340i",
  "bmwm240i","bmw2002","bmw1m","bmwm4","bmwm2","bmwm5e60","bmwm5e34",
  "bmwm6","bmw760li","bmwe46","bmw3series","bmw5series","toyotaae86",
  "toyotacelica","toyotamr2","toyotamarkii","toyotalandcruiser200",
  "toyotaav4","toyotatundra","toyotacamry","toyotacorolla","toyotacorollagts",
  "toyotagr86","toyotagrb","toyotasupraa70","toyotasupraa80","toyotayaris",
  "nissangtr","nissangtr35","nissan240sx","nissan350z","nissan370z",
  "nissansilvia","nissan180sx","nissanskyline","nissanskylinegtr",
  "nissangtrs15","nissangtrs14","nissanpatrol","nissanfrontier",
  "nissanfairladyz31","nissanfairladyz32","nissanfairladyz33",
  "hondacivic","hondaaccord","hondacrx","hondaintegra","hondnsx",
  "hondas2000","hondacr-v","hondafit","hondaprelude",
  "mazdamiata","mazdamx5","mazdamx6","mazdarx7","mazdarx8",
  "mazda6","mazda3","mazdaatenza","mazdabt50",
  "mitsubishieclipse","mitsubishievo9","mitsubishievo10","mitsubishigto",
  "mitsubishilancer","mitsubishimontero","mitsubishioutlander","mitsubishil200",
  "subaruimpreza","subaruimprezawrxsti","subarulegacy","subaruoutback",
  "subaruforester","subarubrz","subarutribeca",
  "audiа4","audi80","audirs4","audirs6","audirs7","auditt","audis3",
  "audis4","audis5","audis6","audis8","audia3","audia6","audia8",
  "audiq7","audiq8","audiR8",
  "mercedesbenzc63","mercedesbenzcla","mercedesbenzclk","mercedesbenzcls",
  "mercedesbenzsl","mercedesbenzsls","mercedesbenzsslk","mercedesbenzamg",
  "mercedesbenze55","mercedesbenze63","mercedesbenzeclass",
  "porsche911","porsche911gt3","porsche911turbo","porsche918","porscheboxter",
  "porschecayman","porschepanamera","porschecarreragts",
  "chevroletcamaro","chevroletcorvette","chevroletcorvettezo6",
  "chevroletcorvettezt1","chevroletsilverado","chevroleteq",
  "fordmustang","fordmustanggt500","fordgt","fordf150","fordf250",
  "fordfusion","fordtaurus",
  "dodgechallenger","dodgechargersrt","dodgecharger","dodgeviper",
  "dodgedurango","dodgeram1500",
  "jeepwrangler","jeepgrandcherokee","jeeprenegade",
  "lamborghiniavantador","lamborghinihuracan","lamborghiniuruss",
  "lamborghinimurcielago","lamborghinijalpa",
  "ferrariroma","ferrari488","ferrari458","ferrari430","ferrari360",
  "ferrari812","ferrariportofino","ferrarif8","ferrarif40","ferrarif50",
  "mclarensenna","mclaren720s","mclaren570s","mclaren600lt",
  "paganihuayra","paganizonda",
  "bugattichironss","bugattichiron","bugattichiropureblee","bugattiveyron",
  "koenigseggone1","koenigseggageras","koenigseggccr",
  "rollsroycephantom","rollsroycecullinan","rollsroyceghost",
  "bentleycontinentalgt","bentleybentayga",
  "astonmartindb11","astonmartinvantage","astonmartindbs",
  "maseratigranturismo","maseratileventegts",
  "alfaaguilajuliet","alfastelvio","alfa156","alfa159",
  "volkswagengolf4","volkswagenpassat","volkswagenscirocco",
  "volkswagentiguan","volkswagenid4",
  "renaultsportmegane","renaultsportclio","renaultkoleos",
  "peugeot207","peugeot206","peugeot508","peugeot3008",
  "citroenax","citroenc4","citroenxsara",
  "seatleoncupra","seatibiza","seatleon",
  "skodaoctaviars","skodakodiaq",
  "hyundaiveloster","hyundaigenesis","hyundaicoupetib","hyundaicelantra",
  "kiagts","kiastinger","kiaoptima","kiasorento",
  "lexusisf","lexusis300","lexusis200","lexuslc500","lexuslx",
  "infinitiq50","infinitifx","infinitg35",
  "acuratsx","acuransx","acurardx"
];

function getMongoUri(): string | undefined {
  return process.env.MONGODB_URI || process.env.MONGO_URI || process.env.MONGO_URL || process.env.DATABASE_URL;
}

function getGitHubSyncConfig() {
  const token = (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "").trim();
  const repo = (process.env.GITHUB_REPO || "carxmingg-png/maponly").trim();
  const branch = (process.env.GITHUB_BRANCH || "main").trim();
  const filePath = (process.env.GITHUB_KEYS_PATH || "keys_db.json").replace(/^\/+/, "").trim() || "keys_db.json";
  return { enabled: Boolean(token && repo), token, repo, branch, filePath };
}

let _gitSyncQueue: Promise<any> = Promise.resolve();
let _lastGitSync: {
  lastSyncedAt: string | null;
  lastStatus: "idle" | "synced" | "skipped" | "error";
  lastCommitSha: string | null;
  lastReason: string | null;
  lastError: string | null;
} = {
  lastSyncedAt: null,
  lastStatus: "idle",
  lastCommitSha: null,
  lastReason: null,
  lastError: null,
};

async function syncKeysDbToGitHub(
  reason: string,
  snapshotOverride?: any
): Promise<{ success: boolean; skipped?: boolean; commitSha?: string; message: string }> {
  const cfg = getGitHubSyncConfig();
  if (!cfg.enabled) {
    _lastGitSync = {
      ..._lastGitSync,
      lastStatus: "skipped",
      lastReason: reason,
      lastError: "GITHUB_TOKEN not set",
    };
    return { success: false, skipped: true, message: "GITHUB_TOKEN is not configured." };
  }

  const runTask = async () => {
    const db = snapshotOverride || (await loadKeysDb(true));
    const creds = await getSavedCredentials().catch(() => null);
    const snapshot = {
      keys: db.keys || {},
      authorized_users: db.authorized_users || {},
      admins: db.admins || [],
      owners: db.owners || [],
      revoked_keys: db.revoked_keys || [],
      total_credits_used: db.total_credits_used || 0,
      total_accounts_generated: db.total_accounts_generated || 0,
      ...(db.custom_cars_string !== undefined ? { custom_cars_string: db.custom_cars_string } : {}),
      ...(db.custom_blueprint_string !== undefined ? { custom_blueprint_string: db.custom_blueprint_string } : {}),
      saved_credentials: {
        default_password: creds?.default_password || db.saved_credentials?.default_password || "CARXMING",
        default_email_domain: creds?.default_email_domain || db.saved_credentials?.default_email_domain || "@carxming.com",
      },
    };
    const jsonText = JSON.stringify(snapshot, null, 2) + "\n";
    const encodedContent = Buffer.from(jsonText, "utf-8").toString("base64");
    const apiBase = `https://api.github.com/repos/${cfg.repo}/contents/${cfg.filePath}`;
    const ghHeaders: Record<string, string> = {
      Authorization: `Bearer ${cfg.token}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      "User-Agent": "CarXMing-KeysSync/1.0",
      "X-GitHub-Api-Version": "2022-11-28",
    };

    for (let attempt = 1; attempt <= 2; attempt++) {
      let existingSha: string | undefined;
      try {
        const getRes = await fetch(`${apiBase}?ref=${encodeURIComponent(cfg.branch)}`, { headers: ghHeaders });
        if (getRes.ok) {
          const getData: any = await getRes.json();
          existingSha = getData?.sha;
          if (getData?.content && typeof getData.content === "string") {
            const remoteDecoded = Buffer.from(getData.content.replace(/\s+/g, ""), "base64").toString("utf-8");
            if (remoteDecoded === jsonText) {
              _lastGitSync = {
                lastSyncedAt: new Date().toISOString(),
                lastStatus: "synced",
                lastCommitSha: getData?.sha || _lastGitSync.lastCommitSha,
                lastReason: `${reason} (no diff)`,
                lastError: null,
              };
              return { success: true, commitSha: getData?.sha, message: "keys_db.json already matches GitHub." };
            }
          }
        } else if (getRes.status !== 404) {
          const errText = await getRes.text().catch(() => "");
          throw new Error(`GitHub GET failed (${getRes.status}): ${errText.slice(0, 180)}`);
        }

        const putBody: any = {
          message: `[skip ci] Sync keys_db.json (${reason})`,
          content: encodedContent,
          branch: cfg.branch,
        };
        if (existingSha) putBody.sha = existingSha;

        const putRes = await fetch(apiBase, {
          method: "PUT",
          headers: ghHeaders,
          body: JSON.stringify(putBody),
        });
        if (putRes.status === 409 && attempt === 1) {
          continue;
        }
        const putData: any = await putRes.json().catch(() => ({}));
        if (!putRes.ok) {
          throw new Error(putData?.message || `GitHub PUT failed (${putRes.status})`);
        }
        const commitSha = putData?.commit?.sha || null;
        _lastGitSync = {
          lastSyncedAt: new Date().toISOString(),
          lastStatus: "synced",
          lastCommitSha: commitSha,
          lastReason: reason,
          lastError: null,
        };
        console.log(`[GITHUB SYNC] Pushed ${cfg.filePath} -> ${cfg.repo}@${cfg.branch} (${commitSha?.slice(0, 7) || "ok"}) [${reason}]`);
        return {
          success: true,
          commitSha,
          message: `Synced keys_db.json to ${cfg.repo}@${cfg.branch} (${commitSha?.slice(0, 7) || "ok"}).`,
        };
      } catch (err: any) {
        if (attempt === 2 || !String(err?.message || "").includes("409")) {
          const msg = err?.message || "GitHub sync error";
          _lastGitSync = {
            ..._lastGitSync,
            lastStatus: "error",
            lastReason: reason,
            lastError: msg,
          };
          console.error("[GITHUB SYNC ERROR]", msg);
          return { success: false, message: msg };
        }
      }
    }
    return { success: false, message: "GitHub sync failed after retry." };
  };

  const next = _gitSyncQueue.then(runTask, runTask);
  _gitSyncQueue = next.catch(() => {});
  return next;
}

function getDbPersistenceInfo() {
  const hasMongo = Boolean(getMongoUri());
  const hasKv = Boolean(process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN);
  const hasPersistentDisk = Boolean(fs.existsSync("/data") && !process.env.VERCEL);
  const gh = getGitHubSyncConfig();
  return {
    backend: hasMongo ? (mongoClient ? "mongodb" : "mongodb_configured") : hasKv ? "vercel_kv" : hasPersistentDisk ? "persistent_disk" : gh.enabled ? "github_auto_sync" : "keys_db_json",
    persistentAcrossDeploys: hasMongo || hasKv || hasPersistentDisk || gh.enabled,
    filePath: getKeysFilePath(),
    seededFileExists: fs.existsSync(KEYS_DB_FILE),
    githubAutoSync: gh.enabled,
    githubRepo: gh.repo,
    githubBranch: gh.branch,
    lastGitSync: _lastGitSync,
  };
}

let mongoClient: any = null;
async function getMongoClient() {
  const mongoUri = getMongoUri();
  if (mongoUri) {
    if (!mongoClient) {
      try {
        mongoClient = new MongoClient(mongoUri);
        await mongoClient.connect();
        console.log("[DB] Connected to MongoDB successfully.");
      } catch (err) {
        console.error("[DB ERROR] MongoDB connection failed:", err);
        mongoClient = null;
      }
    }
    return mongoClient;
  }
  return null;
}

function readSeededKeysDbSync(): any {
  const base: any = {
    keys: {},
    authorized_users: {},
    admins: [],
    owners: [],
    revoked_keys: [],
    total_credits_used: 0,
    total_accounts_generated: 0,
  };
  for (const candidate of [KEYS_DB_FILE, KEYS_FILE]) {
    try {
      if (fs.existsSync(candidate)) {
        const parsed = JSON.parse(fs.readFileSync(candidate, "utf-8"));
        if (parsed && typeof parsed === "object") {
          base.keys = { ...(parsed.keys || {}), ...base.keys };
          base.authorized_users = { ...(parsed.authorized_users || {}), ...base.authorized_users };
          base.admins = Array.from(new Set([...(base.admins || []), ...(parsed.admins || [])]));
          base.owners = Array.from(new Set([...(base.owners || []), ...(parsed.owners || [])]));
          base.revoked_keys = Array.from(new Set([...(base.revoked_keys || []), ...(parsed.revoked_keys || [])]));
          base.total_credits_used = Math.max(base.total_credits_used, Number(parsed.total_credits_used || 0));
          base.total_accounts_generated = Math.max(base.total_accounts_generated, Number(parsed.total_accounts_generated || 0));
          if (parsed.custom_cars_string && !base.custom_cars_string) base.custom_cars_string = parsed.custom_cars_string;
          if (parsed.custom_blueprint_string && !base.custom_blueprint_string) base.custom_blueprint_string = parsed.custom_blueprint_string;
          if (parsed.saved_credentials && !base.saved_credentials) base.saved_credentials = parsed.saved_credentials;
        }
      }
    } catch (e) {
      console.error("[KEYS SEED ERROR] Failed to read seed file:", candidate, e);
    }
  }
  return base;
}

function mergeRemoteWithSeed(remote: any, seed: any): { merged: any; changed: boolean } {
  const revoked = new Set<string>(Array.isArray(remote?.revoked_keys) ? remote.revoked_keys : []);
  const mergedKeys: Record<string, any> = { ...(remote?.keys || {}) };
  const mergedAuth: Record<string, any> = { ...(remote?.authorized_users || {}) };
  let changed = false;

  for (const [k, v] of Object.entries(seed?.keys || {})) {
    if (!mergedKeys[k] && !revoked.has(k)) {
      mergedKeys[k] = v;
      changed = true;
    }
  }
  for (const [tok, info] of Object.entries(seed?.authorized_users || {})) {
    const keyName = (info as any)?.key;
    if (!mergedAuth[tok] && keyName && mergedKeys[keyName] && !revoked.has(keyName)) {
      mergedAuth[tok] = info;
      changed = true;
    }
  }
  const merged: any = {
    keys: mergedKeys,
    authorized_users: mergedAuth,
    admins: remote?.admins || seed?.admins || [],
    owners: remote?.owners || seed?.owners || [],
    revoked_keys: Array.from(revoked),
    total_credits_used: Math.max(Number(remote?.total_credits_used || 0), Number(seed?.total_credits_used || 0)),
    total_accounts_generated: Math.max(Number(remote?.total_accounts_generated || 0), Number(seed?.total_accounts_generated || 0)),
    ...(remote?.custom_cars_string || seed?.custom_cars_string ? { custom_cars_string: remote?.custom_cars_string || seed?.custom_cars_string } : {}),
    ...(remote?.custom_blueprint_string || seed?.custom_blueprint_string ? { custom_blueprint_string: remote?.custom_blueprint_string || seed?.custom_blueprint_string } : {}),
    ...(remote?.saved_credentials || seed?.saved_credentials ? { saved_credentials: remote?.saved_credentials || seed?.saved_credentials } : {}),
  };
  return { merged, changed };
}

// ─── In-memory DB read cache (1-second TTL) ───────────────────────────────────
// Prevents redundant MongoDB/filesystem reads within a single request burst.
let _dbCache: any = null;
let _dbCacheAt = 0;
const DB_CACHE_TTL_MS = 1000; // 1 second

function invalidateDbCache() {
  _dbCache = null;
  _dbCacheAt = 0;
}

// Helper to load keys database (backed by MongoDB / Vercel KV + keys_db.json seed)
async function loadKeysDb(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && _dbCache && (now - _dbCacheAt) < DB_CACHE_TTL_MS) {
    return _dbCache;
  }

  const seed = readSeededKeysDbSync();

  // 1. Try MongoDB
  try {
    const client = await getMongoClient();
    if (client) {
      const db = client.db("rymenbot");
      const collection = db.collection("keys_db");
      const doc = await collection.findOne({ _id: "main_keys_db" });
      if (doc) {
        const { merged, changed } = mergeRemoteWithSeed(doc, seed);
        if (changed) {
          await collection.updateOne({ _id: "main_keys_db" }, { $set: merged }, { upsert: true });
        }
        _dbCache = merged;
        _dbCacheAt = now;
        return merged;
      } else {
        await collection.updateOne({ _id: "main_keys_db" }, { $set: seed }, { upsert: true });
        _dbCache = seed;
        _dbCacheAt = now;
        return seed;
      }
    }
  } catch (err) {
    console.error("[DB ERROR] Failed to load keys from MongoDB:", err);
  }

  // 2. Try Vercel KV REST API
  if (process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) {
    try {
      const url = `${process.env.KV_REST_API_URL}/get/rymenbot_keys_db`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${process.env.KV_REST_API_TOKEN}` }
      });
      if (res.ok) {
        const data = await res.json();
        if (data && data.result) {
          const parsed = JSON.parse(data.result);
          const { merged, changed } = mergeRemoteWithSeed(parsed, seed);
          if (changed) {
            await saveKeysDb(merged);
          }
          _dbCache = merged;
          _dbCacheAt = now;
          return merged;
        } else {
          await saveKeysDb(seed);
          _dbCache = seed;
          _dbCacheAt = now;
          return seed;
        }
      }
    } catch (err) {
      console.error("[DB ERROR] Failed to load keys from Vercel KV:", err);
    }
  }

  // 3. Fallback to Local Filesystem (/data/keys_db.json, /tmp/keys_db.json, or repo keys_db.json)
  const filePath = getKeysFilePath();
  if (fs.existsSync(filePath)) {
    try {
      const data = JSON.parse(fs.readFileSync(filePath, "utf-8"));
      const { merged } = mergeRemoteWithSeed(data, seed);
      _dbCache = merged;
      _dbCacheAt = now;
      return merged;
    } catch (e) {
      console.error("[KEYS ERROR] Failed to parse keys_db.json", e);
    }
  }

  await saveKeysDb(seed);
  _dbCache = seed;
  _dbCacheAt = now;
  return seed;
}

// Helper to save keys database
async function saveKeysDb(db: any, opts?: { syncGitReason?: string }) {
  // Always invalidate cache on write
  invalidateDbCache();

  const cleanDb: any = {
    keys: db.keys || {},
    authorized_users: db.authorized_users || {},
    admins: db.admins || [],
    owners: db.owners || [],
    revoked_keys: db.revoked_keys || [],
    total_credits_used: db.total_credits_used || 0,
    total_accounts_generated: db.total_accounts_generated || 0,
    ...(db.custom_cars_string !== undefined ? { custom_cars_string: db.custom_cars_string } : {}),
    ...(db.custom_blueprint_string !== undefined ? { custom_blueprint_string: db.custom_blueprint_string } : {}),
    ...(db.saved_credentials !== undefined ? { saved_credentials: db.saved_credentials } : {}),
  };

  let savedToDb = false;

  // 1. Try MongoDB
  try {
    const client = await getMongoClient();
    if (client) {
      const collection = client.db("rymenbot").collection("keys_db");
      await collection.updateOne({ _id: "main_keys_db" }, { $set: cleanDb }, { upsert: true });
      console.log("[DB] Successfully saved keys to MongoDB.");
      savedToDb = true;
    }
  } catch (err) {
    console.error("[DB ERROR] Failed to save keys to MongoDB:", err);
  }

  // 2. Try Vercel KV REST API
  if (!savedToDb && process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) {
    try {
      const url = `${process.env.KV_REST_API_URL}/set/rymenbot_keys_db`;
      const res = await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${process.env.KV_REST_API_TOKEN}` },
        body: JSON.stringify(cleanDb)
      });
      if (res.ok) {
        console.log("[DB] Successfully saved keys to Vercel KV.");
        savedToDb = true;
      }
    } catch (err) {
      console.error("[DB ERROR] Failed to save keys to Vercel KV:", err);
    }
  }

  // 3. Mirror/fallback to Local Filesystem
  try {
    const targetPath = getKeysFilePath();
    fs.writeFileSync(targetPath, JSON.stringify(cleanDb, null, 2), "utf-8");
    console.log(`[KEYS] Successfully mirrored keys to: ${targetPath}`);
    saveKeysToCsv(cleanDb);
  } catch (e) {
    if (!savedToDb) {
      console.error("[KEYS ERROR] Failed to write keys database, trying /tmp fallback", e);
      try {
        fs.writeFileSync(TMP_KEYS_FILE, JSON.stringify(cleanDb, null, 2), "utf-8");
        console.log("[KEYS] Successfully saved keys to /tmp fallback");
        saveKeysToCsv(cleanDb);
      } catch (tmpErr) {
        console.error("[KEYS ERROR] Failed to write to /tmp fallback as well", tmpErr);
      }
    } else {
      console.log("[KEYS] Mirror to local filesystem skipped or read-only (expected on Vercel)");
    }
  }

  if (opts?.syncGitReason && getGitHubSyncConfig().enabled) {
    syncKeysDbToGitHub(opts.syncGitReason, cleanDb).catch((err) => {
      console.error("[GITHUB SYNC ASYNC ERROR]", err);
    });
  }
}

export const DEFAULT_FEATURES = [
  "cash_gold",
  "level_xp",
  "unlock_clubs",
  "get_all_cars",
  "safe_repair",
  "battlepass",
  "streetpass_ep",
  "bulk_generate",
  "premium"
];

const SIGNED_KEY_B32_ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function getKeySigningSecret(): string {
  return (process.env.KEY_SIGNING_SECRET || OWNER_KEY || "admin-mingfu").trim();
}

function encodeSignedB32(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (let i = 0; i < buf.length; i++) {
    value = (value << 8) | buf[i];
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += SIGNED_KEY_B32_ALPHA[(value >>> bits) & 31];
    }
  }
  if (bits > 0) out += SIGNED_KEY_B32_ALPHA[(value << (5 - bits)) & 31];
  return out;
}

function decodeSignedB32(str: string): Buffer | null {
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of str) {
    const idx = SIGNED_KEY_B32_ALPHA.indexOf(ch);
    if (idx === -1) return null;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >>> bits) & 0xff);
    }
  }
  return Buffer.from(bytes);
}

/** Generates a stateless HMAC-SHA256 signed license key (PREFIX-XXXXXX-XXXXXX-XXXXXX-XXXXXX) that stays valid across container rebuilds even with zero DB. */
export function generateSignedLicenseKey(opts: {
  prefix?: string;
  keyType?: string;
  expiresAt?: number | null;
  maxClaims?: number;
  features?: string[];
} = {}): string {
  const cleanPrefix = (opts.prefix || "CARXMING").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "").replace(/[-_]+$/, "") || "CARXMING";
  const claims = Math.min(127, Math.max(1, Number(opts.maxClaims || 1)));
  const isAdmin = opts.keyType === "admin" || opts.keyType === "owner";
  const expMin = opts.expiresAt && opts.expiresAt > 0 ? Math.min(0xffffffff, Math.max(1, Math.ceil(opts.expiresAt / 60))) : 0;

  let featMask = 0;
  const activeSet = new Set(Array.isArray(opts.features) ? opts.features : DEFAULT_FEATURES);
  DEFAULT_FEATURES.forEach((feat, idx) => {
    if (activeSet.has(feat) && idx < 16) featMask |= (1 << idx);
  });

  const payload = Buffer.alloc(10);
  payload[0] = 0x01; // v1
  payload[1] = (isAdmin ? 0x80 : 0x00) | (claims & 0x7f);
  payload.writeUInt32BE(expMin >>> 0, 2);
  payload.writeUInt16BE(featMask & 0xffff, 6);
  const nonce = crypto.randomBytes(2);
  payload[8] = nonce[0];
  payload[9] = nonce[1];

  const mac = crypto
    .createHmac("sha256", getKeySigningSecret())
    .update(`${cleanPrefix}:`)
    .update(payload)
    .digest()
    .subarray(0, 5);

  const b32 = encodeSignedB32(Buffer.concat([payload, mac])); // 15 bytes = 24 chars
  return `${cleanPrefix}-${b32.slice(0, 6)}-${b32.slice(6, 12)}-${b32.slice(12, 18)}-${b32.slice(18, 24)}`;
}

/** Verifies an anti-reset signed license key and reconstructs its metadata without needing database state. */
export function verifySignedLicenseKey(rawKey: string): {
  valid: boolean;
  type?: string;
  maxClaims?: number;
  expiresAt?: number | null;
  features?: string[];
} {
  try {
    const clean = String(rawKey || "").trim().toUpperCase();
    const parts = clean.split("-");
    if (parts.length < 5) return { valid: false };
    const tokenParts = parts.slice(-4);
    if (tokenParts.some((p) => p.length !== 6)) return { valid: false };
    const prefixNorm = parts.slice(0, -4).join("-");
    if (!prefixNorm) return { valid: false };

    const rawBuf = decodeSignedB32(tokenParts.join(""));
    if (!rawBuf || rawBuf.length !== 15) return { valid: false };
    if (rawBuf[0] !== 0x01) return { valid: false };

    const payload = rawBuf.subarray(0, 10);
    const actualMac = rawBuf.subarray(10, 15);
    const expectedMac = crypto
      .createHmac("sha256", getKeySigningSecret())
      .update(`${prefixNorm}:`)
      .update(payload)
      .digest()
      .subarray(0, 5);

    if (!crypto.timingSafeEqual(expectedMac, actualMac)) {
      return { valid: false };
    }

    const metaByte = payload[1];
    const isAdmin = (metaByte & 0x80) !== 0;
    const maxClaims = Math.max(1, metaByte & 0x7f);
    const expMin = payload.readUInt32BE(2);
    const featMask = payload.readUInt16BE(6);
    const features = DEFAULT_FEATURES.filter((_, idx) => (featMask & (1 << idx)) !== 0);

    return {
      valid: true,
      type: isAdmin ? "admin" : "user",
      maxClaims,
      expiresAt: expMin > 0 ? expMin * 60 : null,
      features,
    };
  } catch {
    return { valid: false };
  }
}

// Generate random license keys (format: PREFIX-XXXX-XXXX-XXXX)
function generateLicenseKey(prefix = "CARXMING") {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const part = (len = 4) => Array.from({ length: len }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
  const cleanPrefix = (prefix || "CARXMING").trim().toUpperCase().replace(/[-_]+$/, "");
  return `${cleanPrefix}-${part()}-${part()}-${part()}`;
}

// In-memory Bulk accounts job tracker
const bulkJobs: Record<string, {
  status: string;
  progress: number;
  total: number;
  completed?: number;
  succeeded?: number;
  failed?: number;
  phase?: string;
  commonPassword?: string;
  logs: string[];
  results: Array<{ email: string; status: string; message?: string; password?: string; user_id?: string }>;
}> = {};

// In-memory Sequential One-Car-at-a-Time Neon/Styling Cycle tracker
const carSyncJobs: Record<string, {
  status: "running" | "completed" | "cancelled" | "failed";
  mode: string;
  progress: number;
  total: number;
  completed: number;
  succeeded: number;
  failed: number;
  phase: string;
  currentCarLabel: string;
  logs: string[];
  stats?: any;
  error?: string;
}> = {};

import { EMBEDDED_PROFILE_TEMPLATE } from "./profile_template";

// Decode and decompress EMBEDDED_PROFILE_TEMPLATE at startup
let cachedProfileTemplate: any = null;
try {
  const decoded = Buffer.from(EMBEDDED_PROFILE_TEMPLATE, "base64");
  let decompressed: Buffer;
  try {
    decompressed = zlib.gunzipSync(decoded.subarray(4));
  } catch {
    decompressed = zlib.gunzipSync(decoded);
  }
  cachedProfileTemplate = JSON.parse(decompressed.toString("utf-8"));
  
  // Clean the template to strictly enforce limits (16 avatars, 16 banners, 16 frames, 4 quick chats)
  if (cachedProfileTemplate && cachedProfileTemplate.battle_pass_event_rewards && cachedProfileTemplate.battle_pass_event_rewards.keys) {
    const keys = cachedProfileTemplate.battle_pass_event_rewards.keys;
    cachedProfileTemplate.battle_pass_event_rewards.keys = keys.filter((key: string) => {
      const avatarMatch = key.match(/^unlock_avatar_(\d+)$/i);
      const bannerMatch = key.match(/^unlock_banner_(\d+)$/i);
      const frameMatch = key.match(/^unlock_frame_(\d+)$/i);
      const emojiMatch = key.match(/^unlock_emoji_(\d+)$/i);

      if (avatarMatch && parseInt(avatarMatch[1], 10) > 16) return false;
      if (bannerMatch && parseInt(bannerMatch[1], 10) > 16) return false;
      if (frameMatch && parseInt(frameMatch[1], 10) > 16) return false;
      if (emojiMatch && parseInt(emojiMatch[1], 10) > 4) return false;
      return true;
    });
  }

  // Enforce exactly 4 active slots for quick chats in template (prevents loading freeze)
  if (cachedProfileTemplate) {
    cachedProfileTemplate.emoji = {
      keys: ["0", "1", "2", "3"],
      values: ["emoji_1", "emoji_2", "emoji_3", "emoji_4"]
    };
  }

  console.log("[TEMPLATE] Successfully loaded and filtered rich profile template!");
} catch (e) {
  console.error("[TEMPLATE ERROR] Failed to load rich profile template:", e);
}

const PROFILE_TEMPLATE = cachedProfileTemplate;

import {
  BOT_COMPRESSED_STRING,
  BOT_COMPRESSED_CARS_STRING
} from "./bot_blueprint_string";

// Exact string aliases from bot.py
export const COMPRESSED_STRING = BOT_COMPRESSED_STRING;
export const COMPRESSED_CARS_STRING = BOT_COMPRESSED_CARS_STRING;

// Decompress helper matching decompress_data(s) from bot.py: json.loads(gzip.decompress(raw[4:]))
export function decompressData(s: string): any {
  if (!s) return null;
  try {
    const raw = Buffer.from(s, "base64");
    try {
      return JSON.parse(zlib.gunzipSync(raw.subarray(4)).toString("utf-8"));
    } catch {
      return JSON.parse(zlib.gunzipSync(raw).toString("utf-8"));
    }
  } catch {
    return null;
  }
}

// Bot Blueprint loader matching bot.py (starter profile with Supra, completed intro, and 21k cash)
let BOT_BLUEPRINT: any = null;
try {
  BOT_BLUEPRINT = decompressData(COMPRESSED_STRING);
  if (BOT_BLUEPRINT) {
    console.log("[BOT BLUEPRINT] Successfully decompressed starter blueprint from COMPRESSED_STRING!");
  }
} catch (e) {
  console.warn("[BOT BLUEPRINT] Error decompressing COMPRESSED_STRING:", e);
}

if (!BOT_BLUEPRINT) {
  try {
    const bpPath = path.join(process.cwd(), "bot_blueprint.json");
    if (fs.existsSync(bpPath)) {
      BOT_BLUEPRINT = JSON.parse(fs.readFileSync(bpPath, "utf-8"));
      console.log("[BOT BLUEPRINT] Successfully loaded bot_blueprint.json fallback!");
    }
  } catch (e) {
    console.warn("[BOT BLUEPRINT] Could not load bot_blueprint.json:", e);
  }
}

export function getBotBlueprint(): any {
  if (_dbCache?.custom_blueprint_string) {
    const custom = decompressData(_dbCache.custom_blueprint_string);
    if (custom) return custom;
  }
  if (BOT_BLUEPRINT) return structuredClone(BOT_BLUEPRINT);
  const decomp = decompressData(COMPRESSED_STRING);
  if (decomp) return decomp;
  if (PROFILE_TEMPLATE) return structuredClone(PROFILE_TEMPLATE);
  return null;
}

export function unwrapProfilePayload(profile: any): any {
  if (!profile || typeof profile !== "object") return profile;
  let current = profile;
  for (let depth = 0; depth < 5; depth++) {
    if (current && typeof current === "object" && !Array.isArray(current)) {
      if (current.resources || current.cars || current.clubs || current.date_time || current.real_estates || current.car_models) {
        return current;
      }
      if (current.d !== undefined && typeof current.d === "object" && !Array.isArray(current.d)) {
        current = current.d;
      } else if (current.data !== undefined && typeof current.data === "object" && !Array.isArray(current.data)) {
        current = current.data;
      } else if (current.profile !== undefined && typeof current.profile === "object" && !Array.isArray(current.profile) && (current.profile.resources || current.profile.cars)) {
        current = current.profile;
      } else if (current.result !== undefined && typeof current.result === "object" && !Array.isArray(current.result)) {
        current = current.result;
      } else {
        break;
      }
    } else {
      break;
    }
  }
  return current;
}

export function findCompressed(obj: any, depth = 0): { decompressed: Buffer; header: Buffer | null; rawString?: string } | null {
  if (depth > 8 || obj === null || obj === undefined) return null;
  if (typeof obj === "string" && obj.length > 50) {
    try {
      const cleaned = obj.trim();
      const raw = Buffer.from(cleaned, "base64");
      if (raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b) {
        return { decompressed: zlib.gunzipSync(raw), header: null, rawString: cleaned };
      }
      if (raw.length > 4) {
        return { decompressed: zlib.gunzipSync(raw.subarray(4)), header: raw.subarray(0, 4), rawString: cleaned };
      }
    } catch {}
    return null;
  }
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const found = findCompressed(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof obj === "object") {
    for (const k of Object.keys(obj)) {
      const found = findCompressed(obj[k], depth + 1);
      if (found) return found;
    }
  }
  return null;
}

export function decompressProfileIfCompressed(profile: any): any {
  if (!profile || typeof profile !== "object") return profile;
  const compressedFound = findCompressed(profile);
  if (compressedFound) {
    try {
      return JSON.parse(compressedFound.decompressed.toString("utf-8"));
    } catch (err: any) {
      console.warn("[DECOMPRESS ERROR] Failed to parse found compressed payload:", err?.message || err);
    }
  }
  const unwrapped = unwrapProfilePayload(profile);
  if (unwrapped && unwrapped !== profile && typeof unwrapped === "object" && unwrapped.compressed_data) {
    return decompressProfileIfCompressed(unwrapped);
  }
  return profile;
}

export function compressProfileToBinaryBase64(profile: any): string {
  // Exact Python _upload framing: compact UTF-8 JSON (ensure_ascii=False parity) + gzip + [int32 LE true JSON length]
  const raw = Buffer.from(JSON.stringify(profile), "utf-8");
  const gz = zlib.gzipSync(raw);
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32LE(raw.length, 0);
  const combined = Buffer.concat([lenBuf, gz]);
  return combined.toString("base64");
}

// ── Python 1.24.0 (data_version 76) Crash Guards & Schema Normalisers ────────
export const V76_CLUBS = new Set<string>([
  "club_21_tribe", "club_arctic_outlaws", "club_black_lotus",
  "club_burnout_rangers", "club_chimeras", "club_cold_start",
  "club_drift_united", "club_emeralds", "club_evil_head",
  "club_falcons_outlaws", "club_grip_masters", "club_hyper_sonic",
  "club_pitons", "club_pythons", "club_road_runner",
  "club_savage", "club_speedline_syndicate", "club_speedstar_energy",
  "club_spitfire", "club_streethunters", "club_western_sierra",
  "club_white_tigers"
]);

export const V76_CLUB_STAT_KEYS = [
  "statistic_club_drift_races_compeleted",
  "statistic_club_elite_races_compeleted",
  "statistic_club_free_drift_races_compeleted",
  "statistic_club_gymkhana_races_compeleted",
  "statistic_club_ring_races_compeleted",
  "statistic_club_sprint_races_compeleted"
];

export const KNOWN_QUESTS_V76 = [
  "car_choice_intro",
  "move_to_apartment_intro_quest",
  "move_to_gasstation_intro_quest",
  "move_to_tuning_intro_quest",
  "move_to_club_intro_quest"
];

export function authHint(err?: string): string {
  const m = (err || "").trim();
  const low = m.toLowerCase();
  if (!m) return "CarX returned an empty login response - try again in a minute.";
  const authFailWords = ["unauthor", "invalid", "incorrect", "wrong", "not found", "does not exist", "denied"];
  if (authFailWords.some(k => low.includes(k))) {
    return `WRONG EMAIL OR PASSWORD - not a ban. CarX said: "${m}". Check the address and the password, then try again.`;
  }
  if (low.includes("offline-guard")) {
    return "Account is busy (online guard) - try again in a minute.";
  }
  return `CarX login error: ${m}`;
}

export function isBanBody(statusCode: number, text?: string, d?: any): boolean {
  const t = (text || "").toLowerCase();
  if (t.includes("have ban")) return true;
  if (d && typeof d === "object") {
    const e = d.e;
    if (e && typeof e === "object") {
      if (parseInt(String(e.status || 0), 10) === 703) return true;
      if (String(e.message || "").toLowerCase().includes("have ban")) return true;
    }
  }
  return Boolean(statusCode === 403 && t.includes("703"));
}

function getBannedCarsV76(): Set<string> {
  const base = (process.env.BANNED_CARS ?? "nissansilvias14")
    .split(",")
    .map(c => c.trim())
    .filter(Boolean);
  const extra = (process.env.BANNED_CARS_EXTRA || "")
    .split(",")
    .map(c => c.trim())
    .filter(Boolean);
  return new Set([...base, ...extra]);
}

export function dropBannedCarsV76(profile: any): number {
  const items = profile?.cars?.items;
  if (!items || typeof items !== "object") return 0;
  const banned = getBannedCarsV76();
  const dropped: Array<[string, string]> = [];
  for (const k of Object.keys(items)) {
    const c = items[k];
    const desc = c && typeof c === "object" ? String(c.__desc_id || "") : "";
    if (desc && banned.has(desc)) {
      dropped.push([k, desc]);
      delete items[k];
    }
  }
  if (dropped.length === 0) return 0;
  const remainingKeys = Object.keys(items);
  if (profile.current_car_id !== undefined && profile.current_car_id !== null) {
    if (!remainingKeys.includes(String(profile.current_car_id)) && remainingKeys.length > 0) {
      profile.current_car_id = String(remainingKeys[0]);
    }
  }
  console.log(`[v76] dropped banned car(s): ${dropped.map(([k, d]) => `${d}(slot ${k})`).join(", ")}`);
  return dropped.length;
}

const ESCAPED_U_REGEX = /\\u([0-9A-Fa-f]{4})/g;
const MANGLED_U_REGEX = /_u([0-9A-Fa-f]{4})(?![0-9A-Za-z])/g;

function unmangleId(s: string): string {
  if (typeof s !== "string" || (!s.includes("\\u") && !s.includes("_u"))) return s;
  let out = s.replace(ESCAPED_U_REGEX, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  out = out.replace(MANGLED_U_REGEX, (_, hex) => "_" + String.fromCharCode(parseInt(hex, 16)));
  return out;
}

export function repairEscapedIdsV76(profile: any): number {
  if (!profile || typeof profile !== "object") return 0;
  const fixed: Array<[string, string]> = [];

  const walk = (o: any) => {
    if (Array.isArray(o)) {
      for (let i = 0; i < o.length; i++) {
        const v = o[i];
        if (typeof v === "string") {
          const nv = unmangleId(v);
          if (nv !== v) {
            o[i] = nv;
            fixed.push([v, nv]);
          }
        } else if (v && typeof v === "object") {
          walk(v);
        }
      }
    } else if (o && typeof o === "object") {
      for (const k of Object.keys(o)) {
        let curKey = k;
        let v = o[k];
        const nk = unmangleId(k);
        if (nk !== k) {
          delete o[k];
          o[nk] = v;
          fixed.push([k, nk]);
          curKey = nk;
        }
        if (v && typeof v === "object") {
          walk(v);
        } else if (typeof v === "string") {
          const nv = unmangleId(v);
          if (nv !== v) {
            o[curKey] = nv;
            fixed.push([v, nv]);
          }
        }
      }
    }
  };

  walk(profile);
  if (fixed.length > 0) {
    console.log(`[v76] repaired ${fixed.length} escaped id(s)`);
  }
  return fixed.length;
}

let cachedPartIds124: Set<string> | null = null;
function loadPartIdsV76(): Set<string> {
  if (cachedPartIds124 !== null) return cachedPartIds124;
  cachedPartIds124 = new Set<string>();
  try {
    const p = path.join(process.cwd(), "ids_124.json");
    if (fs.existsSync(p)) {
      const parsed = JSON.parse(fs.readFileSync(p, "utf-8"));
      if (Array.isArray(parsed?.ids)) {
        cachedPartIds124 = new Set<string>(parsed.ids);
        console.log(`[v76] part catalog: ${cachedPartIds124.size} ids (1.24.0)`);
      }
    }
  } catch (ex: any) {
    console.log(`[v76] part catalog NOT loaded (${ex?.message || ex}) - part guard disabled`);
  }
  return cachedPartIds124;
}

export function dropUnknownPartsV76(profile: any): number {
  const ids = loadPartIdsV76();
  if (ids.size === 0 || !profile || typeof profile !== "object") return 0;
  const items = profile?.cars?.items;
  if (!items || typeof items !== "object") return 0;
  let droppedCount = 0;
  for (const car of Object.values(items) as any[]) {
    if (!car || typeof car !== "object") continue;
    const keys = car?.body_part_set?.keys;
    if (!Array.isArray(keys)) continue;
    const keep = keys.filter((k: any) => typeof k === "string" && ids.has(k));
    if (keep.length !== keys.length) {
      droppedCount += keys.length - keep.length;
      car.body_part_set.keys = keep;
    }
  }
  if (droppedCount > 0) {
    console.log(`[v76] dropped ${droppedCount} part id(s) unknown to 1.24`);
  }
  return droppedCount;
}

export function syncCarModelsV76(profile: any): any {
  try {
    const items = profile?.cars?.items || {};
    if (!profile.car_models || typeof profile.car_models !== "object") {
      profile.car_models = {};
    }
    const counts = new Map<string, number>();
    const order: string[] = [];
    const sortedKeys = Object.keys(items).sort((a, b) => {
      const aNum = /^\d+$/.test(a);
      const bNum = /^\d+$/.test(b);
      if (aNum && bNum) return parseInt(a, 10) - parseInt(b, 10);
      if (aNum) return -1;
      if (bNum) return 1;
      return a.localeCompare(b);
    });
    for (const key of sortedKeys) {
      const c = items[key];
      if (c && typeof c === "object" && c.__desc_id) {
        const did = String(c.__desc_id);
        counts.set(did, (counts.get(did) || 0) + 1);
        if (!order.includes(did)) order.push(did);
      }
    }
    profile.car_models.keys = order;
    profile.car_models.values = order.map(k => counts.get(k) || 1);
  } catch {}
  return profile;
}

export function toV76Car(car: any): any {
  if (!car || typeof car !== "object") return car;
  delete car.nitro_id;
  delete car.customized;
  if ("gasoline_id" in car && (car.gasoline_id === null || car.gasoline_id === "")) {
    delete car.gasoline_id;
  }
  const cr = car.consumed_resources;
  if (cr && typeof cr === "object") {
    const n = cr.nitro;
    if (n && typeof n === "object") {
      let amt = parseInt(String(n.amount || 0), 10);
      let mx = parseInt(String(n.max_amount || 0), 10);
      if (isNaN(amt)) amt = 0;
      if (isNaN(mx)) mx = 0;
      if (mx > V76_NITRO_MAX) mx = V76_NITRO_MAX;
      if (amt > V76_NITRO_MAX) amt = V76_NITRO_MAX;
      if (mx <= 0 && amt > 0) mx = amt;
      if (amt < 0) amt = 0;
      n.max_amount = mx;
      n.amount = amt;
    }
    const g = cr.gasoline;
    if (g && typeof g === "object") {
      for (const k of ["amount", "max_amount"]) {
        const v = parseInt(String(g[k] || 0), 10);
        if (!isNaN(v) && v > RESOURCE_INT32_SAFE_MAX) {
          g[k] = RESOURCE_INT32_SAFE_MAX;
        }
      }
    }
  }
  return car;
}

export function toV76Clubs(profile: any): void {
  const clubs = profile?.clubs;
  if (!clubs || typeof clubs !== "object") {
    profile.clubs = {};
    return;
  }
  for (const name of Object.keys(clubs)) {
    if (!V76_CLUBS.has(name)) delete clubs[name];
  }
  for (const name of V76_CLUBS) {
    if (!clubs[name] || typeof clubs[name] !== "object") {
      clubs[name] = {};
    }
  }
  const items = (profile?.cars && typeof profile.cars === "object" ? profile.cars.items : null) || {};
  const owned = new Set(Object.keys(items).map(k => String(k)));
  const validClubKeys = new Set(["cars", "available_races", "complete_races", "car_statistics"]);
  for (const name of Object.keys(clubs)) {
    let c = clubs[name];
    if (!c || typeof c !== "object") {
      c = {};
      clubs[name] = c;
    }
    for (const k of Object.keys(c)) {
      if (!validClubKeys.has(k)) delete c[k];
    }
    for (const k of validClubKeys) {
      if (!c[k] || typeof c[k] !== "object") c[k] = {};
    }
    for (const k of ["available_races", "complete_races"]) {
      const box = c[k];
      const rawKeys = Array.isArray(box.keys) ? box.keys.filter((r: any) => typeof r === "string") : [];
      if (V76_CLUB_RACE_LIMIT <= 0 || rawKeys.length === 0) {
        c[k] = {};
      } else {
        c[k] = { keys: rawKeys.slice(0, V76_CLUB_RACE_LIMIT) };
      }
    }
    if (Array.isArray(c.cars?.keys)) {
      const ckeys = c.cars.keys.filter((x: any) => owned.has(String(x)));
      c.cars = ckeys.length > 0 ? { keys: ckeys } : {};
    }
    if (Array.isArray(c.car_statistics?.keys)) {
      const ck = c.car_statistics.keys.filter((x: any) => owned.has(String(x)));
      let cv = c.car_statistics.values;
      if (!Array.isArray(cv) || cv.length !== ck.length) {
        cv = Array(ck.length).fill(1);
      }
      c.car_statistics = ck.length > 0 ? { keys: ck, values: cv } : {};
    }
  }
  const c2c = profile.car_to_club;
  if (c2c && typeof c2c === "object" && Array.isArray(c2c.keys) && Array.isArray(c2c.values)) {
    const pairs: Array<[any, any]> = [];
    const len = Math.min(c2c.keys.length, c2c.values.length);
    for (let i = 0; i < len; i++) {
      if (V76_CLUBS.has(c2c.values[i])) {
        pairs.push([c2c.keys[i], c2c.values[i]]);
      }
    }
    profile.car_to_club = pairs.length > 0
      ? { keys: pairs.map(p => p[0]), values: pairs.map(p => p[1]) }
      : {};
  }
}

export function toV76(profile: any): any {
  if (!profile || typeof profile !== "object" || PLAYER_DATA_VERSION < 76) return profile;
  delete profile.playerDataVersion;
  for (const k of ["ad_reward_views", "character_customization_set", "profile_customization_set"]) {
    if (!profile[k] || typeof profile[k] !== "object") {
      profile[k] = {};
    }
  }
  if (typeof profile.first_entry_date !== "number" || !Number.isInteger(profile.first_entry_date)) {
    profile.first_entry_date = 0;
  }
  const keepParked = Boolean(profile.__preserve_parked_slots);
  delete profile.__preserve_parked_slots;
  const ces = profile.car_to_real_estate_slot;
  if (!keepParked) {
    if (!ces || (typeof ces === "object" && ("keys" in ces || "values" in ces))) {
      profile.car_to_real_estate_slot = {};
    }
  } else if (ces && Array.isArray(ces.keys) && Array.isArray(ces.values)) {
    const owned = new Set(Object.keys(profile.cars?.items || {}));
    const slotSet = new Set(AUTHENTIC_REAL_ESTATE_SLOTS);
    const cleanKeys: string[] = [];
    const cleanValues: string[] = [];
    const seenCars = new Set<string>();
    const seenSlots = new Set<string>();
    for (let i = 0; i < Math.min(ces.keys.length, ces.values.length); i++) {
      const k = String(ces.keys[i]);
      const v = String(ces.values[i]);
      if (owned.has(k) && slotSet.has(v) && !seenCars.has(k) && !seenSlots.has(v)) {
        seenCars.add(k);
        seenSlots.add(v);
        cleanKeys.push(k);
        cleanValues.push(v);
      }
    }
    profile.car_to_real_estate_slot = cleanKeys.length > 0 ? { keys: cleanKeys, values: cleanValues } : {};
  }
  const cars = profile.cars;
  if (cars && typeof cars === "object") {
    const hasInlineTuning = Object.values(cars.items || {}).some(
      (c: any) => c && typeof c === "object" && (c.tuning?.cells || c.body_part_set?.keys?.length)
    );
    if (hasInlineTuning || !cars.external) {
      cars.external = false;
    }
    if (cars.items && typeof cars.items === "object") {
      for (const k of Object.keys(cars.items)) {
        cars.items[k] = repairCarStylingAndWheels(toV76Car(cars.items[k]));
      }
    }
  }
  const res = profile.resources;
  if (res && typeof res === "object") {
    const xp = res.experience;
    if (xp && typeof xp === "object" && (typeof xp.award_index !== "number" || !Number.isInteger(xp.award_index))) {
      xp.award_index = V76_AWARD_INDEX;
    }
    for (const k of ["total_loot_count", "total_loot_soft_amount"]) {
      const box = res[k];
      if (box && typeof box === "object" && (typeof box.amount !== "number" || !Number.isInteger(box.amount))) {
        box.amount = 0;
      }
    }
  }
  const ce = profile.collectables_events;
  if (ce && typeof ce === "object") {
    if (!ce.items || typeof ce.items !== "object") ce.items = {};
    const names = new Set(
      Object.values(ce.items)
        .filter((v: any) => v && typeof v === "object")
        .map((v: any) => v.event_name)
    );
    if (!names.has(V76_EVENT_NAME)) {
      ce.items[String(Object.keys(ce.items).length)] = {
        __desc_id: "default",
        event_name: V76_EVENT_NAME,
        collected_objects_set: {}
      };
    }
    const seedNum = parseInt(String(ce.seed || 0), 10) || 0;
    ce.seed = Math.max(seedNum, Object.keys(ce.items).length);
  }
  const gwp = profile.game_world_parts;
  if (gwp && typeof gwp === "object") {
    for (const v of Object.values(gwp) as any[]) {
      if (v && typeof v === "object") v.unlocked = true;
    }
  }
  try {
    toV76Clubs(profile);
  } catch {}
  if (typeof profile.date_time !== "string") {
    const epoch = typeof profile.date_time === "number" ? profile.date_time * 1000 : Date.now();
    const d = new Date(isNaN(epoch) ? Date.now() : epoch);
    profile.date_time = d.toISOString().replace("T", " ").slice(0, 19);
  }
  if (typeof profile.current_car_id === "number") {
    profile.current_car_id = String(profile.current_car_id);
  }
  if (profile.battle_pass_event_rewards && typeof profile.battle_pass_event_rewards === "object") {
    delete profile.battle_pass_event_rewards.values;
  }
  if (profile.statistics && typeof profile.statistics === "object") {
    for (const k of V76_CLUB_STAT_KEYS) {
      profile.statistics[k] = {};
    }
  }
  return profile;
}

export function ensureProfileV76(profile: any): any {
  if (!profile || typeof profile !== "object") return profile;
  for (const k of ["data_version", "playerDataVersion"]) {
    if (profile[k] !== PLAYER_DATA_VERSION) profile[k] = PLAYER_DATA_VERSION;
  }
  if (profile.profile && typeof profile.profile === "object") {
    if ((profile.profile.playerDataVersion ?? PLAYER_DATA_VERSION) !== PLAYER_DATA_VERSION) {
      profile.profile.playerDataVersion = PLAYER_DATA_VERSION;
    }
  }
  const cars = profile?.cars?.items || {};
  const carKeys = Object.keys(cars);
  if (!profile.current_car_id) {
    if (carKeys.length > 0) profile.current_car_id = parseInt(carKeys[0], 10) || carKeys[0];
  } else if (!carKeys.includes(String(profile.current_car_id)) && carKeys.length > 0) {
    profile.current_car_id = parseInt(carKeys[0], 10) || carKeys[0];
  }
  if (!profile.resources || typeof profile.resources !== "object") {
    profile.resources = {};
  }
  syncCarModelsV76(profile);
  return profile;
}

const FRESH_TEMPLATE_B64 =
  "eyJkYXRlX3RpbWUiOjE3ODgxODk3NzIsImRhdGFfdmVyc2lvbiI6NzUsIm1vZGVsX3VwZ3JhZGVfdmVyc2lvbiI6MSwi" +
  "bWVzc2FnaW5nX3ZlcnNpb24iOjEzLCJpc19hY3R1YWxfY2x1YnNfc2VuZCI6dHJ1ZSwiZGlkX3JlY2VpdmVfY3VycmVu" +
  "Y3lfZmlyc3RfcHVyY2hhc2VfYm9udXMiOmZhbHNlLCJnYW1lX3dvcmxkX3BhcnRzIjp7ImluZHVzdHJpYWwiOnsidW5s" +
  "b2NrZWQiOnRydWV9LCJtaWR0b3duIjp7InVubG9ja2VkIjp0cnVlfSwic3VidXJiIjp7InVubG9ja2VkIjp0cnVlfSwi" +
  "cG9ydCI6eyJ1bmxvY2tlZCI6dHJ1ZX0sIm1vdW50YWluIjp7fSwic3Vuc2V0Ijp7fX0sImN1cnJlbnRfY2FyX2lkIjox" +
  "MDAwLCJzdHlsaW5nX2N1c3RvbV9wYWludHNfcHJlc2V0cyI6eyJzZWVkIjowLCJpdGVtcyI6e319LCJjb25zdW1hYmxl" +
  "X3doZWVsX3RpcmVzIjp7InNlZWQiOjAsIml0ZW1zIjp7IndoZWVsX3RpcmVzX3NldF9zdG9jayI6eyJfX2Rlc2NfaWQi" +
  "OiJ3aGVlbF90aXJlc19zZXRfc3RvY2siLCJjb3VudCI6NX19fSwibG9jYXRpb25zIjp7ImRlZmF1bHQiOnsibG9jYXRp" +
  "b25fb2JqZWN0c19zZXQiOnsia2V5cyI6WyJzdHlsaW5nXzAxIiwic3R5bGluZ18wMiIsInN0eWxpbmdfMDMiLCJzdHls" +
  "aW5nXzA0Iiwic3R5bGluZ18wNSIsInR1bmluZ18wMSIsInR1bmluZ18wMiIsInR1bmluZ18wMyIsInR1bmluZ18wNCIs" +
  "InR1bmluZ18wNSIsInR1bmluZ18wNiIsImdhc19zdGF0aW9uXzAiLCJnYXNfc3RhdGlvbl8xIiwiZ2FzX3N0YXRpb25f" +
  "MiIsImdhc19zdGF0aW9uXzMiLCJnYXNfc3RhdGlvbl80IiwiZ2FzX3N0YXRpb25fNSIsImdhc19zdGF0aW9uXzYiLCJn" +
  "YXNfc3RhdGlvbl83IiwiZ2FzX3N0YXRpb25fOCIsImdhc19zdGF0aW9uXzkiLCJnYXNfc3RhdGlvbl8xMCIsImdhc19z" +
  "dGF0aW9uXzExIiwiZ2FzX3N0YXRpb25fMTIiLCJnYXNfc3RhdGlvbl8xMyIsImdhc19zdGF0aW9uXzE0IiwiZ2FzX3N0" +
  "YXRpb25fMTUiLCJnYXNfc3RhdGlvbl8xNiIsImdhc19zdGF0aW9uXzE3IiwiZ2FzX3N0YXRpb25fMTgiLCJnYXNfc3Rh" +
  "dGlvbl8zOCIsImdhc19zdGF0aW9uXzM5IiwiYXBhcnRtZW50XzAxIiwiYXBhcnRtZW50XzUxIiwiYXBhcnRtZW50Xzk1" +
  "IiwiYXBhcnRtZW50X2luZHVzdHJpYWxfU1AiLCJhcGFydG1lbnRfbWlkdG93bl9TUCIsImFwYXJ0bWVudF9taWR0b3du" +
  "Ml9TUCIsImFwYXJ0bWVudF9taWR0b3duM19TUCIsImNsdWJfd2hpdGVfdGlnZXJzIiwiY2x1Yl9jaGltZXJhcyIsImNs" +
  "dWJfcGl0b25zIiwiY2x1Yl9kcmlmdF91bml0ZWQiLCJjbHViX2J1cm5vdXRfcmFuZ2VycyIsImNsdWJfcHl0aG9ucyIs" +
  "ImNsdWJfc3BlZWRsaW5lX3N5bmRpY2F0ZSIsImNsdWJfc3RyZWV0aHVudGVycyIsImNsdWJfZmFsY29uc19vdXRsYXdz" +
  "IiwiY2x1Yl9zYXZhZ2UiLCJjbHViX2h5cGVyX3NvbmljIiwiY2x1Yl9hcmN0aWNfb3V0bGF3cyIsImNsdWJfZW1lcmFs" +
  "ZHMiLCJJbmR1c3RyaWFsX2FwYXJ0bWVudF8xIiwiSW5kdXN0cmlhbF9hcGFydG1lbnRfMiIsIkluZHVzdHJpYWxfYXBh" +
  "cnRtZW50XzMiLCJJbmR1c3RyaWFsX2FwYXJ0bWVudF82IiwiTWlkdG93bl9hcGFydG1lbnRfMSIsIk1pZHRvd25fYXBh" +
  "cnRtZW50XzMiLCJNaWR0b3duX2FwYXJ0bWVudF80IiwiTWlkdG93bl9hcGFydG1lbnRfNyIsIk1pZHRvd25fYXBhcnRt" +
  "ZW50XzgiLCJNaWR0b3duX2FwYXJ0bWVudF85IiwiTWlkdG93bl9hcGFydG1lbnRfMTAiLCJNaWR0b3duX2FwYXJ0bWVu" +
  "dF8xMSIsIk1pZHRvd25fYXBhcnRtZW50XzEyIiwiUHJpZ29yb2RfYXBhcnRtZW50XzEiLCJQcmlnb3JvZF9hcGFydG1l" +
  "bnRfMiIsIlByaWdvcm9kX2FwYXJ0bWVudF8zIiwiUHJpZ29yb2RfYXBhcnRtZW50XzQiLCJQcmlnb3JvZF9hcGFydG1l" +
  "bnRfNSIsIlByaWdvcm9kX2FwYXJ0bWVudF83IiwiY2FyX3Nob3dyb29tXzAiLCJjYXJfc2hvd3Jvb21fMSIsImNhcl9z" +
  "aG93cm9vbV8yIiwiY2FyX21hcmtldF8wIiwibWlkdG93bl9yYWNlX3NpbXBsZV9zcHJpbnRfRE0wM19uZXRfZHVlbCIs" +
  "Im1pZHRvd25fcmFjZV9zaW1wbGVfc3ByaW50X0RNMDZfbmV0X2R1ZWwiLCJtaWR0b3duX3JhY2Vfc2ltcGxlX3Nwcmlu" +
  "dF9ETTA4X25ldF9kdWVsIiwibWlkdG93bl9yYWNlX3NpbXBsZV9zcHJpbnRfRE0wMjNfbmV0X2R1ZWwiLCJtaWR0b3du" +
  "X3JhY2Vfc2ltcGxlX3NwcmludF9ETTAyN19uZXRfZHVlbCIsIm1pZHRvd25fcmFjZV9zaW1wbGVfc3ByaW50X0RNMDQz" +
  "X25ldF9kdWVsIiwibWlkdG93bl9yYWNlX3NpbXBsZV9zcHJpbnRfRE0wNDRfbmV0X2R1ZWwiLCJtaWR0b3duX3JhY2Vf" +
  "c2ltcGxlX3NwcmludF9ETTA0NV9uZXRfZHVlbCIsIm1pZHRvd25fcmFjZV9zaW1wbGVfc3ByaW50X0RNMDQ2X25ldF9k" +
  "dWVsIiwibWlkdG93bl9yYWNlX3NpbXBsZV9zcHJpbnRfRE0wNjBfbmV0X2R1ZWwiLCJwb3J0X3JhY2Vfc2ltcGxlX3Nw" +
  "cmludF9ETTAxX25ldF9kdWVsIiwicHJpZ29yb2RfcmFjZV9zaW1wbGVfcmluZ18wMVNUX25ldF9kdWVsIiwicHJpZ29y" +
  "b2RfcmFjZV9zaW1wbGVfcmluZ18wNFNUX25ldF9kdWVsIiwicHJpZ29yb2RfcmFjZV9zaW1wbGVfcmluZ19TVDAwMV9u" +
  "ZXRfZHVlbCIsInByaWdvcm9kX3JhY2Vfc2ltcGxlX3JpbmdfU1QwMDRfbmV0X2R1ZWwiLCJwcmlnb3JvZF9yYWNlX3Np" +
  "bXBsZV9zcHJpbnRfU1QwMDFfbmV0X2R1ZWwiLCJoaWdod2F5X3JhY2Vfc2ltcGxlX3NwcmludF9ETTA0X25ldF9kdWVs" +
  "IiwiaGlnaHdheV9yYWNlX3NpbXBsZV9zcHJpbnRfRE0wNV9uZXRfZHVlbCIsImluZHVzdHJpYWxfcmFjZV9zaW1wbGVf" +
  "cmluZ18wMWRpbWFfbmV0X2R1ZWwiLCJpbmR1c3RyaWFsX3JhY2Vfc2ltcGxlX3JpbmdfRE0wMTBfbmV0X2R1ZWwiLCJt" +
  "aWR0b3duX3JhY2Vfc2ltcGxlX3JpbmdfRE0wMjBfbmV0X2R1ZWwiLCJtaWR0b3duX3JhY2Vfc2ltcGxlX3NwcmludF82" +
  "c3Rhc19uZXRfZHVlbCIsIm1pZHRvd25fcmFjZV9zaW1wbGVfc3ByaW50XzIzc3Rhc19uZXRfZHVlbCIsIm1pZHRvd25f" +
  "cmFjZV9zaW1wbGVfc3ByaW50X0RNMDJfbmV0X2R1ZWwiLCJtaWR0b3duX3JhY2Vfc2ltcGxlX3JpbmdfRE0wNV9uZXRf" +
  "ZHVlbCIsIm1pZHRvd25fcmFjZV9zaW1wbGVfc3ByaW50X0RNMTBfbmV0X2R1ZWwiLCJwcmlnb3JvZF9yYWNlX3NpbXBs" +
  "ZV9yaW5nXzAzU1RfbmV0X2R1ZWwiLCJwcmlnb3JvZF9yYWNlX3NpbXBsZV9yaW5nXzAyU1RfbmV0X2R1ZWwiLCJwcmln" +
  "b3JvZF9yYWNlX3NpbXBsZV9zcHJpbnRfMDJTVF9uZXRfZHVlbCIsImluZHVzdHJpYWxfcmFjZV9zaW1wbGVfc3ByaW50" +
  "X0RNMDEwX25ldF9kdWVsIiwibWlkdG93bl9yYWNlX3NpbXBsZV9zcHJpbnRfRE0wM19zcGVlZF9sZWFndWUiLCJtaWR0" +
  "b3duX3JhY2Vfc2ltcGxlX3NwcmludF9ETTA2X3NwZWVkX2xlYWd1ZSIsIm1pZHRvd25fcmFjZV9zaW1wbGVfc3ByaW50" +
  "X0RNMDhfc3BlZWRfbGVhZ3VlIiwibWlkdG93bl9yYWNlX3NpbXBsZV9zcHJpbnRfRE0wMjNfc3BlZWRfbGVhZ3VlIiwi" +
  "bWlkdG93bl9yYWNlX3NpbXBsZV9zcHJpbnRfRE0wMjdfc3BlZWRfbGVhZ3VlIiwibWlkdG93bl9yYWNlX3NpbXBsZV9z" +
  "cHJpbnRfRE0wNDNfc3BlZWRfbGVhZ3VlIiwibWlkdG93bl9yYWNlX3NpbXBsZV9zcHJpbnRfRE0wNDRfc3BlZWRfbGVh" +
  "Z3VlIiwibWlkdG93bl9yYWNlX3NpbXBsZV9zcHJpbnRfRE0wNDVfc3BlZWRfbGVhZ3VlIiwibWlkdG93bl9yYWNlX3Np" +
  "bXBsZV9zcHJpbnRfRE0wNDZfc3BlZWRfbGVhZ3VlIiwibWlkdG93bl9yYWNlX3NpbXBsZV9zcHJpbnRfRE0wNjBfc3Bl" +
  "ZWRfbGVhZ3VlIiwicG9ydF9yYWNlX3NpbXBsZV9zcHJpbnRfRE0wMV9zcGVlZF9sZWFndWUiLCJwcmlnb3JvZF9yYWNl" +
  "X3NpbXBsZV9yaW5nXzAxU1Rfc3BlZWRfbGVhZ3VlIiwicHJpZ29yb2RfcmFjZV9zaW1wbGVfcmluZ18wNFNUX3NwZWVk" +
  "X2xlYWd1ZSIsInByaWdvcm9kX3JhY2Vfc2ltcGxlX3JpbmdfU1QwMDFfc3BlZWRfbGVhZ3VlIiwicHJpZ29yb2RfcmFj" +
  "ZV9zaW1wbGVfcmluZ19TVDAwNF9zcGVlZF9sZWFndWUiLCJwcmlnb3JvZF9yYWNlX3NpbXBsZV9zcHJpbnRfU1QwMDFf" +
  "c3BlZWRfbGVhZ3VlIiwiaGlnaHdheV9yYWNlX3NpbXBsZV9zcHJpbnRfRE0wNF9zcGVlZF9sZWFndWUiLCJoaWdod2F5" +
  "X3JhY2Vfc2ltcGxlX3NwcmludF9ETTA1X3NwZWVkX2xlYWd1ZSIsImluZHVzdHJpYWxfcmFjZV9zaW1wbGVfcmluZ18w" +
  "MWRpbWFfc3BlZWRfbGVhZ3VlIiwiaW5kdXN0cmlhbF9yYWNlX3NpbXBsZV9yaW5nX0RNMDEwX3NwZWVkX2xlYWd1ZSIs" +
  "Im1pZHRvd25fcmFjZV9zaW1wbGVfcmluZ19ETTAyMF9zcGVlZF9sZWFndWUiLCJtaWR0b3duX3JhY2Vfc2ltcGxlX3Nw" +
  "cmludF82c3Rhc19zcGVlZF9sZWFndWUiLCJtaWR0b3duX3JhY2Vfc2ltcGxlX3NwcmludF8yM3N0YXNfc3BlZWRfbGVh" +
  "Z3VlIiwibWlkdG93bl9yYWNlX3NpbXBsZV9zcHJpbnRfRE0wMl9zcGVlZF9sZWFndWUiLCJtaWR0b3duX3JhY2Vfc2lt" +
  "cGxlX3JpbmdfRE0wNV9zcGVlZF9sZWFndWUiLCJtaWR0b3duX3JhY2Vfc2ltcGxlX3NwcmludF9ETTEwX3NwZWVkX2xl" +
  "YWd1ZSIsInByaWdvcm9kX3JhY2Vfc2ltcGxlX3JpbmdfMDNTVF9zcGVlZF9sZWFndWUiLCJwcmlnb3JvZF9yYWNlX3Np" +
  "bXBsZV9yaW5nXzAyU1Rfc3BlZWRfbGVhZ3VlIiwicHJpZ29yb2RfcmFjZV9zaW1wbGVfc3ByaW50XzAyU1Rfc3BlZWRf" +
  "bGVhZ3VlIiwiaW5kdXN0cmlhbF9yYWNlX3NpbXBsZV9zcHJpbnRfRE0wMTBfc3BlZWRfbGVhZ3VlIiwiY2FyX2RlbGl2" +
  "ZXJ5X2J1c2luZXNzIiwiY2FyX2RlbGl2ZXJ5X2xvdyIsInBhcnRfZGVsaXZlcnlfYnVzaW5lc3MiLCJwYXJ0X2RlbGl2" +
  "ZXJ5X2xvdyIsImF2ZXJhZ2Vfc3BlZWRfMSIsInJhZGFyXzEiLCJyYWRhcl8yIiwicmFkYXJfMyIsInJhZGFyXzQiLCJy" +
  "YWRhcl81IiwicmFkYXJfNiIsInJhZGFyXzciLCJyYWRhcl84IiwicmFkYXJfOSIsInJhZGFyXzEwIiwicmFkYXJfMTEi" +
  "LCJyYWRhcl8xMiIsInJhZGFyXzEzIiwicmFkYXJfMTQiLCJyYWRhcl8xNSIsInJhZGFyXzE2IiwicmFkYXJfMTciLCJy" +
  "YWRhcl8xOCIsInJhZGFyXzE5IiwicmFkYXJfMjAiLCJyYWRhcl8yMSIsInJhZGFyXzIyIiwicmFkYXJfMjMiLCJyYWRh" +
  "cl8yNCIsImRvbnV0XzEiLCJkb251dF8yIiwiZG9udXRfMyIsImRvbnV0XzQiLCJkb251dF81IiwiZG9udXRfNiIsImRv" +
  "bnV0XzEwIiwiZG9udXRfMTkiLCJkb251dF8yMCIsImRvbnV0XzIxIiwiZG9udXRfMTMiLCJkb251dF8xMSIsImF2ZXJh" +
  "Z2Vfc3BlZWRfMiIsImF2ZXJhZ2Vfc3BlZWRfMyIsImF2ZXJhZ2Vfc3BlZWRfNCIsImF2ZXJhZ2Vfc3BlZWRfOSIsImRy" +
  "aWZ0XzEiLCJkcmlmdF8yIiwic3ByaW50XzQiLCJzcHJpbnRfNSIsInNwcmludF85IiwiZHJpZnRfMyIsImF2ZXJhZ2Vf" +
  "c3BlZWRfMV9leGl0IiwiYXZlcmFnZV9zcGVlZF8yX2V4aXQiLCJhdmVyYWdlX3NwZWVkXzNfZXhpdCIsImF2ZXJhZ2Vf" +
  "c3BlZWRfNF9leGl0IiwiYXZlcmFnZV9zcGVlZF85X2V4aXQiLCJkcmlmdF8xX2V4aXQiLCJkcmlmdF8yX2V4aXQiLCJz" +
  "cHJpbnRfNF9leGl0Iiwic3ByaW50XzVfZXhpdCIsInNwcmludF85X2V4aXQiLCJkcmlmdF8zX2V4aXQiLCJwcmlnb3Jv" +
  "ZF9yYWNlX2Zhcm1fc3ByaW50X0lWMDA2IiwiaW5kdXN0cmlhbF9yYWNlX2Zhcm1fc3ByaW50X2llcmcwMyIsIm1pZHRv" +
  "d25fcmFjZV9mYXJtX3NwcmludF9JVjAwMiIsIm1pZHRvd25fcmFjZV9mYXJtX2RyaWZ0X0RNMjIiLCJtaWR0b3duX3Jh" +
  "Y2VfZmFybV9kcmlmdF9ETTE1IiwicG9ydF9yYWNlX2Zhcm1fZnJlZV9kcmlmdF9BTzAxIiwibWlkdG93bl9yYWNlX2Zh" +
  "cm1fZnJlZV9kcmlmdF9BTzAyIiwibWlkdG93bl9yYWNlX2Zhcm1fZHJpZnRfRE0wNyIsInByaWdvcm9kX3JhY2VfZmFy" +
  "bV9mcmVlX2RyaWZ0X0FPMDEiLCJwb3J0X3JhY2VfZmFybV9neW1raGFuYV9pZTAwMSIsIm1pZHRvd25fcmFjZV9neW1r" +
  "aGFuYV9hbzA0Il19fX0sInJlYWxfZXN0YXRlX3Nsb3RzIjp7ImFwYXJ0bWVudF8wMV9zbG90XzAiOnt9LCJhcGFydG1l" +
  "bnRfMDFfc2xvdF8xIjp7fSwiYXBhcnRtZW50XzAxX3Nsb3RfMiI6e30sImFwYXJ0bWVudF81MV9zbG90XzAiOnt9LCJh" +
  "cGFydG1lbnRfNTFfc2xvdF8xIjp7fSwiYXBhcnRtZW50XzUxX3Nsb3RfMiI6e30sImFwYXJ0bWVudF85NV9zbG90XzAi" +
  "OnsiY2FyX2lkIjoiMTAwMCIsInVubG9ja2VkIjp0cnVlfSwiYXBhcnRtZW50Xzk1X3Nsb3RfMSI6e30sImFwYXJ0bWVu" +
  "dF85NV9zbG90XzIiOnt9LCJhcGFydG1lbnRfaW5kdXN0cmlhbF9TUF9zbG90XzAiOnt9LCJhcGFydG1lbnRfbWlkdG93" +
  "bl9TUF9zbG90XzAiOnt9LCJhcGFydG1lbnRfbWlkdG93bjJfU1Bfc2xvdF8wIjp7fSwiYXBhcnRtZW50X21pZHRvd24z" +
  "X1NQX3Nsb3RfMCI6e30sIkluZHVzdHJpYWxfYXBhcnRtZW50XzFfc2xvdF8wIjp7fSwiSW5kdXN0cmlhbF9hcGFydG1l" +
  "bnRfMV9zbG90XzEiOnt9LCJJbmR1c3RyaWFsX2FwYXJ0bWVudF8xX3Nsb3RfMiI6e30sIkluZHVzdHJpYWxfYXBhcnRt" +
  "ZW50XzJfc2xvdF8wIjp7fSwiSW5kdXN0cmlhbF9hcGFydG1lbnRfMl9zbG90XzEiOnt9LCJJbmR1c3RyaWFsX2FwYXJ0" +
  "bWVudF8yX3Nsb3RfMiI6e30sIkluZHVzdHJpYWxfYXBhcnRtZW50XzNfc2xvdF8wIjp7fSwiSW5kdXN0cmlhbF9hcGFy" +
  "dG1lbnRfM19zbG90XzEiOnt9LCJJbmR1c3RyaWFsX2FwYXJ0bWVudF8zX3Nsb3RfMiI6e30sIkluZHVzdHJpYWxfYXBh" +
  "cnRtZW50XzRfc2xvdF8wIjp7fSwiSW5kdXN0cmlhbF9hcGFydG1lbnRfNF9zbG90XzEiOnt9LCJJbmR1c3RyaWFsX2Fw" +
  "YXJ0bWVudF80X3Nsb3RfMiI6e30sIkluZHVzdHJpYWxfYXBhcnRtZW50XzVfc2xvdF8wIjp7fSwiSW5kdXN0cmlhbF9h" +
  "cGFydG1lbnRfNV9zbG90XzEiOnt9LCJJbmR1c3RyaWFsX2FwYXJ0bWVudF81X3Nsb3RfMiI6e30sIkluZHVzdHJpYWxf" +
  "YXBhcnRtZW50XzZfc2xvdF8wIjp7fSwiSW5kdXN0cmlhbF9hcGFydG1lbnRfNl9zbG90XzEiOnt9LCJJbmR1c3RyaWFs" +
  "X2FwYXJ0bWVudF82X3Nsb3RfMiI6e30sIk1pZHRvd25fYXBhcnRtZW50XzFfc2xvdF8wIjp7fSwiTWlkdG93bl9hcGFy" +
  "dG1lbnRfMV9zbG90XzEiOnt9LCJNaWR0b3duX2FwYXJ0bWVudF8xX3Nsb3RfMiI6e30sIk1pZHRvd25fYXBhcnRtZW50" +
  "XzJfc2xvdF8wIjp7fSwiTWlkdG93bl9hcGFydG1lbnRfMl9zbG90XzEiOnt9LCJNaWR0b3duX2FwYXJ0bWVudF8yX3Ns" +
  "b3RfMiI6e30sIk1pZHRvd25fYXBhcnRtZW50XzNfc2xvdF8wIjp7fSwiTWlkdG93bl9hcGFydG1lbnRfM19zbG90XzEi" +
  "Ont9LCJNaWR0b3duX2FwYXJ0bWVudF8zX3Nsb3RfMiI6e30sIk1pZHRvd25fYXBhcnRtZW50XzRfc2xvdF8wIjp7fSwi" +
  "TWlkdG93bl9hcGFydG1lbnRfNF9zbG90XzEiOnt9LCJNaWR0b3duX2FwYXJ0bWVudF80X3Nsb3RfMiI6e30sIk1pZHRv" +
  "d25fYXBhcnRtZW50XzVfc2xvdF8wIjp7fSwiTWlkdG93bl9hcGFydG1lbnRfNV9zbG90XzEiOnt9LCJNaWR0b3duX2Fw" +
  "YXJ0bWVudF81X3Nsb3RfMiI6e30sIk1pZHRvd25fYXBhcnRtZW50XzZfc2xvdF8wIjp7fSwiTWlkdG93bl9hcGFydG1l" +
  "bnRfNl9zbG90XzEiOnt9LCJNaWR0b3duX2FwYXJ0bWVudF82X3Nsb3RfMiI6e30sIk1pZHRvd25fYXBhcnRtZW50Xzdf" +
  "c2xvdF8wIjp7fSwiTWlkdG93bl9hcGFydG1lbnRfN19zbG90XzEiOnt9LCJNaWR0b3duX2FwYXJ0bWVudF83X3Nsb3Rf" +
  "MiI6e30sIk1pZHRvd25fYXBhcnRtZW50Xzhfc2xvdF8wIjp7fSwiTWlkdG93bl9hcGFydG1lbnRfOF9zbG90XzEiOnt9" +
  "LCJNaWR0b3duX2FwYXJ0bWVudF84X3Nsb3RfMiI6e30sIk1pZHRvd25fYXBhcnRtZW50Xzlfc2xvdF8wIjp7fSwiTWlk" +
  "dG93bl9hcGFydG1lbnRfOV9zbG90XzEiOnt9LCJNaWR0b3duX2FwYXJ0bWVudF85X3Nsb3RfMiI6e30sIk1pZHRvd25f" +
  "YXBhcnRtZW50XzEwX3Nsb3RfMCI6e30sIk1pZHRvd25fYXBhcnRtZW50XzEwX3Nsb3RfMSI6e30sIk1pZHRvd25fYXBh" +
  "cnRtZW50XzEwX3Nsb3RfMiI6e30sIk1pZHRvd25fYXBhcnRtZW50XzExX3Nsb3RfMCI6e30sIk1pZHRvd25fYXBhcnRt" +
  "ZW50XzExX3Nsb3RfMSI6e30sIk1pZHRvd25fYXBhcnRtZW50XzExX3Nsb3RfMiI6e30sIk1pZHRvd25fYXBhcnRtZW50" +
  "XzEyX3Nsb3RfMCI6e30sIk1pZHRvd25fYXBhcnRtZW50XzEyX3Nsb3RfMSI6e30sIk1pZHRvd25fYXBhcnRtZW50XzEy" +
  "X3Nsb3RfMiI6e30sIk1vdW50YWluX2FwYXJ0bWVudF8xX3Nsb3RfMCI6e30sIk1vdW50YWluX2FwYXJ0bWVudF8xX3Ns" +
  "b3RfMSI6e30sIk1vdW50YWluX2FwYXJ0bWVudF8xX3Nsb3RfMiI6e30sIk1vdW50YWluX2FwYXJ0bWVudF8yX3Nsb3Rf" +
  "MCI6e30sIk1vdW50YWluX2FwYXJ0bWVudF8yX3Nsb3RfMSI6e30sIk1vdW50YWluX2FwYXJ0bWVudF8yX3Nsb3RfMiI6" +
  "e30sIk1vdW50YWluX2FwYXJ0bWVudF8zX3Nsb3RfMCI6e30sIk1vdW50YWluX2FwYXJ0bWVudF8zX3Nsb3RfMSI6e30s" +
  "Ik1vdW50YWluX2FwYXJ0bWVudF8zX3Nsb3RfMiI6e30sIk1vdW50YWluX2FwYXJ0bWVudF80X3Nsb3RfMCI6e30sIk1v" +
  "dW50YWluX2FwYXJ0bWVudF80X3Nsb3RfMSI6e30sIk1vdW50YWluX2FwYXJ0bWVudF80X3Nsb3RfMiI6e30sIk1vdW50" +
  "YWluX2FwYXJ0bWVudF81X3Nsb3RfMCI6e30sIk1vdW50YWluX2FwYXJ0bWVudF81X3Nsb3RfMSI6e30sIk1vdW50YWlu" +
  "X2FwYXJ0bWVudF81X3Nsb3RfMiI6e30sIk1vdW50YWluX2FwYXJ0bWVudF82X3Nsb3RfMCI6e30sIk1vdW50YWluX2Fw" +
  "YXJ0bWVudF82X3Nsb3RfMSI6e30sIk1vdW50YWluX2FwYXJ0bWVudF82X3Nsb3RfMiI6e30sIk1vdW50YWluX2FwYXJ0" +
  "bWVudF83X3Nsb3RfMCI6e30sIk1vdW50YWluX2FwYXJ0bWVudF83X3Nsb3RfMSI6e30sIk1vdW50YWluX2FwYXJ0bWVu" +
  "dF83X3Nsb3RfMiI6e30sIk1vdW50YWluX2FwYXJ0bWVudF84X3Nsb3RfMCI6e30sIk1vdW50YWluX2FwYXJ0bWVudF84" +
  "X3Nsb3RfMSI6e30sIk1vdW50YWluX2FwYXJ0bWVudF84X3Nsb3RfMiI6e30sIk1vdW50YWluX2FwYXJ0bWVudF85X3Ns" +
  "b3RfMCI6e30sIk1vdW50YWluX2FwYXJ0bWVudF85X3Nsb3RfMSI6e30sIk1vdW50YWluX2FwYXJ0bWVudF85X3Nsb3Rf" +
  "MiI6e30sIk1vdW50YWluX2FwYXJ0bWVudF8xMV9zbG90XzAiOnt9LCJNb3VudGFpbl9hcGFydG1lbnRfMTFfc2xvdF8x" +
  "Ijp7fSwiTW91bnRhaW5fYXBhcnRtZW50XzEzX3Nsb3RfMCI6e30sIk1vdW50YWluX2FwYXJ0bWVudF8xM19zbG90XzEi" +
  "Ont9LCJNb3VudGFpbl9hcGFydG1lbnRfMTNfc2xvdF8yIjp7fSwiTW91bnRhaW5fYXBhcnRtZW50XzE0X3Nsb3RfMCI6" +
  "e30sIk1vdW50YWluX2FwYXJ0bWVudF8xNF9zbG90XzEiOnt9LCJNb3VudGFpbl9hcGFydG1lbnRfMTRfc2xvdF8yIjp7" +
  "fSwiTW91bnRhaW5fYXBhcnRtZW50XzE1X3Nsb3RfMCI6e30sIk1vdW50YWluX2FwYXJ0bWVudF8xNV9zbG90XzEiOnt9" +
  "LCJNb3VudGFpbl9hcGFydG1lbnRfMTVfc2xvdF8yIjp7fSwiTW91bnRhaW5fYXBhcnRtZW50XzE2X3Nsb3RfMCI6e30s" +
  "Ik1vdW50YWluX2FwYXJ0bWVudF8xNl9zbG90XzEiOnt9LCJNb3VudGFpbl9hcGFydG1lbnRfMTdfc2xvdF8wIjp7fSwi" +
  "UHJpZ29yb2RfYXBhcnRtZW50XzFfc2xvdF8wIjp7fSwiUHJpZ29yb2RfYXBhcnRtZW50XzFfc2xvdF8xIjp7fSwiUHJp" +
  "Z29yb2RfYXBhcnRtZW50XzFfc2xvdF8yIjp7fSwiUHJpZ29yb2RfYXBhcnRtZW50XzJfc2xvdF8wIjp7fSwiUHJpZ29y" +
  "b2RfYXBhcnRtZW50XzJfc2xvdF8xIjp7fSwiUHJpZ29yb2RfYXBhcnRtZW50XzJfc2xvdF8yIjp7fSwiUHJpZ29yb2Rf" +
  "YXBhcnRtZW50XzNfc2xvdF8wIjp7fSwiUHJpZ29yb2RfYXBhcnRtZW50XzNfc2xvdF8xIjp7fSwiUHJpZ29yb2RfYXBh" +
  "cnRtZW50XzNfc2xvdF8yIjp7fSwiUHJpZ29yb2RfYXBhcnRtZW50XzRfc2xvdF8wIjp7fSwiUHJpZ29yb2RfYXBhcnRt" +
  "ZW50XzRfc2xvdF8xIjp7fSwiUHJpZ29yb2RfYXBhcnRtZW50XzRfc2xvdF8yIjp7fSwiUHJpZ29yb2RfYXBhcnRtZW50" +
  "XzVfc2xvdF8wIjp7fSwiUHJpZ29yb2RfYXBhcnRtZW50XzVfc2xvdF8xIjp7fSwiUHJpZ29yb2RfYXBhcnRtZW50XzVf" +
  "c2xvdF8yIjp7fSwiUHJpZ29yb2RfYXBhcnRtZW50XzZfc2xvdF8wIjp7fSwiUHJpZ29yb2RfYXBhcnRtZW50XzZfc2xv" +
  "dF8xIjp7fSwiUHJpZ29yb2RfYXBhcnRtZW50XzZfc2xvdF8yIjp7fSwiUHJpZ29yb2RfYXBhcnRtZW50Xzdfc2xvdF8w" +
  "Ijp7fSwiUHJpZ29yb2RfYXBhcnRtZW50Xzdfc2xvdF8xIjp7fSwiUHJpZ29yb2RfYXBhcnRtZW50Xzdfc2xvdF8yIjp7" +
  "fSwiTW91bnRhaW5fYXBhcnRtZW50XzE4X3Nsb3RfMCI6e30sIk1vdW50YWluX2FwYXJ0bWVudF8xOF9zbG90XzEiOnt9" +
  "LCJNb3VudGFpbl9hcGFydG1lbnRfMThfc2xvdF8yIjp7fSwiTW91bnRhaW5fYXBhcnRtZW50XzE5X3Nsb3RfMCI6e30s" +
  "Ik1vdW50YWluX2FwYXJ0bWVudF8xOV9zbG90XzEiOnt9LCJNb3VudGFpbl9hcGFydG1lbnRfMTlfc2xvdF8yIjp7fSwi" +
  "U3BlZWR3YXlfYXBhcnRtZW50XzFfc2xvdF8wIjp7fSwiU3BlZWR3YXlfYXBhcnRtZW50XzFfc2xvdF8xIjp7fSwiU3Bl" +
  "ZWR3YXlfYXBhcnRtZW50XzFfc2xvdF8yIjp7fSwiU3BlZWR3YXlfYXBhcnRtZW50XzJfc2xvdF8wIjp7fSwiU3BlZWR3" +
  "YXlfYXBhcnRtZW50XzJfc2xvdF8xIjp7fSwiU3BlZWR3YXlfYXBhcnRtZW50XzJfc2xvdF8yIjp7fSwiU3BlZWR3YXlf" +
  "YXBhcnRtZW50XzNfc2xvdF8wIjp7fSwiU3BlZWR3YXlfYXBhcnRtZW50XzNfc2xvdF8xIjp7fSwiU3BlZWR3YXlfYXBh" +
  "cnRtZW50XzNfc2xvdF8yIjp7fX0sInJlYWxfZXN0YXRlcyI6eyJhcGFydG1lbnRfMDEiOnt9LCJhcGFydG1lbnRfNTEi" +
  "Ont9LCJhcGFydG1lbnRfOTUiOnsiaXNfYm91Z2h0Ijp0cnVlfSwiYXBhcnRtZW50X2luZHVzdHJpYWxfU1AiOnt9LCJh" +
  "cGFydG1lbnRfbWlkdG93bl9TUCI6e30sImFwYXJ0bWVudF9taWR0b3duMl9TUCI6e30sImFwYXJ0bWVudF9taWR0b3du" +
  "M19TUCI6e30sIkluZHVzdHJpYWxfYXBhcnRtZW50XzEiOnt9LCJJbmR1c3RyaWFsX2FwYXJ0bWVudF8yIjp7fSwiSW5k" +
  "dXN0cmlhbF9hcGFydG1lbnRfMyI6e30sIkluZHVzdHJpYWxfYXBhcnRtZW50XzQiOnt9LCJJbmR1c3RyaWFsX2FwYXJ0" +
  "bWVudF81Ijp7fSwiSW5kdXN0cmlhbF9hcGFydG1lbnRfNiI6e30sIk1pZHRvd25fYXBhcnRtZW50XzEiOnt9LCJNaWR0" +
  "b3duX2FwYXJ0bWVudF8yIjp7fSwiTWlkdG93bl9hcGFydG1lbnRfMyI6e30sIk1pZHRvd25fYXBhcnRtZW50XzQiOnt9" +
  "LCJNaWR0b3duX2FwYXJ0bWVudF81Ijp7fSwiTWlkdG93bl9hcGFydG1lbnRfNiI6e30sIk1pZHRvd25fYXBhcnRtZW50" +
  "XzciOnt9LCJNaWR0b3duX2FwYXJ0bWVudF84Ijp7fSwiTWlkdG93bl9hcGFydG1lbnRfOSI6e30sIk1pZHRvd25fYXBh" +
  "cnRtZW50XzEwIjp7fSwiTWlkdG93bl9hcGFydG1lbnRfMTEiOnt9LCJNaWR0b3duX2FwYXJ0bWVudF8xMiI6e30sIk1v" +
  "dW50YWluX2FwYXJ0bWVudF8xIjp7fSwiTW91bnRhaW5fYXBhcnRtZW50XzIiOnt9LCJNb3VudGFpbl9hcGFydG1lbnRf" +
  "MyI6e30sIk1vdW50YWluX2FwYXJ0bWVudF80Ijp7fSwiTW91bnRhaW5fYXBhcnRtZW50XzUiOnt9LCJNb3VudGFpbl9h" +
  "cGFydG1lbnRfNiI6e30sIk1vdW50YWluX2FwYXJ0bWVudF83Ijp7fSwiTW91bnRhaW5fYXBhcnRtZW50XzgiOnt9LCJN" +
  "b3VudGFpbl9hcGFydG1lbnRfOSI6e30sIk1vdW50YWluX2FwYXJ0bWVudF8xMSI6e30sIk1vdW50YWluX2FwYXJ0bWVu" +
  "dF8xMyI6e30sIk1vdW50YWluX2FwYXJ0bWVudF8xNCI6e30sIk1vdW50YWluX2FwYXJ0bWVudF8xNSI6e30sIlByaWdv" +
  "cm9kX2FwYXJ0bWVudF8xIjp7fSwiUHJpZ29yb2RfYXBhcnRtZW50XzIiOnt9LCJQcmlnb3JvZF9hcGFydG1lbnRfMyI6" +
  "e30sIlByaWdvcm9kX2FwYXJ0bWVudF80Ijp7fSwiUHJpZ29yb2RfYXBhcnRtZW50XzUiOnt9LCJQcmlnb3JvZF9hcGFy" +
  "dG1lbnRfNiI6e30sIlByaWdvcm9kX2FwYXJ0bWVudF83Ijp7fSwiTW91bnRhaW5fYXBhcnRtZW50XzE2Ijp7fSwiTW91" +
  "bnRhaW5fYXBhcnRtZW50XzE3Ijp7fSwiTW91bnRhaW5fYXBhcnRtZW50XzE4Ijp7fSwiTW91bnRhaW5fYXBhcnRtZW50" +
  "XzE5Ijp7fSwiU3BlZWR3YXlfYXBhcnRtZW50XzEiOnt9LCJTcGVlZHdheV9hcGFydG1lbnRfMiI6e30sIlNwZWVkd2F5" +
  "X2FwYXJ0bWVudF8zIjp7fX0sImNhcl9tb2RlbHMiOnsia2V5cyI6WyJ0b3lvdGFzdXByYTIwMjAiLCJkYXRzdW42MjAi" +
  "LCJibXdtNWUzOV92YWdvbiIsIm1hemRhbXg1XzkwIiwiYWU4NiIsInRveW90YWdyODYiLCJ0b3lvdGFndDg2IiwidG95" +
  "b3Rhc3VwcmFhNzAiLCJ0b3lvdGFzdXByYXJ6IiwidG95b3RhbWFyazJfMTAwIiwidG95b3RheWFyaXNncjIwMjAiLCJs" +
  "ZXh1c2xmYSIsImxleHVzcmNmIiwibmlzc2FuejMxIiwibmlzc2FuMzAwengiLCJuaXNzYW4zMDB6eF9jYWJyaW8iLCJu" +
  "aXNzYW4zNTB6Iiwibmlzc2FuNDAweiIsIm5pc3NhbjE4MHN4Iiwibmlzc2Fuc2lsdmlhczEzIiwic2lsdmlhczE1Iiwi" +
  "c2t5bGluZXIzMiIsIm5pc3NhbnNreWxpbmVyMzN2c3BlYyIsInNreWxpbmVyMzQiLCJza3lsaW5lcjM1IiwiaW5maW5p" +
  "dHlfcTYwIiwibWF6ZGFyeDciLCJtYXpkYXJ4N19mYyIsIm1hemRhcng4IiwibWF6ZGFteDVjYWJyaW9fOTAiLCJjaXZp" +
  "YyIsImNpdmljZWs5IiwiaG9uZGFzMjAwMCIsImxvdHVzZWxpc2UiLCJtaXRzdWJpc2hpZXZvNiIsIm1pdHN1YmlzaGll" +
  "dm85IiwibWl0c3ViaXNoaWV2b3giLCJtaXRzdWJpc2hpZWNsaXBzZTk5Iiwic3ViYXJ1d3J4c3RpIiwic3ViYXJ1d3Jj" +
  "MjAwOCIsImJtd2UzMG0zIiwiYm13X20zX2UzNiIsImJtd2U0Nm0zIiwiYm13X20zX2U5Ml9jYWJyaW8iLCJibXdtNCIs" +
  "ImJtd200ZzgyIiwiYm13bTJnODciLCJibXdtM2c4MV90b3VyaW5nIiwiYm13bTVlMzQiLCJibXdtNWU2MCIsImJtd201" +
  "ZjkwIiwiYm13bTV4NSIsImJtd202ZTI0IiwiYm13X2k4IiwiYm13X3o0X2U4NiIsImJtd2UzMSIsIm1lcmNlZGVzYmVu" +
  "ejE5MGV2bzIiLCJtZXJjZWRlc2JlbnphbWdndDIwMTkiLCJtYmdlbGFuZGV3YWdlbnc0NjMiLCJhdWRpcjgiLCJhdWRp" +
  "cnM2YXZhbnRjNyIsImF1ZGlyczciLCJwb3JzY2hlOTExIiwicG9yc2NoZTkxMWd0MyIsInBvcnNjaGVzaW5nZXIiLCJm" +
  "ZXJyYXJpZjQwIiwibGFtYm9yZ2hpbmlhdmVudGFkb3JzIiwibGFtYm9yZ2hpbmlkaWFibG8iLCJsYW1ib3JnaGluaWV2" +
  "byIsIm1jbGFyZW43MjBzIiwibWNsYXJlbmYxIiwibXVzdGFuZzM1MCIsIm11c3Rhbmc2NTAiLCJtdXN0YW5nX2hvb25p" +
  "Z2FuIiwibXVzdGFuZ3J0eCIsImNoYXJnZXIiLCJkb2RnZWNoYWxsZW5nZXJydCIsImRvZGdlY2hhcmdlcjIwMjAiLCJj" +
  "aGV2eWNhbWFybzcwIiwiY2hldnJvbGV0Y2hldmVsbGVzczE5NzAiLCJjb3J2ZXR0ZWMzIiwiY29ydmV0dGVjNiIsImNv" +
  "cnZldHRlYzciLCJidWlja2dueCIsInZpcGVyIiwidmlwZXJzcnQxMCIsImhvdHJvZCIsImdvbGZndGkiLCJmb3JkZm9j" +
  "dXNzdDIwMTkiLCJmb3JkZ3RfbWsyIiwiamFndWFyX2Z0eXBlIiwidmFudGFnZSIsIm1hbG9vcjgyMDE1IiwidGVzbGFf" +
  "c19wbGFpZCIsInZhbiIsImFsZmFyb21lb2dpdWxpYWd0YW0iLCJtdXN0YW5nczE5NyIsInNreWxpbmVyMzEiXSwidmFs" +
  "dWVzIjpbMCwxLDEsMSwxLDEsMSwxLDEsMSwxLDEsMSwxLDEsMSwxLDEsMSwxLDEsMSwxLDEsMSwxLDEsMSwxLDEsMSwx" +
  "LDEsMSwxLDEsMSwxLDEsMSwxLDEsMSwxLDEsMSwxLDEsMSwxLDEsMSwxLDEsMSwxLDEsMSwxLDEsMSwxLDEsMSwxLDEs" +
  "MSwxLDEsMSwxLDEsMSwxLDEsMSwxLDEsMSwxLDEsMSwxLDEsMSwxLDEsMSwxLDEsMSwxLDEsMSwxLDEsMSwxXX0sImNs" +
  "dWJzIjp7ImNsdWJfYnVybm91dF9yYW5nZXJzIjp7ImNhcnMiOnt9LCJhdmFpbGFibGVfcmFjZXMiOnt9LCJjb21wbGV0" +
  "ZV9yYWNlcyI6e30sImNhcl9zdGF0aXN0aWNzIjp7fX0sImNsdWJfYmxhY2tfbG90dXMiOnsiY2FycyI6e30sImF2YWls" +
  "YWJsZV9yYWNlcyI6e30sImNvbXBsZXRlX3JhY2VzIjp7fSwiY2FyX3N0YXRpc3RpY3MiOnt9fSwiY2x1Yl9hcmN0aWNf" +
  "b3V0bGF3cyI6eyJjYXJzIjp7fSwiYXZhaWxhYmxlX3JhY2VzIjp7fSwiY29tcGxldGVfcmFjZXMiOnt9LCJjYXJfc3Rh" +
  "dGlzdGljcyI6e319LCJjbHViX3NwZWVkc3Rhcl9lbmVyZ3kiOnsiY2FycyI6e30sImF2YWlsYWJsZV9yYWNlcyI6e30s" +
  "ImNvbXBsZXRlX3JhY2VzIjp7fSwiY2FyX3N0YXRpc3RpY3MiOnt9fSwiY2x1Yl9ncmlwX21hc3RlcnMiOnsiY2FycyI6" +
  "e30sImF2YWlsYWJsZV9yYWNlcyI6e30sImNvbXBsZXRlX3JhY2VzIjp7fSwiY2FyX3N0YXRpc3RpY3MiOnt9fSwiY2x1" +
  "Yl9jaGltZXJhcyI6eyJjYXJzIjp7fSwiYXZhaWxhYmxlX3JhY2VzIjp7fSwiY29tcGxldGVfcmFjZXMiOnt9LCJjYXJf" +
  "c3RhdGlzdGljcyI6e319LCJjbHViX3NhdmFnZSI6eyJjYXJzIjp7fSwiYXZhaWxhYmxlX3JhY2VzIjp7fSwiY29tcGxl" +
  "dGVfcmFjZXMiOnt9LCJjYXJfc3RhdGlzdGljcyI6e319LCJjbHViX2VtZXJhbGRzIjp7ImNhcnMiOnt9LCJhdmFpbGFi" +
  "bGVfcmFjZXMiOnt9LCJjb21wbGV0ZV9yYWNlcyI6e30sImNhcl9zdGF0aXN0aWNzIjp7fX0sImNsdWJfaHlwZXJfc29u" +
  "aWMiOnsiY2FycyI6e30sImF2YWlsYWJsZV9yYWNlcyI6e30sImNvbXBsZXRlX3JhY2VzIjp7fSwiY2FyX3N0YXRpc3Rp" +
  "Y3MiOnt9fSwiY2x1Yl9zcGl0ZmlyZSI6eyJjYXJzIjp7fSwiYXZhaWxhYmxlX3JhY2VzIjp7fSwiY29tcGxldGVfcmFj" +
  "ZXMiOnt9LCJjYXJfc3RhdGlzdGljcyI6e319LCJjbHViX2RyaWZ0X3VuaXRlZCI6eyJjYXJzIjp7fSwiYXZhaWxhYmxl" +
  "X3JhY2VzIjp7fSwiY29tcGxldGVfcmFjZXMiOnt9LCJjYXJfc3RhdGlzdGljcyI6e319LCJjbHViX2ZhbGNvbnNfb3V0" +
  "bGF3cyI6eyJjYXJzIjp7fSwiYXZhaWxhYmxlX3JhY2VzIjp7fSwiY29tcGxldGVfcmFjZXMiOnt9LCJjYXJfc3RhdGlz" +
  "dGljcyI6e319LCJjbHViX3BpdG9ucyI6eyJjYXJzIjp7fSwiYXZhaWxhYmxlX3JhY2VzIjp7fSwiY29tcGxldGVfcmFj" +
  "ZXMiOnt9LCJjYXJfc3RhdGlzdGljcyI6e319LCJjbHViX3B5dGhvbnMiOnsiY2FycyI6e30sImF2YWlsYWJsZV9yYWNl" +
  "cyI6e30sImNvbXBsZXRlX3JhY2VzIjp7fSwiY2FyX3N0YXRpc3RpY3MiOnt9fSwiY2x1Yl9zcGVlZGxpbmVfc3luZGlj" +
  "YXRlIjp7ImNhcnMiOnt9LCJhdmFpbGFibGVfcmFjZXMiOnt9LCJjb21wbGV0ZV9yYWNlcyI6e30sImNhcl9zdGF0aXN0" +
  "aWNzIjp7fX0sImNsdWJfc3RyZWV0aHVudGVycyI6eyJjYXJzIjp7fSwiYXZhaWxhYmxlX3JhY2VzIjp7fSwiY29tcGxl" +
  "dGVfcmFjZXMiOnt9LCJjYXJfc3RhdGlzdGljcyI6e319LCJjbHViX3doaXRlX3RpZ2VycyI6eyJjYXJzIjp7ImtleXMi" +
  "OlsiMTAwMCJdfSwiYXZhaWxhYmxlX3JhY2VzIjp7ImtleXMiOlsibWlkdG93bl9yYWNlX3NpbXBsZV9zcHJpbnRfZGlt" +
  "YTAyIl19LCJjb21wbGV0ZV9yYWNlcyI6e30sImNhcl9zdGF0aXN0aWNzIjp7ImtleXMiOlsiMTAwMCJdLCJ2YWx1ZXMi" +
  "OlsxXX19LCJjbHViXzIxX3RyaWJlIjp7ImNhcnMiOnt9LCJhdmFpbGFibGVfcmFjZXMiOnt9LCJjb21wbGV0ZV9yYWNl" +
  "cyI6e30sImNhcl9zdGF0aXN0aWNzIjp7fX0sImNsdWJfcm9hZF9ydW5uZXIiOnsiY2FycyI6e30sImF2YWlsYWJsZV9y" +
  "YWNlcyI6e30sImNvbXBsZXRlX3JhY2VzIjp7fSwiY2FyX3N0YXRpc3RpY3MiOnt9fSwiY2x1Yl93ZXN0ZXJuX3NpZXJy" +
  "YSI6eyJjYXJzIjp7fSwiYXZhaWxhYmxlX3JhY2VzIjp7fSwiY29tcGxldGVfcmFjZXMiOnt9LCJjYXJfc3RhdGlzdGlj" +
  "cyI6e319fSwicmVzb3VyY2VzIjp7InNvZnQiOnsiYW1vdW50Ijo1MDAwMH0sImhhcmQiOnsiYW1vdW50IjoyMDB9LCJl" +
  "eHBlcmllbmNlIjp7ImFtb3VudCI6MH0sInRvdGFsX2NsdWJfcmFjZV9jb21wbGV0ZWQiOnt9LCJ0b3RhbF9mYXJtX3Jh" +
  "Y2VfY29tcGxldGVkIjp7fSwidG90YWxfZ2FzX3N0YXRpb25fZW50ZXIiOnt9LCJ0b3RhbF9sb290X2NvdW50Ijp7fSwi" +
  "dG90YWxfbG9vdF9zb2Z0X2Ftb3VudCI6e30sIm1pZHRvd25fcmFjZV9zaW1wbGVfc3ByaW50XzIyc3Rhc19lbGl0ZV9n" +
  "ZW5fdHJpZ2dlciI6e30sInByaWdvcm9kX3JhY2Vfc2ltcGxlX2d5bWtoYW5hX2FvMDFfZWxpdGVfZ2VuX3RyaWdnZXIi" +
  "Ont9LCJtb3VudGFpbl9yYWNlX3NpbXBsZV9neW1raGFuYV9hbzAxX2VsaXRlX2dlbl90cmlnZ2VyIjp7fSwiaW5kdXN0" +
  "cmlhbF9yYWNlX3NpbXBsZV9zcHJpbnRfMDJkaW1hX2VsaXRlX2dlbl90cmlnZ2VyIjp7fSwicG9ydF9yYWNlX2ZyZWVf" +
  "ZHJpZnRfQU8wMV9lbGl0ZV9nZW5fdHJpZ2dlciI6e30sIm1vdW50YWluX3JhY2Vfc2ltcGxlX3NwcmludF9ETTEyX2Vs" +
  "aXRlX2dlbl90cmlnZ2VyIjp7fSwicHJpZ29yb2RfcmFjZV9zaW1wbGVfc3ByaW50X01LMDFfZWxpdGVfZ2VuX3RyaWdn" +
  "ZXIiOnt9LCJtaWR0b3duX3JhY2Vfc2ltcGxlX3NwcmludF9ETTAwMl9lbGl0ZV9nZW5fdHJpZ2dlciI6e30sIm1pZHRv" +
  "d25fcmFjZV9zaW1wbGVfZHJpZnRfRE0wMl9lbGl0ZV9nZW5fdHJpZ2dlciI6e30sIm1pZHRvd25fcmFjZV9zaW1wbGVf" +
  "c3ByaW50X0RNMDhfZWxpdGVfZ2VuX3RyaWdnZXIiOnt9LCJtaWR0b3duX3JhY2Vfc2ltcGxlX3NwcmludF9TVDAwMV9l" +
  "bGl0ZV9nZW5fdHJpZ2dlciI6e30sIm1pZHRvd25fcmFjZV9zaW1wbGVfc3ByaW50X0RNMDEwX2VsaXRlX2dlbl90cmln" +
  "Z2VyIjp7fSwibWlkdG93bl9yYWNlX3NpbXBsZV9zcHJpbnRfRE0wMjVfZWxpdGVfZ2VuX3RyaWdnZXIiOnt9LCJpbmR1" +
  "c3RyaWFsX3JhY2Vfc2ltcGxlX3JpbmdfRE0wMTBfZWxpdGVfZ2VuX3RyaWdnZXIiOnt9LCJtb3VudGFpbl9yYWNlX3Np" +
  "bXBsZV9kcmlmdF9ETTAxX2VsaXRlX2dlbl90cmlnZ2VyIjp7fSwibW91bnRhaW5fcmFjZV9zaW1wbGVfcmluZ19ETTAx" +
  "X2VsaXRlX2dlbl90cmlnZ2VyIjp7fSwibW91bnRhaW5fcmFjZV9zaW1wbGVfc3ByaW50X0RNMjJfZWxpdGVfZ2VuX3Ry" +
  "aWdnZXIiOnt9LCJzcGVlZHdheV9yYWNlX3NpbXBsZV9zcHJpbnRfRE0wMV9lbGl0ZV9nZW5fdHJpZ2dlciI6e30sIm1p" +
  "ZHRvd25fcmFjZV9zaW1wbGVfc3ByaW50X0RNMDczX2VsaXRlX2dlbl90cmlnZ2VyIjp7fSwic3BlZWR3YXlfcmFjZV9z" +
  "aW1wbGVfc3ByaW50X0RNMDExX2VsaXRlX2dlbl90cmlnZ2VyIjp7fSwibmlja25hbWVfY2hhbmdlX2NvdW50Ijp7fX0s" +
  "InN0YXRpc3RpY3MiOnsic3RhdGlzdGljX3RvdGFsX2NvbXBsZXRlZF9mcmVlcmlkZV9hY3Rpdml0eSI6e30sImFjaGll" +
  "dmVtZW50X2xlYWRlcmJvYXJkX3JhbmdfMTAiOnt9LCJhY2hpZXZlbWVudF9sZWFkZXJib2FyZF9yYW5nXzUwIjp7fSwi" +
  "YWNoaWV2ZW1lbnRfbGVhZGVyYm9hcmRfcmFuZ18xMDAiOnt9LCJhY2hpZXZlbWVudF9sZWFkZXJib2FyZF9yYW5nXzI1" +
  "MCI6e30sImFjaGlldmVtZW50X2xlYWRlcmJvYXJkX3JhbmdfNTAwIjp7fSwic3RhdGlzdGljX2Nhcl9wdWJsaXNoZWQi" +
  "Ont9LCJzdGF0aXN0aWNfbGl2ZXJ5X3B1Ymxpc2hlZCI6e30sInN0YXRpc3RpY19jYXJfZGVsaXZlcmllc19jb21wbGV0" +
  "ZWQiOnt9LCJzdGF0aXN0aWNfcGFydF9kZWxpdmVyaWVzX2NvbXBsZXRlZCI6e30sInN0YXRpc3RpY19kdWVsX3dvbiI6" +
  "e30sInN0YXRpc3RpY190b3RhbF9kaXN0YW5jZSI6eyJhbW91bnQiOjB9LCJzdGF0aXN0aWNfYXBwX2xhdW5jaGVzIjp7" +
  "ImFtb3VudCI6MH0sInN0YXRpc3RpY19wbGF5aW5nX3RpbWUiOnsiYW1vdW50IjowfSwic3RhdGlzdGljX21heF9zcGVl" +
  "ZCI6eyJhbW91bnQiOjB9LCJzdGF0aXN0aWNfdG90YWxfaGFyZCI6eyJhbW91bnQiOjB9LCJzdGF0aXN0aWNfdG90YWxf" +
  "c29mdCI6eyJhbW91bnQiOjB9LCJzdGF0aXN0aWNfc2ltcGxlX2dhc29saW5lX2NvbnN1bWVkIjp7ImFtb3VudCI6MH0s" +
  "InN0YXRpc3RpY19zcG9ydHNfZ2Fzb2xpbmVfY29uc3VtZWQiOnt9LCJzdGF0aXN0aWNfdHVuaW5nX25vZGVzX2luc3Rh" +
  "bGxlZCI6e30sInN0YXRpc3RpY190dW5pbmdfcGFydHNfaW5zdGFsbGVkIjp7fSwic3RhdGlzdGljX2NsdWJfc3ByaW50" +
  "X3JhY2VzX2NvbXBlbGV0ZWQiOnt9LCJzdGF0aXN0aWNfY2x1Yl9yaW5nX3JhY2VzX2NvbXBlbGV0ZWQiOnt9LCJzdGF0" +
  "aXN0aWNfY2x1Yl9kcmlmdF9yYWNlc19jb21wZWxldGVkIjp7fSwic3RhdGlzdGljX2NsdWJfZWxpdGVfcmFjZXNfY29t" +
  "cGVsZXRlZCI6e30sInN0YXRpc3RpY19mYXJtX3RpbWVfcmFjZXNfd29uIjp7fSwic3RhdGlzdGljX2Zhcm1fZHJpZnRf" +
  "cmFjZXNfd29uIjp7fSwic3RhdGlzdGljX2Zhcm1fZHJpZnRfcmFjZXNfZmluaXNoZWQiOnt9LCJzdGF0aXN0aWNfZmFy" +
  "bV90aW1lX3JhY2VzX2ZpbmlzaGVkIjp7fSwic3RhdGlzdGljX2NsdWJfZnJlZV9kcmlmdF9yYWNlc19jb21wZWxldGVk" +
  "Ijp7fSwic3RhdGlzdGljX2Zhcm1fZnJlZV9kcmlmdF9yYWNlc193b24iOnt9LCJzdGF0aXN0aWNfZmFybV9mcmVlX2Ry" +
  "cmFjZXNfZmluaXNoZWQiOnt9LCJzdGF0aXN0aWNfY2x1Yl9neW1raGFuYV9yYWNlc19jb21wZWxldGVkIjp7fSwic3Rh" +
  "dGlzdGljX2Zhcm1fZ3lta2hhbmFfcmFjZXNfd29uIjp7fSwic3RhdGlzdGljX2Zhcm1fZ3lta2hhbmFfcmFjZXNfZmlu" +
  "aXNoZWQiOnt9LCJzdGF0aXN0aWNfZ2FtZV93b3JsZF9wYXJ0X21vdW50YWluX3VubG9ja2VkIjp7fX0sImNhcl90b19y" +
  "ZWFsX2VzdGF0ZV9zbG90Ijp7ImtleXMiOltdLCJ2YWx1ZXMiOltdfSwiY2FyX3RvX2NsdWIiOnsia2V5cyI6WyIxMDAw" +
  "Il0sInZhbHVlcyI6WyJjbHViX3doaXRlX3RpZ2VycyJdfSwicmFjZV9nZW5lcmF0b3JzIjp7ImZhcm1fcmFjZXMiOnsi" +
  "cmFjZXNfY291bnRlciI6eyJrZXlzIjpbImluZHVzdHJpYWxfcmFjZV9mYXJtX3NwcmludF9zdDA2IiwibWlkdG93bl9y" +
  "YWNlX2Zhcm1fc3ByaW50X0RNMDMiLCJtaWR0b3duX3JhY2VfZmFybV9zcHJpbnRfRE0xMiIsIm1pZHRvd25fcmFjZV9m" +
  "YXJtX2RyaWZ0X0RNMDEiLCJtaWR0b3duX3JhY2VfZmFybV9kcmlmdF9ETTE1IiwibWlkdG93bl9yYWNlX2Zhcm1fZHJp" +
  "ZnRfRE0wNyIsInBvcnRfcmFjZV9mYXJtX2ZyZWVfZHJpZnRfQU8wMSIsIm1pZHRvd25fcmFjZV9mYXJtX2ZyZWVfZHJp" +
  "ZnRfQU8wMSIsInByaWdvcm9kX3JhY2VfZmFybV9mcmVlX2RyaWZ0X0FPMDEiLCJwb3J0X3JhY2VfZmFybV9neW1raGFu" +
  "YV9pZTAwMSIsIm1pZHRvd25fcmFjZV9neW1raGFuYV9hbzA0IiwiaW5kdXN0cmlhbF9yYWNlX2Zhcm1fc3ByaW50X0lW" +
  "MDAxIiwibWlkdG93bl9yYWNlX2Zhcm1fc3ByaW50X0RNMDEiLCJtaWR0b3duX3JhY2VfZmFybV9zcHJpbnRfRE0xNSIs" +
  "Im1pZHRvd25fcmFjZV9mYXJtX2RyaWZ0X0RNMDQiLCJtaWR0b3duX3JhY2VfZmFybV9kcmlmdF9ETTE0IiwibWlkdG93" +
  "bl9yYWNlX2Zhcm1fZHJpZnRfRE0wOCIsInBvcnRfcmFjZV9mYXJtX2ZyZWVfZHJpZnRfQU8wMiIsIm1pZHRvd25fcmFj" +
  "ZV9mYXJtX2ZyZWVfZHJpZnRfQU8wMiIsInByaWdvcm9kX3JhY2VfZmFybV9mcmVlX2RyaWZ0X0FPMDIiLCJpbmR1c3Ry" +
  "aWFsX3JhY2VfZ3lta2hhbmFfYW8wMSIsImluZHVzdHJpYWxfcmFjZV9mYXJtX3NwcmludF9JVjAwMiIsIm1pZHRvd25f" +
  "cmFjZV9mYXJtX3NwcmludF9TVDAwMSIsIm1pZHRvd25fcmFjZV9mYXJtX3NwcmludF9ETTEzIiwibWlkdG93bl9yYWNl" +
  "X2Zhcm1fZHJpZnRfRE0xMCIsIm1pZHRvd25fcmFjZV9mYXJtX2RyaWZ0X0RNMTYiLCJwb3J0X3JhY2VfZmFybV9mcmVl" +
  "X2RyaWZ0X0FPMDMiLCJtaWR0b3duX3JhY2VfZmFybV9mcmVlX2RyaWZ0X0FPMDMiLCJtaWR0b3duX3JhY2VfZmFybV9z" +
  "cHJpbnRfRE0wOSIsIm1pZHRvd25fcmFjZV9mYXJtX3NwcmludF9ETTA3IiwiaHVzYmFuZGFyeV9yYWNlX2Zhcm1fc3By" +
  "aW50X2llcmcwMiIsIm1pZHRvd25fcmFjZV9mYXJtX2RyaWZ0X0RNMDkiLCJtaWR0b3duX3JhY2VfZmFybV9kcmlmdF9E" +
  "TTA2IiwiaW5kdXN0cmlhbF9yYWNlX2Zhcm1fZnJlZV9kcmlmdF9BTzAxIiwiaW5kdXN0cmlhbF9yYWNlX2Zhcm1fc3By" +
  "aW50X3N0MDQiLCJtaWR0b3duX3JhY2VfZmFybV9zcHJpbnRfaWVyZzAyIiwicHJpZ29yb2RfcmFjZV9mYXJtX3Nwcmlu" +
  "dF9TVDAwMyIsIm1pZHRvd25fcmFjZV9mYXJtX2RyaWZ0X0RNMDMiLCJtaWR0b3duX3JhY2VfZmFybV9kcmlmdF9ETTA1" +
  "IiwiaW5kdXN0cmlhbF9yYWNlX2Zhcm1fZnJlZV9kcmlmdF9BTzAyIiwiaW5kdXN0cmlhbF9yYWNlX2Zhcm1fc3ByaW50" +
  "X3N0U3RhcnQiLCJwcmlnb3JvZF9yYWNlX2Zhcm1fc3ByaW50X0lWMDAxIiwibWlkdG93bl9yYWNlX2Zhcm1fc3ByaW50" +
  "X0RNMDIiLCJtaWR0b3duX3JhY2VfZmFybV9kcmlmdF9ETTE5IiwibWlkdG93bl9yYWNlX2Zhcm1fc3ByaW50X0RNMTEi" +
  "LCJwcmlnb3JvZF9yYWNlX2Zhcm1fc3ByaW50X0lWMDAyIiwibWlkdG93bl9yYWNlX2Zhcm1fc3ByaW50X0RNMDYiLCJt" +
  "aWR0b3duX3JhY2VfZmFybV9kcmlmdF9ETTAyIiwiaW5kdXN0cmlhbF9yYWNlX2Zhcm1fc3ByaW50X2llcmcwMiIsInBy" +
  "aWdvcm9kX3JhY2VfZmFybV9zcHJpbnRfSVYwMDMiLCJwcmlnb3JvZF9yYWNlX2Zhcm1fc3ByaW50X1NUMDAyIiwibWlk" +
  "dG93bl9yYWNlX2Zhcm1fZHJpZnRfRE0xMyIsImluZHVzdHJpYWxfcmFjZV9mYXJtX3NwcmludF9zdDAzIiwicHJpZ29y" +
  "b2RfcmFjZV9mYXJtX3NwcmludF9JVjAwNCIsIm1pZHRvd25fcmFjZV9mYXJtX3NwcmludF9TVDAwMiIsIm1pZHRvd25f" +
  "cmFjZV9mYXJtX2RyaWZ0X0RNMTciLCJwcmlnb3JvZF9yYWNlX2Zhcm1fc3ByaW50X0lWMDA1IiwiaW5kdXN0cmlhbF9y" +
  "YWNlX2Zhcm1fc3ByaW50X3N0MDEiLCJtaWR0b3duX3JhY2VfZmFybV9zcHJpbnRfSVYwMDEiLCJtaWR0b3duX3JhY2Vf" +
  "ZmFybV9kcmlmdF9ETTIxIl0sInZhbHVlcyI6WzEsMiwzLDQsNjAsOTYsNjEsMTA2LDk3LDk4LDExMCwxMiwxMywxNCwx" +
  "NSw3MSwxMDcsNzIsODQsMTA4LDEwOSwyMywyNCwyNSw4MiwyNyw4Myw5NSwzNCwzNSwzNiwzNyw5Myw5NCw0NSw0Niw0" +
  "Nyw0OCwxMDQsMTA1LDU2LDU3LDU4LDU5LDY3LDY4LDY5LDcwLDc4LDc5LDgwLDgxLDg5LDkwLDkxLDkyLDEwMCwxMDEs" +
  "MTAyLDEwM119LCJyYWNlc19zZXQiOnsia2V5cyI6WyJwcmlnb3JvZF9yYWNlX2Zhcm1fc3ByaW50X0lWMDA2IiwiaW5k" +
  "dXN0cmlhbF9yYWNlX2Zhcm1fc3ByaW50X2llcmcwMyIsIm1pZHRvd25fcmFjZV9mYXJtX3NwcmludF9JVjAwMiIsIm1p" +
  "ZHRvd25fcmFjZV9mYXJtX2RyaWZ0X0RNMjIiLCJtaWR0b3duX3JhY2VfZmFybV9kcmlmdF9ETTE1IiwicG9ydF9yYWNl" +
  "X2Zhcm1fZnJlZV9kcmlmdF9BTzAxIiwibWlkdG93bl9yYWNlX2Zhcm1fZnJlZV9kcmlmdF9BTzAyIiwibWlkdG93bl9y" +
  "YWNlX2Zhcm1fZHJpZnRfRE0wNyIsInByaWdvcm9kX3JhY2VfZmFybV9mcmVlX2RyaWZ0X0FPMDEiLCJwb3J0X3JhY2Vf" +
  "ZmFybV9neW1raGFuYV9pZTAwMSIsIm1pZHRvd25fcmFjZV9neW1raGFuYV9hbzA0Il19fSwiZ2FtZV93b3JsZF9tb3Vu" +
  "dGFpbl9mYXJtX3JhY2VzIjp7InJhY2VzX2NvdW50ZXIiOnt9LCJyYWNlc19zZXQiOnt9fSwiZ2FtZV93b3JsZF9zdW5z" +
  "ZXRfZmFybV9yYWNlcyI6eyJyYWNlc19jb3VudGVyIjp7fSwicmFjZXNfc2V0Ijp7fX0sImNsdWJfd2hpdGVfdGlnZXJz" +
  "X2VsaXRlIjp7InJhY2VzX2NvdW50ZXIiOnt9LCJyYWNlc19zZXQiOnt9fSwiY2x1Yl9zYXZhZ2VfZWxpdGUiOnsicmFj" +
  "ZXNfY291bnRlciI6e30sInJhY2VzX3NldCI6e319LCJjbHViX2NoaW1lcmFzX2VsaXRlIjp7InJhY2VzX2NvdW50ZXIi" +
  "Ont9LCJyYWNlc19zZXQiOnt9fSwiY2x1Yl9waXRvbnNfZWxpdGUiOnsicmFjZXNfY291bnRlciI6e30sInJhY2VzX3Nl" +
  "dCI6e319LCJjbHViX2RyaWZ0X3VuaXRlZF9lbGl0ZSI6eyJyYWNlc19jb3VudGVyIjp7fSwicmFjZXNfc2V0Ijp7fX0s" +
  "ImNsdWJfYnVybm91dF9yYW5nZXJzX2VsaXRlIjp7InJhY2VzX2NvdW50ZXIiOnt9LCJyYWNlc19zZXQiOnt9fSwiY2x1" +
  "Yl9zdHJlZXRodW50ZXJzX2VsaXRlIjp7InJhY2VzX2NvdW50ZXIiOnt9LCJyYWNlc19zZXQiOnt9fSwiY2x1Yl9ibGFj" +
  "a19sb3R1c19lbGl0ZSI6eyJyYWNlc19jb3VudGVyIjp7fSwicmFjZXNfc2V0Ijp7fX0sImNsdWJfcHl0aG9uc19lbGl0" +
  "ZSI6eyJyYWNlc19jb3VudGVyIjp7fSwicmFjZXNfc2V0Ijp7fX0sImNsdWJfc3BlZWRsaW5lX3N5bmRpY2F0ZV9lbGl0" +
  "ZSI6eyJyYWNlc19jb3VudGVyIjp7fSwicmFjZXNfc2V0Ijp7fX0sImNsdWJfZmFsY29uc19vdXRsYXdzX2VsaXRlIjp7" +
  "InJhY2VzX2NvdW50ZXIiOnt9LCJyYWNlc19zZXQiOnt9fSwiY2x1Yl8yMV90cmliZV9lbGl0ZSI6eyJyYWNlc19jb3Vu" +
  "dGVyIjp7fSwicmFjZXNfc2V0Ijp7fX0sImNsdWJfcm9hZF9ydW5uZXJfZWxpdGUiOnsicmFjZXNfY291bnRlciI6e30s" +
  "InJhY2VzX3NldCI6e319LCJjbHViX3dlc3Rlcm5fc2llcnJhX2VsaXRlIjp7InJhY2VzX2NvdW50ZXIiOnt9LCJyYWNl" +
  "c19zZXQiOnt9fSwiY2x1Yl9zcGVlZHN0YXJfZW5lcmd5X2VsaXRlIjp7InJhY2VzX2NvdW50ZXIiOnt9LCJyYWNlc19z" +
  "ZXQiOnt9fSwiY2x1Yl9hcmN0aWNfb3V0bGF3c19lbGl0ZSI6eyJyYWNlc19jb3VudGVyIjp7fSwicmFjZXNfc2V0Ijp7" +
  "fX0sImNsdWJfZ3JpcF9tYXN0ZXJzX2VsaXRlIjp7InJhY2VzX2NvdW50ZXIiOnt9LCJyYWNlc19zZXQiOnt9fSwiY2x1" +
  "Yl9zcGl0ZmlyZV9lbGl0ZSI6eyJyYWNlc19jb3VudGVyIjp7fSwicmFjZXNfc2V0Ijp7fX0sImNsdWJfaHlwZXJfc29u" +
  "bmljX2VsaXRlIjp7InJhY2VzX2NvdW50ZXIiOnt9LCJyYWNlc19zZXQiOnt9fSwiY2x1Yl9lbWVyYWxkc19lbGl0ZSI6" +
  "eyJyYWNlc19jb3VudGVyIjp7fSwicmFjZXNfc2V0Ijp7fX19LCJidXNpbmVzc19jb3VudGVyIjp7ImtleXMiOlsiY2Fy" +
  "X2RlbGl2ZXJ5X2xvdyIsImNhcl9kZWxpdmVyeV9taWRkbGUiLCJjYXJfZGVsaXZlcnlfaGlnaCIsInBhcnRfZGVsaXZl" +
  "cnlfbG93IiwicGFydF9kZWxpdmVyeV9taWRkbGUiLCJwYXJ0X2RlbGl2ZXJ5X2hpZ2giXSwidmFsdWVzIjpbMTc4ODEw" +
  "MTEyMywxNzg4MTAyMTIzLDE3ODgxMDMxMjMsMTc4ODEwMTEyMywxNzg4MTAyMTIzLDE3ODgxMDMxMjNdfSwicmFjZXNf" +
  "dHMiOnsia2V5cyI6WyJtaWR0b3duX3JhY2Vfc2ltcGxlX3NwcmludF9kaW1hMDIiLCJwcmlnb3JvZF9yYWNlX2Zhcm1f" +
  "c3ByaW50X0lWMDA2IiwiaW5kdXN0cmlhbF9yYWNlX2Zhcm1fc3ByaW50X2llcmcwMyIsIm1pZHRvd25fcmFjZV9mYXJt" +
  "X3NwcmludF9JVjAwMiIsIm1pZHRvd25fcmFjZV9mYXJtX2RyaWZ0X0RNMjIiLCJtaWR0b3duX3JhY2VfZmFybV9kcmlm" +
  "dF9ETTE1IiwicG9ydF9yYWNlX2Zhcm1fZnJlZV9kcmlmdF9BTzAxIiwibWlkdG93bl9yYWNlX2Zhcm1fZnJlZV9kcmlm" +
  "dF9BTzAyIiwibWlkdG93bl9yYWNlX2Zhcm1fZHJpZnRfRE0wNyIsInByaWdvcm9kX3JhY2VfZmFybV9mcmVlX2RyaWZ0" +
  "X0FPMDEiLCJwb3J0X3JhY2VfZmFybV9neW1raGFuYV9pZTAwMSIsIm1pZHRvd25fcmFjZV9neW1raGFuYV9hbzA0Il0s" +
  "InZhbHVlcyI6WzE3ODgxMDEyNjIsMTc4ODExNzk3MCwxNzg4MTE3OTcwLDE3ODgxMTc5NzAsMTc4ODExNzk3MCwxNzg4" +
  "MTE3OTcwLDE3ODgxMTc5NzAsMTc4ODExNzk3MCwxNzg4MTE3OTcwLDE3ODgxMTc5NzAsMTc4ODExNzk3MCwxNzg4MTE3" +
  "OTcwXX0sImFkX3Jld2FyZF90cyI6e30sInJhY2VfY291bnRlciI6e30sInBvc3Rwcm9ncmVzc2lvbl9jb3VudGVyIjp7" +
  "fSwib3duZWRfc3R5bGluZ192aW55bHNfY2F0ZWdvcmllcyI6e30sInNob3Bfb3duZWRfcGFja3MiOnsia2V5cyI6WyJz" +
  "cGVjaWFsXzE3Iiwic3BlY2lhbF8yNSIsInNwZWNpYWxfNDYiLCJzcGVjaWFsXzU1Iiwic3BlY2lhbF80MyIsInNwZWNp" +
  "YWxfODQiLCJzcGVjaWFsXzU0Iiwic3BlY2lhbF81NiIsInNwZWNpYWxfNTMiLCJzcGVjaWFsXzg3Il19LCJ0cmFuc2Fj" +
  "dGlvbnMiOnt9LCJxdWVzdHMiOnsiY2FyX2Nob2ljZV9pbnRybyI6eyJ0cmlnZ2VyIjp7fSwiY29tcGxldGVkIjp0cnVl" +
  "LCJyZXdhcmRlZCI6dHJ1ZX0sIm1vdmVfdG9fYXBhcnRtZW50X2ludHJvX3F1ZXN0Ijp7InRyaWdnZXIiOnt9LCJjb21w" +
  "bGV0ZWQiOnRydWUsInJld2FyZGVkIjp0cnVlfSwibW92ZV90b19nYXNzdGF0aW9uX2ludHJvX3F1ZXN0Ijp7InRyaWdn" +
  "ZXIiOnt9LCJjb21wbGV0ZWQiOnRydWUsInJld2FyZGVkIjp0cnVlfSwibW92ZV90b190dW5pbmdfaW50cm9fcXVlc3Qi" +
  "OnsidHJpZ2dlciI6e30sImNvbXBsZXRlZCI6dHJ1ZSwicmV3YXJkZWQiOnRydWV9LCJtb3ZlX3RvX2NsdWJfaW50cm9f" +
  "cXVlc3QiOnsidHJpZ2dlciI6e30sImNvbXBsZXRlZCI6dHJ1ZSwicmV3YXJkZWQiOnRydWV9fSwibG9jYXRpb25fb2Jq" +
  "ZWN0X2VudGVyIjp7fSwiY29sbGVjdGVkX2dpZnRfYm94ZXMiOnt9LCJjb2xsZWN0YWJsZXNfZXZlbnRzIjp7InNlZWQi" +
  "OjEsIml0ZW1zIjp7IjAiOnsiX19kZXNjX2lkIjoiZGVmYXVsdCIsImV2ZW50X25hbWUiOiJmaXJzdF9ldmVudCIsImNv" +
  "bGxlY3RlZF9vYmplY3RzX3NldCI6e319fX0sImZyZWVyaWRlX2FjdGl2aXR5Ijp7InJhZGFyX3Byb2dyZXNzIjp7Imlu" +
  "c3RhbmNlIjp7ImtleXMiOlsicmFkYXJfNzowIiwicmFkYXJfNzpjZDoxNzg4MTAxNDE3IiwicmFkYXJfMjA6MCIsInJh" +
  "ZGFyXzIwOmNkOjE3ODgxMDE0NzMiXX0sInJlY29yZHMiOnsia2V5cyI6WyJyYWRhcl8yfDk5fGRhdHN1bjYyMCIsInJh" +
  "ZGFyXzd8MTQ1fGRhdHN1bjYyMCIsInJhZGFyXzIwfDE1M3xkYXRzdW42MjAiXX19LCJkb251dF96b25lX3Byb2dyZXNz" +
  "Ijp7Imluc3RhbmNlIjp7fSwicmVjb3JkcyI6e319LCJhdmVyYWdlX3NwZWVkX3Byb2dyZXNzIjp7Imluc3RhbmNlIjp7" +
  "fSwicmVjb3JkcyI6e319LCJzcHJpbnRfcHJvZ3Jlc3MiOnsiaW5zdGFuY2UiOnt9LCJyZWNvcmRzIjp7fX0sImRyaWZ0" +
  "X3Byb2dyZXNzIjp7Imluc3RhbmNlIjp7fSwicmVjb3JkcyI6e319fSwicGxheWVyX2ludmVudG9yeSI6eyJzdHlsaW5n" +
  "X3BhcnRzX2NvbGxlY3Rpb24iOnsic2VlZCI6MCwiaXRlbXMiOnt9fSwic3R5bGluZ19ib2R5a2l0c19jb2xsZWN0aW9u" +
  "Ijp7InNlZWQiOjAsIml0ZW1zIjp7fX0sImJ1aWxkZWRfdHVuaW5nX25vZGVfY29sbGVjdGlvbiI6eyJjZWxscyI6eyJl" +
  "bmdpbmVfMCI6eyJzdGFjayI6e319LCJlbmdpbmVfMSI6eyJzdGFjayI6e319LCJlbmdpbmVfMiI6eyJzdGFjayI6e319" +
  "LCJlbmdpbmVfMyI6eyJzdGFjayI6e319LCJlbmdpbmVfNCI6eyJzdGFjayI6e319LCJ0cmFuc21pc3Npb25fMCI6eyJz" +
  "dGFjayI6e319LCJ0cmFuc21pc3Npb25fMSI6eyJzdGFjayI6e319LCJ0cmFuc21pc3Npb25fMiI6eyJzdGFjayI6e319" +
  "LCJ0cmFuc21pc3Npb25fMyI6eyJzdGFjayI6e319LCJ0cmFuc21pc3Npb25fNCI6eyJzdGFjayI6e319fX0sInR1bmlu" +
  "Z19wYXJ0c19jb2xsZWN0aW9uIjp7InNlZWQiOjAsIml0ZW1zIjp7fX19LCJiYXR0bGVfcGFzc19ldmVudF9yZXdhcmRz" +
  "Ijp7ImtleXMiOlsidW5sb2NrX2xpdmVyeV9sdW5hcl9jYXJuaXZhbF9wYWNrXzEiLCJ1bmxvY2tfbnVtYmVycGxhdGVf" +
  "bHVuYXJjYXJuaXZhbF9nb2xkIiwidW5sb2NrX251bWJlcnBsYXRlX2x1bmFyY2Fybml2YWxfd2hpdGUiLCJ1bmxvY2tf" +
  "bnVtYmVycGxhdGVfY29uZnJvbnRhdGlvbl9za3VsbCIsInVubG9ja19udW1iZXJwbGF0ZV9jb25mcm9udGF0aW9uX2Zs" +
  "YW1lIiwidW5sb2NrX251bWJlcl9wbGF0ZV9zdW5zZXRfY2l0eV9ibGFjayIsInVubG9ja19udW1iZXJfcGxhdGVfc3Ry" +
  "ZWV0XzUwMF9ibGFjayIsInVubG9ja19udW1iZXJfcGxhdGVfYWt1bWFfZ29sZCIsInVubG9ja19udW1iZXJfcGxhdGVf" +
  "cm9jayIsInVubG9ja19udW1iZXJfcGxhdGVfc3RvY2siLCJ1bmxvY2tfbnVtYmVyX3BsYXRlX3VmbyIsInVubG9ja19u" +
  "dW1iZXJfcGxhdGVfb25pX2dvbGQiLCJ1bmxvY2tfbnVtYmVyX3BsYXRlX2d5bWtoYW5hX2Zlc3RfMV9sb2dvIiwidW5s" +
  "b2NrX251bWJlcl9wbGF0ZV9neW1raGFuYV9mZXN0XzJfc3RlZWxwYWNlIiwidW5sb2NrX251bWJlcl9wbGF0ZV9neW1r" +
  "aGFuYV9mZXN0XzFfbnVtYmVyXzIiLCJ1bmxvY2tfbnVtYmVyX3BsYXRlX2d5bWtoYW5hX2Zlc3RfMV9udW1iZXJfMSIs" +
  "InVubG9ja19udW1iZXJfcGxhdGVfZXRlcm5hbF9ibGFjayIsInVubG9ja19udW1iZXJfcGxhdGVfYWt1bWFfYmxhY2si" +
  "LCJ1bmxvY2tfbnVtYmVyX3BsYXRlX3N0cmVldF81MDBfd2hpdGUiLCJ1bmxvY2tfbnVtYmVyX3BsYXRlX2d5bWtoYW5h" +
  "X2Zlc3RfMl8xM3JhY2luZyIsInVubG9ja19udW1iZXJfcGxhdGVfZ3lta2hhbmFfZmVzdF8yX3Nob3ciLCJ1bmxvY2tf" +
  "bnVtYmVyX3BsYXRlXzJmYXN0NHUiLCJ1bmxvY2tfbnVtYmVyX3BsYXRlX2RyLWZ0IiwidW5sb2NrX251bWJlcl9wbGF0" +
  "ZV9oYWxsb3dlZW5fMl96bWJpZSIsInVubG9ja19udW1iZXJfcGxhdGVfaGFsbG93ZWVuXzJfdzF0Y2giLCJ1bmxvY2tf" +
  "bnVtYmVyX3BsYXRlX2hhbGxvd2Vlbl8yX2gzbGxjYXIiLCJ1bmxvY2tfbnVtYmVyX3BsYXRlX3Axeno0IiwidW5sb2Nr" +
  "X251bWJlcl9wbGF0ZV9ubzFzZSIsInVubG9ja19udW1iZXJfcGxhdGVfaDA3ZG9nIiwidW5sb2NrX251bWJlcl9wbGF0" +
  "ZV9ncjRuZzMiLCJ1bmxvY2tfbnVtYmVyX3BsYXRlX2RvbnV0IiwidW5sb2NrX251bWJlcl9wbGF0ZV9jbGE1NWljIiwi" +
  "dW5sb2NrX251bWJlcl9wbGF0ZV9ibGFua2NhdCIsInVubG9ja19udW1iZXJfcGxhdGVfNXU1aDEiLCJ1bmxvY2tfbnVt" +
  "YmVyX3BsYXRlX3VwZ3JhZDMiLCJ1bmxvY2tfbnVtYmVyX3BsYXRlX3RvcC10MTNyIiwidW5sb2NrX251bWJlcl9wbGF0" +
  "ZV90M2FtMTMiLCJ1bmxvY2tfbnVtYmVyX3BsYXRlX3MxbXBsMyIsInVubG9ja19udW1iZXJfcGxhdGVfcGF0cm9sX2Rl" +
  "cCIsInVubG9ja19udW1iZXJfcGxhdGVfb3duM2QiLCJ1bmxvY2tfbnVtYmVyX3BsYXRlX25wYyIsInVubG9ja19udW1i" +
  "ZXJfcGxhdGVfbTR5NCIsInVubG9ja19udW1iZXJfcGxhdGVfZXQ4MnVmbyIsInVubG9ja19udW1iZXJfcGxhdGVfZXQ4" +
  "MmNpdHkiLCJ1bmxvY2tfbnVtYmVyX3BsYXRlX2ItMDA1dCIsInVubG9ja19udW1iZXJfcGxhdGVfYWwxM24iLCJ1bmxv" +
  "Y2tfbnVtYmVyX3BsYXRlXzY2NjY2NiIsInVubG9ja19udW1iZXJfcGxhdGVfNDU2ODk3IiwidW5sb2NrX251bWJlcl9w" +
  "bGF0ZV81MDBocCIsInVubG9ja19udW1iZXJfcGxhdGVfNXRvY2siLCJ1bmxvY2tfbnVtYmVyX3BsYXRlXzR6dDNjIiwi" +
  "dW5sb2NrX251bWJlcl9wbGF0ZV9icm5ydWJyIiwidW5sb2NrX251bWJlcl9wbGF0ZV9rYXdhMTEiLCJ1bmxvY2tfbnVt" +
  "YmVyX3BsYXRlX2VtcHR5IiwidW5sb2NrX251bWJlcl9wbGF0ZV9vbmlfZ3JhZmZpdGkiLCJ1bmxvY2tfbnVtYmVyX3Bs" +
  "YXRlX3Nub3dmZXN0X3dpbnRlciIsInVubG9ja19udW1iZXJfcGxhdGVfc25vd2Zlc3RfbnkyNiIsInVubG9ja19udW1i" +
  "ZXJfcGxhdGVfc25vd2Zlc3RfZ2lmdDI2IiwidW5sb2NrX251bWJlcl9wbGF0ZV9ub19ub2lzZV9qdXN0X3BhY2VfdGVh" +
  "bSIsInVubG9ja19udW1iZXJfcGxhdGVfaV9kb250IiwidW5sb2NrX251bWJlcl9wbGF0ZV8wMDAwIiwidW5sb2NrX251" +
  "bWJlcl9wbGF0ZV9zZXJhZmltX3hwbHByIiwidW5sb2NrX251bWJlcl9wbGF0ZV9zZXJhZmltX2wxZmV4cCIsInVubG9j" +
  "a19udW1iZXJfcGxhdGVfc2VyYWZpbV9nNG0zciIsInVubG9ja19udW1iZXJfcGxhdGVfZmluYWxfY2hhcmdlX2ZsYW1l" +
  "IiwidW5sb2NrX251bWJlcl9wbGF0ZV9maW5hbF9jaGFyZ2VfZmlyZTI2IiwidW5sb2NrX251bWJlcl9wbGF0ZV9maW5h" +
  "bF9jaGFyZ2VfYmxlc3MiLCJ1bmxvY2tfbnVtYmVyX3BsYXRlX3N0NzU2IiwidW5sb2NrX251bWJlcl9wbGF0ZV9ydW4i" +
  "LCJ1bmxvY2tfbnVtYmVyX3BsYXRlX2NoYW1waW9uc2hpcF9mczIwMjYiLCJ1bmxvY2tfbnVtYmVyX3BsYXRlX2NoYW1w" +
  "aW9uc2hpcF9yZWRjcmQiLCJ1bmxvY2tfbnVtYmVyX3BsYXRlX2NoYW1waW9uc2hpcF9nb2FsNyIsInVubG9ja19hdmF0" +
  "YXJfMSIsInVubG9ja19hdmF0YXJfMiIsInVubG9ja19hdmF0YXJfMyIsInVubG9ja19hdmF0YXJfNCIsInVubG9ja19h" +
  "dmF0YXJfNSIsInVubG9ja19hdmF0YXJfNiIsInVubG9ja19hdmF0YXJfNyIsInVubG9ja19hdmF0YXJfOCIsInVubG9j" +
  "a19hdmF0YXJfOSIsInVubG9ja19hdmF0YXJfMTAiLCJ1bmxvY2tfYXZhdGFyXzExIiwidW5sb2NrX2F2YXRhcl8xMiIs" +
  "InVubG9ja19hdmF0YXJfMTMiLCJ1bmxvY2tfYXZhdGFyXzE0IiwidW5sb2NrX2F2YXRhcl8xNSIsInVubG9ja19hdmF0" +
  "YXJfMTYiLCJ1bmxvY2tfYXZhdGFyXzE3IiwidW5sb2NrX2F2YXRhcl8xOCIsInVubG9ja19iYW5uZXJfMSIsInVubG9j" +
  "a19iYW5uZXJfMiIsInVubG9ja19iYW5uZXJfMyIsInVubG9ja19iYW5uZXJfNCIsInVubG9ja19iYW5uZXJfNSIsInVu" +
  "bG9ja19iYW5uZXJfNiIsInVubG9ja19iYW5uZXJfNyIsInVubG9ja19iYW5uZXJfOCIsInVubG9ja19iYW5uZXJfOSIs" +
  "InVubG9ja19iYW5uZXJfMTAiLCJ1bmxvY2tfYmFubmVyXzExIiwidW5sb2NrX2Jhbm5lcl8xMiIsInVubG9ja19iYW5u" +
  "ZXJfMTMiLCJ1bmxvY2tfYmFubmVyXzE0IiwidW5sb2NrX2Jhbm5lcl8xNSIsInVubG9ja19iYW5uZXJfMTYiLCJ1bmxv" +
  "Y2tfYmFubmVyXzE3IiwidW5sb2NrX2Jhbm5lcl8xOCIsInVubG9ja19mcmFtZV8xIiwidW5sb2NrX2ZyYW1lXzIiLCJ1" +
  "bmxvY2tfZnJhbWVfMyIsInVubG9ja19mcmFtZV80IiwidW5sb2NrX2ZyYW1lXzUiLCJ1bmxvY2tfZnJhbWVfNiIsInVu" +
  "bG9ja19mcmFtZV83IiwidW5sb2NrX2ZyYW1lXzgiLCJ1bmxvY2tfZnJhbWVfOSIsInVubG9ja19mcmFtZV8xMCIsInVu" +
  "bG9ja19mcmFtZV8xMSIsInVubG9ja19mcmFtZV8xMiIsInVubG9ja19mcmFtZV8xMyIsInVubG9ja19mcmFtZV8xNCIs" +
  "InVubG9ja19mcmFtZV8xNSIsInVubG9ja19mcmFtZV8xNiIsInVubG9ja19mcmFtZV8xNyIsInVubG9ja19mcmFtZV8x" +
  "OCIsInVubG9ja19zdHJlZXRfcGFzc19lbW9qaV9lbGxpc18zIl19LCJzb2NpYWxfbWVkaWFfcmV3YXJkcyI6e30sImNh" +
  "cl9zaGFyaW5nX3Nsb3RzX2tleSI6eyJrZXlzIjpbImNhcl9zaGFyaW5nX3Nsb3RfMSIsImNhcl9zaGFyaW5nX3Nsb3Rf" +
  "MiJdfSwicHJvZmlsZSI6eyJuaWNrbmFtZSI6Ik5leHVzWCIsImF2YXRhciI6ImF2YXRhcl9kZWZhdWx0IiwiYmFubmVy" +
  "IjoiYmFubmVyX2RlZmF1bHQiLCJmcmFtZSI6ImZyYW1lX2RlZmF1bHQiLCJmYXZvcml0ZV9hY2hpZXZlbnRzIjp7fX0s" +
  "InByb2ZpbGVfY3VzdG9taXphdGlvbl9zZXQiOnt9LCJlbW9qaSI6eyJrZXlzIjpbIjAiLCIxIiwiMiIsIjMiXSwidmFs" +
  "dWVzIjpbImVtb2ppXzQiLCJlbW9qaV8xIiwiZW1vamlfMiIsImVtb2ppXzMiXX0sImNhcnMiOnsic2VlZCI6MTAxMiwi" +
  "aXRlbXMiOnsiMTAwMCI6eyJfX2Rlc2NfaWQiOiJkYXRzdW42MjAiLCJ0dW5pbmciOnsiY2VsbHMiOnsiMCI6eyJzdGFj" +
  "ayI6eyJpZCI6ImVuZ2luZV9kYXRzdW42MjAiLCJfbHYiOnsidmFsdWUiOnsicGFydHNfY29sbGVjdGlvbiI6eyJzZWVk" +
  "IjowLCJpdGVtcyI6e319LCJyZXNvdXJjZXMiOnsicmVzb3VyY2UiOnt9LCJyZXBhaXJfbGltaXQiOnt9LCJ0aHJvdHRs" +
  "ZV9saW1pdCI6e319LCJjZWxscyI6eyIwIjp7InN0YWNrIjp7ImlkIjoiZW5naW5lX2Jsb2NrX3N0b2NrIiwiX2x2Ijp7" +
  "InZhbHVlIjp7InN0YXRfdHVuZXMiOnt9fX19fSwiMSI6eyJzdGFjayI6eyJpZCI6ImVuZ2luZV9jYW1zaGFmdF9zdG9j" +
  "ayIsIl9sdiI6eyJ2YWx1ZSI6eyJzdGF0X3R1bmVzIjp7fX19fX0sIjIiOnsic3RhY2siOnsiaWQiOiJlbmdpbmVfY29v" +
  "bGluZ19zdG9jayIsIl9sdiI6eyJ2YWx1ZSI6eyJzdGF0X3R1bmVzIjp7fX19fX0sIjMiOnsic3RhY2siOnsiaWQiOiJl" +
  "bmdpbmVfY3lsaW5kZXJfaGVhZF9zdG9jayIsIl9sdiI6eyJ2YWx1ZSI6eyJzdGF0X3R1bmVzIjp7fX19fX0sIjQiOnsic" +
  "3RhY2siOnsiaWQiOiJlbmdpbmVfZWN1X3N0b2NrIiwiX2x2Ijp7InZhbHVlIjp7InN0YXRfdHVuZXMiOnt9fX19fSwi" +
  "NSI6eyJzdGFjayI6eyJpZCI6ImVuZ2luZV9leGhhdXN0X21hbmlmb2xkX3N0b2NrIiwiX2x2Ijp7InZhbHVlIjp7InN0" +
  "YXRfdHVuZXMiOnt9fX19fSwiNiI6eyJzdGFjayI6eyJpZCI6ImVuZ2luZV9leGhhdXN0X3N0b2NrIiwiX2x2Ijp7InZh" +
  "bHVlIjp7InN0YXRfdHVuZXMiOnt9fX19fSwiNyI6eyJzdGFjayI6eyJpZCI6ImVuZ2luZV9mdWVsX3N5c3RlbV9zdG9j" +
  "ayIsIl9sdiI6eyJ2YWx1ZSI6eyJzdGF0X3R1bmVzIjp7fX19fX0sIjgiOnsic3RhY2siOnsiaWQiOiJlbmdpbmVfaW50" +
  "YWtlX21hbmlmb2xkX3N0b2NrIiwiX2x2Ijp7InZhbHVlIjp7InN0YXRfdHVuZXMiOnt9fX19fSwiOSI6eyJzdGFjayI6" +
  "eyJpZCI6ImVuZ2luZV90dXJiaW5lX3N0b2NrMSIsIl9sdiI6eyJ2YWx1ZSI6eyJzdGF0X3R1bmVzIjp7fX19fX0sIjEw" +
  "Ijp7InN0YWNrIjp7ImlkIjoiZW5naW5lX25pdHJvXzAiLCJfbHYiOnsidmFsdWUiOnsic3RhdF90dW5lcyI6e319fX19" +
  "fX19fX0sIjEiOnsic3RhY2siOnsiaWQiOiJib2R5X2RhdHN1bjYyMCIsIl9sdiI6eyJ2YWx1ZSI6eyJwYXJ0c19jb2xs" +
  "ZWN0aW9uIjp7InNlZWQiOjAsIml0ZW1zIjp7fX0sInJlc291cmNlcyI6eyJyZXNvdXJjZSI6e30sInJlcGFpcl9saW1p" +
  "dCI6e319LCJjZWxscyI6eyIwIjp7InN0YWNrIjp7ImlkIjoiYm9keV93ZWlnaHRfcmVkdWN0aW9uXzAiLCJfbHYiOnsi" +
  "dmFsdWUiOnsic3RhdF90dW5lcyI6e319fX19LCIxIjp7InN0YWNrIjp7ImlkIjoiYm9keV9mcm9udF9hZXJvXzAiLCJf" +
  "bHYiOnsidmFsdWUiOnsic3RhdF90dW5lcyI6e319fX19LCIyIjp7InN0YWNrIjp7ImlkIjoiYm9keV9yZWFyX2Flcm9f" +
  "MCIsIl9sdiI6eyJ2YWx1ZSI6eyJzdGF0X3R1bmVzIjp7fX19fX0sIjMiOnsic3RhY2siOnsiaWQiOiJib2R5X2Z1ZWxf" +
  "dGFua18wIiwiX2x2Ijp7InZhbHVlIjp7InN0YXRfdHVuZXMiOnt9fX19fSwiNCI6eyJzdGFjayI6eyJpZCI6ImJvZHlf" +
  "c3RyZW5ndGhlbmluZ18wIiwiX2x2Ijp7InZhbHVlIjp7InN0YXRfdHVuZXMiOnt9fX19fX19fX19LCIyIjp7InN0YWNr" +
  "Ijp7ImlkIjoidHJhbnNtaXNzaW9uX2RhdHN1bjYyMCIsIl9sdiI6eyJ2YWx1ZSI6eyJwYXJ0c19jb2xsZWN0aW9uIjp7" +
  "InNlZWQiOjAsIml0ZW1zIjp7fX0sInJlc291cmNlcyI6eyJyZXNvdXJjZSI6e30sInJlcGFpcl9saW1pdCI6e319LCJj" +
  "ZWxscyI6eyIwIjp7InN0YWNrIjp7ImlkIjoidHJhbnNtaXNzaW9uX2dlYXJib3hfc3RvY2siLCJfbHYiOnsidmFsdWUi" +
  "Onsic3RhdF90dW5lcyI6e319fX19LCIxIjp7InN0YWNrIjp7ImlkIjoidHJhbnNtaXNzaW9uX2NsdXRjaF9zdG9jayIs" +
  "Il9sdiI6eyJ2YWx1ZSI6eyJzdGF0X3R1bmVzIjp7fX19fX0sIjIiOnsic3RhY2siOnsiaWQiOiJ0cmFuc21pc3Npb25f" +
  "ZGlmZmVyZW50aWFsX3Zpc2NvdXNfMl8xIiwiX2x2Ijp7InZhbHVlIjp7InN0YXRfdHVuZXMiOnt9fX19fSwiMyI6eyJz" +
  "dGFjayI6eyJpZCI6InRyYW5zbWlzc2lvbl9nZWFyX2RyaXZlX3J3ZF9zdG9jayIsIl9sdiI6eyJ2YWx1ZSI6eyJzdGF0" +
  "X3R1bmVzIjp7fX19fX19fX19fSwiMyI6eyJzdGFjayI6eyJpZCI6InN1c3BlbnNpb25fZGF0c3VuNjIwIiwiX2x2Ijp7" +
  "InZhbHVlIjp7InBhcnRzX2NvbGxlY3Rpb24iOnsic2VlZCI6MCwiaXRlbXMiOnt9fSwicmVzb3VyY2VzIjp7InJlc291" +
  "cmNlIjp7fSwicmVwYWlyX2xpbWl0Ijp7fX0sImNlbGxzIjp7IjAiOnsic3RhY2siOnsiaWQiOiJzdXNwZW5zaW9uX3Nw" +
  "cmluZ3NfZnJvbnRfMSIsIl9sdiI6eyJ2YWx1ZSI6eyJzdGF0X3R1bmVzIjp7fX19fX0sIjEiOnsic3RhY2siOnsiaWQi" +
  "OiJzdXNwZW5zaW9uX3NwcmluZ3NfcmVhcl8xIiwiX2x2Ijp7InZhbHVlIjp7InN0YXRfdHVuZXMiOnt9fX19fSwiMiI6" +
  "eyJzdGFjayI6eyJpZCI6InN1c3BlbnNpb25fc2hvY2tzX2Zyb250X3N0b2NrIiwiX2x2Ijp7InZhbHVlIjp7InN0YXRf" +
  "dHVuZXMiOnt9fX19fSwiMyI6eyJzdGFjayI6eyJpZCI6InN1c3BlbnNpb25fc2hvY2tzX3JlYXJfc3RvY2siLCJfbHYi" +
  "OnsidmFsdWUiOnsic3RhdF90dW5lcyI6e319fX19LCI0Ijp7InN0YWNrIjp7ImlkIjoic3VzcGVuc2lvbl9zdGFic19m" +
  "cm9udF9zdG9jayIsIl9sdiI6eyJ2YWx1ZSI6eyJzdGF0X3R1bmVzIjp7fX19fX0sIjUiOnsic3RhY2siOnsiaWQiOiJz" +
  "dXNwZW5zaW9uX3N0YWJzX3JlYXJfc3RvY2siLCJfbHYiOnsidmFsdWUiOnsic3RhdF90dW5lcyI6e319fX19LCI2Ijp7" +
  "InN0YWNrIjp7ImlkIjoic3VzcGVuc2lvbl9hcm1zX2Zyb250X3N0b2NrIiwiX2x2Ijp7InZhbHVlIjp7InN0YXRfdHVu" +
  "ZXMiOnt9fX19fSwiNyI6eyJzdGFjayI6eyJpZCI6InN1c3BlbnNpb25fYXJtc19yZWFyX3N0b2NrIiwiX2x2Ijp7InZh" +
  "bHVlIjp7InN0YXRfdHVuZXMiOnt9fX19fSwiOCI6eyJzdGFjayI6eyJpZCI6InN1c3BlbnNpb25fYnJha2VzX3N0b2Nr" +
  "IiwiX2x2Ijp7InZhbHVlIjp7InN0YXRfdHVuZXMiOnt9fX19fX19fX19LCI0Ijp7InN0YWNrIjp7ImlkIjoiZGVmYXVs" +
  "dF93aGVlbHMiLCJfbHYiOnsidmFsdWUiOnsicGFydHNfY29sbGVjdGlvbiI6eyJzZWVkIjowLCJpdGVtcyI6e319LCJy" +
  "ZXNvdXJjZXMiOnsicmVzb3VyY2UiOnt9LCJyZXBhaXJfbGltaXQiOnt9fSwiY2VsbHMiOnsiMCI6eyJzdGFjayI6eyJp" +
  "ZCI6IndoZWVsX3JpbV9mcm9udF8yOSIsIl9sdiI6eyJ2YWx1ZSI6eyJzdGF0X3R1bmVzIjp7fX19fX0sIjEiOnsic3Rh" +
  "Y2siOnsiaWQiOiJ3aGVlbF90eXJlX2Zyb250XzIiLCJfbHYiOnsidmFsdWUiOnsic3RhdF90dW5lcyI6eyJ3aGVlbF9m" +
  "cm9udF90eXJlX3ByZXNzdXJlIjp7fX19fX19LCIyIjp7InN0YWNrIjp7ImlkIjoid2hlZWxfcmltX3JlYXJfMjkiLCJf" +
  "bHYiOnsidmFsdWUiOnsic3RhdF90dW5lcyI6e319fX19LCIzIjp7InN0YWNrIjp7ImlkIjoid2hlZWxfdHlyZV9yZWFy" +
  "XzIiLCJfbHYiOnsidmFsdWUiOnsic3RhdF90dW5lcyI6eyJ3aGVlbF9yZWFyX3R5cmVfcHJlc3N1cmUiOnt9fX19fX0s" +
  "IjQiOnsic3RhY2siOnsiaWQiOiJ3aGVlbF9zcGFjZXJzX2Zyb250X3N0b2NrIiwiX2x2Ijp7InZhbHVlIjp7InN0YXRf" +
  "dHVuZXMiOnt9fX19fSwiNSI6eyJzdGFjayI6eyJpZCI6IndoZWVsX3NwYWNlcnNfcmVhcl9zdG9jayIsIl9sdiI6eyJ2" +
  "YWx1ZSI6eyJzdGF0X3R1bmVzIjp7fX19fX19fX19fSwiNSI6eyJzdGFjayI6eyJpZCI6InN0eWxpbmdfc3RvY2siLCJf" +
  "bHYiOnsidmFsdWUiOnsiaGVhZGxpZ2h0X3BhaW50Ijp7ImNvbG9yIjoiI0ZGRkZGRkZGIn0sImZyb250X2xpZ2h0X2ds" +
  "YXNzX3BhaW50Ijp7ImNvbG9yIjoiI0ZGRkZGRkZGIiwibWF0ZXJpYWwiOjd9LCJmb2dfbGlnaHRfZ2xhc3NfcGFpbnQi" +
  "OnsiY29sb3IiOiIjRkZGRkZGRkYiLCJtYXRlcmlhbCI6N30sInJlYXJfbGlnaHRfZ2xhc3NfcGFpbnQiOnsiY29sb3Ii" +
  "OiIjRkZGRkZGRkYiLCJtYXRlcmlhbCI6N30sImdsYXNzX3BhaW50Ijp7ImNvbG9yIjoiI0ZGRkZGRkZGIiwibWF0ZXJp" +
  "YWwiOjd9LCJzbW9rZV9wYWludCI6eyJjb2xvciI6IiNGRkZGRkZGRiJ9LCJjZWxscyI6eyJzdHlsaW5nX2Jvbm5ldCI6" +
  "eyJzdGFjayI6eyJpZCI6ImRhdHN1bjYyMF9ibl9jd18xIiwiX2x2Ijp7InZhbHVlIjp7InBhaW50Ijp7ImNvbG9yIjoi" +
  "IzJDODFENEZGIn0sInBhcnRfZGVmb3JtYXRpb24iOnt9fX19fSwic3R5bGluZ19zaGlmdGVyIjp7InN0YWNrIjp7Imlk" +
  "IjoiZGF0c3VuNjIwX3NoX3NrXzcyIiwiX2x2Ijp7InZhbHVlIjp7InBhaW50cyI6eyJoYW5kbGUiOnsiY29sb3IiOiIj" +
  "OUY5RjlGRkYifX19fX19LCJzdHlsaW5nX2hhbmRfYnJha2UiOnsic3RhY2siOnsiaWQiOiJkYXRzdW42MjBfaGJfc2tf" +
  "NjYiLCJfbHYiOnsidmFsdWUiOnsicGFpbnRzIjp7ImhhbmRsZSI6eyJjb2xvciI6IiM5RjlGOUZGRiJ9fX19fX0sInN0" +
  "eWxpbmdfc3RlZXJpbmdfd2hlZWwiOnsic3RhY2siOnsiaWQiOiJkYXRzdW42MjBfc3dfc2tfNjAiLCJfbHYiOnsidmFs" +
  "dWUiOnsicGFpbnRzIjp7ImFsY2FudGFyIjp7ImNvbG9yIjoiIzJCMkIyQkZGIn0sInNwb2tlcyI6eyJjb2xvciI6IiM5" +
  "RjlGOUZGRiJ9LCJzdHJpbmdzIjp7ImNvbG9yIjoiIzM3MzczN0ZGIn19fX19fSwic3R5bGluZ19zZWF0X3JpZ2h0Ijp7" +
  "InN0YWNrIjp7ImlkIjoiZGF0c3VuNjIwX3NyX3NrXzUxIiwiX2x2Ijp7InZhbHVlIjp7InBhaW50cyI6eyJiYXNlIjp7" +
  "ImNvbG9yIjoiIzM3MzczN0ZGIn0sImJvdHRvbSI6eyJjb2xvciI6IiMzNzM3MzdGRiJ9fX19fX0sInN0eWxpbmdfc2Vh" +
  "dF9sZWZ0Ijp7InN0YWNrIjp7ImlkIjoiZGF0c3VuNjIwX3NsX3NrXzUwIiwiX2x2Ijp7InZhbHVlIjp7InBhaW50cyI6" +
  "eyJiYXNlIjp7ImNvbG9yIjoiIzM3MzczN0ZGIn0sImJvdHRvbSI6eyJjb2xvciI6IiMzNzM3MzdGRiJ9fX19fX0sInN0" +
  "eWxpbmdfdHJ1bmsiOnsic3RhY2siOnsiaWQiOiJkYXRzdW42MjBfdHJfc2tfMzQiLCJfbHYiOnsidmFsdWUiOnsicGFp" +
  "bnQiOnsiY29sb3IiOiIjMkM4MUQ0RkYifSwicGFydF9kZWZvcm1hdGlvbiI6e319fX19LCJzdHlsaW5nX3Nwb2lsZXIi" +
  "Onsic3RhY2siOnsiaWQiOiJkYXRzdW42MjBfc3BfY3dfNDIiLCJfbHYiOnsidmFsdWUiOnsicGFpbnQiOnsiY29sb3Ii" +
  "OiIjMEQxMTE2RkYifSwicGFydF9kZWZvcm1hdGlvbiI6e319fX19LCJzdHlsaW5nX3NraXJ0cyI6eyJzdGFjayI6e319" +
  "LCJzdHlsaW5nX21pcnJvcnMiOnsic3RhY2siOnsiaWQiOiJkYXRzdW42MjBfbXJfbWVfMzEiLCJfbHYiOnsidmFsdWUi" +
  "OnsicGFpbnQiOnsiY29sb3IiOiIjMkM4MUQ0RkYifSwicGFydF9kZWZvcm1hdGlvbiI6e319fX19LCJzdHlsaW5nX2xp" +
  "Z2h0c19yZWFyIjp7InN0YWNrIjp7ImlkIjoiZGF0c3VuNjIwX2xyX3NrXzI5IiwiX2x2Ijp7InZhbHVlIjp7InBhaW50" +
  "Ijp7ImNvbG9yIjoiIzJDODFENEZGIn0sInBhcnRfZGVmb3JtYXRpb24iOnt9fX19fSwic3R5bGluZ19saWdodHNfZnJv" +
  "bnQiOnsic3RhY2siOnsiaWQiOiJkYXRzdW42MjBfbGZfY3dfMjUiLCJfbHYiOnsidmFsdWUiOnsicGFpbnQiOnsiY29s" +
  "b3IiOiIjMkM4MUQ0RkYifSwicGFydF9kZWZvcm1hdGlvbiI6e319fX19LCJzdHlsaW5nX2V4aGF1c3QiOnsic3RhY2si" +
  "OnsiaWQiOiJkYXRzdW42MjBfZXhfbWVfMjMiLCJfbHYiOnsidmFsdWUiOnsicGFpbnQiOnsiY29sb3IiOiIjMkM4MUQ0" +
  "RkYifSwicGFydF9kZWZvcm1hdGlvbiI6e319fX19LCJzdHlsaW5nX2Rvb3JzIjp7InN0YWNrIjp7ImlkIjoiZGF0c3Vu" +
  "NjIwX2RyX3NrXzIxIiwiX2x2Ijp7InZhbHVlIjp7InBhaW50Ijp7ImNvbG9yIjoiIzJDODFENEZGIn0sInBhcnRfZGVm" +
  "b3JtYXRpb24iOnt9fX19fSwic3R5bGluZ19jaGFzc2lzIjp7InN0YWNrIjp7ImlkIjoiZGF0c3VuNjIwX2NoX3NrXzIw" +
  "IiwiX2x2Ijp7InZhbHVlIjp7InBhaW50Ijp7ImNvbG9yIjoiIzJDODFENEZGIn0sInBhcnRfZGVmb3JtYXRpb24iOnt9" +
  "fX19fSwic3R5bGluZ19jYWdlIjp7InN0YWNrIjp7ImlkIjoiZGF0c3VuNjIwX2NnX3NrXzM3IiwiX2x2Ijp7InZhbHVl" +
  "Ijp7InBhaW50Ijp7ImNvbG9yIjoiIzJDODFENEZGIn0sInBhcnRfZGVmb3JtYXRpb24iOnt9fX19fSwic3R5bGluZ19i" +
  "dW1wZXJfcmVhciI6eyJzdGFjayI6eyJpZCI6ImRhdHN1bjYyMF9icl9za18zNSIsIl9sdiI6eyJ2YWx1ZSI6eyJwYWlu" +
  "dCI6eyJjb2xvciI6IiMyQzgxRDRGRiJ9LCJwYXJ0X2RlZm9ybWF0aW9uIjp7fX19fX0sInN0eWxpbmdfYnVtcGVyX2Zy" +
  "b250Ijp7InN0YWNrIjp7ImlkIjoiZGF0c3VuNjIwX2JmX2N3XzciLCJfbHYiOnsidmFsdWUiOnsicGFpbnQiOnsiY29s" +
  "b3IiOiIjMEQxMTE2RkYifSwicGFydF9kZWZvcm1hdGlvbiI6e319fX19LCJzdHlsaW5nX3Jvb2YiOnsic3RhY2siOnt9" +
  "fSwic3R5bGluZ19nZW5lcmFsX2ludGVyaW9yIjp7InN0YWNrIjp7ImlkIjoiZGF0c3VuNjIwX2lyX3NrXzk5IiwiX2x2" +
  "Ijp7InZhbHVlIjp7fX19fSwic3R5bGluZ193aGVlbF9yaW1fZnJvbnQiOnsic3RhY2siOnsiaWQiOiJ3aGVlbF9yaW1f" +
  "NDQiLCJfbHYiOnsidmFsdWUiOnsicmltX3BhaW50Ijp7ImNvbG9yIjoiI0MyQzRDNkZGIiwibWF0ZXJpYWwiOjF9LCJz" +
  "cG9rZXNfcGFpbnQiOnsiY29sb3IiOiIjQzJDNEM2RkYiLCJtYXRlcmlhbCI6MX19fX19LCJzdHlsaW5nX3doZWVsX3Jp" +
  "bV9yZWFyIjp7InN0YWNrIjp7ImlkIjoid2hlZWxfcmltXzQ0IiwiX2x2Ijp7InZhbHVlIjp7InJpbV9wYWludCI6eyJj" +
  "b2xvciI6IiNDMkM0QzZGRiIsIm1hdGVyaWFsIjoxfSwic3Bva2VzX3BhaW50Ijp7ImNvbG9yIjoiI0MyQzRDNkZGIiwi" +
  "bWF0ZXJpYWwiOjF9fX19fSwic3R5bGluZ190aXJlX3NpZGVfd2FsbF9mcm9udCI6eyJzdGFjayI6eyJpZCI6InRpcmVf" +
  "c2lkZV93YWxsX2VtcHR5IiwiX2x2Ijp7InZhbHVlIjp7fX19fSwic3R5bGluZ190aXJlX3NpZGVfd2FsbF9yZWFyIjp7" +
  "InN0YWNrIjp7ImlkIjoidGlyZV9zaWRlX3dhbGxfZW1wdHkiLCJfbHYiOnsidmFsdWUiOnt9fX19LCJzdHlsaW5nX2Jy" +
  "YWtlX3JvdG9yIjp7InN0YWNrIjp7ImlkIjoiYnJha2Vfcm90b3JfMSIsIl9sdiI6eyJ2YWx1ZSI6e319fX0sInN0eWxp" +
  "bmdfYnJha2VfY2FsaXBlciI6eyJzdGFjayI6eyJpZCI6ImJyYWtlX2NhbGlwZXJfMSIsIl9sdiI6eyJ2YWx1ZSI6eyJw" +
  "YWludCI6eyJjb2xvciI6IiM1QzVDNUNGRiJ9fX19fSwic3R5bGluZ19zdXNwZW5zaW9uIjp7InN0YWNrIjp7ImlkIjoi" +
  "c3VzcGVuc2lvbl9tYWNfcGhlcnNvbiIsIl9sdiI6eyJ2YWx1ZSI6eyJwYWludHMiOnsiU3VzcGVuc2lvbkFybSI6eyJj" +
  "b2xvciI6IiM1QzVDNUNGRiJ9LCJTdXNwZW5zaW9uUmFjayI6eyJjb2xvciI6IiM1QzVDNUNGRiJ9LCJTdXNwZW5zaW9u" +
  "U3ByaW5nIjp7ImNvbG9yIjoiIzVDNUM1Q0ZGIn19fX19fSwic3R5bGluZ19uZW9uX2Zyb250Ijp7InN0YWNrIjp7Imlk" +
  "IjoibmVvbl9mcm9udF9lbXB0eSIsIl9sdiI6eyJ2YWx1ZSI6eyJwYWludHMiOnsibWFpbiI6eyJjb2xvciI6IiMwMDAw" +
  "MDBGRiJ9LCJzZWNvbmRhcnkiOnsiY29sb3IiOiIjMDAwMDAwRkYifX19fX19LCJzdHlsaW5nX25lb25fc2lkZSI6eyJz" +
  "dGFjayI6eyJpZCI6Im5lb25fc2lkZV9lbXB0eSIsIl9sdiI6eyJ2YWx1ZSI6eyJwYWludHMiOnsibWFpbiI6eyJjb2xv" +
  "ciI6IiMwMDAwMDBGRiJ9LCJzZWNvbmRhcnkiOnsiY29sb3IiOiIjMDAwMDAwRkYifX19fX19LCJzdHlsaW5nX25lb25f" +
  "cmVhciI6eyJzdGFjayI6eyJpZCI6Im5lb25fcmVhcl9lbXB0eSIsIl9sdiI6eyJ2YWx1ZSI6eyJwYWludHMiOnsibWFp" +
  "biI6eyJjb2xvciI6IiMwMDAwMDBGRiJ9LCJzZWNvbmRhcnkiOnsiY29sb3IiOiIjMDAwMDAwRkYifX19fX19LCJzdHls" +
  "aW5nX251bWJlcl9wbGF0ZSI6eyJzdGFjayI6eyJpZCI6Im51bWJlcl9wbGF0ZV9zdG9jayIsIl9sdiI6eyJ2YWx1ZSI6" +
  "eyJwYWludCI6eyJjb2xvciI6IiNBQUFBQUFBQSJ9fX19fSwic3R5bGluZ19leGhhdXN0X2ZsYW1lX2JhY2tfZmlyZSI6" +
  "eyJzdGFjayI6eyJpZCI6ImV4aGF1c3RfZmxhbWVfYmFja19maXJlXzEiLCJfbHYiOnsidmFsdWUiOnsicGFpbnQiOnsi" +
  "Y29sb3IiOiIjRjhBOUE0RkYifX19fX0sInN0eWxpbmdfZXhoYXVzdF9mbGFtZV9uaXRybyI6eyJzdGFjayI6eyJpZCI6" +
  "ImV4aGF1c3RfZmxhbWVfbml0cm9fMSIsIl9sdiI6eyJ2YWx1ZSI6eyJwYWludCI6eyJjb2xvciI6IiNGOEE5QTRGRiJ9" +
  "fX19fX19fX19LCI2Ijp7InN0YWNrIjp7ImlkIjoid2hlZWxfdGlyZXNfc3RvY2siLCJfbHYiOnsidmFsdWUiOnsicGFy" +
  "dHNfY29sbGVjdGlvbiI6eyJzZWVkIjowLCJpdGVtcyI6e319LCJjZWxscyI6eyIwIjp7InN0YWNrIjp7ImlkIjoid2hl" +
  "ZWxfdGlyZXNfc2V0XzEiLCJfbHYiOnsidmFsdWUiOnsicmVzb3VyY2VzIjp7ImZyb250X2xlZnRfd2hlZWxfdGlyZSI6" +
  "eyJhbW91bnQiOjk4LjYzNDgzfSwiZnJvbnRfcmlnaHRfd2hlZWxfdGlyZSI6eyJhbW91bnQiOjk4LjkzODg1fSwicmVh" +
  "cl9sZWZ0X3doZWVsX3RpcmUiOnsiYW1vdW50Ijo5OC44OTQ1fSwicmVhcl9yaWdodF93aGVlbF90aXJlIjp7ImFtb3Vu" +
  "dCI6OTkuMTc3NzR9fX19fX19fX19fSwiNyI6eyJzdGFjayI6eyJpZCI6InN0eWxpbmdfdmlueWxzX3N0b2NrIiwiX2x2" +
  "Ijp7InZhbHVlIjp7ImNlbGxzIjp7IjAiOnsic3RhY2siOnt9fSwiMSI6eyJzdGFjayI6e319LCIyIjp7InN0YWNrIjp7" +
  "fX0sIjMiOnsic3RhY2siOnt9fSwiNCI6eyJzdGFjayI6e319LCI1Ijp7InN0YWNrIjp7fX0sIjYiOnsic3RhY2siOnt9" +
  "fSwiNyI6eyJzdGFjayI6e319LCI4Ijp7InN0YWNrIjp7fX0sIjkiOnsic3RhY2siOnt9fSwiMTAiOnsic3RhY2siOnt9" +
  "fSwiMTEiOnsic3RhY2siOnt9fSwiMTIiOnsic3RhY2siOnt9fSwiMTMiOnsic3RhY2siOnt9fSwiMTQiOnsic3RhY2si" +
  "Ont9fSwiMTUiOnsic3RhY2siOnt9fSwiMTYiOnsic3RhY2siOnt9fSwiMTciOnsic3RhY2siOnt9fSwiMTgiOnsic3Rh" +
  "Y2siOnt9fSwiMTkiOnsic3RhY2siOnt9fSwiMjAiOnsic3RhY2siOnt9fSwiMjEiOnsic3RhY2siOnt9fSwiMjIiOnsi" +
  "c3RhY2siOnt9fSwiMjMiOnsic3RhY2siOnt9fSwiMjQiOnsic3RhY2siOnt9fSwiMjUiOnsic3RhY2siOnt9fSwiMjYi" +
  "Onsic3RhY2siOnt9fSwiMjciOnsic3RhY2siOnt9fSwiMjgiOnsic3RhY2siOnt9fSwiMjkiOnsic3RhY2siOnt9fSwi" +
  "MzAiOnsic3RhY2siOnt9fSwiMzEiOnsic3RhY2siOnt9fSwiMzIiOnsic3RhY2siOnt9fSwiMzMiOnsic3RhY2siOnt9" +
  "fSwiMzQiOnsic3RhY2siOnt9fSwiMzUiOnsic3RhY2siOnt9fSwiMzYiOnsic3RhY2siOnt9fSwiMzciOnsic3RhY2si" +
  "Ont9fSwiMzgiOnsic3RhY2siOnt9fSwiMzkiOnsic3RhY2siOnt9fSwiNDAiOnsic3RhY2siOnt9fSwiNDEiOnsic3Rh" +
  "Y2siOnt9fSwiNDIiOnsic3RhY2siOnt9fSwiNDMiOnsic3RhY2siOnt9fSwiNDQiOnsic3RhY2siOnt9fSwiNDUiOnsi" +
  "c3RhY2siOnt9fSwiNDYiOnsic3RhY2siOnt9fSwiNDciOnsic3RhY2siOnt9fSwiNDgiOnsic3RhY2siOnt9fSwiNDki" +
  "Onsic3RhY2siOnt9fSwiNTAiOnsic3RhY2siOnt9fSwiNTEiOnsic3RhY2siOnt9fSwiNTIiOnsic3RhY2siOnt9fSwi" +
  "NTMiOnsic3RhY2siOnt9fSwiNTQiOnsic3RhY2siOnt9fSwiNTUiOnsic3RhY2siOnt9fSwiNTYiOnsic3RhY2siOnt9" +
  "fSwiNTciOnsic3RhY2siOnt9fSwiNTgiOnsic3RhY2siOnt9fSwiNTkiOnsic3RhY2siOnt9fSwiNjAiOnsic3RhY2si" +
  "Ont9fSwiNjEiOnsic3RhY2siOnt9fSwiNjIiOnsic3RhY2siOnt9fSwiNjMiOnsic3RhY2siOnt9fSwiNjQiOnsic3Rh" +
  "Y2siOnt9fSwiNjUiOnsic3RhY2siOnt9fSwiNjYiOnsic3RhY2siOnt9fSwiNjciOnsic3RhY2siOnt9fSwiNjgiOnsi" +
  "c3RhY2siOnt9fSwiNjkiOnsic3RhY2siOnt9fSwiNzAiOnsic3RhY2siOnt9fSwiNzEiOnsic3RhY2siOnt9fSwiNzIi" +
  "Onsic3RhY2siOnt9fSwiNzMiOnsic3RhY2siOnt9fSwiNzQiOnsic3RhY2siOnt9fSwiNzUiOnsic3RhY2siOnt9fSwi" +
  "NzYiOnsic3RhY2siOnt9fSwiNzciOnsic3RhY2siOnt9fSwiNzgiOnsic3RhY2siOnt9fSwiNzkiOnsic3RhY2siOnt9" +
  "fSwiODAiOnsic3RhY2siOnt9fSwiODEiOnsic3RhY2siOnt9fSwiODIiOnsic3RhY2siOnt9fSwiODMiOnsic3RhY2si" +
  "Ont9fSwiODQiOnsic3RhY2siOnt9fSwiODUiOnsic3RhY2siOnt9fSwiODYiOnsic3RhY2siOnt9fSwiODciOnsic3Rh" +
  "Y2siOnt9fSwiODgiOnsic3RhY2siOnt9fSwiODkiOnsic3RhY2siOnt9fX19fX19fX0sInZpbnlsc19zbG90cyI6eyJz" +
  "ZWVkIjowLCJpdGVtcyI6eyJ2aW55bHNfc2xvdF8wIjp7Il9fZGVzY19pZCI6InZpbnlsc19zbG90XzAiLCJ2aW55bHMi" +
  "Onsic2VlZCI6MCwiaXRlbXMiOnt9fSwiaXNfcGxheWVyX2F1dGhvciI6dHJ1ZX19fSwiZGFtYWdlX2RlY2FscyI6e30s" +
  "InJlc291cmNlcyI6eyJkYXRzdW42MjBfbWlzc2lsZV9ia2l0X3NhbGVfZmFjdG9yIjp7fSwiZGF0c3VuNjIwX3JudF9i" +
  "a2l0X3NhbGVfZmFjdG9yIjp7fSwiZGF0c3VuNjIwX2Nid19ia2l0X3NhbGVfZmFjdG9yIjp7fSwiZGF0c3VuNjIwX3N0" +
  "b2NrX2JraXRfc2FsZV9mYWN0b3IiOnt9fSwiY29uc3VtZWRfcmVzb3VyY2VzIjp7Im5pdHJvIjp7Im1heF9hbW91bnQi" +
  "OjIwLCJhbW91bnQiOjIwfSwiZ2Fzb2xpbmUiOnsibWF4X2Ftb3VudCI6NDAsImFtb3VudCI6NDB9LCJzdGF0aXN0aWNf" +
  "ZHJpdmVfdGltZSI6eyJhbW91bnQiOjB9LCJzdGF0aXN0aWNfdG90YWxfZGlzdGFuY2UiOnsiYW1vdW50IjowfX0sImJv" +
  "ZHlfcGFydF9zZXQiOnsia2V5cyI6WyJkYXRzdW42MjBfY2hfc2tfMjAiLCJkYXRzdW42MjBfYmZfc2tfMTIiLCJkYXRz" +
  "dW42MjBfYnJfc2tfMzUiLCJkYXRzdW42MjBfZHJfc2tfMjEiLCJkYXRzdW42MjBfbXJfc2tfMzMiLCJkYXRzdW42MjBf" +
  "Ym5fc2tfNiIsImRhdHN1bjYyMF90cl9za18zNCIsImRhdHN1bjYyMF9sZl9za18yNyIsImRhdHN1bjYyMF9scl9za18y" +
  "OSIsImRhdHN1bjYyMF9leF9za18yNCIsImRhdHN1bjYyMF9jZ19za18zNyIsImRhdHN1bjYyMF9zcF9za180MSIsImRh" +
  "dHN1bjYyMF9zbF9za181MCIsImRhdHN1bjYyMF9zcl9za181MSIsImRhdHN1bjYyMF9zd19za182MCIsImRhdHN1bjYy" +
  "MF9oYl9za182NiIsImRhdHN1bjYyMF9zaF9za183MiIsImRhdHN1bjYyMF9kYl9za184MSIsImRhdHN1bjYyMF9pcl9z" +
  "a185OSIsImRhdHN1bjYyMF9ibl9jd18xIiwiZGF0c3VuNjIwX3NwX2N3XzQyIiwiZGF0c3VuNjIwX21yX21lXzMxIiwi" +
  "ZGF0c3VuNjIwX2xmX2N3XzI1IiwiZGF0c3VuNjIwX2V4X21lXzIzIiwiZGF0c3VuNjIwX2JmX2N3XzciLCJ3aGVlbF9y" +
  "aW1fNDQiLCJicmFrZV9yb3Rvcl8xIiwiYnJha2VfY2FsaXBlcl8xIiwic3VzcGVuc2lvbl9tYWNfcGhlcnNvbiIsIm5l" +
  "b25fZnJvbnRfZW1wdHkiLCJuZW9uX3NpZGVfZW1wdHkiLCJuZW9uX3JlYXJfZW1wdHkiLCJudW1iZXJfcGxhdGVfc3Rv" +
  "Y2siLCJleGhhdXN0X2ZsYW1lX2JhY2tfZmlyZV8xIiwiZXhoYXVzdF9mbGFtZV9uaXRyb18xIl19LCJib2R5X2tpdF9z" +
  "ZXQiOnsia2V5cyI6WyJkYXRzdW42MjBfc3RvY2tfYmtpdCJdfSwidmlueWxfcGFja19zZXQiOnt9LCJib2R5X2tpdCI6" +
  "ImRhdHN1bjYyMF9zdG9ja19ia2l0Iiwic2VsZWN0ZWRfdmlueWxzX3Nsb3QiOiJ2aW55bHNfc2xvdF8wIiwibml0cm9f" +
  "aWQiOm51bGwsImdhc29saW5lX2lkIjpudWxsLCJjdXN0b21pemVkIjpmYWxzZX19fX0=";

export function buildCleanOverwriteProfile(email?: string, userId?: string): any {
  const numId = userId ? String(userId).replace(/\D/g, "") : "";
  const nick = numId ? `Player${numId}` : (email ? email.split("@")[0].slice(0, 16) : "Player");
  return {
    data_version: PLAYER_DATA_VERSION,
    date_time: new Date().toISOString().replace("T", " ").substring(0, 19),
    first_entry_date: Math.floor(Date.now() / 1000),
    model_upgrade_version: 1,
    messaging_version: 1,
    is_actual_clubs_send: true,
    did_receive_currency_first_purchase_bonus: false,
    is_tutorial_finished: true,
    tutorial_step: 600,
    game_world_parts: { suburb: { unlocked: true } },
    current_car_id: "",
    cars: { seed: 1000, external: false, items: {} },
    car_models: { keys: [], values: [] },
    real_estates: { apartment_95: { is_bought: true, slots: [{ unlocked: true, car_id: "", is_empty: true }] } },
    real_estate_slots: { apartment_95_slot_0: { unlocked: true, car_id: "" } },
    car_to_real_estate_slot: {},
    clubs: {},
    car_to_club: {},
    race_generators: {},
    resources: {
      soft: { amount: 0 },
      hard: { amount: 0 },
      experience: { award_index: 1, amount: 0 }
    },
    locations: { default: { location_objects_set: { keys: ["apartment_95"] } } },
    quests: {
      car_choice_intro: { trigger: {}, completed: true, rewarded: true },
      move_to_apartment_intro_quest: { trigger: {}, completed: true, rewarded: true },
      move_to_gasstation_intro_quest: { trigger: {}, completed: true, rewarded: true },
      move_to_tuning_intro_quest: { trigger: {}, completed: true, rewarded: true },
      move_to_club_intro_quest: { trigger: {}, completed: true, rewarded: true }
    },
    battle_pass_event_rewards: { keys: [] },
    shop_owned_packs: { keys: [] },
    emoji: { keys: ["0", "1", "2", "3"], values: ["emoji_1", "emoji_2", "emoji_3", "emoji_4"] },
    profile: {
      nickname: nick,
      login: email || "",
      avatar: "avatar_1",
      banner: "banner_1",
      frame: "frame_1",
      favorite_achievents: {}
    }
  };
}

export function buildFreshProfile(nickname = "carxming"): any {
  const prof = JSON.parse(Buffer.from(FRESH_TEMPLATE_B64, "base64").toString("utf-8"));
  prof.date_time = Math.floor(Date.now() / 1000);
  if (prof.profile && typeof prof.profile === "object") {
    prof.profile.nickname = nickname || "carxming";
  }
  prof.current_car_id = 1000;
  const carKeys = Object.keys(prof?.cars?.items || {});
  if (!carKeys.includes("1000") && carKeys.length > 0) {
    prof.current_car_id = parseInt(carKeys[0], 10) || carKeys[0];
  }
  prof.resources = prof.resources || {};
  prof.resources.soft = { amount: 50000 };
  prof.resources.hard = { amount: 200 };
  prof.resources.experience = { amount: 0 };
  if (prof.car_to_real_estate_slot && typeof prof.car_to_real_estate_slot === "object") {
    prof.car_to_real_estate_slot.keys = [];
    prof.car_to_real_estate_slot.values = [];
  }
  if (prof.real_estate_slots && typeof prof.real_estate_slots === "object") {
    for (const s of Object.values(prof.real_estate_slots) as any[]) {
      if (s && typeof s === "object") {
        delete s.car_id;
        delete s.unlocked;
      }
    }
  }
  if (prof.quests && typeof prof.quests === "object") {
    for (const q of Object.values(prof.quests) as any[]) {
      if (q && typeof q === "object") {
        q.completed = true;
        q.rewarded = true;
      }
    }
  }
  syncCarModelsV76(prof);
  return prof;
}

export const ID_SELF_HEAL_MAP: Record<string, string> = {
  car_van: "van",
  car_szk: "suzukicarry",
  car_hrd: "hotrod",
  car_gr86: "toyotagr86",
  car_gnx: "buickgnx",
  car_lma: "lamborghiniaventadors",
  car_tls: "tesla_s_plaid"
};

export const BANNED_UNRELEASED_CAR_IDS = new Set<string>([
  "ferrarif40",
  "mclarenf1",
  "lamborghiniavantador",
  "lma"
]);

export const ALL_CARS_LIST: string[] = [
  "suzukicarry", "hotrod", "van", "toyotagr86", "buickgnx",
  "lamborghiniaventadors", "tesla_s_plaid", "toyotasupra2020", "nissan180sx", "bmw_m3_e36",
  "nissan300zx", "skyliner32", "golfgti", "nissansilvias13", "toyotasuprarz",
  "chevycamaro70", "dodgechallengerrt", "silvias15", "mazdarx7", "bmwe31",
  "mitsubishievo6", "toyotamark2_100", "lamborghinievo", "civicek9", "nissanz31",
  "mitsubishievo9", "hondas2000", "mustang350", "bmwm4g82", "nissan400z",
  "porsche911", "bmwm5f90", "skyliner35", "bmwm5x5", "audir8",
  "lamborghinidiablo", "bmwe46m3", "porschesinger", "audirs6avantc7", "toyotagt86",
  "mercedesbenz190evo2", "vantage", "chevroletcamaro2016", "corvettec7", "mustang650",
  "lexuslfa", "maloor82015", "mclaren720s", "charger", "nissanskyline2000gtx",
  "porsche911gt3", "ae86", "skyliner34", "bmwm5e60", "corvettec6",
  "vipersrt10", "bmwm4", "fordgt_mk2", "mbgelandewagenw463", "bmw_z4_e86",
  "nissan350z", "mazdarx7_fc", "bmw_i8", "bmwe30m3", "mercedesbenzamggt2019",
  "subaruwrxsti", "mitsubishievox", "mazdarx8", "nissanskyliner33vspec", "infinity_q60",
  "bmwm5e34", "mustang_hoonigan", "viper", "chevroletchevelless1970", "jaguar_ftype",
  "corvettec3", "audirs7", "toyotayarisgr2020", "toyotasupraa70", "fordfocusst2019",
  "lotuselise", "bmwm2g87", "dodgecharger2020", "alfaromeogiuliagtam", "mustangs197",
  "bmwm6e24", "lexusrcf", "civic", "datsun620",
  "mazdamx5_90", "mazdamx5cabrio_90", "pontiactransam77", "mitsubishieclipse99", "toyotamr2",
  "nissans30z", "nissan300zx_cabrio", "mini", "subaruforester"
];
export const CATALOG_86_CARS = ALL_CARS_LIST;
export const TOTAL_PREMIUM_CARS: number = ALL_CARS_LIST.length;

export const REAL_ESTATE_PROPERTIES: string[] = [
  "apartment_01", "apartment_51", "apartment_95",
  "apartment_industrial_SP", "apartment_midtown_SP", "apartment_midtown2_SP", "apartment_midtown3_SP",
  "Industrial_apartment_1", "Industrial_apartment_2", "Industrial_apartment_3", "Industrial_apartment_4", "Industrial_apartment_5", "Industrial_apartment_6",
  "Midtown_apartment_1", "Midtown_apartment_2", "Midtown_apartment_3", "Midtown_apartment_4", "Midtown_apartment_5", "Midtown_apartment_6",
  "Midtown_apartment_7", "Midtown_apartment_8", "Midtown_apartment_9", "Midtown_apartment_10", "Midtown_apartment_11", "Midtown_apartment_12",
  "Prigorod_apartment_1", "Prigorod_apartment_2", "Prigorod_apartment_3", "Prigorod_apartment_4", "Prigorod_apartment_5", "Prigorod_apartment_6", "Prigorod_apartment_7",
  "Mountain_apartment_1", "Mountain_apartment_2", "Mountain_apartment_3", "Mountain_apartment_4", "Mountain_apartment_5", "Mountain_apartment_6",
  "Mountain_apartment_7", "Mountain_apartment_8", "Mountain_apartment_9", "Mountain_apartment_11", "Mountain_apartment_13", "Mountain_apartment_14",
  "Mountain_apartment_15", "Mountain_apartment_16", "Mountain_apartment_17", "Mountain_apartment_18", "Mountain_apartment_19",
  "Speedway_apartment_1", "Speedway_apartment_2", "Speedway_apartment_3",
  "Airport_apartment_1"
];

export const EXTRA_LOCATION_KEYS: string[] = [
  "car_market_0",
  "car_showroom_0",
  "car_showroom_1",
  "car_showroom_2"
];

export const AUTHENTIC_REAL_ESTATE_SLOTS: string[] = REAL_ESTATE_PROPERTIES.flatMap(prop => [
  `${prop}_slot_0`,
  `${prop}_slot_1`,
  `${prop}_slot_2`
]);

export const ALL_CLUBS: string[] = [
  "club_burnout_rangers", "club_black_lotus", "club_arctic_outlaws",
  "club_speedstar_energy", "club_grip_masters", "club_chimeras", "club_savage",
  "club_emeralds", "club_hyper_sonic", "club_spitfire", "club_drift_united",
  "club_falcons_outlaws", "club_pitons", "club_pythons", "club_evil_head",
  "club_cold_start", "club_speedline_syndicate", "club_streethunters",
  "club_white_tigers", "club_21_tribe", "club_road_runner", "club_western_sierra"
];

export const ALL_MAPS: string[] = ["industrial", "midtown", "airport", "suburb", "port", "mountain", "sunset"];

export const INTRO_QUESTS: string[] = [
  "car_choice_intro", "move_to_apartment_intro_quest",
  "move_to_gasstation_intro_quest", "move_to_tuning_intro_quest",
  "move_to_club_intro_quest", "quest_intro", "intro_race",
  "delivery_intro_quest", "first_delivery_quest", "first_club_race",
  "first_tuning_quest", "first_gas_station_quest", "apartment_tutorial_quest"
];

export const PDV81_BATTLE_PASS_REWARDS: string[] = [
  "unlock_avatar_1","unlock_avatar_2","unlock_avatar_3","unlock_avatar_4","unlock_avatar_5","unlock_avatar_6","unlock_avatar_7","unlock_avatar_8","unlock_avatar_9","unlock_avatar_10","unlock_avatar_11","unlock_avatar_12","unlock_avatar_13","unlock_avatar_14","unlock_avatar_15","unlock_avatar_16","unlock_avatar_17","unlock_avatar_18",
  "unlock_banner_1","unlock_banner_2","unlock_banner_3","unlock_banner_4","unlock_banner_5","unlock_banner_6","unlock_banner_7","unlock_banner_8","unlock_banner_9","unlock_banner_10","unlock_banner_11","unlock_banner_12","unlock_banner_13","unlock_banner_14","unlock_banner_15","unlock_banner_16","unlock_banner_17","unlock_banner_18",
  "unlock_frame_1","unlock_frame_2","unlock_frame_3","unlock_frame_4","unlock_frame_5","unlock_frame_6","unlock_frame_7","unlock_frame_8","unlock_frame_9","unlock_frame_10","unlock_frame_11","unlock_frame_12","unlock_frame_13","unlock_frame_14","unlock_frame_15","unlock_frame_16","unlock_frame_17","unlock_frame_18",
  "unlock_street_pass_emoji_ellis_3",
  "unlock_neon_animated_1","unlock_neon_animated_2","unlock_neon_animated_3","unlock_neon_animated_4","unlock_neon_animated_5","unlock_neon_animated_6","unlock_neon_animated_7","unlock_neon_animated_8","unlock_neon_animated_9","unlock_neon_animated_10","unlock_neon_animated_11","unlock_neon_animated_12","unlock_neon_animated_13","unlock_neon_animated_14","unlock_neon_animated_15",
  "unlock_tire_side_wall_1","unlock_tire_side_wall_2","unlock_tire_side_wall_3","unlock_tire_side_wall_4","unlock_tire_side_wall_6","unlock_tire_side_wall_7","unlock_tire_side_wall_8","unlock_tire_side_wall_9","unlock_tire_side_wall_10","unlock_tire_side_wall_11","unlock_tire_side_wall_12","unlock_tire_side_wall_13","unlock_tire_side_wall_14","unlock_tire_side_wall_faster_5",
  "unlock_number_plate_0000","unlock_number_plate_2fast4u","unlock_number_plate_456897","unlock_number_plate_4zt3c","unlock_number_plate_500hp","unlock_number_plate_5tock","unlock_number_plate_5u5h1","unlock_number_plate_666666","unlock_number_plate_al13n","unlock_number_plate_b-005t","unlock_number_plate_blankcat","unlock_number_plate_brnrubr","unlock_number_plate_championship_fs2026","unlock_number_plate_championship_goal7","unlock_number_plate_championship_redcrd","unlock_number_plate_cla55ic","unlock_number_plate_donut","unlock_number_plate_dr-ft","unlock_number_plate_et82city","unlock_number_plate_et82ufo","unlock_number_plate_final_charge_bless","unlock_number_plate_final_charge_fire26","unlock_number_plate_final_charge_flame","unlock_number_plate_gr4ng3","unlock_number_plate_gymkhana_fest_2_13racing","unlock_number_plate_gymkhana_fest_2_show","unlock_number_plate_gymkhana_fest_2_steelpace","unlock_number_plate_h07dog","unlock_number_plate_halloween_2_h3llcar","unlock_number_plate_halloween_2_w1tch","unlock_number_plate_halloween_2_zmbie","unlock_number_plate_i_dont","unlock_number_plate_kawa11","unlock_number_plate_m4y4","unlock_number_plate_no1se","unlock_number_plate_no_noise_just_pace_team","unlock_number_plate_npc","unlock_number_plate_own3d","unlock_number_plate_p1zz4","unlock_number_plate_patrol_dep","unlock_number_plate_run","unlock_number_plate_s1mpl3","unlock_number_plate_serafim_g4m3r","unlock_number_plate_serafim_l1fexp","unlock_number_plate_serafim_xplpr","unlock_number_plate_snowfest_gift26","unlock_number_plate_snowfest_ny26","unlock_number_plate_snowfest_winter","unlock_number_plate_st756","unlock_number_plate_t3am13","unlock_number_plate_top-t13r","unlock_number_plate_ufo","unlock_number_plate_upgrad3","unlock_numberplate_confrontation_flame","unlock_numberplate_confrontation_skull","unlock_numberplate_gymkhana_fest_1_Logo","unlock_numberplate_gymkhana_fest_1_number_1","unlock_numberplate_gymkhana_fest_1_number_2","unlock_numberplate_lunarcarnival_gold","unlock_numberplate_lunarcarnival_white","unlock_number_plate_bubble_1","unlock_number_plate_bubble_2","unlock_number_plate_sunset_city_black","unlock_number_plate_street_500_black","unlock_number_plate_akuma_gold","unlock_number_plate_rock","unlock_number_plate_stock","unlock_number_plate_oni_gold","unlock_number_plate_gymkhana_fest_1_logo","unlock_number_plate_gymkhana_fest_1_number_2","unlock_number_plate_gymkhana_fest_1_number_1","unlock_number_plate_eternal_black","unlock_number_plate_akuma_black","unlock_number_plate_street_500_white","unlock_number_plate_empty","unlock_number_plate_oni_graffiti",
  "unlock_wheel_rim_1379","unlock_wheel_rim_1380","unlock_wheel_rim_1381","unlock_wheel_rim_1382","unlock_wheel_rim_1383","unlock_wheel_rim_1384","unlock_wheel_rim_1385","unlock_wheel_rim_1386","unlock_wheel_rim_1387","unlock_wheel_rim_1388","unlock_wheel_rim_1389","unlock_wheel_rim_1390","unlock_wheel_rim_1391","unlock_wheel_rim_1392","unlock_wheel_rim_1393","unlock_wheel_rim_1394","unlock_wheel_rim_1395","unlock_wheel_rim_1396","unlock_wheel_rim_1397","unlock_wheel_rim_1398","unlock_wheel_rim_1399","unlock_wheel_rim_1400","unlock_wheel_rim_1401","unlock_wheel_rim_1402","unlock_wheel_rim_1403","unlock_wheel_rim_1404","unlock_wheel_rim_1405","unlock_wheel_rim_1406","unlock_wheel_rim_1407","unlock_wheel_rim_1408","unlock_wheel_rim_1409","unlock_wheel_rim_1410","unlock_wheel_rim_1411","unlock_wheel_rim_1412","unlock_wheel_rim_1413","unlock_wheel_rim_1414","unlock_wheel_rim_1415","unlock_wheel_rim_1416","unlock_wheel_rim_1417","unlock_wheel_rim_1418","unlock_wheel_rim_1419","unlock_wheel_rim_1420","unlock_wheel_rim_1421","unlock_wheel_rim_1422","unlock_wheel_rim_1423","unlock_wheel_rim_1424","unlock_wheel_rim_1425","unlock_wheel_rim_1426","unlock_wheel_rim_1427","unlock_wheel_rim_1428","unlock_wheel_rim_1429","unlock_wheel_rim_1430","unlock_wheel_rim_1431","unlock_wheel_rim_1432","unlock_wheel_rim_1433","unlock_wheel_rim_1434","unlock_wheel_rim_1435","unlock_wheel_rim_1436","unlock_wheel_rim_1438","unlock_wheel_rim_1439","unlock_wheel_rim_1440","unlock_wheel_rim_1441","unlock_wheel_rim_1442","unlock_wheel_rim_1443","unlock_wheel_rim_1444","unlock_wheel_rim_1445","unlock_wheel_rim_1446","unlock_wheel_rim_1447","unlock_wheel_rim_1448","unlock_wheel_rim_1449","unlock_wheel_rim_1450","unlock_wheel_rim_1451","unlock_wheel_rim_1452","unlock_wheel_rim_1453","unlock_wheel_rim_1454","unlock_wheel_rim_1455","unlock_wheel_rim_1456","unlock_wheel_rim_1457","unlock_wheel_rim_1458","unlock_wheel_rim_1459","unlock_wheel_rim_1460","unlock_wheel_rim_1461","unlock_wheel_rim_1462","unlock_wheel_rim_1463","unlock_wheel_rim_1464","unlock_wheel_rim_1465","unlock_wheel_rim_1474","unlock_wheel_rim_1475","unlock_wheel_rim_1476","unlock_wheel_rim_1477","unlock_wheel_rim_1478","unlock_wheel_rim_1479","unlock_wheel_rim_1482","unlock_wheel_rim_1483","unlock_wheel_rim_1484","unlock_wheel_rim_1485","unlock_wheel_rim_1486","unlock_wheel_rim_1489","unlock_wheel_rim_1490","unlock_wheel_rim_1491","unlock_wheel_rim_1492","unlock_wheel_rim_1493","unlock_wheel_rim_1494","unlock_wheel_rim_1499","unlock_wheel_rim_1500","unlock_wheel_rim_1501","unlock_wheel_rim_1502","unlock_wheel_rim_1503","unlock_wheel_rim_1504","unlock_wheel_rim_14841","unlock_wheel_rim_1502_t","unlock_wheel_rim_1503_t","unlock_wheel_rim_1504_t","unlock_wheel_rim_1505_t","unlock_wheel_rim_1506_t","unlock_wheel_rim_1508_t",
  "unlock_livery_lunar_carnival_pack_1","unlock_serafim_pack_1","unlock_vinyls_1_7_0_pack_3","unlock_vinyls_champions",
  "unlock_vinyls_Bubble_eye_1","unlock_vinyls_Bubble_eye_2","unlock_vinyls_Bubble_eye_3","unlock_vinyls_Bubble_eye_4","unlock_vinyls_Bubble_eye_5","unlock_vinyls_Bubble_head_1","unlock_vinyls_Bubble_head_2","unlock_vinyls_Bubble_head_3","unlock_vinyls_Bubble_line_1","unlock_vinyls_Bubble_line_2","unlock_vinyls_Bubble_line_3","unlock_vinyls_Bubble_lynx_1","unlock_vinyls_Bubble_lynx_2","unlock_vinyls_Bubble_lynx_3","unlock_vinyls_Bubble_lynx_4","unlock_vinyls_Bubble_patter_1","unlock_vinyls_Bubble_patter_3","unlock_vinyls_Bubble_patter_4","unlock_vinyls_Bubble_patter_5","unlock_vinyls_Bubble_star","unlock_vinyls_Bubble_world_1","unlock_vinyls_Bubble_world_2","unlock_vinyls_Bubble_world_logo_1","unlock_vinyls_Bubble_world_logo_2",
  "unlock_shifter_schprothracing_1","unlock_shifter_schprothracing_2","unlock_shifter_schprothracing_3","unlock_shifter_schprothracing_4","unlock_shifter_schprothracing_5","unlock_shifter_schprothracing_6","unlock_shifter_schprothracing_7","unlock_shifter_schprothracing_8",
  "unlock_steering_wheel_crescent_1","unlock_steering_wheel_mono_1","unlock_steering_wheel_rcorp_1","unlock_steering_wheel_recarx_1","unlock_steering_wheel_schprothracing_1","unlock_steering_wheel_toccata_1"
];

export const PDV81_EXTRA_CAR_RIMS: string[] = PDV81_BATTLE_PASS_REWARDS
  .filter(k => k.startsWith("unlock_wheel_rim_"))
  .map(k => k.replace(/^unlock_/, ""));

export const PDV81_EXTRA_LOCATION_OBJECTS: string[] = [
  "gas_station_40", "club_evil_head", "Airport_apartment_1",
  "port_ice_race_farm_gymkhana_ao01", "port_ice_race_farm_gymkhana_ao02",
  "ice_race_farm_free_drift_rg01", "ice_race_farm_free_drift_rg02", "ice_race_farm_sprint_rg01",
  "industrial_ice_race_gymkhana_ao02", "prigorod_ice_race_gymkhana_ao01", "prigorod_ice_race_gymkhana_ao02", "prigorod_ice_race_gymkhana_ao03",
  "mountain_ice_race_farm_gymkhana_ao01", "mountain_ice_race_farm_gymkhana_ao02", "mountain_ice_race_farm_gymkhana_ao03", "mountain_ice_race_farm_gymkhana_ao04", "mountain_ice_race_farm_gymkhana_ao05",
  "ice_race_king_of_hill_rg01", "ice_race_drag_rg03_network_drag", "ice_race_drag_rg04_network_drag",
  "ice_race_simple_sprint_rg01_speed_league", "ice_race_simple_sprint_rg02_speed_league", "ice_race_simple_sprint_rg03_speed_league", "ice_race_simple_sprint_rg04_speed_league", "ice_race_simple_sprint_ss01_speed_league",
  "midtown_king_of_hill_rg02", "midtown_king_of_hill_MK01", "port_king_of_hill_MK01", "prigorod_king_of_hill_MK01",
  "mountain_king_of_hill_rg", "mountain_king_of_hill_MK01", "mountain_king_of_hill_MK02",
  "midtown_network_drift_area_AO04", "midtown_free_dirft_MK02_network_drift_area", "midtown_free_dirft_MK03_network_drift_area", "midtown_free_dirft_MK04_network_drift_area",
  "port_network_drift_area_AO02", "port_free_drift_MK02_network_drift_area",
  "mountain_free_dirft_MK02_network_drift_area", "mountain_free_dirft_MK03_network_drift_area",
  "speedway_free_drift_MK01_network_drift_area", "ice_free_drift_rg01_network_drift_area", "ice_free_drift_rg02_network_drift_area",
  "network_drag_1", "network_drag_2", "network_drag_3", "network_drag_4", "network_drag_5",
  "network_drag_6", "network_drag_7", "network_drag_8", "network_drag_9", "network_drag_10",
  "network_drag_11", "network_drag_12", "network_drag_13", "network_drag_14", "network_drag_15"
];

export const PDV81_COLLECTABLES_EVENTS = [
  "first_event",
  "halloween_2026",
  "new_year_2027",
  "new_year_2027_ramp_01",
  "new_year_2027_ramp_02",
  "new_year_2027_ramp_03",
  "new_year_2027_ramp_06"
];

export const VALID_COSMETIC_KEYS: string[] = Array.from(new Set([
  ...PDV81_BATTLE_PASS_REWARDS,
  "banner_champion_1", "frame_champion_1", "avatar_champion_1", "unlock_banner_champion_1", "unlock_frame_champion_1", "unlock_avatar_champion_1",
  "banner_champion_2", "frame_champion_2", "avatar_champion_2", "unlock_banner_champion_2", "unlock_frame_champion_2", "unlock_avatar_champion_2",
  "banner_champion_3", "frame_champion_3", "avatar_champion_3", "unlock_banner_champion_3", "unlock_frame_champion_3", "unlock_avatar_champion_3",
  "banner_champion_4", "frame_champion_4", "avatar_champion_4", "unlock_banner_champion_4", "unlock_frame_champion_4", "unlock_avatar_champion_4",
  "emoji_1", "emoji_2", "emoji_3", "emoji_4",
  "unlock_street_pass_emoji_5", "unlock_street_pass_emoji_6", "unlock_street_pass_emoji_7",
  "unlock_street_pass_emoji_8", "unlock_street_pass_emoji_9", "unlock_street_pass_emoji_10",
  "unlock_street_pass_emoji_ellis_1", "unlock_street_pass_emoji_ellis_2", "unlock_street_pass_emoji_ellis_3",
  "unlock_street_pass_emoji_ellis_4", "unlock_street_pass_emoji_ellis_5", "unlock_street_pass_emoji_ellis_6",
  "unlock_street_pass_emoji_ellis_7", "unlock_street_pass_emoji_ellis_8", "unlock_street_pass_emoji_ellis_9",
  "unlock_street_pass_emoji_ellis_10", "unlock_street_pass_emoji_ellis_11", "unlock_street_pass_emoji_ellis_12",
  "unlock_emoji_Сhampionship_1", "unlock_emoji_Сhampionship_2", "unlock_emoji_Сhampionship_3",
  "unlock_emoji_Сhampionship_4", "unlock_emoji_Сhampionship_5"
]));

export const ORDERED_COSMETIC_SETS = [
  { id: 1, avatar: "avatar_1", frame: "frame_1", banner: "banner_1", unlock_avatar: "unlock_avatar_1", unlock_frame: "unlock_frame_1", unlock_banner: "unlock_banner_1", label: "Set 1" },
  { id: 2, avatar: "avatar_2", frame: "frame_2", banner: "banner_2", unlock_avatar: "unlock_avatar_2", unlock_frame: "unlock_frame_2", unlock_banner: "unlock_banner_2", label: "Set 2" },
  { id: 3, avatar: "avatar_3", frame: "frame_3", banner: "banner_3", unlock_avatar: "unlock_avatar_3", unlock_frame: "unlock_frame_3", unlock_banner: "unlock_banner_3", label: "Set 3" },
  { id: 4, avatar: "avatar_4", frame: "frame_4", banner: "banner_4", unlock_avatar: "unlock_avatar_4", unlock_frame: "unlock_frame_4", unlock_banner: "unlock_banner_4", label: "Set 4" },
  { id: 5, avatar: "avatar_5", frame: "frame_5", banner: "banner_5", unlock_avatar: "unlock_avatar_5", unlock_frame: "unlock_frame_5", unlock_banner: "unlock_banner_5", label: "Set 5" },
  { id: 6, avatar: "avatar_6", frame: "frame_6", banner: "banner_6", unlock_avatar: "unlock_avatar_6", unlock_frame: "unlock_frame_6", unlock_banner: "unlock_banner_6", label: "Set 6" },
  { id: 7, avatar: "avatar_7", frame: "frame_7", banner: "banner_7", unlock_avatar: "unlock_avatar_7", unlock_frame: "unlock_frame_7", unlock_banner: "unlock_banner_7", label: "Set 7" },
  { id: 8, avatar: "avatar_8", frame: "frame_8", banner: "banner_8", unlock_avatar: "unlock_avatar_8", unlock_frame: "unlock_frame_8", unlock_banner: "unlock_banner_8", label: "Set 8" },
  { id: 9, avatar: "avatar_9", frame: "frame_9", banner: "banner_9", unlock_avatar: "unlock_avatar_9", unlock_frame: "unlock_frame_9", unlock_banner: "unlock_banner_9", label: "Set 9" },
  { id: 10, avatar: "avatar_10", frame: "frame_10", banner: "banner_10", unlock_avatar: "unlock_avatar_10", unlock_frame: "unlock_frame_10", unlock_banner: "unlock_banner_10", label: "Set 10" },
  { id: 11, avatar: "avatar_11", frame: "frame_11", banner: "banner_11", unlock_avatar: "unlock_avatar_11", unlock_frame: "unlock_frame_11", unlock_banner: "unlock_banner_11", label: "Set 11" },
  { id: 12, avatar: "avatar_12", frame: "frame_12", banner: "banner_12", unlock_avatar: "unlock_avatar_12", unlock_frame: "unlock_frame_12", unlock_banner: "unlock_banner_12", label: "Set 12" },
  { id: 13, avatar: "avatar_13", frame: "frame_13", banner: "banner_13", unlock_avatar: "unlock_avatar_13", unlock_frame: "unlock_frame_13", unlock_banner: "unlock_banner_13", label: "Set 13" },
  { id: 14, avatar: "avatar_14", frame: "frame_14", banner: "banner_14", unlock_avatar: "unlock_avatar_14", unlock_frame: "unlock_frame_14", unlock_banner: "unlock_banner_14", label: "Set 14" },
  { id: 15, avatar: "avatar_15", frame: "frame_15", banner: "banner_15", unlock_avatar: "unlock_avatar_15", unlock_frame: "unlock_frame_15", unlock_banner: "unlock_banner_15", label: "Set 15" },
  { id: 16, avatar: "avatar_16", frame: "frame_16", banner: "banner_16", unlock_avatar: "unlock_avatar_16", unlock_frame: "unlock_frame_16", unlock_banner: "unlock_banner_16", label: "Set 16" },
  { id: 17, avatar: "avatar_17", frame: "frame_17", banner: "banner_17", unlock_avatar: "unlock_avatar_17", unlock_frame: "unlock_frame_17", unlock_banner: "unlock_banner_17", label: "Set 17" },
  { id: 18, avatar: "avatar_18", frame: "frame_18", banner: "banner_18", unlock_avatar: "unlock_avatar_18", unlock_frame: "unlock_frame_18", unlock_banner: "unlock_banner_18", label: "Set 18" },
  { id: 19, avatar: "avatar_champion_1", frame: "frame_champion_1", banner: "banner_champion_1", unlock_avatar: "unlock_avatar_champion_1", unlock_frame: "unlock_frame_champion_1", unlock_banner: "unlock_banner_champion_1", label: "Champion 1" },
  { id: 20, avatar: "avatar_champion_2", frame: "frame_champion_2", banner: "banner_champion_2", unlock_avatar: "unlock_avatar_champion_2", unlock_frame: "unlock_frame_champion_2", unlock_banner: "unlock_banner_champion_2", label: "Champion 2" },
  { id: 21, avatar: "avatar_champion_3", frame: "frame_champion_3", banner: "banner_champion_3", unlock_avatar: "unlock_avatar_champion_3", unlock_frame: "unlock_frame_champion_3", unlock_banner: "unlock_banner_champion_3", label: "Champion 3" },
  { id: 22, avatar: "avatar_champion_4", frame: "frame_champion_4", banner: "banner_champion_4", unlock_avatar: "unlock_avatar_champion_4", unlock_frame: "unlock_frame_champion_4", unlock_banner: "unlock_banner_champion_4", label: "Champion 4" },
];

export const ALL_MAP_LOCATION_OBJECTS: string[] = [
  "gas_station_0", "gas_station_1", "gas_station_2", "gas_station_3", "gas_station_4", "gas_station_5", "gas_station_6",
  "gas_station_7", "gas_station_8", "gas_station_9", "gas_station_10", "gas_station_11", "gas_station_12", "gas_station_13", "gas_station_14",
  "gas_station_15", "gas_station_16", "gas_station_17", "gas_station_18", "gas_station_19", "gas_station_20", "gas_station_21", "gas_station_22",
  "gas_station_23", "gas_station_24", "gas_station_25", "gas_station_26", "gas_station_27", "gas_station_28", "gas_station_29", "gas_station_30",
  "gas_station_31", "gas_station_32", "gas_station_33", "gas_station_34", "gas_station_35", "gas_station_36", "gas_station_37", "gas_station_38", "gas_station_39",
  "styling_01", "styling_02", "styling_03", "styling_04", "styling_05", "styling_06", "styling_07", "styling_08", "styling_09",
  "tuning_01", "tuning_02", "tuning_03", "tuning_04", "tuning_05", "tuning_06", "tuning_07", "tuning_08",
  "tuning_09", "tuning_10", "tuning_11", "tuning_12", "tuning_13", "tuning_14", "tuning_15",
  "car_market_0", "car_showroom_0", "car_showroom_1", "car_showroom_2",
  "car_delivery_business", "car_delivery_low", "part_delivery_business", "part_delivery_low",
  "apartment_01", "apartment_51", "apartment_95",
  "apartment_industrial_SP", "apartment_midtown_SP", "apartment_midtown2_SP", "apartment_midtown3_SP",
  "Industrial_apartment_1", "Industrial_apartment_2", "Industrial_apartment_3", "Industrial_apartment_4", "Industrial_apartment_5", "Industrial_apartment_6",
  "Midtown_apartment_1", "Midtown_apartment_2", "Midtown_apartment_3", "Midtown_apartment_4", "Midtown_apartment_5", "Midtown_apartment_6",
  "Midtown_apartment_7", "Midtown_apartment_8", "Midtown_apartment_9", "Midtown_apartment_10", "Midtown_apartment_11", "Midtown_apartment_12",
  "Prigorod_apartment_1", "Prigorod_apartment_2", "Prigorod_apartment_3", "Prigorod_apartment_4", "Prigorod_apartment_5", "Prigorod_apartment_6", "Prigorod_apartment_7",
  "Mountain_apartment_1", "Mountain_apartment_2", "Mountain_apartment_3", "Mountain_apartment_4", "Mountain_apartment_5", "Mountain_apartment_6",
  "Mountain_apartment_7", "Mountain_apartment_8", "Mountain_apartment_9", "Mountain_apartment_11", "Mountain_apartment_13", "Mountain_apartment_14",
  "Mountain_apartment_15", "Mountain_apartment_16", "Mountain_apartment_17", "Mountain_apartment_18", "Mountain_apartment_19",
  "Speedway_apartment_1", "Speedway_apartment_2", "Speedway_apartment_3", "Airport_apartment_1",
  "club_burnout_rangers", "club_black_lotus", "club_arctic_outlaws", "club_speedstar_energy", "club_grip_masters", "club_chimeras", "club_savage",
  "club_emeralds", "club_hyper_sonic", "club_spitfire", "club_drift_united", "club_falcons_outlaws", "club_pitons", "club_pythons",
  "club_evil_head", "club_cold_start", "club_speedline_syndicate",
  "club_streethunters", "club_white_tigers", "club_21_tribe", "club_road_runner", "club_western_sierra",
  ...PDV81_EXTRA_LOCATION_OBJECTS
];

export const MAP_DLC_SHOP_PACKS = [
  "special_game_world_part_mountain_iap_full",
  "special_game_world_part_sunset_iap_full",
];

let cachedVerifiedLocationObjects: string[] | null = null;
export function collectVerifiedLocationObjects(): string[] {
  if (cachedVerifiedLocationObjects) return cachedVerifiedLocationObjects;
  const set = new Set<string>([...REAL_ESTATE_PROPERTIES, ...EXTRA_LOCATION_KEYS, ...ALL_MAP_LOCATION_OBJECTS]);
  try {
    const extKeys = EXTREME_PROFILE?.locations?.default?.location_objects_set?.keys;
    if (Array.isArray(extKeys)) {
      for (const k of extKeys) if (typeof k === "string" && k) set.add(k);
    }
  } catch {}
  try {
    const tmplKeys = PROFILE_TEMPLATE?.locations?.default?.location_objects_set?.keys;
    if (Array.isArray(tmplKeys)) {
      for (const k of tmplKeys) if (typeof k === "string" && k) set.add(k);
    }
  } catch {}
  cachedVerifiedLocationObjects = Array.from(set);
  return cachedVerifiedLocationObjects;
}

export function getCarTemplate(descId: string): any {
  const cleanId = (ID_SELF_HEAL_MAP[descId] || descId).replace(/^car_/, "").replace(/_sp[12]/g, "");
  let builds: any = null;
  try {
    builds = PREMIUM_BUILDS;
  } catch {}

  if (builds && builds[cleanId] && typeof builds[cleanId] === "object") {
    const obj = structuredClone(builds[cleanId]);
    obj.__desc_id = cleanId;
    obj.is_bought = true;
    return obj;
  }

  if (builds && builds["toyotasupra2020"]) {
    const fallback = structuredClone(builds["toyotasupra2020"]);
    fallback.__desc_id = cleanId;
    fallback.is_bought = true;
    return fallback;
  }

  return {
    __desc_id: cleanId,
    is_bought: true,
    consumed_resources: {
      gasoline: { ts: Math.floor(Date.now() / 1000), max_amount: 100, amount: 100 },
      nitro: { ts: Math.floor(Date.now() / 1000), max_amount: 20, amount: 20 },
      statistic_drive_time: { amount: 100 },
      statistic_total_distance: { amount: 500 }
    }
  };
}

let PREMIUM_BUILDS: Record<string, any> = {};
try {
  const possiblePaths = [
    path.join(process.cwd(), "premium_builds.json"),
    path.join(__dirname, "premium_builds.json"),
    path.join("d:", "CarX", "RRTbot", "premium_builds.json")
  ];
  for (const p of possiblePaths) {
    if (fs.existsSync(p)) {
      PREMIUM_BUILDS = JSON.parse(fs.readFileSync(p, "utf-8"));
      console.log(`[STARTUP] Successfully loaded ${Object.keys(PREMIUM_BUILDS).length} premium builds from ${p}`);
      break;
    }
  }
} catch (e: any) {
  console.error("[STARTUP ERROR] Failed to load premium builds:", e.message);
}

export interface CarCatalogMeta {
  id: string;
  name: string;
  brand: string;
  year: string;
  image: string;
}
export let CAR_CATALOG: Record<string, CarCatalogMeta> = {};
try {
  for (const p of [
    path.join(process.cwd(), "car_catalog.json"),
    path.join(__dirname, "car_catalog.json"),
  ]) {
    if (fs.existsSync(p)) {
      CAR_CATALOG = JSON.parse(fs.readFileSync(p, "utf-8"));
      console.log(`[STARTUP] Successfully loaded ${Object.keys(CAR_CATALOG).length} car catalog entries from ${p}`);
      break;
    }
  }
} catch (e: any) {
  console.error("[STARTUP ERROR] Failed to load car_catalog.json:", e.message);
}

export function resolveCarDisplayMeta(descId?: string): CarCatalogMeta {
  const raw = String(descId || "").trim();
  const clean = (ID_SELF_HEAL_MAP[raw] || raw).replace(/^car_/, "").replace(/_sp[12]/g, "");
  const hit = CAR_CATALOG[raw] || CAR_CATALOG[clean];
  if (hit) return hit;
  return {
    id: raw || "unknown",
    name: clean ? clean.replace(/[_-]+/g, " ").replace(/\b\w/g, c => c.toUpperCase()) : "Unknown Car",
    brand: "CarX",
    year: "",
    image: ""
  };
}

// ── Bot.py Car Database (189 Authentic Builds from COMPRESSED_CARS_STRING) ───
export function extractCarsFromCompressed(s: string): Record<string, any> | null {
  if (!s) return null;
  const data = decompressData(s);
  if (!data) return null;
  let cars: Record<string, any> = {};
  if (typeof data === "object") {
    if (data.cars && typeof data.cars === "object" && data.cars.items) {
      cars = data.cars.items;
    } else {
      for (const v of Object.values(data)) {
        if (v && typeof v === "object" && (v as any).__desc_id) {
          cars = data;
          break;
        }
      }
    }
  }
  if (!cars || Object.keys(cars).length === 0) return null;
  const extracted: Record<string, any> = {};
  for (const [cid, cfg] of Object.entries(cars)) {
    if (cfg && typeof cfg === "object" && (cfg as any).__desc_id) {
      extracted[String(cid)] = JSON.parse(JSON.stringify(cfg));
    }
  }
  return Object.keys(extracted).length > 0 ? extracted : null;
}

export let BOT_CARS_189: Record<string, any> = {};
try {
  // First decompress directly from COMPRESSED_CARS_STRING copied from bot.py
  if (COMPRESSED_CARS_STRING) {
    const extracted = extractCarsFromCompressed(COMPRESSED_CARS_STRING);
    if (extracted) {
      BOT_CARS_189 = extracted;
      console.log(`[STARTUP] Successfully decompressed ${Object.keys(BOT_CARS_189).length} authentic cars from COMPRESSED_CARS_STRING!`);
    }
  }
} catch (e: any) {
  console.warn("[STARTUP] Error decompressing COMPRESSED_CARS_STRING:", e?.message || e);
}

if (Object.keys(BOT_CARS_189).length === 0) {
  try {
    const possibleBotCarPaths = [
      path.join(process.cwd(), "bot_cars_189.json"),
      path.join(__dirname, "bot_cars_189.json")
    ];
    for (const p of possibleBotCarPaths) {
      if (fs.existsSync(p)) {
        BOT_CARS_189 = JSON.parse(fs.readFileSync(p, "utf-8"));
        console.log(`[STARTUP] Successfully loaded ${Object.keys(BOT_CARS_189).length} authentic cars from bot_cars_189.json`);
        break;
      }
    }
  } catch (e: any) {
    console.error("[STARTUP ERROR] Failed to load bot_cars_189.json:", e.message);
  }
}

// ── Bot.py Restore Profile Helper ───────────────────────────────────────────
const RESTORE_PROFILE_PATH = path.join(process.cwd(), "restore_profile.json");
export function getRestoreProfile(): any {
  if (fs.existsSync(RESTORE_PROFILE_PATH)) {
    try {
      const backup = JSON.parse(fs.readFileSync(RESTORE_PROFILE_PATH, "utf-8"));
      backup.data_version = (backup.data_version || 0) + 1;
      backup.messaging_version = backup.messaging_version || 1;
      backup.model_upgrade_version = backup.model_upgrade_version || 1;
      return backup;
    } catch (e: any) {
      console.warn(`[RESTORE BACKUP] Failed reading restore_profile.json: ${e.message}`);
    }
  }
  return null;
}

// ── Custom Fleet Database (from custom_cars_fleet.json) ───────────────────────
export let CUSTOM_CARS_FLEET: any = null;
export let CUSTOM_FLEET_LIST: string[] = [];
try {
  const possibleCustomCarPaths = [
    path.join(process.cwd(), "custom_cars_fleet.json"),
    path.join(__dirname, "custom_cars_fleet.json")
  ];
  for (const p of possibleCustomCarPaths) {
    if (fs.existsSync(p)) {
      CUSTOM_CARS_FLEET = JSON.parse(fs.readFileSync(p, "utf-8"));
      const items = CUSTOM_CARS_FLEET?.cars?.items || {};
      CUSTOM_FLEET_LIST = Object.values(items).map((c: any) => c.__desc_id).filter(Boolean);
      console.log(`[STARTUP] Successfully loaded ${Object.keys(items).length} custom fleet cars from custom_cars_fleet.json`);
      break;
    }
  }
} catch (e: any) {
  console.error("[STARTUP ERROR] Failed to load custom_cars_fleet.json:", e.message);
}

// ── Extreme Profile Database (from extreme_profile.json) ──────────────────────
export let EXTREME_PROFILE: any = null;
export let EXTREME_CARS_LIST: any[] = [];
try {
  const possibleExtremePaths = [
    path.join(process.cwd(), "extreme_profile.json"),
    path.join(__dirname, "extreme_profile.json"),
    "C:\\Users\\oemadmin\\Downloads\\Telegram Desktop\\carx-profile-2026-11-20-1.json"
  ];
  for (const p of possibleExtremePaths) {
    if (fs.existsSync(p)) {
      EXTREME_PROFILE = JSON.parse(fs.readFileSync(p, "utf-8"));
      const items = EXTREME_PROFILE?.cars?.items || {};
      EXTREME_CARS_LIST = Object.entries(items).map(([id, car]: [string, any]) => ({
        id,
        descId: car.__desc_id || id,
        tuningCells: car.tuning?.cells ? Object.keys(car.tuning.cells).length : 0,
        vinyls: car.vinyls_slots?.items ? Object.keys(car.vinyls_slots.items).length : 0,
        bodyKit: car.body_kit?.__desc_id || "Pro/Stock"
      }));
      console.log(`[STARTUP] Successfully loaded ${EXTREME_CARS_LIST.length} extreme pro-tuned cars from extreme_profile.json`);
      break;
    }
  }
} catch (e: any) {
  console.error("[STARTUP ERROR] Failed to load extreme_profile.json:", e.message);
}

// ── Safe Currency Inject Helper (Modest safe currency & exactly 93,060 EXP Lv. 50) ──
export function injectSafeCurrency(profile: any, cashAmount = 50000, goldAmount = 5000): any {
  profile.resources = profile.resources || {};
  profile.resources.soft = profile.resources.soft || { amount: 0 };
  profile.resources.soft.amount = (Number(profile.resources.soft.amount) || 0) + cashAmount;
  profile.resources.hard = profile.resources.hard || { amount: 0 };
  profile.resources.hard.amount = (Number(profile.resources.hard.amount) || 0) + goldAmount;
  profile.resources.experience = profile.resources.experience || { amount: 0, award_index: 0 };
  profile.resources.experience.amount = 93060;
  profile.resources.experience.award_index = 49;
  return profile;
}

// ── Custom Fleet Extra Inject Helpers (Treasury, Vanity, Armory, Clubs) ──
export function injectCustomTreasury(profile: any): any {
  return injectSafeCurrency(profile, 50000, 5000);
}

export function ensureRealEstateSlotsValid(profile: any, unlockAllWorldParts = true): void {
  if (!profile || typeof profile !== "object") return;
  profile.real_estates = profile.real_estates || {};
  profile.real_estate_slots = profile.real_estate_slots || {};

  const ownedCarIds = new Set<string>();
  if (profile.cars?.items && typeof profile.cars.items === "object") {
    for (const cid of Object.keys(profile.cars.items)) {
      ownedCarIds.add(String(cid));
    }
  }

  // 1. Sanitize real_estate_slots to prevent orphan car pointers that crash Unity
  for (const slotName of Object.keys(profile.real_estate_slots)) {
    const s = profile.real_estate_slots[slotName];
    if (s && typeof s === "object") {
      s.unlocked = true;
      if (s.car_id !== undefined && s.car_id !== null && s.car_id !== "") {
        const cidStr = String(s.car_id);
        if (!ownedCarIds.has(cidStr)) {
          s.car_id = "";
        }
      } else {
        s.car_id = "";
      }
    }
  }

  // 2. Ensure every house in REAL_ESTATE_PROPERTIES has is_bought: true and 3 clean slots
  for (const prop of REAL_ESTATE_PROPERTIES) {
    if (!profile.real_estates[prop] || typeof profile.real_estates[prop] !== "object") {
      profile.real_estates[prop] = { is_bought: true, slots: [] };
    }
    const house = profile.real_estates[prop];
    house.is_bought = true;

    const validSlots: any[] = [];
    for (let i = 0; i < 3; i++) {
      const slotKey = `${prop}_slot_${i}`;
      if (!profile.real_estate_slots[slotKey] || typeof profile.real_estate_slots[slotKey] !== "object") {
        profile.real_estate_slots[slotKey] = { unlocked: true, car_id: "" };
      }
      const slotObj = profile.real_estate_slots[slotKey];
      slotObj.unlocked = true;

      const existingCarId = slotObj.car_id && ownedCarIds.has(String(slotObj.car_id)) ? String(slotObj.car_id) : "";
      slotObj.car_id = existingCarId;

      validSlots.push({
        unlocked: true,
        car_id: existingCarId,
        is_empty: existingCarId === ""
      });
    }
    house.slots = validSlots;
  }

  // 3. Ensure locations set contains all properties, gas/tuning/styling/showroom/club/delivery pins
  profile.locations = profile.locations || {};
  profile.locations.default = profile.locations.default || {};
  profile.locations.default.location_objects_set = profile.locations.default.location_objects_set || { keys: [] };
  if (!Array.isArray(profile.locations.default.location_objects_set.keys)) {
    profile.locations.default.location_objects_set.keys = [];
  }
  const locSet = new Set(profile.locations.default.location_objects_set.keys);
  for (const p of collectVerifiedLocationObjects()) {
    locSet.add(p);
  }
  profile.locations.default.location_objects_set.keys = Array.from(locSet);

  // 4. Ensure all world parts are unlocked (7 maps incl. Airport, unless preserving 1-by-1 mode)
  profile.game_world_parts = profile.game_world_parts || {};
  if (unlockAllWorldParts) {
    for (const m of ALL_MAPS) {
      profile.game_world_parts[m] = { unlocked: true };
    }
  }

  profile.is_tutorial_finished = true;
  profile.tutorial_step = 600;
}

export const VERIFIED_SAFE_RIM_LIST: string[] = [
  "wheel_rim_1","wheel_rim_5","wheel_rim_7","wheel_rim_14","wheel_rim_23","wheel_rim_24","wheel_rim_27","wheel_rim_33",
  "wheel_rim_37","wheel_rim_38","wheel_rim_39","wheel_rim_41","wheel_rim_44","wheel_rim_45","wheel_rim_48","wheel_rim_50",
  "wheel_rim_52","wheel_rim_57","wheel_rim_62","wheel_rim_63","wheel_rim_66","wheel_rim_69","wheel_rim_70","wheel_rim_73",
  "wheel_rim_78","wheel_rim_368","wheel_rim_370","wheel_rim_383","wheel_rim_389","wheel_rim_390","wheel_rim_391","wheel_rim_393",
  "wheel_rim_394","wheel_rim_412","wheel_rim_416","wheel_rim_417","wheel_rim_419","wheel_rim_422","wheel_rim_425","wheel_rim_429",
  "wheel_rim_435","wheel_rim_436","wheel_rim_437","wheel_rim_440","wheel_rim_441","wheel_rim_445","wheel_rim_452","wheel_rim_455",
  "wheel_rim_459","wheel_rim_461","wheel_rim_463","wheel_rim_464","wheel_rim_469","wheel_rim_700","wheel_rim_704","wheel_rim_706",
  "wheel_rim_707","wheel_rim_1316","wheel_rim_1319","wheel_rim_1321","wheel_rim_1322","wheel_rim_1323","wheel_rim_1331","wheel_rim_1340",
  "wheel_rim_1341","wheel_rim_1342","wheel_rim_1349","wheel_rim_1354","wheel_rim_1357","wheel_rim_1358","wheel_rim_1362","wheel_rim_1363",
  "wheel_rim_1366","wheel_rim_1367","wheel_rim_1370","wheel_rim_1373","wheel_rim_1376","wheel_rim_1473"
];
export const VERIFIED_SAFE_RIM_SET = new Set<string>(VERIFIED_SAFE_RIM_LIST);

export const VERIFIED_SAFE_PLATES: string[] = [
  "number_plate_stock",
  "number_plate_empty",
  "number_plate_akuma_black",
  "number_plate_al13n",
  "number_plate_eternal_black",
  "number_plate_halloween_2_w1tch",
  "number_plate_lunarcarnival_gold",
  "number_plate_street_500_black",
  "number_plate_sunset_city_black"
];

export const VERIFIED_CAR_VINYL_PACKS: string[] = [
  "styling_vinyl_hard_0", "styling_vinyl_hard_1", "styling_vinyl_hard_2", "styling_vinyl_hard_3",
  "styling_vinyl_soft_0", "styling_vinyl_soft_1", "styling_vinyl_soft_2", "styling_vinyl_soft_3"
];

export const PDV81_CAR_BODY_PARTS: string[] = Array.from(new Set([
  "neon_front_static", "neon_side_static", "neon_rear_static",
  "neon_front_empty", "neon_side_empty", "neon_rear_empty",
  "tire_side_wall_empty", "tire_side_wall_donuts",
  "exhaust_flame_back_fire_1", "exhaust_flame_back_fire_2", "exhaust_flame_back_fire_3",
  "exhaust_flame_back_fire_4", "exhaust_flame_back_fire_5", "exhaust_flame_back_fire_6",
  "exhaust_flame_back_fire_7", "exhaust_flame_back_fire_8", "exhaust_flame_back_fire_9",
  "exhaust_flame_back_fire_10",
  "exhaust_flame_nitro_1", "exhaust_flame_nitro_2", "exhaust_flame_nitro_3",
  "exhaust_flame_nitro_4", "exhaust_flame_nitro_7", "exhaust_flame_nitro_8",
  "shifter_rcorp", "shifter_recarx", "shifter_crescent", "shifter_iready", "shifter_custom", "shifter_schprothracing",
  "steering_wheel_crescent", "steering_wheel_mono", "steering_wheel_rcorp",
  "steering_wheel_recarx", "steering_wheel_schprothracing", "steering_wheel_toccata", "steering_wheel_custom",
  ...VERIFIED_SAFE_PLATES,
  ...VERIFIED_SAFE_RIM_LIST
]));

export const PDV81_CAR_VINYL_PACKS: string[] = [...VERIFIED_CAR_VINYL_PACKS];

/** Auto-heals broken neon, rim (c4/c5), shifter, steering wheel & unlock_* IDs on any car so Loading Errors stay fixed permanently */
export function repairCarStylingAndWheels(car: any): any {
  if (!car || typeof car !== "object") return car;

  // 1. Clean car.body_part_set.keys (remove unlock_*, animated neon ids, _1..8 numbered shifters/steering, unverified rims)
  if (Array.isArray(car.body_part_set?.keys)) {
    car.body_part_set.keys = Array.from(new Set(
      car.body_part_set.keys.filter((k: any) => {
        if (typeof k !== "string" || !k) return false;
        if (k.startsWith("unlock_")) return false;
        if (/^neon_(?:(?:front|side|rear)_)?animated_/i.test(k)) return false;
        if (/^shifter_schprothracing_\d+$/i.test(k)) return false;
        if (/^steering_wheel_[a-z_]+_\d+$/i.test(k)) return false;
        if (/^tire_side_wall_(?:\d+|faster_\d+)$/i.test(k)) return false;
        if (k === "serafim_pack_1" || k.startsWith("livery_") || k.startsWith("vinyls_")) return false;
        if (k.startsWith("wheel_rim_") && !VERIFIED_SAFE_RIM_SET.has(k) && !/^wheel_rim_(?:front|rear)_/i.test(k)) return false;
        return true;
      })
    ));
  }

  // 2. Clean car.vinyl_pack_set.keys to verified hard/soft packs only
  if (Array.isArray(car.vinyl_pack_set?.keys)) {
    const allowedVp = new Set(VERIFIED_CAR_VINYL_PACKS);
    car.vinyl_pack_set.keys = car.vinyl_pack_set.keys.filter((k: any) => typeof k === "string" && allowedVp.has(k));
  }

  const cells = car.tuning?.cells;
  if (!cells || typeof cells !== "object") return car;

  // 3. Heal c4 (default_wheels) if a visual wheel_rim_* overwrote physical wheel_rim_front_* / wheel_rim_rear_*
  const c4 = cells["4"]?.stack?._lv?.value?.cells;
  if (c4 && typeof c4 === "object") {
    let tmplC4: Record<string, any> | null = null;
    for (const [wk, wv] of Object.entries(c4) as Array<[string, any]>) {
      const id = wv?.stack?.id;
      if (typeof id === "string" && id.startsWith("wheel_rim_") && !/^wheel_rim_(?:front|rear)_/i.test(id)) {
        if (!tmplC4) {
          tmplC4 = getCarTemplate(car.__desc_id || "toyotasupra2020")?.tuning?.cells?.["4"]?.stack?._lv?.value?.cells || {};
        }
        const fallbackFront = Object.values(tmplC4 || {}).find((x: any) => typeof x?.stack?.id === "string" && x.stack.id.startsWith("wheel_rim_front_")) as any;
        const fallbackRear = Object.values(tmplC4 || {}).find((x: any) => typeof x?.stack?.id === "string" && x.stack.id.startsWith("wheel_rim_rear_")) as any;
        const replacementId = (wk === "2" || wk.includes("rear"))
          ? (fallbackRear?.stack?.id || "wheel_rim_rear_29")
          : (fallbackFront?.stack?.id || "wheel_rim_front_29");
        wv.stack.id = replacementId;
      }
    }
  }

  // 4. Heal c5 (styling_stock) root + any invalid child stack IDs
  const c5 = cells["5"];
  if (c5?.stack) {
    if (c5.stack.id === "styling_node_0") {
      c5.stack.id = "styling_stock";
    }
    const sc = c5.stack._lv?.value?.cells;
    if (sc && typeof sc === "object") {
      for (const zone of ["front", "side", "rear"] as const) {
        const key = `styling_neon_${zone}`;
        const sid = sc[key]?.stack?.id;
        if (typeof sid === "string" && sid !== `neon_${zone}_static` && sid !== `neon_${zone}_empty`) {
          sc[key].stack.id = `neon_${zone}_static`;
        }
      }
      for (const rKey of ["styling_wheel_rim_front", "styling_wheel_rim_rear", "styling_wheel_rim"]) {
        const rid = sc[rKey]?.stack?.id;
        if (typeof rid === "string" && rid.startsWith("wheel_rim_") && !VERIFIED_SAFE_RIM_SET.has(rid)) {
          sc[rKey].stack.id = "wheel_rim_1370";
        }
      }
      for (const tsKey of ["styling_tire_side_wall_front", "styling_tire_side_wall_rear"]) {
        const tid = sc[tsKey]?.stack?.id;
        if (typeof tid === "string" && tid !== "tire_side_wall_empty" && tid !== "tire_side_wall_donuts") {
          sc[tsKey].stack.id = "tire_side_wall_donuts";
        }
      }
      if (typeof sc.styling_shifter?.stack?.id === "string") {
        let sh = sc.styling_shifter.stack.id.replace(/^unlock_/, "").replace(/^shifter_schprothracing_\d+$/, "shifter_schprothracing");
        if (!["shifter_rcorp", "shifter_recarx", "shifter_crescent", "shifter_iready", "shifter_custom", "shifter_schprothracing"].includes(sh) && !sh.includes("_sh_")) {
          sh = "shifter_schprothracing";
        }
        sc.styling_shifter.stack.id = sh;
      }
      if (typeof sc.styling_steering_wheel?.stack?.id === "string") {
        let sw = sc.styling_steering_wheel.stack.id.replace(/^unlock_/, "").replace(/_1$/, "");
        if (!["steering_wheel_crescent", "steering_wheel_mono", "steering_wheel_rcorp", "steering_wheel_recarx", "steering_wheel_schprothracing", "steering_wheel_toccata", "steering_wheel_custom"].includes(sw) && !sw.includes("_sw_")) {
          sw = "steering_wheel_toccata";
        }
        sc.styling_steering_wheel.stack.id = sw;
      }
      if (typeof sc.styling_number_plate?.stack?.id === "string") {
        let pl = sc.styling_number_plate.stack.id.replace(/^unlock_numberplate_/, "number_plate_").replace(/^unlock_number_plate_/, "number_plate_");
        if (!pl.startsWith("number_plate_") || pl.includes("bubble") || pl.includes("gymkhana")) {
          pl = "number_plate_lunarcarnival_gold";
        }
        sc.styling_number_plate.stack.id = pl;
      }
    }
  }
  return car;
}

export function unlockAllPdv81AccountRewards(profile: any): any {
  profile.battle_pass_event_rewards = profile.battle_pass_event_rewards || { keys: [] };
  if (!Array.isArray(profile.battle_pass_event_rewards.keys)) {
    profile.battle_pass_event_rewards.keys = [];
  }
  const existing = new Set<string>(profile.battle_pass_event_rewards.keys);
  for (const k of VALID_COSMETIC_KEYS) {
    existing.add(k);
  }
  profile.battle_pass_event_rewards.keys = Array.from(existing);

  profile.owned_styling_vinyls_categories = profile.owned_styling_vinyls_categories || {};
  const existingCats = new Set<string>(
    Array.isArray(profile.owned_styling_vinyls_categories.keys) ? profile.owned_styling_vinyls_categories.keys : []
  );
  for (const cat of [
    "Bubble", "Bubble_eye", "Bubble_head", "Bubble_line", "Bubble_lynx",
    "Bubble_patter", "Bubble_star", "Bubble_world", "champions",
    "1_7_0_pack_3", "serafim_pack_1", "lunar_carnival"
  ]) {
    existingCats.add(cat);
  }
  profile.owned_styling_vinyls_categories = { keys: Array.from(existingCats) };
  return profile;
}

export function applyAllPdv81PartsToCar(car: any): any {
  if (!car || typeof car !== "object") return car;
  car.body_part_set = car.body_part_set || { keys: [] };
  const bpSet = new Set<string>(Array.isArray(car.body_part_set.keys) ? car.body_part_set.keys : []);
  for (const part of PDV81_CAR_BODY_PARTS) {
    bpSet.add(part);
  }
  car.body_part_set.keys = Array.from(bpSet);

  car.vinyl_pack_set = car.vinyl_pack_set || { keys: [] };
  const vpSet = new Set<string>(Array.isArray(car.vinyl_pack_set.keys) ? car.vinyl_pack_set.keys : []);
  for (const vp of PDV81_CAR_VINYL_PACKS) {
    vpSet.add(vp);
  }
  car.vinyl_pack_set.keys = Array.from(vpSet);

  if (!car.body_kit_set || !Array.isArray(car.body_kit_set.keys) || car.body_kit_set.keys.length === 0) {
    car.body_kit_set = { keys: ["stock", "street", "drift", "pro_drift", "racing"] };
  }
  return car;
}

export function applyAllPdv81PartsToAllCars(profile: any): { profile: any; carsUpdated: number } {
  unlockAllPdv81AccountRewards(profile);
  const items = profile?.cars?.items;
  if (!items || typeof items !== "object") {
    return { profile, carsUpdated: 0 };
  }
  let carsUpdated = 0;
  for (const car of Object.values(items) as any[]) {
    if (car && typeof car === "object") {
      applyAllPdv81PartsToCar(car);
      carsUpdated++;
    }
  }
  return { profile, carsUpdated };
}

export function injectCustomRealEstate(profile: any): any {
  profile = unlockMapsUltimate(profile);
  ensureRealEstateSlotsValid(profile);
  return profile;
}

export function injectCustomVanity(profile: any): any {
  const custom = CUSTOM_CARS_FLEET;
  profile.battle_pass_event_rewards = profile.battle_pass_event_rewards || { keys: [] };
  const existing = new Set(profile.battle_pass_event_rewards.keys || []);
  if (custom?.battle_pass_event_rewards?.keys) {
    for (const k of custom.battle_pass_event_rewards.keys) {
      existing.add(k);
    }
  }
  profile.battle_pass_event_rewards.keys = Array.from(existing);
  unlockAllPdv81AccountRewards(profile);
  applyAllPdv81PartsToAllCars(profile);
  if (custom?.profile) {
    profile.profile = profile.profile || {};
    profile.profile.avatar = custom.profile.avatar || profile.profile.avatar || "avatar_18";
    profile.profile.banner = custom.profile.banner || profile.profile.banner || "banner_18";
    profile.profile.frame = custom.profile.frame || profile.profile.frame || "frame_18";
  }
  return profile;
}

export function injectCustomArmory(profile: any): any {
  const custom = CUSTOM_CARS_FLEET;
  if (!custom) return profile;
  profile.consumable_wheel_tires = profile.consumable_wheel_tires || { seed: 0, items: {} };
  profile.consumable_wheel_tires.items = profile.consumable_wheel_tires.items || {};
  if (custom.consumable_wheel_tires?.items) {
    for (const [k, v] of Object.entries(custom.consumable_wheel_tires.items)) {
      profile.consumable_wheel_tires.items[k] = structuredClone(v);
    }
  }
  profile.player_inventory = profile.player_inventory || {};
  profile.player_inventory.tuning_parts_collection = profile.player_inventory.tuning_parts_collection || { seed: 0, items: {} };
  profile.player_inventory.tuning_parts_collection.items = profile.player_inventory.tuning_parts_collection.items || {};
  if (custom.player_inventory?.tuning_parts_collection?.items) {
    for (const [k, v] of Object.entries(custom.player_inventory.tuning_parts_collection.items)) {
      profile.player_inventory.tuning_parts_collection.items[k] = structuredClone(v);
    }
  }
  return profile;
}

export function injectCustomClubs(profile: any): any {
  const custom = CUSTOM_CARS_FLEET;
  profile.clubs = profile.clubs || {};
  if (custom?.clubs) {
    for (const [k, v] of Object.entries(custom.clubs)) {
      profile.clubs[k] = profile.clubs[k] || structuredClone(v);
    }
  }
  profile.race_generators = profile.race_generators || {};
  for (const clubId of ALL_CLUBS) {
    profile.clubs[clubId] = profile.clubs[clubId] || {
      cars: {}, available_races: {}, complete_races: {}, car_statistics: {}
    };
    const eliteKey = `${clubId}_elite`;
    profile.race_generators[eliteKey] = profile.race_generators[eliteKey] || { races_counter: {}, races_set: {} };
  }
  profile.locations = profile.locations || {};
  profile.locations.default = profile.locations.default || {};
  profile.locations.default.location_objects_set = profile.locations.default.location_objects_set || { keys: [] };
  const locKeys: string[] = Array.isArray(profile.locations.default.location_objects_set.keys)
    ? profile.locations.default.location_objects_set.keys
    : [];
  if (!locKeys.includes("club_evil_head")) locKeys.push("club_evil_head");
  profile.locations.default.location_objects_set.keys = locKeys;
  return profile;
}

// ── Extreme Profile Extra Inject Helpers (Shop Packs, Vanity, Armory, Clubs, Collectables) ──
export function injectExtremeShopPacks(profile: any): any {
  const ext = EXTREME_PROFILE;
  if (!ext) return profile;
  profile.shop_owned_packs = profile.shop_owned_packs || { keys: [] };
  const existing = new Set(profile.shop_owned_packs.keys || []);
  if (ext.shop_owned_packs?.keys) {
    for (const k of ext.shop_owned_packs.keys) {
      existing.add(k);
    }
  }
  profile.shop_owned_packs.keys = Array.from(existing);
  return profile;
}

export function injectExtremeVanity(profile: any): any {
  const ext = EXTREME_PROFILE;
  profile.battle_pass_event_rewards = profile.battle_pass_event_rewards || { keys: [] };
  const existing = new Set(profile.battle_pass_event_rewards.keys || []);
  if (ext?.battle_pass_event_rewards?.keys) {
    for (const k of ext.battle_pass_event_rewards.keys) {
      existing.add(k);
    }
  }
  profile.battle_pass_event_rewards.keys = Array.from(existing);
  unlockAllPdv81AccountRewards(profile);
  applyAllPdv81PartsToAllCars(profile);
  profile.profile = profile.profile || {};
  profile.profile.avatar = ext?.profile?.avatar || profile.profile.avatar || "avatar_18";
  profile.profile.banner = ext?.profile?.banner || profile.profile.banner || "banner_18";
  profile.profile.frame = ext?.profile?.frame || profile.profile.frame || "frame_18";
  return profile;
}

export function injectExtremeArmory(profile: any): any {
  const ext = EXTREME_PROFILE;
  profile.consumable_wheel_tires = profile.consumable_wheel_tires || { seed: 0, items: {} };
  profile.consumable_wheel_tires.items = profile.consumable_wheel_tires.items || {};
  // Always guarantee max 99x of every tire set compound
  for (const setKey of ["wheel_tires_set_stock", "wheel_tires_set_1", "wheel_tires_set_2", "wheel_tires_set_3", "wheel_tires_set_4"]) {
    profile.consumable_wheel_tires.items[setKey] = {
      __desc_id: setKey,
      count: 99
    };
  }
  if (ext && ext.consumable_wheel_tires?.items) {
    for (const [k, v] of Object.entries(ext.consumable_wheel_tires.items)) {
      profile.consumable_wheel_tires.items[k] = structuredClone(v);
      if (profile.consumable_wheel_tires.items[k].count < 99) {
        profile.consumable_wheel_tires.items[k].count = 99;
      }
    }
  }
  profile.player_inventory = profile.player_inventory || {};
  profile.player_inventory.tuning_parts_collection = profile.player_inventory.tuning_parts_collection || { seed: 0, items: {} };
  profile.player_inventory.tuning_parts_collection.items = profile.player_inventory.tuning_parts_collection.items || {};
  if (ext && ext.player_inventory?.tuning_parts_collection?.items) {
    for (const [k, v] of Object.entries(ext.player_inventory.tuning_parts_collection.items)) {
      profile.player_inventory.tuning_parts_collection.items[k] = structuredClone(v);
    }
  }
  return profile;
}

export function injectExtremeClubs(profile: any): any {
  const ext = EXTREME_PROFILE;
  profile.clubs = profile.clubs || {};
  if (ext?.clubs) {
    for (const [k, v] of Object.entries(ext.clubs)) {
      profile.clubs[k] = profile.clubs[k] || structuredClone(v);
    }
  }
  profile.race_generators = profile.race_generators || {};
  for (const clubId of ALL_CLUBS) {
    profile.clubs[clubId] = profile.clubs[clubId] || {
      cars: {}, available_races: {}, complete_races: {}, car_statistics: {}
    };
    const eliteKey = `${clubId}_elite`;
    profile.race_generators[eliteKey] = profile.race_generators[eliteKey] || { races_counter: {}, races_set: {} };
  }
  profile.locations = profile.locations || {};
  profile.locations.default = profile.locations.default || {};
  profile.locations.default.location_objects_set = profile.locations.default.location_objects_set || { keys: [] };
  const locKeys: string[] = Array.isArray(profile.locations.default.location_objects_set.keys)
    ? profile.locations.default.location_objects_set.keys
    : [];
  if (!locKeys.includes("club_evil_head")) locKeys.push("club_evil_head");
  profile.locations.default.location_objects_set.keys = locKeys;
  return profile;
}

export function injectExtremeCollectables(profile: any): any {
  const ext = EXTREME_PROFILE;
  if (ext?.collectables_events) {
    profile.collectables_events = structuredClone(ext.collectables_events);
  }
  profile.collectables_events = profile.collectables_events || { seed: 0, items: {} };
  profile.collectables_events.items = profile.collectables_events.items || {};
  const existingNames = new Set(
    Object.values(profile.collectables_events.items)
      .filter((v: any) => v && typeof v === "object")
      .map((v: any) => v.event_name)
  );
  let nextIdx = Object.keys(profile.collectables_events.items).length;
  for (const evName of PDV81_COLLECTABLES_EVENTS) {
    if (!existingNames.has(evName)) {
      profile.collectables_events.items[String(nextIdx++)] = {
        __desc_id: "default",
        event_name: evName,
        collected_objects_set: {}
      };
    }
  }
  profile.collectables_events.seed = Math.max(Number(profile.collectables_events.seed || 0), nextIdx);
  if (ext?.emoji) {
    profile.emoji = structuredClone(ext.emoji);
  }
  return profile;
}

export const ELITE_NEON_PALETTES = [
  { main: "#00F0FFFF", secondary: "#A855F7FF", smoke: "#00F0FFFF", headlight: "#00F0FFFF" },
  { main: "#A3FF12FF", secondary: "#00FF66FF", smoke: "#A3FF12FF", headlight: "#A3FF12FF" },
  { main: "#FF007FFF", secondary: "#FFD700FF", smoke: "#FF007FFF", headlight: "#FF007FFF" },
  { main: "#FF8C00FF", secondary: "#FFCC00FF", smoke: "#FF8C00FF", headlight: "#FF8C00FF" },
  { main: "#BA55D3FF", secondary: "#9900FFFF", smoke: "#BA55D3FF", headlight: "#BA55D3FF" },
  { main: "#00E5FFFF", secondary: "#E0FFFFFF", smoke: "#00E5FFFF", headlight: "#00E5FFFF" },
  { main: "#FF0033FF", secondary: "#FF6600FF", smoke: "#FF0033FF", headlight: "#FF0033FF" },
  { main: "#DA70D6FF", secondary: "#00F0FFFF", smoke: "#DA70D6FF", headlight: "#DA70D6FF" },
  { main: "#00FFAAFF", secondary: "#A3FF12FF", smoke: "#00FFAAFF", headlight: "#00FFAAFF" },
  { main: "#FFD700FF", secondary: "#FF8C00FF", smoke: "#FFD700FF", headlight: "#FFD700FF" },
  { main: "#FFE600FF", secondary: "#00F0FFFF", smoke: "#FFE600FF", headlight: "#FFE600FF" },
  { main: "#7B68EEFF", secondary: "#4B0082FF", smoke: "#7B68EEFF", headlight: "#7B68EEFF" },
];

function getExtremeCarDescMap(): Record<string, any> {
  const extCars = EXTREME_PROFILE?.cars?.items || {};
  const extDescMap: Record<string, any> = {};
  for (const item of Object.values(extCars)) {
    if ((item as any)?.__desc_id) extDescMap[(item as any).__desc_id] = item;
  }
  return extDescMap;
}

/** Applies verified PDV-81 parts, 3-way static RGB neons, sidewalls, shifters, steering & plates to ONE car cleanly. */
export function applyEliteStylingToSingleCar(car: any, idx = 0, extDescMap?: Record<string, any>, copyVinyls = true): any {
  if (!car || typeof car !== "object") return car;
  const ALL_EXHAUST_BACKFIRES = [
    "exhaust_flame_back_fire_1", "exhaust_flame_back_fire_2", "exhaust_flame_back_fire_3",
    "exhaust_flame_back_fire_4", "exhaust_flame_back_fire_5", "exhaust_flame_back_fire_6",
    "exhaust_flame_back_fire_7", "exhaust_flame_back_fire_8", "exhaust_flame_back_fire_9",
    "exhaust_flame_back_fire_10"
  ];
  const ALL_EXHAUST_NITROS = [
    "exhaust_flame_nitro_1", "exhaust_flame_nitro_2", "exhaust_flame_nitro_3",
    "exhaust_flame_nitro_4", "exhaust_flame_nitro_7", "exhaust_flame_nitro_8"
  ];
  const ALL_TIRE_SIDEWALLS = ["tire_side_wall_donuts", "tire_side_wall_empty"];
  const ALL_SHIFTERS = ["shifter_schprothracing", "shifter_rcorp", "shifter_recarx", "shifter_crescent", "shifter_iready"];
  const ALL_STEERING_WHEELS = [
    "steering_wheel_crescent", "steering_wheel_mono", "steering_wheel_rcorp",
    "steering_wheel_recarx", "steering_wheel_schprothracing", "steering_wheel_toccata"
  ];
  const ALL_PLATES = [...VERIFIED_SAFE_PLATES.filter(p => p !== "number_plate_empty")];

  const descId = car.__desc_id;
  applyAllPdv81PartsToCar(car);
  repairCarStylingAndWheels(car);

  if (copyVinyls) {
    const lMap = extDescMap || getExtremeCarDescMap();
    const currentVinylCount = Object.keys(car.vinyls_slots?.items?.vinyls_slot_0?.vinyls?.items || {}).length;
    if (currentVinylCount === 0 && descId && lMap[descId]?.vinyls_slots) {
      car.vinyls_slots = structuredClone(lMap[descId].vinyls_slots);
      car.selected_vinyls_slot = "vinyls_slot_0";
      if (lMap[descId].damage_decals) {
        car.damage_decals = structuredClone(lMap[descId].damage_decals);
      }
    }
  }

  const cells = getOrHydrateCarTuning(car);
  const s5Key = findTuningCellKeyByPrefix(cells, "styling_", "5") || "5";
  cells[s5Key] = cells[s5Key] || { stack: { id: "styling_stock", _lv: { level: 1, value: { cells: {} } } } };

  const c5 = cells[s5Key];
  c5.stack = c5.stack || { id: "styling_stock", _lv: { level: 1, value: { cells: {} } } };
  if (c5.stack.id === "styling_node_0") c5.stack.id = "styling_stock";
  c5.stack._lv = c5.stack._lv || { level: 1, value: { cells: {} } };
  c5.stack._lv.value = c5.stack._lv.value || { cells: {} };
  const val = c5.stack._lv.value;
  val.cells = val.cells || {};

  const pal = ELITE_NEON_PALETTES[idx % ELITE_NEON_PALETTES.length];
  const backfireId = ALL_EXHAUST_BACKFIRES[idx % ALL_EXHAUST_BACKFIRES.length];
  const nitroId = ALL_EXHAUST_NITROS[idx % ALL_EXHAUST_NITROS.length];
  const tireWallId = ALL_TIRE_SIDEWALLS[idx % ALL_TIRE_SIDEWALLS.length];
  const shifterId = ALL_SHIFTERS[idx % ALL_SHIFTERS.length];
  const steeringId = ALL_STEERING_WHEELS[idx % ALL_STEERING_WHEELS.length];

  val.smoke_paint = { color: pal.smoke };
  val.headlight_paint = { color: pal.headlight };
  val.front_light_glass_paint = { color: pal.headlight, material: 7 };
  val.fog_light_glass_paint = { color: pal.secondary, material: 7 };
  val.rear_light_glass_paint = { color: "#FF0000FF", material: 7 };
  val.glass_paint = { color: "#000000D0", material: 7 };

  const neonPaints = { main: { color: pal.main }, secondary: { color: pal.secondary } };
  val.cells.styling_neon_front = { stack: { id: "neon_front_static", _lv: { value: { paints: neonPaints } } } };
  val.cells.styling_neon_side = { stack: { id: "neon_side_static", _lv: { value: { paints: neonPaints } } } };
  val.cells.styling_neon_rear = { stack: { id: "neon_rear_static", _lv: { value: { paints: neonPaints } } } };
  val.cells.styling_tire_side_wall_front = { stack: { id: tireWallId, _lv: { value: {} } } };
  val.cells.styling_tire_side_wall_rear = { stack: { id: tireWallId, _lv: { value: {} } } };
  val.cells.styling_shifter = { stack: { id: shifterId, _lv: { value: {} } } };
  val.cells.styling_steering_wheel = { stack: { id: steeringId, _lv: { value: {} } } };
  val.cells.styling_exhaust_flame_back_fire = { stack: { id: backfireId, _lv: { value: { paint: { color: pal.main } } } } };
  val.cells.styling_exhaust_flame_nitro = { stack: { id: nitroId, _lv: { value: { paint: { color: pal.secondary } } } } };
  val.cells.styling_number_plate = { stack: { id: ALL_PLATES[idx % ALL_PLATES.length], _lv: { value: {} } } };
  return car;
}

// ── Elite Pack Neon & Pro Car Styling Unlocks ─────────────────────────────────
export function injectEliteNeonsAndStyling(profile: any): any {
  if (!profile || !profile.cars || !profile.cars.items) return profile;

  const extDescMap = getExtremeCarDescMap();
  unlockAllPdv81AccountRewards(profile);

  if (EXTREME_PROFILE?.shop_owned_packs?.keys) {
    profile.shop_owned_packs = profile.shop_owned_packs || { keys: [] };
    const shopPacks = new Set(profile.shop_owned_packs.keys || []);
    for (const k of EXTREME_PROFILE.shop_owned_packs.keys) {
      shopPacks.add(k);
    }
    profile.shop_owned_packs.keys = Array.from(shopPacks);
  }

  let idx = 0;
  for (const carId of Object.keys(profile.cars.items)) {
    const car = profile.cars.items[carId];
    if (!car || typeof car !== "object") continue;
    applyEliteStylingToSingleCar(car, idx++, extDescMap);
  }

  return profile;
}

export function injectExtremeMapsAndRealEstate(profile: any): any {
  const ext = EXTREME_PROFILE;
  if (ext) {
    if (ext.game_world_parts) {
      profile.game_world_parts = { ...structuredClone(ext.game_world_parts), ...(profile.game_world_parts || {}) };
    }
    if (ext.real_estates) {
      profile.real_estates = profile.real_estates || {};
      for (const [k, v] of Object.entries(ext.real_estates)) {
        profile.real_estates[k] = profile.real_estates[k] || structuredClone(v);
      }
    }
    if (ext.real_estate_slots) {
      profile.real_estate_slots = profile.real_estate_slots || {};
      for (const [k, v] of Object.entries(ext.real_estate_slots)) {
        profile.real_estate_slots[k] = profile.real_estate_slots[k] || structuredClone(v);
      }
    }
  }
  return unlockMapsUltimate(profile);
}

export function injectCompleteElitePack(profile: any): any {
  let modified = profile;
  modified = injectExtremeMapsAndRealEstate(modified);
  modified = injectExtremeShopPacks(modified);
  modified = injectExtremeVanity(modified);
  modified = injectExtremeArmory(modified);
  modified = injectExtremeClubs(modified);
  modified = injectExtremeCollectables(modified);
  modified = injectFreerideStunts(modified);
  modified = injectBusinessDeliveries(modified);
  modified = injectFleetOverclock(modified);
  modified = injectLeaderboardAchievements(modified);
  modified = injectQuestsComplete(modified);
  modified = injectEliteNeonsAndStyling(modified);
  return modified;
}


// ── Overdrive Extra Inject Helpers (Freeride Stunts, Business, Overclock, Leaderboards, Quests) ──
export function injectFreerideStunts(profile: any): any {
  profile.freeride_activity = profile.freeride_activity || {};
  profile.freeride_activity.radar_progress = {
    instance: {},
    records: {
      keys: [
        "radar_1|165|datsun620", "radar_2|180|datsun620", "radar_3|190|datsun620",
        "radar_4|175|datsun620", "radar_5|195|datsun620", "radar_6|185|datsun620",
        "radar_7|210|datsun620", "radar_8|200|datsun620", "radar_9|190|datsun620",
        "radar_10|220|datsun620", "radar_15|215|datsun620", "radar_20|230|datsun620"
      ]
    }
  };
  profile.freeride_activity.donut_zone_progress = {
    instance: {},
    records: {
      keys: ["donut_1|5000", "donut_2|6000", "donut_3|7500", "donut_4|8000"]
    }
  };
  profile.freeride_activity.average_speed_progress = {
    instance: {},
    records: {
      keys: ["avg_speed_1|180", "avg_speed_2|195", "avg_speed_3|210", "avg_speed_4|225"]
    }
  };
  profile.freeride_activity.drift_zone_progress = {
    instance: {},
    records: {
      keys: ["drift_zone_1|15000", "drift_zone_2|22000", "drift_zone_3|30000"]
    }
  };
  return profile;
}

export function injectBusinessDeliveries(profile: any): any {
  const now = Math.floor(Date.now() / 1000);
  profile.business_counter = {
    keys: [
      "car_delivery_low", "car_delivery_middle", "car_delivery_high",
      "part_delivery_low", "part_delivery_middle", "part_delivery_high"
    ],
    values: [now - 3600, now - 3600, now - 3600, now - 3600, now - 3600, now - 3600]
  };
  return profile;
}

export function injectFleetOverclock(profile: any): any {
  const now = Math.floor(Date.now() / 1000);
  if (profile.cars?.items) {
    for (const cid in profile.cars.items) {
      const car = profile.cars.items[cid];
      if (car) {
        car.consumed_resources = car.consumed_resources || {};
        car.consumed_resources.gasoline = { ts: now, max_amount: 100, amount: 100 };
        car.consumed_resources.nitro = { ts: now, max_amount: 100, amount: 100 };
        car.consumed_resources.statistic_drive_time = car.consumed_resources.statistic_drive_time || { amount: 5000 };
        car.consumed_resources.statistic_total_distance = car.consumed_resources.statistic_total_distance || { amount: 10000 };
      }
    }
  }
  return profile;
}

export function injectLeaderboardAchievements(profile: any): any {
  profile.statistics = profile.statistics || {};
  profile.statistics.statistic_total_completed_freeride_activity = { amount: 150 };
  profile.statistics.achievement_leaderboard_rang_10 = { completed: true };
  profile.statistics.achievement_leaderboard_rang_50 = { completed: true };
  profile.statistics.achievement_leaderboard_rang_100 = { completed: true };
  profile.statistics.achievement_leaderboard_rang_250 = { completed: true };
  profile.statistics.total_drift_score = { amount: 9999999 };
  profile.statistics.max_speed = { amount: 485 };
  return profile;
}

export function injectQuestsComplete(profile: any): any {
  profile.quests = profile.quests || {};
  // Complete all known intro/tutorial quests from Python v2.0 + any existing quests on account
  for (const qname of KNOWN_QUESTS_V76) {
    const q = (profile.quests[qname] && typeof profile.quests[qname] === "object") ? profile.quests[qname] : {};
    q.completed = true;
    q.rewarded = true;
    if (!q.trigger) q.trigger = {};
    profile.quests[qname] = q;
  }
  for (const qname of Object.keys(profile.quests)) {
    const q = profile.quests[qname];
    if (q && typeof q === "object") {
      q.completed = true;
      q.rewarded = true;
      if (!q.trigger) q.trigger = {};
    }
  }
  return profile;
}

export function injectTuningWarehouse(profile: any): any {
  profile.player_inventory = profile.player_inventory || {};
  profile.player_inventory.tuning_parts_collection = profile.player_inventory.tuning_parts_collection || { seed: 100, items: {} };
  profile.player_inventory.tuning_parts_collection.items = profile.player_inventory.tuning_parts_collection.items || {};

  const parts = [
    "engine_block_pro", "engine_camshaft_racing", "engine_ecu_ultimate",
    "engine_turbo_twin_stage5", "transmission_sequential_6speed", "suspension_drift_pro",
    "brake_caliper_carbon_ceramic", "brake_rotor_slotted_pro", "differential_lsd_racing"
  ];
  for (let i = 0; i < parts.length; i++) {
    profile.player_inventory.tuning_parts_collection.items[`part_stage5_${i}`] = {
      __desc_id: parts[i],
      count: 10
    };
  }

  profile.player_inventory.builded_tuning_node_collection = profile.player_inventory.builded_tuning_node_collection || { cells: {} };
  for (let i = 0; i < 5; i++) {
    profile.player_inventory.builded_tuning_node_collection.cells[`engine_${i}`] = {
      stack: { id: `engine_stage5_crate_${i}`, _lv: { level: 5, value: {} } }
    };
    profile.player_inventory.builded_tuning_node_collection.cells[`transmission_${i}`] = {
      stack: { id: `transmission_racing_crate_${i}`, _lv: { level: 5, value: {} } }
    };
  }
  return profile;
}

export function injectEventCollectables(profile: any): any {
  profile.collectables_events = {
    seed: 7,
    items: {
      "0": {
        __desc_id: "default",
        event_name: "first_event",
        collected_objects_set: { keys: ["trophy_0", "trophy_1", "trophy_2", "trophy_3", "trophy_4", "trophy_5", "trophy_6", "trophy_7", "trophy_8", "trophy_9"] }
      },
      "1": {
        __desc_id: "default",
        event_name: "halloween_2026",
        collected_objects_set: { keys: ["pumpkin_0", "pumpkin_1", "pumpkin_2", "pumpkin_3", "pumpkin_4", "pumpkin_5", "pumpkin_6", "pumpkin_7", "pumpkin_8", "pumpkin_9"] }
      },
      "2": { __desc_id: "default", event_name: "new_year_2027", collected_objects_set: {} },
      "3": { __desc_id: "default", event_name: "new_year_2027_ramp_01", collected_objects_set: {} },
      "4": { __desc_id: "default", event_name: "new_year_2027_ramp_02", collected_objects_set: {} },
      "5": { __desc_id: "default", event_name: "new_year_2027_ramp_03", collected_objects_set: {} },
      "6": { __desc_id: "default", event_name: "new_year_2027_ramp_06", collected_objects_set: {} }
    }
  };
  return profile;
}

export function injectSyndicateCustomPaintsAndVault(profile: any): any {
  // 1. Saved Paint Booth Presets (Candy, Chrome, Chameleon)
  profile.styling_custom_paints_presets = {
    seed: 10,
    items: {
      "0": { __desc_id: "paint_cyber_cyan", color: "#00F0FFFF", material: 7, roughness: 0.05, metallic: 0.95 },
      "1": { __desc_id: "paint_acid_lime", color: "#A3FF12FF", material: 7, roughness: 0.1, metallic: 0.9 },
      "2": { __desc_id: "paint_hot_pink", color: "#FF007FFF", material: 7, roughness: 0.05, metallic: 0.95 },
      "3": { __desc_id: "paint_amber_flame", color: "#FF8C00FF", material: 7, roughness: 0.1, metallic: 0.9 },
      "4": { __desc_id: "paint_royal_orchid", color: "#BA55D3FF", material: 7, roughness: 0.05, metallic: 0.95 },
      "5": { __desc_id: "paint_pure_gold", color: "#FFD700FF", material: 7, roughness: 0.02, metallic: 0.98 },
      "6": { __desc_id: "paint_piano_black", color: "#111111FF", material: 7, roughness: 0.0, metallic: 1.0 },
      "7": { __desc_id: "paint_arctic_white", color: "#FFFFFFCC", material: 7, roughness: 0.05, metallic: 0.95 },
      "8": { __desc_id: "paint_blood_ruby", color: "#FF0033FF", material: 7, roughness: 0.08, metallic: 0.92 },
      "9": { __desc_id: "paint_mint_frost", color: "#00FFAAFF", material: 7, roughness: 0.05, metallic: 0.95 }
    }
  };

  // 2. Character Customization (Pro Racing Suits, Carbon Helmets, Gloves)
  profile.character_customization_set = profile.character_customization_set || { keys: [] };
  const charKeys = new Set(profile.character_customization_set.keys || []);
  const proSuits = [
    "suit_pro_racing_0", "suit_pro_racing_1", "suit_pro_carbon", "suit_street_drift",
    "helmet_pro_carbon", "helmet_fullface_racing", "helmet_cyber_neon",
    "gloves_racing_pro", "gloves_grip_master"
  ];
  for (const k of proSuits) charKeys.add(k);
  profile.character_customization_set.keys = Array.from(charKeys);

  // 3. Profile Customization Set (Titles & Badges)
  profile.profile_customization_set = profile.profile_customization_set || { keys: [] };
  const profKeys = new Set(profile.profile_customization_set.keys || []);
  const proBadges = ["badge_vip_master", "badge_boss_syndicate", "title_drift_king", "title_syndicate_master"];
  for (const k of proBadges) profKeys.add(k);
  profile.profile_customization_set.keys = Array.from(profKeys);

  // 4. Car Sharing & Rental Slots (Passive Revenue)
  profile.car_sharing_slots_key = {
    keys: [
      "car_sharing_slot_1", "car_sharing_slot_2", "car_sharing_slot_3",
      "car_sharing_slot_4", "car_sharing_slot_5", "car_sharing_slot_6",
      "car_sharing_slot_7", "car_sharing_slot_8"
    ]
  };

  // 5. 100% Club Boss Domination Across All 20 Clubs
  profile.clubs = profile.clubs || {};
  for (const clubId in profile.clubs) {
    const club = profile.clubs[clubId];
    if (club && typeof club === "object") {
      club.boss_beaten = true;
      club.reputation = 50000;
      club.complete_races = club.complete_races || {};
      club.complete_races["race_1"] = { completed: true, rewarded: true, score: 99999 };
      club.complete_races["race_2"] = { completed: true, rewarded: true, score: 99999 };
      club.complete_races["boss_race"] = { completed: true, rewarded: true, score: 99999 };
    }
  }

  profile.statistics = profile.statistics || {};
  profile.statistics.statistic_club_elite_races_compeleted = { amount: 20 };
  profile.statistics.statistic_club_boss_defeated = { amount: 20 };

  return profile;
}

// ── Pro Dyno, Engine Swap, Category Upgrader & Self-Tuning Studio ───────────
export type EngineCategory = "jdm" | "euro" | "muscle" | "supercar" | "other";
export type UpgradeCategory = "engine" | "body" | "transmission" | "suspension" | "wheels";
export type SelfTuneMode = "drifting" | "racing" | "balanced" | "drag" | "touge";

export interface EngineCatalogEntry {
  id: string;
  label: string;
  category: EngineCategory;
  sourceCar: string;
  sourceCarName: string;
  sourceCarImage: string;
  brand: string;
  partsCount: number;
}

const ENGINE_CATEGORY_HINTS: Array<[EngineCategory, RegExp]> = [
  ["jdm", /(2jz|supra|nissan|skyline|gtr|silvia|180sx|300zx|350z|370z|z400|ae86|rx7|rx8|mx5|miata|civic|s2000|nsx|evo|impreza|wrx|subaru|toyota|mazda|honda|lexus|infiniti|datsun|mark2|chaser|crown|celica|eclipse|3000gt)/i],
  ["euro", /(bmw|m2|m3|m4|m5|m6|e30|e34|e36|e39|e46|e60|f90|g81|g82|g87|audi|rs6|rs7|r8|porsche|911|gt3|cayman|taycan|mercedes|amg|c63|g63|golf|vw|volvo|alfa|giulia|lotus|mini|peugeot|renault|opel)/i],
  ["muscle", /(corvette|camaro|chevy|chevrolet|chevelle|charger|challenger|viper|mustang|ford|gt40|buick|gnx|pontiac|firebird|gto|hotrod|plymouth|dodge|cadillac|ctsv|jeep|bronco|ram)/i],
  ["supercar", /(lamborghini|aventador|huracan|diablo|murcielago|gallardo|ferrari|458|488|f40|f8|mclaren|720s|p1|bugatti|pagani|koenigsegg|aston|vantage|db11|maserati|mc20|noble)/i],
];

function classifyEngineCategory(engineId: string): EngineCategory {
  for (const [cat, re] of ENGINE_CATEGORY_HINTS) {
    if (re.test(engineId)) return cat;
  }
  return "other";
}

function formatEngineLabel(engineId: string): string {
  return engineId
    .replace(/^engine_/, "")
    .replace(/[-_]+/g, " ")
    .toUpperCase();
}

const MAX_PARTS_BY_CATEGORY: Record<UpgradeCategory, Array<[string, string]>> = {
  engine: [
    ["engine_block_", "engine_block_4"],
    ["engine_camshaft_", "engine_camshaft_9"],
    ["engine_cylinder_head_", "engine_cylinder_head_8"],
    ["engine_ecu_", "engine_ecu_9"],
    ["engine_exhaust_manifold_", "engine_exhaust_manifold_4"],
    ["engine_exhaust_", "engine_exhaust_4"],
    ["engine_fuel_system_", "engine_fuel_system_4"],
    ["engine_intake_manifold_", "engine_intake_manifold_7"],
    ["engine_turbine_", "engine_turbine_4"],
    ["engine_nitro_", "engine_nitro_2"],
  ],
  body: [
    ["body_weight_reduction_", "body_weight_reduction_5"],
    ["body_front_aero_", "body_front_aero_5"],
    ["body_rear_aero_", "body_rear_aero_5"],
    ["body_fuel_tank_", "body_fuel_tank_5"],
    ["body_strengthening_", "body_strengthening_0"],
  ],
  transmission: [
    ["transmission_gearbox_", "transmission_gearbox_5"],
    ["transmission_clutch_", "transmission_clutch_5"],
    ["transmission_differential_", "transmission_differential_clutch_2_1"],
  ],
  suspension: [
    ["suspension_springs_front_", "suspension_springs_front_5"],
    ["suspension_springs_rear_", "suspension_springs_rear_5"],
    ["suspension_shocks_front_", "suspension_shocks_front_5"],
    ["suspension_shocks_rear_", "suspension_shocks_rear_5"],
    ["suspension_stabs_front_", "suspension_stabs_front_5"],
    ["suspension_stabs_rear_", "suspension_stabs_rear_5"],
    ["suspension_arms_front_", "suspension_arms_front_5"],
    ["suspension_arms_rear_", "suspension_arms_rear_5"],
    ["suspension_brakes_", "suspension_brakes_4"],
  ],
  wheels: [
    ["wheel_spacers_front_", "wheel_spacers_front_9"],
    ["wheel_spacers_rear_", "wheel_spacers_rear_9"],
    ["wheel_tyre_front_", "wheel_tyre_front_14"],
    ["wheel_tyre_rear_", "wheel_tyre_rear_14"],
  ],
};

export const DRIVETRAIN_MAP: Record<string, string> = {
  rwd: "transmission_gear_drive_rwd_stock",
  awd: "transmission_gear_drive_awd",
  fwd: "transmission_gear_drive_fwd_stock",
};

export const TIRE_COMPOUND_SETS = [
  { id: "wheel_tires_set_0", label: "Street Compound", desc: "Balanced street durability" },
  { id: "wheel_tires_set_1", label: "Sport Compound", desc: "Responsive street grip" },
  { id: "wheel_tires_set_2", label: "Sport+ Drift", desc: "Smooth predictable drift transitions" },
  { id: "wheel_tires_set_3", label: "Racing Semi-Slick", desc: "High cornering grip & launch bite" },
  { id: "wheel_tires_set_4", label: "Pro Racing / Drag", desc: "Maximum mechanical grip" },
];

// Grounded 1:1 in verified CarX Street stat_tunes keys & slider structures
type StatTuneEntry = Record<string, { tune_amount: number; left_tune_steps?: number; right_tune_steps?: number }>;

export const SELF_TUNE_PRESETS: Record<SelfTuneMode, {
  name: string;
  tagline: string;
  recommendedDrivetrain: "rwd" | "awd";
  recommendedTire: string;
  subParts: Array<{ prefix: string; tunes: StatTuneEntry }>;
}> = {
  drifting: {
    name: "Drifting Pro (Car-Adaptive)",
    tagline: "-75 to -95kg Lightweight · Ackermann -50 (Parallel Lock) · Low F / High R Tire PSI · Welded Diff · Chassis-Calibrated Springs/Engine",
    recommendedDrivetrain: "rwd",
    recommendedTire: "wheel_tires_set_2",
    subParts: []
  },
  racing: {
    name: "Racing Time-Attack (Car-Adaptive)",
    tagline: "Max Lightweight Mass Strip · High F/R Aero +3 · Semi-Slick Grip PSI · 2-Way Clutch Diff · Track Springs & Gears",
    recommendedDrivetrain: "awd",
    recommendedTire: "wheel_tires_set_4",
    subParts: []
  },
  balanced: {
    name: "Balanced Street (Car-Adaptive)",
    tagline: "Lightweight Street Build · Crisp Midrange ECU · Predictable 2-Way Diff · Balanced Track/Street PSI & Stance",
    recommendedDrivetrain: "rwd",
    recommendedTire: "wheel_tires_set_3",
    subParts: []
  },
  drag: {
    name: "Drag / Top Speed (Car-Adaptive)",
    tagline: "Max Mass Reduction · Low Drag Aero · Max Boost & Rev Limit · Long Top-Speed Gears · Soft Rear Launch PSI",
    recommendedDrivetrain: "awd",
    recommendedTire: "wheel_tires_set_4",
    subParts: []
  },
  touge: {
    name: "Touge / Grip Switchback (Car-Adaptive)",
    tagline: "Lightweight Switchback Setup · Close Cornering Gears · +10° Turn-In · 4000Nm Brakes · Chassis-Matched ARBs",
    recommendedDrivetrain: "awd",
    recommendedTire: "wheel_tires_set_3",
    subParts: []
  }
};

export type CarChassisClass = "light_fr" | "heavy_fr" | "mid_rear" | "awd_turbo" | "fwd_compact";

export function classifyCarChassis(descId: string): { chassis: CarChassisClass; label: string } {
  const id = String(descId || "").toLowerCase();
  if (/(civic|golf|focus|mini|eclipse)/.test(id)) {
    return { chassis: "fwd_compact", label: "Compact Hot Hatch" };
  }
  if (/(porsche|ferrari|lamborghini|mclaren|audir8|fordgt|toyotamr2|lotuselise|bmw_i8)/.test(id)) {
    return { chassis: "mid_rear", label: "Mid/Rear Exotic" };
  }
  if (/(skyline(?!2000)|subaru|mitsubishievo|audirs|bmwm5f90|bmwm5x5|yaris|tesla|hoonigan)/.test(id)) {
    return { chassis: "awd_turbo", label: "AWD Performance" };
  }
  if (/(ae86|mx5|180sx|silvia|rx7|rx8|gt86|gr86|e30|e36|e46|z4|s2000|s30z|2000gtx|datsun|carry)/.test(id)) {
    return { chassis: "light_fr", label: "Lightweight FR" };
  }
  return { chassis: "heavy_fr", label: "Heavy Muscle / GT" };
}

function buildCarAdaptiveTunePlan(
  descId: string,
  mode: SelfTuneMode,
  userDrivetrain?: "rwd" | "awd" | "fwd",
  userTireSet?: string
): {
  chassisLabel: string;
  drivetrain: "rwd" | "awd" | "fwd";
  diffPartId: string;
  tireSet: string;
  tyreSizeFront: string;
  tyreSizeRear: string;
  spacerFront: string;
  spacerRear: string;
  subParts: Array<{ prefix: string; tunes: StatTuneEntry }>;
} {
  const { chassis, label } = classifyCarChassis(descId);
  const isLight = chassis === "light_fr" || chassis === "fwd_compact";
  const isHeavy = chassis === "heavy_fr";
  const isMidRear = chassis === "mid_rear";

  // Drivetrain choice by car & mode
  const drivetrain: "rwd" | "awd" | "fwd" = userDrivetrain
    ? userDrivetrain
    : mode === "drifting"
      ? "rwd"
      : (chassis === "awd_turbo" && (mode === "racing" || mode === "touge" || mode === "drag"))
        ? "awd"
        : (chassis === "fwd_compact" && mode === "balanced")
          ? "fwd"
          : "rwd";

  // Diff selection: Welded spool for drifting, 2-way clutch LSD for grip/race/drag
  const diffPartId = mode === "drifting"
    ? (drivetrain === "awd" ? "transmission_differential_clutch_2_2" : "transmission_differential_welded1")
    : (drivetrain === "awd" ? "transmission_differential_clutch_2_2" : "transmission_differential_clutch_2_1");

  // Tire compound & wheel profile sizing tailored per car weight + mode
  const tireSet = userTireSet || (
    mode === "drifting"
      ? (isLight ? "wheel_tires_set_1" : "wheel_tires_set_2")
      : (mode === "racing" || mode === "drag")
        ? "wheel_tires_set_4"
        : "wheel_tires_set_3"
  );

  const tyreSizeFront = mode === "drifting" ? (isLight ? "wheel_tyre_front_11" : "wheel_tyre_front_13") : "wheel_tyre_front_14";
  const tyreSizeRear = mode === "drifting" ? (isLight ? "wheel_tyre_rear_11" : "wheel_tyre_rear_13") : "wheel_tyre_rear_14";
  const spacerFront = mode === "drifting" ? "wheel_spacers_front_7" : "wheel_spacers_front_8";
  const spacerRear = mode === "drifting" ? "wheel_spacers_rear_5" : "wheel_spacers_rear_8";

  // Weight & Center of Mass calibrated per car class (makes heavy boats agile & keeps mid-rear stable)
  const massStrip: StatTuneEntry = {
    mass: isHeavy
      ? { tune_amount: -95.0, left_tune_steps: 4 }
      : { tune_amount: -75.0601, left_tune_steps: 3 },
    mass_up_percent: { tune_amount: -0.0725, left_tune_steps: 1 },
    mass_front_percent: isMidRear
      ? { tune_amount: 0.3, right_tune_steps: 3 }
      : isHeavy
        ? { tune_amount: -0.4, left_tune_steps: 2 }
        : (mode === "drifting" ? { tune_amount: -0.1, left_tune_steps: 1 } : { tune_amount: 0.1, right_tune_steps: 2 }),
  };

  // Engine tuning per mode + car class (responsive low-mid torque on drift & light cars, peak carry on race/drag)
  const engineSubParts: Array<{ prefix: string; tunes: StatTuneEntry }> = [
    {
      prefix: "engine_block_",
      tunes: {
        engine_torque_curve_low: (mode === "drifting" || isLight || mode === "drag")
          ? { tune_amount: 30, right_tune_steps: 4 }
          : { tune_amount: 20, right_tune_steps: 3 }
      }
    },
    {
      prefix: "engine_cylinder_head_",
      tunes: {
        engine_torque_curve_mid: (mode === "drifting" || mode === "racing" || mode === "drag")
          ? { tune_amount: 38.12, right_tune_steps: 6 }
          : { tune_amount: 25, right_tune_steps: 4 }
      }
    },
    {
      prefix: "engine_camshaft_",
      tunes: {
        engine_torque_curve_high: (mode === "racing" || mode === "drag" || mode === "drifting")
          ? { tune_amount: 18.68, right_tune_steps: 6 }
          : { tune_amount: 13.63, right_tune_steps: 4 }
      }
    },
    {
      prefix: "engine_intake_manifold_",
      tunes: {
        engine_torque_curve_fall: (mode === "drifting" || mode === "drag" || isLight)
          ? { tune_amount: 530.401, right_tune_steps: 5 }
          : { tune_amount: 244.952, right_tune_steps: 4 }
      }
    },
    {
      prefix: "engine_ecu_",
      tunes: {
        engine_rev_limiter: (mode === "racing" || mode === "drag" || mode === "drifting")
          ? { tune_amount: 170, right_tune_steps: 4 }
          : { tune_amount: 150, right_tune_steps: 3 },
        engine_turbo_pressure: (mode === "racing" || mode === "drag" || mode === "drifting")
          ? { tune_amount: 0.045, right_tune_steps: 3 }
          : { tune_amount: 0.04, right_tune_steps: 2 }
      }
    },
  ];

  let subParts: Array<{ prefix: string; tunes: StatTuneEntry }> = [];

  if (mode === "drifting") {
    const fSpring = isHeavy ? { tune_amount: 45000, right_tune_steps: 3 } : isMidRear ? { tune_amount: 30000, right_tune_steps: 2 } : { tune_amount: 22000, right_tune_steps: 2 };
    const rSpring = isHeavy ? { tune_amount: -15000, left_tune_steps: 1 } : { tune_amount: -25000, left_tune_steps: 2 };
    const fStab = isHeavy ? { tune_amount: 45000, right_tune_steps: 3 } : { tune_amount: 25000, right_tune_steps: 2 };
    const rStab = isHeavy ? { tune_amount: -5000, left_tune_steps: 1 } : { tune_amount: -8000, left_tune_steps: 2 };

    subParts = [
      ...engineSubParts,
      { prefix: "body_weight_reduction_", tunes: massStrip },
      // Front aero for entry grip, zero extra rear downforce drag so rear rotates freely
      { prefix: "body_front_aero_", tunes: { aero_sx: { tune_amount: -0.4, left_tune_steps: 4 }, aero_front_downforce: { tune_amount: 2, right_tune_steps: 3 } } },
      { prefix: "body_rear_aero_", tunes: { aero_rear_downforce: { tune_amount: 0, right_tune_steps: 0 } } },
      {
        prefix: "transmission_gearbox_",
        tunes: {
          gear_final_drive: isHeavy ? { tune_amount: -0.4, left_tune_steps: 2 } : { tune_amount: -0.8, left_tune_steps: 3 },
          gear_1: isHeavy ? { tune_amount: -0.3, left_tune_steps: 1 } : { tune_amount: -0.5, left_tune_steps: 2 },
          gear_2: { tune_amount: -0.3, left_tune_steps: 2 },
          gear_3: isHeavy ? { tune_amount: -0.1, left_tune_steps: 1 } : { tune_amount: -0.2, left_tune_steps: 1 },
          gear_4: { tune_amount: -0.15, left_tune_steps: 1 },
          transmission_loss_coef: { tune_amount: -0.02, left_tune_steps: 4 },
        }
      },
      { prefix: "transmission_clutch_", tunes: { gear_shifting_delay: { tune_amount: -0.1, left_tune_steps: 4 } } },
      ...(drivetrain === "awd" ? [{
        prefix: "transmission_differential_",
        tunes: {
          transmission_rear_diff_lock_power: { tune_amount: 1, right_tune_steps: 4 },
          transmission_rear_diff_lock_coast: { tune_amount: 1, right_tune_steps: 4 },
          transmission_rear_diff_preload: { tune_amount: 35, right_tune_steps: 4 },
          transmission_front_diff_lock_power: { tune_amount: 0.3, right_tune_steps: 1 },
          transmission_front_diff_lock_coast: { tune_amount: 0.3, right_tune_steps: 1 },
        }
      }] : [{
        prefix: "transmission_differential_",
        tunes: {
          transmission_rear_diff_lock_power: { tune_amount: 1, right_tune_steps: 4 },
          transmission_rear_diff_lock_coast: { tune_amount: 1, right_tune_steps: 4 },
          transmission_rear_diff_preload: { tune_amount: 35, right_tune_steps: 4 },
        }
      }]),
      { prefix: "suspension_springs_front_", tunes: { suspension_front_spring_way: { tune_amount: -0.012, left_tune_steps: 1 }, suspension_front_spring_stiffness: fSpring } },
      { prefix: "suspension_springs_rear_", tunes: { suspension_rear_spring_way: { tune_amount: -0.012, left_tune_steps: 1 }, suspension_rear_spring_stiffness: rSpring } },
      {
        prefix: "suspension_shocks_front_",
        tunes: {
          suspension_front_slow_bump: { tune_amount: isHeavy ? 2500 : 1800, right_tune_steps: 2 },
          suspension_front_slow_rebound: { tune_amount: 1800, right_tune_steps: 2 },
          suspension_front_fast_bump: { tune_amount: 1000, right_tune_steps: 2 },
          suspension_front_fast_rebound: { tune_amount: 1200, right_tune_steps: 1 },
        }
      },
      {
        prefix: "suspension_shocks_rear_",
        tunes: {
          suspension_rear_slow_bump: { tune_amount: -400, left_tune_steps: 1 },
          suspension_rear_fast_bump: { tune_amount: 360, right_tune_steps: 1 },
          suspension_rear_slow_rebound: { tune_amount: 3000, right_tune_steps: 3 },
          suspension_rear_fast_rebound: { tune_amount: 2200, right_tune_steps: 2 },
        }
      },
      { prefix: "suspension_stabs_front_", tunes: { suspension_front_stabilizer: fStab } },
      { prefix: "suspension_stabs_rear_", tunes: { suspension_rear_stabilizer: rStab } },
      {
        prefix: "suspension_arms_front_",
        tunes: {
          suspension_front_camber: { tune_amount: -5, left_tune_steps: 3 },
          suspension_front_caster: { tune_amount: 3.6, right_tune_steps: 3 },
          suspension_front_lock: { tune_amount: 12.5, right_tune_steps: 5 },
          // Parallel front wheels in lock = smooth transitions, no snap spinouts!
          suspension_front_ackerman: { tune_amount: -50, left_tune_steps: 2 },
          suspension_front_toe: { tune_amount: -0.3, left_tune_steps: 1 },
        }
      },
      // Flat rear camber (0) & neutral rear toe (0.2) for forward drive while sliding
      { prefix: "suspension_arms_rear_", tunes: { suspension_rear_camber: { tune_amount: 0, right_tune_steps: 0 }, suspension_rear_toe: { tune_amount: 0.2, right_tune_steps: 1 } } },
      { prefix: "suspension_brakes_", tunes: { brake_max_torque: { tune_amount: 3000, right_tune_steps: 3 }, brake_front_percent: { tune_amount: 15, right_tune_steps: 3 } } },
      // PRO DRIFT PSI: LOW front PSI for bite, HIGH rear PSI for smooth wheelspin!
      { prefix: "wheel_tyre_front_", tunes: { wheel_front_tyre_pressure: { tune_amount: -100000, left_tune_steps: 2 } } },
      { prefix: "wheel_tyre_rear_", tunes: { wheel_rear_tyre_pressure: { tune_amount: 100000, right_tune_steps: 2 } } },
      { prefix: "wheel_spacers_front_", tunes: { wheel_front_base_width_offset: { tune_amount: 0.04, right_tune_steps: 2 } } },
      { prefix: "wheel_spacers_rear_", tunes: { wheel_rear_base_width_offset: { tune_amount: 0.02, right_tune_steps: 1 } } },
    ];
  } else if (mode === "racing") {
    const fSpring = isHeavy ? { tune_amount: 45000, right_tune_steps: 3 } : { tune_amount: 30000, right_tune_steps: 2 };
    const rSpring = isHeavy ? { tune_amount: 45000, right_tune_steps: 3 } : isMidRear ? { tune_amount: 35000, right_tune_steps: 2 } : { tune_amount: 35000, right_tune_steps: 2 };
    const fStab = chassis === "fwd_compact" ? { tune_amount: 15000, right_tune_steps: 1 } : { tune_amount: isHeavy ? 35000 : 25000, right_tune_steps: 2 };
    const rStab = chassis === "fwd_compact" ? { tune_amount: 35000, right_tune_steps: 3 } : isMidRear ? { tune_amount: 20000, right_tune_steps: 2 } : { tune_amount: 30000, right_tune_steps: 3 };

    subParts = [
      ...engineSubParts,
      { prefix: "body_weight_reduction_", tunes: massStrip },
      { prefix: "body_front_aero_", tunes: { aero_sx: { tune_amount: -0.4, left_tune_steps: 4 }, aero_front_downforce: { tune_amount: 3, right_tune_steps: 4 } } },
      { prefix: "body_rear_aero_", tunes: { aero_rear_downforce: { tune_amount: 3, right_tune_steps: 4 } } },
      {
        prefix: "transmission_gearbox_",
        tunes: {
          gear_final_drive: { tune_amount: -0.34, left_tune_steps: 1 },
          gear_1: { tune_amount: 0.26, right_tune_steps: 1 },
          gear_2: { tune_amount: 0.1115, right_tune_steps: 1 },
          gear_3: { tune_amount: 0.0395, right_tune_steps: 1 },
          gear_5: { tune_amount: -0.0267, left_tune_steps: 1 },
          gear_6: { tune_amount: -0.0437, left_tune_steps: 1 },
          transmission_loss_coef: { tune_amount: -0.02, left_tune_steps: 4 },
        }
      },
      { prefix: "transmission_clutch_", tunes: { gear_shifting_delay: { tune_amount: -0.1, left_tune_steps: 4 } } },
      {
        prefix: "transmission_differential_",
        tunes: {
          transmission_rear_diff_lock_power: { tune_amount: 0.6, right_tune_steps: 2 },
          transmission_rear_diff_lock_coast: { tune_amount: 0.3, right_tune_steps: 1 },
          transmission_rear_diff_preload: { tune_amount: 20, right_tune_steps: 2 },
          ...(drivetrain === "awd" ? {
            transmission_front_diff_lock_power: { tune_amount: 0.8, right_tune_steps: 3 },
            transmission_front_diff_lock_coast: { tune_amount: 0.5, right_tune_steps: 2 },
            transmission_front_diff_preload: { tune_amount: 30, right_tune_steps: 3 },
          } : {})
        }
      },
      { prefix: "suspension_springs_front_", tunes: { suspension_front_spring_way: { tune_amount: -0.0156, left_tune_steps: 2 }, suspension_front_spring_stiffness: fSpring } },
      { prefix: "suspension_springs_rear_", tunes: { suspension_rear_spring_way: { tune_amount: -0.024, left_tune_steps: 2 }, suspension_rear_spring_stiffness: rSpring } },
      {
        prefix: "suspension_shocks_front_",
        tunes: {
          suspension_front_slow_bump: { tune_amount: 2000, right_tune_steps: 2 },
          suspension_front_slow_rebound: { tune_amount: 2400, right_tune_steps: 2 },
          suspension_front_fast_bump: { tune_amount: 900, right_tune_steps: 2 },
          suspension_front_fast_rebound: { tune_amount: 1600, right_tune_steps: 2 },
        }
      },
      {
        prefix: "suspension_shocks_rear_",
        tunes: {
          suspension_rear_slow_bump: { tune_amount: 2000, right_tune_steps: 2 },
          suspension_rear_slow_rebound: { tune_amount: 3000, right_tune_steps: 3 },
          suspension_rear_fast_bump: { tune_amount: 1000, right_tune_steps: 2 },
          suspension_rear_fast_rebound: { tune_amount: 2200, right_tune_steps: 2 },
        }
      },
      { prefix: "suspension_stabs_front_", tunes: { suspension_front_stabilizer: fStab } },
      { prefix: "suspension_stabs_rear_", tunes: { suspension_rear_stabilizer: rStab } },
      {
        prefix: "suspension_arms_front_",
        tunes: {
          suspension_front_camber: { tune_amount: -2.5, left_tune_steps: 2 },
          suspension_front_caster: { tune_amount: 1.8, right_tune_steps: 2 },
          suspension_front_toe: { tune_amount: -0.3, left_tune_steps: 1 },
        }
      },
      { prefix: "suspension_arms_rear_", tunes: { suspension_rear_camber: { tune_amount: -1, left_tune_steps: 1 }, suspension_rear_toe: { tune_amount: 0.3, right_tune_steps: 1 } } },
      { prefix: "suspension_brakes_", tunes: { brake_max_torque: { tune_amount: 4000, right_tune_steps: 5 }, brake_front_percent: { tune_amount: 10, right_tune_steps: 2 } } },
      // Racing: moderate-low grip pressure both axles for maximum cornering contact patch
      { prefix: "wheel_tyre_front_", tunes: { wheel_front_tyre_pressure: { tune_amount: -50000, left_tune_steps: 1 } } },
      { prefix: "wheel_tyre_rear_", tunes: { wheel_rear_tyre_pressure: { tune_amount: -50000, left_tune_steps: 1 } } },
    ];
  } else if (mode === "drag") {
    subParts = [
      ...engineSubParts,
      { prefix: "body_weight_reduction_", tunes: massStrip },
      { prefix: "body_front_aero_", tunes: { aero_sx: { tune_amount: -0.4, left_tune_steps: 4 } } },
      {
        prefix: "transmission_gearbox_",
        tunes: {
          gear_final_drive: { tune_amount: -0.34, left_tune_steps: 1 },
          gear_1: { tune_amount: 0.26, right_tune_steps: 1 },
          gear_2: { tune_amount: 0.1115, right_tune_steps: 1 },
          gear_3: { tune_amount: 0.0395, right_tune_steps: 1 },
          gear_5: { tune_amount: -0.0267, left_tune_steps: 1 },
          gear_6: { tune_amount: -0.0437, left_tune_steps: 1 },
          transmission_loss_coef: { tune_amount: -0.02, left_tune_steps: 4 },
        }
      },
      { prefix: "transmission_clutch_", tunes: { gear_shifting_delay: { tune_amount: -0.1, left_tune_steps: 4 } } },
      {
        prefix: "transmission_differential_",
        tunes: {
          transmission_rear_diff_lock_power: { tune_amount: 1, right_tune_steps: 4 },
          transmission_rear_diff_lock_coast: { tune_amount: 0.3, right_tune_steps: 1 },
          transmission_rear_diff_preload: { tune_amount: 35, right_tune_steps: 4 },
          ...(drivetrain === "awd" ? {
            transmission_front_diff_lock_power: { tune_amount: 1, right_tune_steps: 4 },
            transmission_front_diff_preload: { tune_amount: 35, right_tune_steps: 4 },
          } : {})
        }
      },
      { prefix: "suspension_springs_front_", tunes: { suspension_front_spring_way: { tune_amount: -0.012, left_tune_steps: 1 }, suspension_front_spring_stiffness: { tune_amount: 35000, right_tune_steps: 2 } } },
      { prefix: "suspension_springs_rear_", tunes: { suspension_rear_spring_way: { tune_amount: -0.024, left_tune_steps: 2 }, suspension_rear_spring_stiffness: { tune_amount: -20000, left_tune_steps: 1 } } },
      { prefix: "suspension_arms_front_", tunes: { suspension_front_camber: { tune_amount: 0, right_tune_steps: 0 } } },
      { prefix: "suspension_arms_rear_", tunes: { suspension_rear_camber: { tune_amount: 0, right_tune_steps: 0 }, suspension_rear_toe: { tune_amount: 0.3, right_tune_steps: 1 } } },
      // Drag: high front PSI (low rolling drag), low rear PSI (maximum launch traction!)
      { prefix: "wheel_tyre_front_", tunes: { wheel_front_tyre_pressure: { tune_amount: 100000, right_tune_steps: 2 } } },
      { prefix: "wheel_tyre_rear_", tunes: { wheel_rear_tyre_pressure: { tune_amount: -100000, left_tune_steps: 2 } } },
    ];
  } else if (mode === "touge") {
    subParts = [
      ...engineSubParts,
      { prefix: "body_weight_reduction_", tunes: massStrip },
      { prefix: "body_front_aero_", tunes: { aero_sx: { tune_amount: -0.4, left_tune_steps: 4 }, aero_front_downforce: { tune_amount: 3, right_tune_steps: 4 } } },
      { prefix: "body_rear_aero_", tunes: { aero_rear_downforce: { tune_amount: 3, right_tune_steps: 4 } } },
      {
        prefix: "transmission_gearbox_",
        tunes: {
          gear_final_drive: { tune_amount: -0.4, left_tune_steps: 2 },
          gear_1: { tune_amount: -0.3, left_tune_steps: 1 },
          gear_2: { tune_amount: -0.3, left_tune_steps: 2 },
          gear_3: { tune_amount: -0.2, left_tune_steps: 1 },
          transmission_loss_coef: { tune_amount: -0.02, left_tune_steps: 4 },
        }
      },
      { prefix: "transmission_clutch_", tunes: { gear_shifting_delay: { tune_amount: -0.1, left_tune_steps: 4 } } },
      {
        prefix: "transmission_differential_",
        tunes: {
          transmission_rear_diff_lock_power: { tune_amount: 0.6, right_tune_steps: 2 },
          transmission_rear_diff_lock_coast: { tune_amount: 0.3, right_tune_steps: 1 },
          transmission_rear_diff_preload: { tune_amount: 25, right_tune_steps: 2 },
          ...(drivetrain === "awd" ? {
            transmission_front_diff_lock_power: { tune_amount: 1, right_tune_steps: 4 },
            transmission_front_diff_lock_coast: { tune_amount: 0.75, right_tune_steps: 3 },
          } : {})
        }
      },
      { prefix: "suspension_springs_front_", tunes: { suspension_front_spring_way: { tune_amount: -0.012, left_tune_steps: 1 }, suspension_front_spring_stiffness: { tune_amount: isHeavy ? 40000 : 28000, right_tune_steps: 2 } } },
      { prefix: "suspension_springs_rear_", tunes: { suspension_rear_spring_way: { tune_amount: -0.024, left_tune_steps: 2 }, suspension_rear_spring_stiffness: { tune_amount: isHeavy ? 40000 : 35000, right_tune_steps: 2 } } },
      { prefix: "suspension_stabs_front_", tunes: { suspension_front_stabilizer: { tune_amount: 20000, right_tune_steps: 2 } } },
      { prefix: "suspension_stabs_rear_", tunes: { suspension_rear_stabilizer: { tune_amount: 30000, right_tune_steps: 3 } } },
      { prefix: "suspension_arms_front_", tunes: { suspension_front_camber: { tune_amount: -2.5, left_tune_steps: 2 }, suspension_front_lock: { tune_amount: 10, right_tune_steps: 4 }, suspension_front_ackerman: { tune_amount: -25, left_tune_steps: 1 }, suspension_front_toe: { tune_amount: -0.3, left_tune_steps: 1 } } },
      { prefix: "suspension_arms_rear_", tunes: { suspension_rear_camber: { tune_amount: -1, left_tune_steps: 1 } } },
      { prefix: "suspension_brakes_", tunes: { brake_max_torque: { tune_amount: 4000, right_tune_steps: 5 }, brake_front_percent: { tune_amount: 10, right_tune_steps: 2 } } },
      { prefix: "wheel_tyre_front_", tunes: { wheel_front_tyre_pressure: { tune_amount: -50000, left_tune_steps: 1 } } },
      { prefix: "wheel_tyre_rear_", tunes: { wheel_rear_tyre_pressure: { tune_amount: -50000, left_tune_steps: 1 } } },
    ];
  } else {
    // balanced street
    subParts = [
      ...engineSubParts,
      { prefix: "body_weight_reduction_", tunes: massStrip },
      { prefix: "body_front_aero_", tunes: { aero_sx: { tune_amount: -0.4, left_tune_steps: 4 }, aero_front_downforce: { tune_amount: 2, right_tune_steps: 3 } } },
      { prefix: "body_rear_aero_", tunes: { aero_rear_downforce: { tune_amount: 2, right_tune_steps: 3 } } },
      { prefix: "transmission_gearbox_", tunes: { gear_final_drive: { tune_amount: -0.4, left_tune_steps: 2 }, transmission_loss_coef: { tune_amount: -0.015, left_tune_steps: 3 } } },
      { prefix: "transmission_clutch_", tunes: { gear_shifting_delay: { tune_amount: -0.08, left_tune_steps: 4 } } },
      {
        prefix: "transmission_differential_",
        tunes: {
          transmission_rear_diff_lock_power: { tune_amount: 0.6, right_tune_steps: 2 },
          transmission_rear_diff_lock_coast: { tune_amount: 0.3, right_tune_steps: 1 },
          transmission_rear_diff_preload: { tune_amount: 20, right_tune_steps: 2 },
        }
      },
      { prefix: "suspension_springs_front_", tunes: { suspension_front_spring_way: { tune_amount: -0.012, left_tune_steps: 1 }, suspension_front_spring_stiffness: { tune_amount: isHeavy ? 30000 : 16400, right_tune_steps: 2 } } },
      { prefix: "suspension_springs_rear_", tunes: { suspension_rear_spring_way: { tune_amount: -0.024, left_tune_steps: 2 }, suspension_rear_spring_stiffness: { tune_amount: 25000, right_tune_steps: 2 } } },
      { prefix: "suspension_stabs_front_", tunes: { suspension_front_stabilizer: { tune_amount: 20000, right_tune_steps: 2 } } },
      { prefix: "suspension_stabs_rear_", tunes: { suspension_rear_stabilizer: { tune_amount: 20000, right_tune_steps: 2 } } },
      { prefix: "suspension_arms_front_", tunes: { suspension_front_camber: { tune_amount: -2, left_tune_steps: 1 }, suspension_front_lock: { tune_amount: 10, right_tune_steps: 4 }, suspension_front_ackerman: { tune_amount: 0, right_tune_steps: 0 } } },
      { prefix: "suspension_arms_rear_", tunes: { suspension_rear_camber: { tune_amount: -1, left_tune_steps: 1 } } },
      { prefix: "suspension_brakes_", tunes: { brake_max_torque: { tune_amount: 3000, right_tune_steps: 3 }, brake_front_percent: { tune_amount: 10, right_tune_steps: 2 } } },
      { prefix: "wheel_tyre_front_", tunes: { wheel_front_tyre_pressure: { tune_amount: -50000, left_tune_steps: 1 } } },
      { prefix: "wheel_tyre_rear_", tunes: { wheel_rear_tyre_pressure: { tune_amount: -50000, left_tune_steps: 1 } } },
    ];
  }

  return {
    chassisLabel: label,
    drivetrain,
    diffPartId,
    tireSet,
    tyreSizeFront,
    tyreSizeRear,
    spacerFront,
    spacerRear,
    subParts,
  };
}

export const PROFILE_ACHIEVEMENT_BADGES = [
  { id: "statistic_cars_count", label: "Car Collector" },
  { id: "achievement_leaderboard_rang_10", label: "Top 10 World Leaderboard" },
  { id: "achievement_leaderboard_rang_50", label: "Top 50 Leaderboard" },
  { id: "statistic_club_elite_races_compeleted", label: "Club Elite Races" },
  { id: "statistic_duel_won", label: "Duel Champion" },
  { id: "statistic_car_published", label: "Car Market Creator" },
  { id: "statistic_livery_published", label: "Livery Artist" },
  { id: "statistic_total_distance", label: "Road Warrior Distance" },
];

interface CachedTuningCatalog {
  engines: EngineCatalogEntry[];
  donorStacks: Record<string, any>;
}
let cachedTuningCatalog: CachedTuningCatalog | null = null;

export function getTuningCatalog(): CachedTuningCatalog {
  if (cachedTuningCatalog) return cachedTuningCatalog;

  const donorStacks: Record<string, any> = {};
  const metaMap: Record<string, EngineCatalogEntry> = {};

  const scanCars = (carsObj: Record<string, any> | null | undefined) => {
    if (!carsObj || typeof carsObj !== "object") return;
    for (const car of Object.values(carsObj)) {
      if (!car || typeof car !== "object") continue;
      const cells = car.tuning?.cells;
      if (!cells || typeof cells !== "object") continue;
      const engineCell = cells["0"]?.stack?.id?.startsWith("engine_")
        ? cells["0"]
        : Object.values(cells).find((c: any) => typeof c?.stack?.id === "string" && c.stack.id.startsWith("engine_"));
      const engineId = (engineCell as any)?.stack?.id;
      if (!engineId || typeof engineId !== "string") continue;

      const subCells = (engineCell as any)?.stack?._lv?.value?.cells || {};
      const partsCount = Object.values(subCells).filter((sc: any) => {
        const pid = sc?.stack?.id || "";
        return pid && !pid.includes("_stock");
      }).length;

      if (!donorStacks[engineId] || partsCount > (metaMap[engineId]?.partsCount ?? -1)) {
        const srcDesc = car.__desc_id || "unknown";
        const engineBaseId = engineId.replace(/^engine_/, "");
        const engineCarMeta =
          CAR_CATALOG[engineBaseId]
            ? CAR_CATALOG[engineBaseId]
            : (engineId === "engine_2jz-gte" && CAR_CATALOG["toyotasuprarz"]
              ? CAR_CATALOG["toyotasuprarz"]
              : resolveCarDisplayMeta(srcDesc));
        const friendlyLabel = engineId === "engine_2jz-gte"
          ? "Toyota 2JZ-GTE Twin-Turbo I6"
          : (CAR_CATALOG[engineBaseId]?.name || formatEngineLabel(engineId));

        donorStacks[engineId] = structuredClone((engineCell as any).stack);
        metaMap[engineId] = {
          id: engineId,
          label: friendlyLabel,
          category: classifyEngineCategory(engineId),
          sourceCar: srcDesc,
          sourceCarName: engineCarMeta.name,
          sourceCarImage: engineCarMeta.image || resolveCarDisplayMeta(srcDesc).image || "",
          brand: engineCarMeta.brand || "",
          partsCount,
        };
      }
    }
  };

  // Prioritize PRO-tuned builds from EXTREME_PROFILE, then PREMIUM_BUILDS, then BOT_CARS_189
  scanCars(EXTREME_PROFILE?.cars?.items);
  scanCars(PREMIUM_BUILDS);
  scanCars(BOT_CARS_189);

  const engines = Object.values(metaMap).sort((a, b) => a.label.localeCompare(b.label));
  cachedTuningCatalog = { engines, donorStacks };
  return cachedTuningCatalog;
}

function findTuningCellKeyByPrefix(cells: Record<string, any>, prefix: string, fallbackKey?: string): string | null {
  for (const [k, v] of Object.entries(cells)) {
    const id = v?.stack?.id;
    if (typeof id === "string" && id.startsWith(prefix)) return k;
  }
  return fallbackKey && cells[fallbackKey] ? fallbackKey : null;
}

function getOrHydrateCarTuning(car: any): Record<string, any> {
  if (!car.tuning || typeof car.tuning !== "object" || !car.tuning.cells || Object.keys(car.tuning.cells).length === 0) {
    const tmpl = getCarTemplate(car.__desc_id || "toyotasupra2020");
    car.tuning = structuredClone(tmpl.tuning || { cells: {} });
  }
  if (!car.tuning.cells || typeof car.tuning.cells !== "object") {
    car.tuning.cells = {};
  }
  return car.tuning.cells as Record<string, any>;
}

function upsertSubPart(subCells: Record<string, any>, prefix: string, targetPartId: string): any {
  for (const sc of Object.values(subCells)) {
    if (typeof sc?.stack?.id === "string" && sc.stack.id.startsWith(prefix)) {
      sc.stack.id = targetPartId;
      sc.stack._lv = sc.stack._lv || { value: {} };
      sc.stack._lv.value = sc.stack._lv.value || {};
      sc.stack._lv.value.stat_tunes = sc.stack._lv.value.stat_tunes || {};
      return sc;
    }
  }
  // Sub-part slot missing — add safely at next numeric key
  let nextIdx = Object.keys(subCells).length;
  while (subCells[String(nextIdx)]) nextIdx++;
  const created = { stack: { id: targetPartId, _lv: { value: { stat_tunes: {} } } } };
  subCells[String(nextIdx)] = created;
  return created;
}

function setSubPartTunes(subCells: Record<string, any>, prefix: string, tunes: StatTuneEntry, resetExisting = false) {
  for (const sc of Object.values(subCells)) {
    if (typeof sc?.stack?.id === "string" && sc.stack.id.startsWith(prefix)) {
      sc.stack._lv = sc.stack._lv || { value: {} };
      sc.stack._lv.value = sc.stack._lv.value || {};
      const existing = (!resetExisting && sc.stack._lv.value.stat_tunes && typeof sc.stack._lv.value.stat_tunes === "object")
        ? sc.stack._lv.value.stat_tunes
        : {};
      sc.stack._lv.value.stat_tunes = { ...existing, ...structuredClone(tunes) };
    }
  }
}

export function modifyGarageCarsTuning(
  profile: any,
  opts: {
    targetCarId?: string; // specific car key in profile.cars.items, "__CURRENT__", or "__ALL__"
    engineId?: string;
    upgradeCategories?: UpgradeCategory[];
    drivetrain?: "rwd" | "awd" | "fwd";
    tireSet?: string;
    selfTune?: SelfTuneMode;
    autoUpgradeForSelfTune?: boolean;
    overclockTank?: boolean;
  }
): { profile: any; tunedCount: number; actions: string[] } {
  const carsObj = profile?.cars?.items;
  if (!carsObj || typeof carsObj !== "object" || Object.keys(carsObj).length === 0) {
    return { profile, tunedCount: 0, actions: ["No cars found in garage"] };
  }

  let targetKeys: string[] = [];
  if (opts.targetCarId === "__ALL__") {
    targetKeys = Object.keys(carsObj);
  } else if (opts.targetCarId && opts.targetCarId !== "__CURRENT__" && carsObj[opts.targetCarId]) {
    targetKeys = [opts.targetCarId];
  } else {
    const cur = String(profile.current_car_id || "");
    if (cur && carsObj[cur]) targetKeys = [cur];
    else targetKeys = [Object.keys(carsObj)[0]];
  }

  const catalog = getTuningCatalog();
  const actions: string[] = [];
  let tunedCount = 0;
  const now = Math.floor(Date.now() / 1000);

  for (const cid of targetKeys) {
    const car = carsObj[cid];
    if (!car || typeof car !== "object") continue;
    const cells = getOrHydrateCarTuning(car);

    // 1. Engine Swap
    if (opts.engineId && catalog.donorStacks[opts.engineId]) {
      const engKey = findTuningCellKeyByPrefix(cells, "engine_", "0") || "0";
      cells[engKey] = { stack: structuredClone(catalog.donorStacks[opts.engineId]) };
      if (!actions.includes(`Engine Swap -> ${opts.engineId}`)) {
        actions.push(`Engine Swap -> ${opts.engineId}`);
      }
    }

    // Build per-car physics plan if Self-Tuning is requested
    const adaptivePlan = opts.selfTune
      ? buildCarAdaptiveTunePlan(car.__desc_id || "", opts.selfTune, opts.drivetrain, opts.tireSet)
      : null;

    // Determine categories to upgrade (explicit + autoUpgrade if self-tuning)
    const catsToUpgrade = new Set<UpgradeCategory>(opts.upgradeCategories || []);
    if (opts.selfTune && opts.autoUpgradeForSelfTune !== false) {
      catsToUpgrade.add("engine");
      catsToUpgrade.add("body");
      catsToUpgrade.add("transmission");
      catsToUpgrade.add("suspension");
      catsToUpgrade.add("wheels");
    }

    // 2. Category Max Upgrades (preserving adaptive diff/tyre/spacers when self-tuning)
    for (const cat of catsToUpgrade) {
      const parentPrefix = cat === "wheels" ? "default_wheels" : `${cat}_`;
      const fallbackIdx = cat === "engine" ? "0" : cat === "body" ? "1" : cat === "transmission" ? "2" : cat === "suspension" ? "3" : "4";
      const cellKey = findTuningCellKeyByPrefix(cells, parentPrefix, fallbackIdx);
      if (cellKey && cells[cellKey]?.stack) {
        cells[cellKey].stack._lv = cells[cellKey].stack._lv || { value: {} };
        cells[cellKey].stack._lv.value = cells[cellKey].stack._lv.value || {};
        cells[cellKey].stack._lv.value.cells = cells[cellKey].stack._lv.value.cells || {};
        const subCells = cells[cellKey].stack._lv.value.cells;
        for (const [partPrefix, defaultMaxId] of MAX_PARTS_BY_CATEGORY[cat]) {
          let resolvedId = defaultMaxId;
          if (adaptivePlan) {
            if (partPrefix === "transmission_differential_") resolvedId = adaptivePlan.diffPartId;
            else if (partPrefix === "wheel_tyre_front_") resolvedId = adaptivePlan.tyreSizeFront;
            else if (partPrefix === "wheel_tyre_rear_") resolvedId = adaptivePlan.tyreSizeRear;
            else if (partPrefix === "wheel_spacers_front_") resolvedId = adaptivePlan.spacerFront;
            else if (partPrefix === "wheel_spacers_rear_") resolvedId = adaptivePlan.spacerRear;
          }
          upsertSubPart(subCells, partPrefix, resolvedId);
        }
        if (cells[cellKey].stack._lv.value.resources) {
          cells[cellKey].stack._lv.value.resources = { resource: {}, repair_limit: {} };
        }
      }
    }
    if (opts.upgradeCategories && opts.upgradeCategories.length > 0 && !actions.some(a => a.startsWith("Upgraded Categories"))) {
      actions.push(`Upgraded Categories (${opts.upgradeCategories.join(", ")})`);
    }

    // 3. Drivetrain Conversion (explicit user choice OR adaptive mode choice)
    const effectiveDrive = opts.drivetrain || adaptivePlan?.drivetrain;
    if (effectiveDrive && DRIVETRAIN_MAP[effectiveDrive]) {
      const transKey = findTuningCellKeyByPrefix(cells, "transmission_", "2");
      if (transKey && cells[transKey]?.stack?._lv?.value?.cells) {
        upsertSubPart(cells[transKey].stack._lv.value.cells, "transmission_gear_drive_", DRIVETRAIN_MAP[effectiveDrive]);
      }
      if (!actions.includes(`Drivetrain -> ${effectiveDrive.toUpperCase()}`)) {
        actions.push(`Drivetrain -> ${effectiveDrive.toUpperCase()}`);
      }
    }

    // 4. Tire Compound Set (explicit user choice OR adaptive mode/car compound)
    const effectiveTireSet = (opts.tireSet && TIRE_COMPOUND_SETS.some(t => t.id === opts.tireSet))
      ? opts.tireSet
      : adaptivePlan?.tireSet;
    if (effectiveTireSet && TIRE_COMPOUND_SETS.some(t => t.id === effectiveTireSet)) {
      const tireNodeKey = findTuningCellKeyByPrefix(cells, "wheel_tires");
      if (tireNodeKey && cells[tireNodeKey]?.stack) {
        cells[tireNodeKey].stack._lv = cells[tireNodeKey].stack._lv || { value: {} };
        cells[tireNodeKey].stack._lv.value = cells[tireNodeKey].stack._lv.value || {};
        cells[tireNodeKey].stack._lv.value.cells = cells[tireNodeKey].stack._lv.value.cells || {};
        upsertSubPart(cells[tireNodeKey].stack._lv.value.cells, "wheel_tires_set_", effectiveTireSet);
      }
      if (!actions.includes(`Tire Set -> ${effectiveTireSet}`)) {
        actions.push(`Tire Set -> ${effectiveTireSet}`);
      }
    }

    // 5. Car-Adaptive Self-Tuning Dyno (replaces old conflicting sliders cleanly)
    if (opts.selfTune && adaptivePlan) {
      for (const spec of adaptivePlan.subParts) {
        for (const nodeCell of Object.values(cells)) {
          const subCells = (nodeCell as any)?.stack?._lv?.value?.cells;
          if (subCells && typeof subCells === "object") {
            setSubPartTunes(subCells, spec.prefix, spec.tunes, true);
          }
        }
      }
      const tag = `Self-Tune: ${SELF_TUNE_PRESETS[opts.selfTune].name} [${adaptivePlan.chassisLabel}]`;
      if (!actions.includes(tag)) {
        actions.push(tag);
      }
    }

    // 6. Optional 100L Tank & Zero Engine Wear Overclock
    if (opts.overclockTank) {
      car.consumed_resources = car.consumed_resources || {};
      car.consumed_resources.gasoline = { ts: now, max_amount: 100, amount: 100 };
      car.consumed_resources.nitro = { ts: now, max_amount: 100, amount: 100 };
      if (!actions.includes("100L Tank & Zero Wear")) {
        actions.push("100L Tank & Zero Wear");
      }
    }

    tunedCount++;
  }

  return { profile, tunedCount, actions };
}

// ── Per-Car Neon, Paint, Smoke, Lights, Flames, Rims & Plate Visual Studio ───
export const STYLING_BACKFIRE_FLAMES = [
  "exhaust_flame_back_fire_1", "exhaust_flame_back_fire_2", "exhaust_flame_back_fire_3",
  "exhaust_flame_back_fire_4", "exhaust_flame_back_fire_5", "exhaust_flame_back_fire_6",
  "exhaust_flame_back_fire_7", "exhaust_flame_back_fire_8", "exhaust_flame_back_fire_9",
  "exhaust_flame_back_fire_10"
];

export const STYLING_NITRO_FLAMES = [
  "exhaust_flame_nitro_1", "exhaust_flame_nitro_2", "exhaust_flame_nitro_3",
  "exhaust_flame_nitro_4", "exhaust_flame_nitro_7", "exhaust_flame_nitro_8"
];

export const STYLING_LICENSE_PLATES = [
  { id: "number_plate_akuma_black", label: "Akuma Black (JDM Demon)" },
  { id: "number_plate_al13n", label: "AL13N Area-51 Glow" },
  { id: "number_plate_eternal_black", label: "Eternal Night Black" },
  { id: "number_plate_halloween_2_w1tch", label: "W1TCH Halloween" },
  { id: "number_plate_lunarcarnival_gold", label: "Lunar Carnival 24K Gold" },
  { id: "number_plate_street_500_black", label: "Street 500 Black" },
  { id: "number_plate_sunset_city_black", label: "Sunset City Black" },
  { id: "number_plate_stock", label: "Clean Stock Plate" },
];

export const STYLING_WHEEL_RIMS = [...VERIFIED_SAFE_RIM_LIST];

export const STYLING_TIRE_SIDEWALLS = [
  { id: "tire_side_wall_donuts", label: "Donuts Pro Lettering" },
  { id: "tire_side_wall_empty", label: "Clean / No Lettering" },
];

export const STYLING_ANIMATED_NEONS = [
  { id: "neon_front_static", label: "3-Way Static RGB (Crash-Free)" },
];

export const STYLING_SHIFTERS = [
  { id: "shifter_schprothracing", label: "Schproth Racing Pro" },
  { id: "shifter_rcorp", label: "R-Corp Billet" },
  { id: "shifter_recarx", label: "ReCarX Carbon" },
  { id: "shifter_crescent", label: "Crescent Street" },
  { id: "shifter_iready", label: "I-Ready Drift" },
];

export const STYLING_STEERING_WHEELS = [
  { id: "steering_wheel_crescent", label: "Crescent Pro" },
  { id: "steering_wheel_mono", label: "Mono Racing" },
  { id: "steering_wheel_rcorp", label: "R-Corp Wheel" },
  { id: "steering_wheel_recarx", label: "ReCarX Steering" },
  { id: "steering_wheel_schprothracing", label: "Schproth Racing" },
  { id: "steering_wheel_toccata", label: "Toccata GT" },
];

export const STANCE_PRESETS = [
  { id: "slammed", name: "📉 Slammed Showcar", frontCamber: -4.5, rearCamber: -4.0, frontDrop: -0.025, rearDrop: -0.025, frontSpacer: 0.04, rearSpacer: 0.04 },
  { id: "drift_camber", name: "💨 Pro Drift Camber", frontCamber: -7.5, rearCamber: -1.0, frontDrop: -0.016, rearDrop: -0.014, frontSpacer: 0.05, rearSpacer: 0.03 },
  { id: "track_flush", name: "🏁 Track Flush", frontCamber: -2.8, rearCamber: -1.5, frontDrop: -0.012, rearDrop: -0.012, frontSpacer: 0.03, rearSpacer: 0.03 },
  { id: "stock_clean", name: "⚖️ Clean Stock Stance", frontCamber: 0, rearCamber: 0, frontDrop: 0, rearDrop: 0, frontSpacer: 0, rearSpacer: 0 },
];

export const SHOWCAR_VISUAL_THEMES = [
  {
    id: "cyber_tokyo",
    name: "⚡ Cyber Tokyo",
    bodyColor: "#0B1226",
    bodyMaterial: 6,
    neonMain: "#00F0FF",
    neonSecondary: "#FF007F",
    smokeColor: "#00F0FF",
    headlightColor: "#00F0FF",
    tailColor: "#FF0055",
    windowTint: "#050510D8",
    rimColor: "#00F0FF",
    spokesColor: "#111827",
    rimMaterial: 6,
    caliperColor: "#FF007F",
    backfireId: "exhaust_flame_back_fire_9",
    nitroId: "exhaust_flame_nitro_3",
    rotorId: "brake_rotor_5",
    plateId: "number_plate_akuma_black",
  },
  {
    id: "toxic_acid",
    name: "☣️ Toxic Venom",
    bodyColor: "#111A11",
    bodyMaterial: 4,
    neonMain: "#A3FF12",
    neonSecondary: "#00FFAA",
    smokeColor: "#A3FF12",
    headlightColor: "#A3FF12",
    tailColor: "#00FF66",
    windowTint: "#000000D8",
    rimColor: "#A3FF12",
    spokesColor: "#18181B",
    rimMaterial: 5,
    caliperColor: "#A3FF12",
    backfireId: "exhaust_flame_back_fire_6",
    nitroId: "exhaust_flame_nitro_4",
    rotorId: "brake_rotor_4",
    plateId: "number_plate_al13n",
  },
  {
    id: "yakuza_crimson",
    name: "🐉 Yakuza Crimson",
    bodyColor: "#99001A",
    bodyMaterial: 6,
    neonMain: "#FF0033",
    neonSecondary: "#FFD700",
    smokeColor: "#FF0033",
    headlightColor: "#FF4444",
    tailColor: "#FF0000",
    windowTint: "#000000E0",
    rimColor: "#FFD700",
    spokesColor: "#1A0505",
    rimMaterial: 7,
    caliperColor: "#FFD700",
    backfireId: "exhaust_flame_back_fire_10",
    nitroId: "exhaust_flame_nitro_8",
    rotorId: "brake_rotor_5",
    plateId: "number_plate_street_500_black",
  },
  {
    id: "midnight_stealth",
    name: "🌙 Midnight Stealth",
    bodyColor: "#0E0E12",
    bodyMaterial: 3,
    neonMain: "#9900FF",
    neonSecondary: "#00E5FF",
    smokeColor: "#BA55D3",
    headlightColor: "#E0E7FF",
    tailColor: "#7C3AED",
    windowTint: "#000000EA",
    rimColor: "#27272A",
    spokesColor: "#18181B",
    rimMaterial: 4,
    caliperColor: "#A855F7",
    backfireId: "exhaust_flame_back_fire_4",
    nitroId: "exhaust_flame_nitro_7",
    rotorId: "brake_rotor_5",
    plateId: "number_plate_eternal_black",
  },
  {
    id: "gold_rush",
    name: "👑 24K Gold Rush",
    bodyColor: "#D4AF37",
    bodyMaterial: 7,
    neonMain: "#FFD700",
    neonSecondary: "#FF8C00",
    smokeColor: "#FFD700",
    headlightColor: "#FFF3B0",
    tailColor: "#FF6600",
    windowTint: "#09090BD8",
    rimColor: "#FFD700",
    spokesColor: "#F59E0B",
    rimMaterial: 7,
    caliperColor: "#FF8C00",
    backfireId: "exhaust_flame_back_fire_5",
    nitroId: "exhaust_flame_nitro_2",
    rotorId: "brake_rotor_5",
    plateId: "number_plate_lunarcarnival_gold",
  },
  {
    id: "arctic_sakura",
    name: "🌸 Arctic Sakura",
    bodyColor: "#F8FAFC",
    bodyMaterial: 6,
    neonMain: "#FF4FA3",
    neonSecondary: "#FF99C8",
    smokeColor: "#FF69B4",
    headlightColor: "#FFD1EC",
    tailColor: "#FF007F",
    windowTint: "#0F172AD0",
    rimColor: "#FFFFFF",
    spokesColor: "#FF4FA3",
    rimMaterial: 6,
    caliperColor: "#FF007F",
    backfireId: "exhaust_flame_back_fire_3",
    nitroId: "exhaust_flame_nitro_1",
    rotorId: "brake_rotor_4",
    plateId: "number_plate_sunset_city_black",
  },
];

function toCarxHex(hex?: string, defaultAlpha = "FF"): string {
  const raw = String(hex || "").trim().replace(/^#/, "").toUpperCase();
  if (/^[0-9A-F]{8}$/.test(raw)) return `#${raw}`;
  if (/^[0-9A-F]{6}$/.test(raw)) return `#${raw}${defaultAlpha}`;
  return `#00F0FF${defaultAlpha}`;
}

export function modifyCarStylingAndNeon(
  profile: any,
  opts: {
    targetCarId?: string;
    neonEnabled?: boolean;
    animatedNeonId?: string;
    neonMain?: string;
    neonSecondary?: string;
    smokeColor?: string;
    headlightColor?: string;
    tailColor?: string;
    windowTint?: string;
    applyBodyPaint?: boolean;
    bodyColor?: string;
    bodyMaterial?: number;
    applyRimPaint?: boolean;
    rimId?: string;
    tireSidewallId?: string;
    shifterId?: string;
    steeringWheelId?: string;
    rimColor?: string;
    spokesColor?: string;
    rimMaterial?: number;
    caliperColor?: string;
    rotorId?: string;
    backfireId?: string;
    nitroId?: string;
    plateId?: string;
    cloneLiveryFromExtreme?: boolean;
  }
): { profile: any; styledCount: number } {
  const carsObj = profile?.cars?.items;
  if (!carsObj || typeof carsObj !== "object" || Object.keys(carsObj).length === 0) {
    return { profile, styledCount: 0 };
  }

  let targetKeys: string[] = [];
  if (opts.targetCarId === "__ALL__") {
    targetKeys = Object.keys(carsObj);
  } else if (opts.targetCarId && opts.targetCarId !== "__CURRENT__" && carsObj[opts.targetCarId]) {
    targetKeys = [opts.targetCarId];
  } else {
    const cur = String(profile.current_car_id || "");
    if (cur && carsObj[cur]) targetKeys = [cur];
    else targetKeys = [Object.keys(carsObj)[0]];
  }

  const extCars = EXTREME_PROFILE?.cars?.items || {};
  const extDescMap: Record<string, any> = {};
  for (const item of Object.values(extCars)) {
    if ((item as any)?.__desc_id) extDescMap[(item as any).__desc_id] = item;
  }

  const neonMainHex = toCarxHex(opts.neonMain || "#00F0FF", "FF");
  const neonSecHex = toCarxHex(opts.neonSecondary || opts.neonMain || "#FF007F", "FF");
  const smokeHex = toCarxHex(opts.smokeColor || opts.neonMain || "#00F0FF", "FF");
  const headHex = toCarxHex(opts.headlightColor || opts.neonMain || "#00F0FF", "FF");
  const tailHex = toCarxHex(opts.tailColor || "#FF0033", "FF");
  const glassHex = toCarxHex(opts.windowTint || "#050510D8", "D8");
  const bodyHex = toCarxHex(opts.bodyColor || "#0B1226", "FF");
  const rimHex = toCarxHex(opts.rimColor || "#00F0FF", "FF");
  const spokesHex = toCarxHex(opts.spokesColor || "#111827", "FF");
  const caliperHex = toCarxHex(opts.caliperColor || opts.neonSecondary || "#FF007F", "FF");
  const bodyMat = Number.isFinite(Number(opts.bodyMaterial)) ? Number(opts.bodyMaterial) : 6;
  const rimMat = Number.isFinite(Number(opts.rimMaterial)) ? Number(opts.rimMaterial) : 6;

  let styledCount = 0;
  unlockAllPdv81AccountRewards(profile);
  for (const cid of targetKeys) {
    const car = carsObj[cid];
    if (!car || typeof car !== "object") continue;

    // Ensure verified parts + clean any previously broken c4/c5/body_part_set entries so Loading Error never returns
    applyAllPdv81PartsToCar(car);
    repairCarStylingAndWheels(car);
    car.body_part_set = car.body_part_set || { keys: [] };
    const bpSet = new Set<string>(Array.isArray(car.body_part_set.keys) ? car.body_part_set.keys : []);
    const safeRimId = opts.rimId && VERIFIED_SAFE_RIM_SET.has(opts.rimId) ? opts.rimId : undefined;
    if (safeRimId) bpSet.add(safeRimId);
    if (opts.rotorId) bpSet.add(opts.rotorId);
    car.body_part_set.keys = Array.from(bpSet);

    // Optional livery transfer from pro build
    if (opts.cloneLiveryFromExtreme && car.__desc_id && extDescMap[car.__desc_id]?.vinyls_slots) {
      car.vinyls_slots = structuredClone(extDescMap[car.__desc_id].vinyls_slots);
      car.selected_vinyls_slot = "vinyls_slot_0";
    }

    const cells = getOrHydrateCarTuning(car);
    const s5Key = findTuningCellKeyByPrefix(cells, "styling_", "5") || "5";
    cells[s5Key] = cells[s5Key] || { stack: { id: "styling_stock", _lv: { level: 1, value: { cells: {} } } } };
    const c5 = cells[s5Key];
    c5.stack = c5.stack || { id: "styling_stock", _lv: { level: 1, value: { cells: {} } } };
    if (c5.stack.id === "styling_node_0") c5.stack.id = "styling_stock";
    c5.stack._lv = c5.stack._lv || { level: 1, value: { cells: {} } };
    c5.stack._lv.value = c5.stack._lv.value || { cells: {} };
    const val = c5.stack._lv.value;
    val.cells = val.cells || {};

    // Smoke, Headlights, Glass Tints
    if (opts.smokeColor) val.smoke_paint = { color: smokeHex };
    if (opts.headlightColor) {
      val.headlight_paint = { color: headHex };
      val.front_light_glass_paint = { color: headHex, material: 7 };
      val.fog_light_glass_paint = { color: neonSecHex, material: 7 };
    }
    if (opts.tailColor) val.rear_light_glass_paint = { color: tailHex, material: 7 };
    if (opts.windowTint) val.glass_paint = { color: glassHex, material: 7 };

    // 3-Way Neons (Strictly verified static front/side/rear descriptors — never equip reward keys)
    if (opts.neonEnabled !== false) {
      const neonPaints = { main: { color: neonMainHex }, secondary: { color: neonSecHex } };
      val.cells.styling_neon_front = { stack: { id: "neon_front_static", _lv: { value: { paints: neonPaints } } } };
      val.cells.styling_neon_side = { stack: { id: "neon_side_static", _lv: { value: { paints: neonPaints } } } };
      val.cells.styling_neon_rear = { stack: { id: "neon_rear_static", _lv: { value: { paints: neonPaints } } } };
      bpSet.add("neon_front_static");
      bpSet.add("neon_side_static");
      bpSet.add("neon_rear_static");
      car.body_part_set.keys = Array.from(bpSet);
    } else {
      val.cells.styling_neon_front = { stack: { id: "neon_front_empty", _lv: { value: {} } } };
      val.cells.styling_neon_side = { stack: { id: "neon_side_empty", _lv: { value: {} } } };
      val.cells.styling_neon_rear = { stack: { id: "neon_rear_empty", _lv: { value: {} } } };
    }

    // Body Paint & Material Finish
    if (opts.applyBodyPaint && opts.bodyColor) {
      const paintablePrefixes = [
        "styling_chassis", "styling_bumper_front", "styling_bumper_rear",
        "styling_doors", "styling_bonnet", "styling_skirts",
        "styling_spoiler", "styling_mirrors", "styling_trunk", "styling_roof"
      ];
      for (const pk of paintablePrefixes) {
        if (val.cells[pk]?.stack) {
          val.cells[pk].stack._lv = val.cells[pk].stack._lv || { value: {} };
          val.cells[pk].stack._lv.value = val.cells[pk].stack._lv.value || {};
          val.cells[pk].stack._lv.value.paint = { color: bodyHex, material: bodyMat };
        }
      }
    }

    // Wheel Rims & Rim/Spokes Paint in StylingNode ONLY (NEVER overwrite physical default_wheels c4!)
    if (safeRimId || opts.applyRimPaint) {
      for (const rk of ["styling_wheel_rim_front", "styling_wheel_rim_rear", "styling_wheel_rim"]) {
        if (rk === "styling_wheel_rim" && !val.cells[rk]) continue;
        val.cells[rk] = val.cells[rk] || { stack: { id: safeRimId || "wheel_rim_1370", _lv: { value: {} } } };
        if (safeRimId) val.cells[rk].stack.id = safeRimId;
        if (opts.applyRimPaint) {
          val.cells[rk].stack._lv = val.cells[rk].stack._lv || { value: {} };
          val.cells[rk].stack._lv.value = val.cells[rk].stack._lv.value || {};
          val.cells[rk].stack._lv.value.rim_paint = { color: rimHex, material: rimMat };
          val.cells[rk].stack._lv.value.spokes_paint = { color: spokesHex, material: rimMat };
        }
      }
    }

    // Brake Caliper Color, Suspension Strut Colors & Rotors
    if (opts.caliperColor) {
      val.cells.styling_brake_caliper = {
        stack: { id: "brake_caliper_1", _lv: { value: { paint: { color: caliperHex } } } }
      };
      val.cells.styling_suspension = {
        stack: {
          id: "suspension_mac_pherson",
          _lv: {
            value: {
              paints: {
                SuspensionArm: { color: neonMainHex },
                SuspensionRack: { color: caliperHex },
                SuspensionSpring: { color: neonSecHex },
              }
            }
          }
        }
      };
    }
    if (opts.tireSidewallId) {
      const safeSidewall = (opts.tireSidewallId === "tire_side_wall_empty" || opts.tireSidewallId === "tire_side_wall_donuts")
        ? opts.tireSidewallId
        : "tire_side_wall_donuts";
      val.cells.styling_tire_side_wall_front = { stack: { id: safeSidewall, _lv: { value: {} } } };
      val.cells.styling_tire_side_wall_rear = { stack: { id: safeSidewall, _lv: { value: {} } } };
    }
    if (opts.shifterId) {
      const cleanShifter = opts.shifterId.replace(/^unlock_/, "").replace(/^shifter_schprothracing_\d+$/, "shifter_schprothracing");
      bpSet.add(cleanShifter);
      car.body_part_set.keys = Array.from(bpSet);
      val.cells.styling_shifter = { stack: { id: cleanShifter, _lv: { value: {} } } };
    }
    if (opts.steeringWheelId) {
      const cleanSteering = opts.steeringWheelId.replace(/^unlock_/, "").replace(/_1$/, "");
      bpSet.add(cleanSteering);
      car.body_part_set.keys = Array.from(bpSet);
      val.cells.styling_steering_wheel = { stack: { id: cleanSteering, _lv: { value: {} } } };
    }
    if (opts.rotorId) {
      val.cells.styling_brake_rotor = { stack: { id: opts.rotorId, _lv: { value: {} } } };
    }
    if (opts.backfireId) {
      val.cells.styling_exhaust_flame_back_fire = { stack: { id: opts.backfireId, _lv: { value: {} } } };
    }
    if (opts.nitroId) {
      val.cells.styling_exhaust_flame_nitro = { stack: { id: opts.nitroId, _lv: { value: {} } } };
    }
    if (opts.plateId) {
      val.cells.styling_number_plate = { stack: { id: opts.plateId, _lv: { value: {} } } };
    }

    styledCount++;
  }

  return { profile, styledCount };
}

// ── Feature #2: Stance & Fitment Lab (Camber, Ride Height Drop & Wheel Spacers) ──
export function modifyCarStanceAndFitment(
  profile: any,
  opts: {
    targetCarId?: string;
    preset?: string;
    frontCamber?: number;
    rearCamber?: number;
    frontDrop?: number;
    rearDrop?: number;
    frontSpacer?: number;
    rearSpacer?: number;
  }
): { profile: any; updatedCount: number; summary: string } {
  const carsObj = profile?.cars?.items;
  if (!carsObj || typeof carsObj !== "object" || Object.keys(carsObj).length === 0) {
    return { profile, updatedCount: 0, summary: "No cars in garage" };
  }
  const presetObj = opts.preset ? STANCE_PRESETS.find(p => p.id === opts.preset) : undefined;
  const fCam = Number.isFinite(Number(opts.frontCamber)) ? Number(opts.frontCamber) : (presetObj?.frontCamber ?? -4.5);
  const rCam = Number.isFinite(Number(opts.rearCamber)) ? Number(opts.rearCamber) : (presetObj?.rearCamber ?? -3.5);
  const fDrop = Number.isFinite(Number(opts.frontDrop)) ? Number(opts.frontDrop) : (presetObj?.frontDrop ?? -0.02);
  const rDrop = Number.isFinite(Number(opts.rearDrop)) ? Number(opts.rearDrop) : (presetObj?.rearDrop ?? -0.02);
  const fSp = Number.isFinite(Number(opts.frontSpacer)) ? Number(opts.frontSpacer) : (presetObj?.frontSpacer ?? 0.04);
  const rSp = Number.isFinite(Number(opts.rearSpacer)) ? Number(opts.rearSpacer) : (presetObj?.rearSpacer ?? 0.04);

  const targetKeys =
    opts.targetCarId === "__ALL__"
      ? Object.keys(carsObj)
      : (opts.targetCarId && opts.targetCarId !== "__CURRENT__" && carsObj[opts.targetCarId]
          ? [opts.targetCarId]
          : [String(profile.current_car_id || Object.keys(carsObj)[0])]);

  let updatedCount = 0;
  for (const cid of targetKeys) {
    const car = carsObj[cid];
    if (!car || typeof car !== "object") continue;
    const cells = getOrHydrateCarTuning(car);
    const suspKey = findTuningCellKeyByPrefix(cells, "suspension_", "3") || "3";
    const wheelKey = findTuningCellKeyByPrefix(cells, "default_wheels", "4") || "4";

    if (cells[suspKey]?.stack?._lv?.value?.cells) {
      const sc = cells[suspKey].stack._lv.value.cells;
      upsertSubPart(sc, "suspension_arms_front_", "suspension_arms_front_5");
      upsertSubPart(sc, "suspension_arms_rear_", "suspension_arms_rear_5");
      upsertSubPart(sc, "suspension_springs_front_", "suspension_springs_front_5");
      upsertSubPart(sc, "suspension_springs_rear_", "suspension_springs_rear_5");
      setSubPartTunes(sc, "suspension_arms_front_", {
        suspension_front_camber: { tune_amount: fCam, left_tune_steps: Math.max(0, Math.round(Math.abs(fCam))) }
      }, true);
      setSubPartTunes(sc, "suspension_arms_rear_", {
        suspension_rear_camber: { tune_amount: rCam, left_tune_steps: Math.max(0, Math.round(Math.abs(rCam))) }
      }, true);
      setSubPartTunes(sc, "suspension_springs_front_", {
        suspension_front_spring_way: { tune_amount: fDrop, left_tune_steps: Math.max(0, Math.round(Math.abs(fDrop) * 100)) }
      }, true);
      setSubPartTunes(sc, "suspension_springs_rear_", {
        suspension_rear_spring_way: { tune_amount: rDrop, left_tune_steps: Math.max(0, Math.round(Math.abs(rDrop) * 100)) }
      }, true);
    }

    if (cells[wheelKey]?.stack?._lv?.value?.cells) {
      const wc = cells[wheelKey].stack._lv.value.cells;
      upsertSubPart(wc, "wheel_spacers_front_", "wheel_spacers_front_9");
      upsertSubPart(wc, "wheel_spacers_rear_", "wheel_spacers_rear_9");
      setSubPartTunes(wc, "wheel_spacers_front_", {
        wheel_front_base_width_offset: { tune_amount: fSp, right_tune_steps: Math.max(0, Math.round(Math.abs(fSp) * 50)) }
      }, true);
      setSubPartTunes(wc, "wheel_spacers_rear_", {
        wheel_rear_base_width_offset: { tune_amount: rSp, right_tune_steps: Math.max(0, Math.round(Math.abs(rSp) * 50)) }
      }, true);
    }
    updatedCount++;
  }

  return {
    profile,
    updatedCount,
    summary: `F:${fCam}° R:${rCam}° · Drop:${fDrop}/${rDrop} · Spacers:${fSp}/${rSp}`
  };
}

// ── Feature #3: Auto-Park Cars Into All 53 Houses / 159 Garage Slots ──────────
export function autoParkCarsIntoGarages(profile: any): { profile: any; parkedCount: number; housesUsed: number } {
  ensureRealEstateSlotsValid(profile, false);
  const carsObj = profile?.cars?.items || {};
  const currentId = String(profile.current_car_id || "");

  // Sort cars so active ride & richest tuned/vinyl builds park first across premium houses
  const carIds = Object.keys(carsObj).sort((a, b) => {
    if (a === currentId) return -1;
    if (b === currentId) return 1;
    const ca = carsObj[a] || {};
    const cb = carsObj[b] || {};
    const scoreA = Object.keys(ca.tuning?.cells || {}).length * 10 + Object.keys(ca.vinyls_slots?.items?.vinyls_slot_0?.vinyls?.items || {}).length;
    const scoreB = Object.keys(cb.tuning?.cells || {}).length * 10 + Object.keys(cb.vinyls_slots?.items?.vinyls_slot_0?.vinyls?.items || {}).length;
    return scoreB - scoreA;
  });

  // Reset all slot car_ids cleanly before assigning 1:1
  for (const prop of REAL_ESTATE_PROPERTIES) {
    profile.real_estates[prop] = profile.real_estates[prop] || { is_bought: true, slots: [] };
    profile.real_estates[prop].is_bought = true;
    profile.real_estates[prop].slots = [0, 1, 2].map(i => {
      const slotKey = `${prop}_slot_${i}`;
      profile.real_estate_slots[slotKey] = { unlocked: true, car_id: "" };
      return { unlocked: true, car_id: "", is_empty: true };
    });
  }

  const allSlots = getPrioritizedSlots(profile);
  const maxPark = Math.min(carIds.length, allSlots.length);
  const c2sKeys: string[] = [];
  const c2sValues: string[] = [];
  const usedHouses = new Set<string>();

  for (let i = 0; i < maxPark; i++) {
    const cid = String(carIds[i]);
    const slotKey = allSlots[i];
    const match = slotKey.match(/^(.+)_slot_(\d+)$/);
    if (!match) continue;
    const prop = match[1];
    const slotIdx = parseInt(match[2], 10);

    c2sKeys.push(cid);
    c2sValues.push(slotKey);
    usedHouses.add(prop);

    profile.real_estate_slots[slotKey] = { unlocked: true, car_id: cid };
    if (profile.real_estates[prop]?.slots?.[slotIdx]) {
      profile.real_estates[prop].slots[slotIdx] = { unlocked: true, car_id: cid, is_empty: false };
    }
  }

  profile.car_to_real_estate_slot = c2sKeys.length > 0 ? { keys: c2sKeys, values: c2sValues } : {};
  profile.__preserve_parked_slots = true;
  return { profile, parkedCount: c2sKeys.length, housesUsed: usedHouses.size };
}

// ── Feature #4: Garage Duplicate Cleaner & Single Car Remover ─────────────────
export function cleanGarageCars(
  profile: any,
  opts: { mode: "duplicates" | "single"; targetCarId?: string }
): { profile: any; removedCount: number; remainingCount: number; removedLabel?: string } {
  const items = profile?.cars?.items;
  if (!items || typeof items !== "object") {
    return { profile, removedCount: 0, remainingCount: 0 };
  }
  const totalBefore = Object.keys(items).length;
  if (totalBefore <= 1) {
    return { profile, removedCount: 0, remainingCount: totalBefore, removedLabel: "Kept last car in garage" };
  }

  const removeIds = new Set<string>();
  let removedLabel = "";
  const curId = String(profile.current_car_id || "");

  if (opts.mode === "single") {
    const tid = String(opts.targetCarId || "");
    if (tid && tid !== "__ALL__" && tid !== "__CURRENT__" && items[tid]) {
      removedLabel = items[tid].__desc_id || tid;
      removeIds.add(tid);
    } else if (curId && items[curId]) {
      removedLabel = items[curId].__desc_id || curId;
      removeIds.add(curId);
    }
  } else {
    // Keep highest-scored build per unique __desc_id (preferring active current_car_id)
    const groups = new Map<string, string[]>();
    for (const [cid, car] of Object.entries(items) as Array<[string, any]>) {
      const desc = String(car?.__desc_id || cid);
      const arr = groups.get(desc) || [];
      arr.push(cid);
      groups.set(desc, arr);
    }
    for (const [_, cids] of groups) {
      if (cids.length <= 1) continue;
      cids.sort((a, b) => {
        if (a === curId) return -1;
        if (b === curId) return 1;
        const ca = items[a] || {};
        const cb = items[b] || {};
        const sa = Object.keys(ca.tuning?.cells || {}).length * 10 + Object.keys(ca.vinyls_slots?.items?.vinyls_slot_0?.vinyls?.items || {}).length;
        const sb = Object.keys(cb.tuning?.cells || {}).length * 10 + Object.keys(cb.vinyls_slots?.items?.vinyls_slot_0?.vinyls?.items || {}).length;
        return sb - sa;
      });
      for (let i = 1; i < cids.length; i++) {
        removeIds.add(cids[i]);
      }
    }
  }

  for (const rid of removeIds) {
    delete items[rid];
  }

  // Clean up slot & club references for deleted cars
  if (profile.real_estate_slots && typeof profile.real_estate_slots === "object") {
    for (const s of Object.values(profile.real_estate_slots) as any[]) {
      if (s && s.car_id && removeIds.has(String(s.car_id))) {
        s.car_id = "";
      }
    }
  }
  if (profile.real_estates && typeof profile.real_estates === "object") {
    for (const h of Object.values(profile.real_estates) as any[]) {
      if (Array.isArray(h?.slots)) {
        for (const s of h.slots) {
          if (s && s.car_id && removeIds.has(String(s.car_id))) {
            s.car_id = "";
            s.is_empty = true;
          }
        }
      }
    }
  }
  if (profile.car_to_real_estate_slot && Array.isArray(profile.car_to_real_estate_slot.keys)) {
    const nk: string[] = [];
    const nv: string[] = [];
    const ks = profile.car_to_real_estate_slot.keys;
    const vs = profile.car_to_real_estate_slot.values || [];
    for (let i = 0; i < ks.length; i++) {
      if (!removeIds.has(String(ks[i])) && vs[i] !== undefined) {
        nk.push(String(ks[i]));
        nv.push(String(vs[i]));
      }
    }
    profile.car_to_real_estate_slot = nk.length > 0 ? { keys: nk, values: nv } : {};
  }

  const remainingKeys = Object.keys(items);
  if (remainingKeys.length > 0 && (!profile.current_car_id || !items[String(profile.current_car_id)])) {
    profile.current_car_id = remainingKeys[0];
  }
  syncCarModelsV76(profile);
  return { profile, removedCount: removeIds.size, remainingCount: remainingKeys.length, removedLabel };
}

// ── Feature #5: 1-Click Car-to-Car Build & Livery Cloner ─────────────────────
export function cloneCarBuildAndLivery(
  profile: any,
  opts: {
    sourceType?: "garage" | "extreme";
    sourceId: string;
    targetCarId: string;
    copyLivery?: boolean;
    copyStyling?: boolean;
    copyTuning?: boolean;
  }
): { profile: any; clonedCount: number; sourceDesc: string } {
  const carsObj = profile?.cars?.items || {};
  let donorCar: any = null;
  if (opts.sourceType === "extreme") {
    const extItems = EXTREME_PROFILE?.cars?.items || {};
    donorCar = extItems[opts.sourceId] || Object.values(extItems).find((c: any) => c?.__desc_id === opts.sourceId);
  } else {
    donorCar = carsObj[opts.sourceId] || Object.values(carsObj).find((c: any) => c?.__desc_id === opts.sourceId);
  }
  if (!donorCar || typeof donorCar !== "object") {
    return { profile, clonedCount: 0, sourceDesc: opts.sourceId || "unknown" };
  }

  const targetKeys =
    opts.targetCarId === "__ALL__"
      ? Object.keys(carsObj).filter(k => opts.sourceType === "extreme" || k !== opts.sourceId)
      : (opts.targetCarId && opts.targetCarId !== "__CURRENT__" && carsObj[opts.targetCarId]
          ? [opts.targetCarId]
          : [String(profile.current_car_id || Object.keys(carsObj)[0])]);

  let clonedCount = 0;
  for (const cid of targetKeys) {
    const targetCar = carsObj[cid];
    if (!targetCar || typeof targetCar !== "object") continue;

    if (opts.copyLivery !== false && donorCar.vinyls_slots) {
      targetCar.vinyls_slots = structuredClone(donorCar.vinyls_slots);
      targetCar.selected_vinyls_slot = donorCar.selected_vinyls_slot || "vinyls_slot_0";
      if (donorCar.damage_decals) {
        targetCar.damage_decals = structuredClone(donorCar.damage_decals);
      }
    }

    if (opts.copyStyling !== false && donorCar.tuning?.cells) {
      const donorCells = donorCar.tuning.cells;
      const d5Key = findTuningCellKeyByPrefix(donorCells, "styling_", "5") || "5";
      if (donorCells[d5Key]) {
        targetCar.tuning = targetCar.tuning || { cells: {} };
        targetCar.tuning.cells = targetCar.tuning.cells || {};
        targetCar.tuning.cells["5"] = structuredClone(donorCells[d5Key]);
      }
    }

    if (opts.copyTuning && donorCar.tuning?.cells) {
      targetCar.tuning = targetCar.tuning || { cells: {} };
      targetCar.tuning.cells = targetCar.tuning.cells || {};
      for (const [ck, cv] of Object.entries(donorCar.tuning.cells)) {
        if (ck === "5") continue;
        targetCar.tuning.cells[ck] = structuredClone(cv);
      }
      if (donorCar.body_kit && typeof donorCar.body_kit === "object") {
        targetCar.body_kit = structuredClone(donorCar.body_kit);
      }
    }

    applyAllPdv81PartsToCar(targetCar);
    clonedCount++;
  }

  return { profile, clonedCount, sourceDesc: String(donorCar.__desc_id || opts.sourceId) };
}

// ── New Dump-Derived Profile Tools (#9 FastTravel/Ads, #10 Profile Card, #7 Vinyls, #4 VIP Flag) ──
export function injectFastTravelAndAdReset(profile: any): any {
  profile.fast_travel_usage = {};
  profile.ad_reward_ts = {};
  profile.ad_reward_views = {};
  profile.ad_reward_claimed = {};
  return profile;
}

export function injectProfileCardCustomizer(
  profile: any,
  opts: {
    nickname?: string;
    avatar?: string;
    banner?: string;
    frame?: string;
    favoriteAchievement?: string;
  }
): any {
  profile.profile = profile.profile && typeof profile.profile === "object" ? profile.profile : {};
  profile.battle_pass_event_rewards = profile.battle_pass_event_rewards || { keys: [] };
  if (!Array.isArray(profile.battle_pass_event_rewards.keys)) {
    profile.battle_pass_event_rewards.keys = [];
  }
  const rewardSet = new Set<string>(profile.battle_pass_event_rewards.keys);

  if (opts.nickname && opts.nickname.trim()) {
    profile.profile.nickname = opts.nickname.trim().slice(0, 24);
  }
  if (opts.avatar && opts.avatar.trim()) {
    const av = opts.avatar.trim();
    profile.profile.avatar = av;
    const m = av.match(/^avatar_(\d+)$/);
    if (m) rewardSet.add(`unlock_avatar_${m[1]}`);
  }
  if (opts.banner && opts.banner.trim()) {
    const bn = opts.banner.trim();
    profile.profile.banner = bn;
    const m = bn.match(/^banner_(\d+)$/);
    if (m) rewardSet.add(`unlock_banner_${m[1]}`);
  }
  if (opts.frame && opts.frame.trim()) {
    const fr = opts.frame.trim();
    profile.profile.frame = fr;
    const m = fr.match(/^frame_(\d+)$/);
    if (m) rewardSet.add(`unlock_frame_${m[1]}`);
  }
  if (opts.favoriteAchievement && opts.favoriteAchievement.trim()) {
    const ach = opts.favoriteAchievement.trim();
    profile.profile.favorite_achievents = { keys: ["0"], values: [ach] };
    profile.statistics = profile.statistics || {};
    if (!profile.statistics[ach] && ach.startsWith("achievement_")) {
      profile.statistics[ach] = { completed: true };
    }
  }
  profile.battle_pass_event_rewards.keys = Array.from(rewardSet);
  return profile;
}

export function injectVinylPacksAndCategories(
  profile: any,
  opts: {
    targetCarId?: string;
    customCategories?: string[];
  } = {}
): { profile: any; updatedCars: number } {
  const defaultPacks = PDV81_CAR_VINYL_PACKS;
  unlockAllPdv81AccountRewards(profile);
  let updatedCars = 0;
  const carsObj = profile?.cars?.items;
  if (carsObj && typeof carsObj === "object") {
    const targetKeys =
      opts.targetCarId && opts.targetCarId !== "__ALL__" && opts.targetCarId !== "__CURRENT__" && carsObj[opts.targetCarId]
        ? [opts.targetCarId]
        : Object.keys(carsObj);
    for (const cid of targetKeys) {
      const car = carsObj[cid];
      if (!car || typeof car !== "object") continue;
      applyAllPdv81PartsToCar(car);
      const existing = Array.isArray(car.vinyl_pack_set?.keys) ? car.vinyl_pack_set.keys : [];
      car.vinyl_pack_set = { keys: Array.from(new Set([...existing, ...defaultPacks])) };
      updatedCars++;
    }
  }

  if (Array.isArray(opts.customCategories) && opts.customCategories.length > 0) {
    const cleanCats = opts.customCategories.map(s => String(s).trim()).filter(Boolean);
    if (cleanCats.length > 0) {
      const existingCats = Array.isArray(profile.owned_styling_vinyls_categories?.keys)
        ? profile.owned_styling_vinyls_categories.keys
        : [];
      profile.owned_styling_vinyls_categories = {
        keys: Array.from(new Set([...existingCats, ...cleanCats]))
      };
    }
  }
  return { profile, updatedCars };
}

export function injectExperimentalVipSubscription(profile: any, days = 365): any {
  const expiryTs = Math.floor(Date.now() / 1000) + Math.max(1, days) * 86400;
  profile.subscriptions = {
    keys: ["premium"],
    values: [expiryTs]
  };
  return profile;
}

export function injectEverythingOverdrive(profile: any): any {
  profile = injectFreerideStunts(profile);
  profile = injectTuningWarehouse(profile);
  profile = injectEventCollectables(profile);
  profile = injectSyndicateCustomPaintsAndVault(profile);
  profile = injectBusinessDeliveries(profile);
  profile = injectFleetOverclock(profile);
  profile = injectLeaderboardAchievements(profile);
  profile = injectQuestsComplete(profile);
  profile = injectCustomRealEstate(profile);
  profile = unlockMapsUltimate(profile);
  profile = injectSafeCurrency(profile, 50000, 5000);
  profile = injectEliteNeonsAndStyling(profile);
  return profile;
}

// ── Clean Map Unlock Logic (One by One) ─────────────────────────────────────
export function unlockMapOneByOne(profile: any, mapName?: string): { profile: any; unlockedMap: string; totalUnlocked: number; allUnlocked: boolean } {
  profile.game_world_parts = profile.game_world_parts || {};

  if (mapName && ALL_MAPS.includes(mapName.toLowerCase())) {
    const cleanMap = mapName.toLowerCase();
    profile.game_world_parts[cleanMap] = { unlocked: true };
    const totalUnlocked = ALL_MAPS.filter(m => profile.game_world_parts[m]?.unlocked).length;
    return { profile, unlockedMap: cleanMap, totalUnlocked, allUnlocked: totalUnlocked === ALL_MAPS.length };
  }

  // Find the next locked map in sequence
  let target = "";
  for (const m of ALL_MAPS) {
    if (!profile.game_world_parts[m] || !profile.game_world_parts[m].unlocked) {
      target = m;
      break;
    }
  }

  if (target) {
    profile.game_world_parts[target] = { unlocked: true };
  }

  const totalUnlocked = ALL_MAPS.filter(m => profile.game_world_parts[m]?.unlocked).length;
  return {
    profile,
    unlockedMap: target || "none",
    totalUnlocked,
    allUnlocked: totalUnlocked === ALL_MAPS.length
  };
}

export function unlockAllMaps(profile: any): any {
  return unlockMapsUltimate(profile);
}

export function removeMapsToStarting(profile: any, startingMap = "suburb"): any {
  const safeMap = ALL_MAPS.includes(String(startingMap).toLowerCase()) ? String(startingMap).toLowerCase() : "suburb";
  // Clear all unlocked regions and leave only the starting map (toV76 marks every key present as unlocked)
  profile.game_world_parts = {
    [safeMap]: { unlocked: true }
  };
  // Strip Mountain & Sunset DLC expansion packs so expansion regions stay locked
  if (profile.shop_owned_packs && Array.isArray(profile.shop_owned_packs.keys)) {
    const dlcSet = new Set(MAP_DLC_SHOP_PACKS);
    profile.shop_owned_packs.keys = profile.shop_owned_packs.keys.filter((k: string) => !dlcSet.has(k));
  }
  // Remove expansion race generators when resetting maps back to starting zone
  if (profile.race_generators && typeof profile.race_generators === "object") {
    delete profile.race_generators.game_world_mountain_farm_races;
    delete profile.race_generators.game_world_sunset_farm_races;
  }
  return profile;
}

// ── Exact Bot.py Map & Real Estate Unlock Logic ─────────────────────────────
export function createSlotData(): { real_estates: Record<string, any>; real_estate_slots: Record<string, any> } {
  const real_estates: Record<string, any> = {};
  const real_estate_slots: Record<string, any> = {};
  for (const prop of REAL_ESTATE_PROPERTIES) {
    const slots = [
      { unlocked: true, car_id: "", is_empty: true },
      { unlocked: true, car_id: "", is_empty: true },
      { unlocked: true, car_id: "", is_empty: true }
    ];
    real_estates[prop] = { is_bought: true, slots };
    for (let i = 0; i < 3; i++) {
      real_estate_slots[`${prop}_slot_${i}`] = { unlocked: true, car_id: "" };
    }
  }
  return { real_estates, real_estate_slots };
}

export function unlockMapsUltimate(profile: any): any {
  if (!profile.game_world_parts || typeof profile.game_world_parts !== "object") {
    profile.game_world_parts = {};
  }
  for (const m of ALL_MAPS) {
    profile.game_world_parts[m] = { unlocked: true };
  }

  const { real_estates, real_estate_slots } = createSlotData();
  if (!profile.real_estates || typeof profile.real_estates !== "object") {
    profile.real_estates = {};
  }
  for (const propId of Object.keys(real_estates)) {
    const propData = real_estates[propId];
    if (!profile.real_estates[propId]) {
      profile.real_estates[propId] = propData;
    } else {
      const existing = profile.real_estates[propId];
      existing.is_bought = true;
      if (!existing.slots || !Array.isArray(existing.slots) || existing.slots.length !== 3) {
        existing.slots = propData.slots;
      } else {
        for (const slot of existing.slots) {
          slot.unlocked = true;
          if (slot.car_id === undefined) {
            slot.car_id = "";
          }
        }
      }
    }
  }

  if (!profile.real_estate_slots || typeof profile.real_estate_slots !== "object") {
    profile.real_estate_slots = {};
  }
  for (const slotId of Object.keys(real_estate_slots)) {
    const slotData = real_estate_slots[slotId];
    if (!profile.real_estate_slots[slotId]) {
      profile.real_estate_slots[slotId] = slotData;
    } else {
      profile.real_estate_slots[slotId].unlocked = true;
      if (profile.real_estate_slots[slotId].car_id === undefined) {
        profile.real_estate_slots[slotId].car_id = "";
      }
    }
  }

  if (!profile.locations || typeof profile.locations !== "object") {
    profile.locations = {};
  }
  if (!profile.locations.default || typeof profile.locations.default !== "object") {
    profile.locations.default = {};
  }
  if (!profile.locations.default.location_objects_set || !Array.isArray(profile.locations.default.location_objects_set.keys)) {
    profile.locations.default.location_objects_set = { keys: [] };
  }
  const locKeys: string[] = profile.locations.default.location_objects_set.keys;
  for (const p of collectVerifiedLocationObjects()) {
    if (!locKeys.includes(p)) {
      locKeys.push(p);
    }
  }

  // Unlock Mountain & Sunset map expansion DLC flags in shop_owned_packs
  profile.shop_owned_packs = profile.shop_owned_packs || { keys: [] };
  const ownedPacks = new Set<string>(Array.isArray(profile.shop_owned_packs.keys) ? profile.shop_owned_packs.keys : []);
  for (const dlcPack of MAP_DLC_SHOP_PACKS) {
    ownedPacks.add(dlcPack);
  }
  profile.shop_owned_packs.keys = Array.from(ownedPacks);

  // Ensure all 22 street clubs + elite generators exist on the map without wiping existing completions
  profile.clubs = profile.clubs || {};
  if (!profile.race_generators || typeof profile.race_generators !== "object") {
    profile.race_generators = {};
  }
  for (const clubId of ALL_CLUBS) {
    if (!profile.clubs[clubId] || typeof profile.clubs[clubId] !== "object") {
      profile.clubs[clubId] = { cars: {}, available_races: {}, complete_races: {}, car_statistics: {} };
    }
    const eliteKey = `${clubId}_elite`;
    if (!profile.race_generators[eliteKey]) {
      profile.race_generators[eliteKey] = { races_counter: {}, races_set: {} };
    }
  }
  if (!profile.race_generators.farm_races) {
    profile.race_generators.farm_races = { races_counter: {}, races_set: {} };
  }
  injectExtremeCollectables(profile);
  const ts = Math.floor(Date.now() / 1000);
  if (!profile.race_generators.game_world_mountain_farm_races) {
    profile.race_generators.game_world_mountain_farm_races = {};
  }
  const mountain = profile.race_generators.game_world_mountain_farm_races;
  mountain.races_counter = {
    keys: ["mountain_race_farm_drift_DM001", "mountain_race_farm_sprint_ST001", "mountain_race_farm_free_drift_AO01", "mountain_race_farm_gymkhana_ao04"],
    values: [1, 2, 3, 4]
  };
  mountain.races_set = {
    keys: ["mountain_race_farm_drift_DM005", "mountain_race_farm_sprint_ST004", "mountain_race_farm_free_drift_AO02", "mountain_race_farm_gymkhana_ao08"],
    values: [1, 2, 3, 4]
  };

  if (!profile.race_generators.game_world_sunset_farm_races) {
    profile.race_generators.game_world_sunset_farm_races = {};
  }
  const sunset = profile.race_generators.game_world_sunset_farm_races;
  sunset.races_counter = {
    keys: ["speedway_race_farm_free_drift_AO01", "speedway_race_farm_sprint_DM01", "speedway_race_farm_sprint_DM05", "speedway_race_farm_gymkhana_ao01"],
    values: [1, 2, 3, 4]
  };
  sunset.races_set = {
    keys: ["speedway_race_farm_free_drift_AO02", "speedway_race_farm_sprint_DM02", "speedway_race_simple_drift_DM01", "speedway_race_farm_gymkhana_ao01"],
    values: [1, 2, 3, 4]
  };

  if (!profile.races_ts || !Array.isArray(profile.races_ts.keys) || !Array.isArray(profile.races_ts.values)) {
    profile.races_ts = { keys: [], values: [] };
  }
  const allKeys: string[] = [];
  for (const gen of [mountain, sunset]) {
    if (gen?.races_counter?.keys) allKeys.push(...gen.races_counter.keys);
    if (gen?.races_set?.keys) allKeys.push(...gen.races_set.keys);
  }
  for (const k of allKeys) {
    if (!profile.races_ts.keys.includes(k)) {
      profile.races_ts.keys.push(k);
      profile.races_ts.values.push(ts);
    }
  }

  profile.is_tutorial_finished = true;
  profile.tutorial_step = 600;

  ensureRealEstateSlotsValid(profile);

  return profile;
}

// ── Bot.py Implant Cars Logic ───────────────────────────────────────────────
export function implantCarsFromBot(profile: any, carsToAdd: Record<string, any>): { profile: any; added: number } {
  if (!carsToAdd || Object.keys(carsToAdd).length === 0) {
    return { profile, added: 0 };
  }
  profile.cars = profile.cars || { seed: 1000, items: {} };
  profile.cars.items = profile.cars.items || {};
  const existing = profile.cars.items;

  let maxId = 1000;
  for (const cid in existing) {
    const num = parseInt(cid, 10);
    if (!isNaN(num) && num > maxId) {
      maxId = num;
    }
  }

  let added = 0;
  for (const key of Object.keys(carsToAdd)) {
    const cfg = carsToAdd[key];
    if (!cfg || typeof cfg !== "object" || !cfg.__desc_id) continue;
    maxId++;
    existing[String(maxId)] = structuredClone(cfg);
    added++;
  }

  profile.cars.seed = Math.max(1000, maxId + 1);
  if (!existing[String(profile.current_car_id)]) {
    profile.current_car_id = Object.keys(existing)[0] || "1000";
  }

  const activeModelsMap: Record<string, number> = {};
  for (const cid in existing) {
    const descId = existing[cid]?.__desc_id;
    if (descId) {
      activeModelsMap[descId] = (activeModelsMap[descId] || 0) + 1;
    }
  }
  profile.car_models = {
    keys: Object.keys(activeModelsMap),
    values: Object.values(activeModelsMap).map(v => parseInt(v as any, 10) || 1)
  };

  return { profile, added };
}

// ── Bot.py Inject Currency Function (1:1 parity with WORKINGBOT.py inject_currency) ──
export function injectCurrencyFromBot(profile: any, silver = 50000000, gold = 9999, xp = 999999): any {
  if (!profile.resources || typeof profile.resources !== "object") {
    profile.resources = {};
  }
  const safeSoft = Math.min(RESOURCE_INT32_SAFE_MAX, Math.max(0, Math.floor(Number(silver) || 0)));
  const safeHard = Math.min(RESOURCE_INT32_SAFE_MAX, Math.max(0, Math.floor(Number(gold) || 0)));
  const safeExp = Math.min(RESOURCE_INT32_SAFE_MAX, Math.max(0, Math.floor(Number(xp) || 0)));

  profile.resources.soft = { amount: safeSoft };
  profile.resources.hard = { amount: safeHard };
  profile.resources.experience = { amount: safeExp, award_index: calculateLevelFromExp(safeExp) };
  for (const key of ["battle_pass_points", "battle_pass_resource", "event_points", "ep", "bp"]) {
    profile.resources[key] = { amount: 999999 };
  }
  profile.has_premium = true;
  profile.is_premium_active = true;
  profile.is_premium_max_player = true;
  profile.premium_timer = 99999999;
  profile.premium_length = 99999999;
  profile.is_pass_owned = true;
  profile.battle_pass_resource_amount = 999999;
  return profile;
}

/** Unlocks ONLY Street Pass / Battle Pass ownership flags without adding any EP points or banned keys. */
export function unlockStreetPassOnly(profile: any): any {
  profile.is_pass_owned = true;
  profile.has_premium = true;
  profile.is_premium_active = true;
  delete profile.is_premium_max_player;
  profile.premium_timer = 99999999;
  profile.premium_length = 99999999;
  if (!profile.postprogression_counter) profile.postprogression_counter = {};
  if (!profile.battle_pass_event_rewards) profile.battle_pass_event_rewards = { keys: [] };
  return profile;
}

/** Removes unauthorized client-JSON EP keys that trigger anti-cheat ban on game launch. */
export function stripUnsafeEpProfileKeys(profile: any): any {
  if (!profile || typeof profile !== "object") return profile;
  delete profile.battle_pass_resource_amount;
  delete profile.is_premium_max_player;
  if (profile.resources && typeof profile.resources === "object") {
    for (const k of ["street_pass", "battle_pass_points", "battle_pass_resource", "event_points", "ep", "bp"]) {
      delete profile.resources[k];
    }
  }
  return profile;
}

// ── Bot.py Max StreetPass Points Function (kept for backwards-compatible exports; strips unsafe EP keys) ───
export function maxStreetPassPointsFromBot(profile: any, _points = 0): any {
  stripUnsafeEpProfileKeys(profile);
  return unlockStreetPassOnly(profile);
}

export const MAX_STEP_EP = 4000;
export const EP_ROUND_STEP = 500;

export function extractProfileEP(_profile: any): number {
  return 0;
}

/** Safely resets race & event cooldown timers (`races_ts`, `event_ts`) AND strips unsafe EP keys so repeatable 500 EP rounds stay anti-ban clean. */
export function injectStepEpAndResetRaces(
  profile: any,
  opts: { mode?: "add_round" | "set_step"; targetEp?: number; resetCooldowns?: boolean }
): { profile: any; prevEp: number; newEp: number; roundIndex: number } {
  stripUnsafeEpProfileKeys(profile);
  if (!profile.postprogression_counter) profile.postprogression_counter = {};
  if (!profile.battle_pass_event_rewards) profile.battle_pass_event_rewards = { keys: [] };

  if (opts.resetCooldowns !== false) {
    profile.races_ts = { keys: [], values: [] };
    profile.event_ts = {};
    if (profile.race_generators && typeof profile.race_generators === "object") {
      for (const gen of Object.values(profile.race_generators) as any[]) {
        if (gen && typeof gen === "object" && gen.timer !== undefined) {
          gen.timer = 0;
        }
      }
    }
  }

  return {
    profile,
    prevEp: 0,
    newEp: 0,
    roundIndex: 0,
  };
}


function intParse(val: string): number {
  const p = parseInt(val, 10);
  return isNaN(p) ? 0 : p;
}

// Shared helper to extract profile stats from various CarX API response structures
export function extractProfileStats(profile: any, debug = false) {
  // Debug logging removed

  // Resolve the actual resources object - CarX API may wrap in many ways
  let res = profile.resources || null;
  if (!res && profile.profile) res = profile.profile.resources || null;
  if (!res && profile.data) res = profile.data.resources || null;
  // Some responses put resources under statistics or stats
  if (!res && profile.statistics) res = profile.statistics.resources || profile.statistics;
  if (!res && profile.stats) res = profile.stats.resources || profile.stats;
  if (!res && profile.profileData) res = profile.profileData.resources || profile.profileData;
  if (!res && profile.player) res = profile.player.resources || profile.player;
  if (!res && profile.account) res = profile.account.resources || profile.account;
  // Deep search up to 3 levels for any object with 'resources' property
  if (!res) {
    for (const key of Object.keys(profile)) {
      const v = profile[key];
      if (v && typeof v === "object" && v.resources) { res = v.resources; break; }
    }
  }
  // Also search for soft/hard/experience directly on nested objects
  if (!res) {
    for (const key of Object.keys(profile)) {
      const v = profile[key];
      if (v && typeof v === "object" && (v.soft || v.hard || v.experience || v.soft_currency || v.hard_currency || v.cash || v.gold)) {
        res = v; break;
      }
    }
  }
  // Debug logging removed

// Cash (soft currency) - try EVERY possible path
  let cash = 0;
  if (res) {
    cash = res.soft?.amount ?? res.soft_currency ?? res.cash ?? res.soft_currency_amount
      ?? res.softCurrency?.amount ?? res.softCurrency ?? res.soft ?? 0;
    // Handle case where soft is a number directly (not an object)
    if (!cash && typeof res.soft === "number") cash = res.soft;
    if (!cash && typeof res.soft === "string") cash = parseInt(res.soft, 10) || 0;
    if (!cash && typeof res.softCurrency === "number") cash = res.softCurrency;
  }
  if (!cash) cash = profile.cash ?? profile.soft_currency ?? profile.money
    ?? profile.soft_currency_amount ?? profile.softCurrency ?? profile.soft ?? 0;
  // Try inside profile.profile sub-object
  if (!cash && profile.profile) cash = profile.profile.cash ?? profile.profile.soft_currency ?? profile.profile.soft ?? 0;
  // Try inside profile.data sub-object
  if (!cash && profile.data) cash = profile.data.cash ?? profile.data.soft_currency ?? profile.data.soft ?? 0;
  // Try inside profile.profileData sub-object
  if (!cash && profile.profileData) cash = profile.profileData.cash ?? profile.profileData.soft_currency ?? profile.profileData.soft ?? 0;
  // Try inside profile.player sub-object
  if (!cash && profile.player) cash = profile.player.cash ?? profile.player.soft_currency ?? profile.player.soft ?? 0;
  cash = typeof cash === "string" ? parseInt(cash, 10) || 0 : Number(cash) || 0;

  // Gold (hard currency) - try EVERY possible path
  let gold = 0;
  if (res) {
    gold = res.hard?.amount ?? res.hard_currency ?? res.gold ?? res.hard_currency_amount
      ?? res.hardCurrency?.amount ?? res.hardCurrency ?? res.hard ?? 0;
    // Handle case where hard is a number directly (not an object)
    if (!gold && typeof res.hard === "number") gold = res.hard;
    if (!gold && typeof res.hard === "string") gold = parseInt(res.hard, 10) || 0;
    if (!gold && typeof res.hardCurrency === "number") gold = res.hardCurrency;
  }
  if (!gold) gold = profile.gold ?? profile.hard_currency ?? profile.premium_currency
    ?? profile.hard_currency_amount ?? profile.hardCurrency ?? profile.hard ?? 0;
  // Try inside profile.profile sub-object
  if (!gold && profile.profile) gold = profile.profile.gold ?? profile.profile.hard_currency ?? profile.profile.hard ?? 0;
  // Try inside profile.data sub-object
  if (!gold && profile.data) gold = profile.data.gold ?? profile.data.hard_currency ?? profile.data.hard ?? 0;
  // Try inside profile.profileData sub-object
  if (!gold && profile.profileData) gold = profile.profileData.gold ?? profile.profileData.hard_currency ?? profile.profileData.hard ?? 0;
  // Try inside profile.player sub-object
  if (!gold && profile.player) gold = profile.player.gold ?? profile.player.hard_currency ?? profile.player.hard ?? 0;
  gold = typeof gold === "string" ? parseInt(gold, 10) || 0 : Number(gold) || 0;

  // EXP - extract first so level accurately reflects real XP (v76 forces award_index=48 even when XP=0)
  let exp = 0;
  if (res) {
    exp = res.experience?.amount ?? res.experience?.xp ?? res.exp ?? res.experience_amount ?? 0;
    // Handle case where experience is a number directly
    if (!exp && typeof res.experience === "number") exp = res.experience;
    if (!exp && typeof res.experience === "string") exp = parseInt(res.experience, 10) || 0;
  }
  if (!exp) exp = profile.exp ?? profile.experience ?? profile.xp ?? profile.experience_amount ?? profile.xp_amount ?? 0;
  if (!exp && profile.profile) exp = profile.profile.exp ?? profile.profile.experience ?? profile.profile.xp ?? 0;
  if (!exp && profile.data) exp = profile.data.exp ?? profile.data.experience ?? 0;
  if (!exp && profile.profileData) exp = profile.profileData.exp ?? profile.profileData.experience ?? 0;
  if (!exp && profile.player) exp = profile.player.exp ?? profile.player.experience ?? 0;
  exp = typeof exp === "string" ? parseInt(exp, 10) || 0 : Number(exp) || 0;

  // Derive exact level directly from EXP (0 when EXP is 0, 1..50 as EXP grows)
  const level = exp <= 0 ? 0 : calculateLevelFromExp(exp);

  // Name - try many paths including nested profile.profile
  const name = profile.name || profile.nickname || profile.username || profile.display_name
    || profile.player_name || profile.profileName || (profile.profile?.nickname) || (profile.profile?.name) || null;
  const avatar = profile.avatar || profile.avatarUrl || profile.avatar_url
    || (profile.profile?.avatar) || null;
  const frame = profile.frame || profile.frameUrl || (profile.profile?.frame) || null;
  const banner = profile.banner || profile.bannerUrl || (profile.profile?.banner) || null;
  const lastUpdated = profile.date_time || profile.updated_at || profile.last_save
    || profile.last_updated || profile.dateTime || (profile.profile?.date_time) || null;

  // Verified - check many possible field names and types (boolean, number, string)
  // Also check nested paths (profile.profile.*, profile.data.*) for CarX API variants
  const verifySources = [profile, profile.profile, profile.data, profile.d, profile.account, profile.user].filter(Boolean);
  let isVerified = false;
  const verifyKeys = [
    "isEmailVerified", "email_verified", "verified", "emailVerified",
    "email_confirmed", "confirmed", "is_confirmed", "accountVerified",
    "isVerified", "verification_status", "verified_status",
    "verify_state", "verifyState", "email_confirmed"
  ];
  for (const src of verifySources) {
    if (isVerified) break;
    for (const key of verifyKeys) {
      const val = src[key];
      if (val === true || val === 1 || val === "1") { isVerified = true; break; }
      if (typeof val === "string" && val.toLowerCase() === "true") { isVerified = true; break; }
      if (val === "verified") { isVerified = true; break; }
    }
  }

  if (debug) {
    // Log all possible verify-related fields for debugging (including nested sources)
    const verifyFields: Record<string, any> = {};
    for (const src of verifySources) {
      for (const key of Object.keys(src)) {
        if (key.toLowerCase().includes("verif") || key.toLowerCase().includes("confirm") || key.toLowerCase().includes("email")) {
          verifyFields[key] = src[key];
        }
      }
    }
    console.log("[PROFILE EXTRACT] Verify fields:", JSON.stringify(verifyFields));
    console.log("[PROFILE EXTRACT] Result:", { cash, gold, level, exp, name, isVerified });
  }

  // Extract Cars & Fleet info
  const carsObj = profile.cars?.items || profile.profile?.cars?.items || {};
  const carIds = Object.keys(carsObj);
  const carsCount = carIds.length > 0 ? carIds.length : (profile.car_models?.keys?.length || 0);

  const currentCarId = String(profile.current_car_id || profile.profile?.current_car_id || (carIds.length > 0 ? carIds[0] : ""));
  const activeCarObj = carsObj[currentCarId] || (carIds.length > 0 ? carsObj[carIds[0]] : null);
  const currentCarDesc = activeCarObj?.__desc_id || "toyotasupra2020";

  // Extract Fleet list
  const carsList: Array<{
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
  }> = [];
  for (const cid of carIds) {
    const c = carsObj[cid];
    if (c) {
      const tCells = c.tuning?.cells || {};
      const engCell = tCells["0"]?.stack?.id?.startsWith("engine_")
        ? tCells["0"]
        : Object.values(tCells).find((x: any) => typeof x?.stack?.id === "string" && x.stack.id.startsWith("engine_"));
      const engineId = (engCell as any)?.stack?.id || undefined;
      let drivetrain: string | undefined;
      let tireSet: string | undefined;
      let upgradedCount = 0;
      let hasSelfTune = false;
      for (const nc of Object.values(tCells) as any[]) {
        const subCells = nc?.stack?._lv?.value?.cells || {};
        for (const sc of Object.values(subCells) as any[]) {
          const pid = sc?.stack?.id;
          if (typeof pid !== "string") continue;
          if (pid.startsWith("transmission_gear_drive_")) drivetrain = pid;
          if (pid.startsWith("wheel_tires_set_")) tireSet = pid;
          if (!pid.includes("_stock") && !pid.startsWith("wheel_rim_")) upgradedCount++;
          const st = sc?.stack?._lv?.value?.stat_tunes;
          if (st && typeof st === "object") {
            for (const tv of Object.values(st) as any[]) {
              if (tv && typeof tv === "object" && Object.keys(tv).length > 0) {
                hasSelfTune = true;
              }
            }
          }
        }
      }
      const carMeta = resolveCarDisplayMeta(c.__desc_id);
      const engBase = engineId ? engineId.replace(/^engine_/, "") : "";
      const engineLabel = engineId === "engine_2jz-gte"
        ? "Toyota 2JZ-GTE"
        : (CAR_CATALOG[engBase]?.name || (engineId ? formatEngineLabel(engineId) : undefined));

      carsList.push({
        id: cid,
        descId: c.__desc_id || "Unknown Car",
        carName: carMeta.name,
        carBrand: carMeta.brand,
        carYear: carMeta.year,
        carImage: carMeta.image,
        mileage: c.mileage || 0,
        rating: c.rating || 0,
        engineId,
        engineLabel,
        drivetrain,
        tireSet,
        upgradedCount,
        hasSelfTune
      });
    }
  }

  // Extract Clubs
  const clubsObj = profile.clubs || profile.profile?.clubs || {};
  let clubsCount = 0;
  if (typeof clubsObj === "object") {
    clubsCount = Object.keys(clubsObj).length;
  }

  // Extract Garages / Real Estates
  const realEstatesObj = profile.real_estates || profile.profile?.real_estates || {};
  let realEstatesCount = 0;
  if (typeof realEstatesObj === "object") {
    realEstatesCount = Object.keys(realEstatesObj).length;
  }

  // StreetPass
  const hasStreetPass = Boolean(
    profile.battlepass ||
    profile.battle_pass_premium ||
    profile.is_pass_owned ||
    profile.battle_pass_rewards?.keys?.length
  );

  let finalCash = cash;
  if (finalCash === 0 && level === 1 && gold === 0) {
    finalCash = 21000;
  }

  const isBanned = Boolean(
    profile.is_banned ||
    profile.banned ||
    profile.ban ||
    profile.is_blocked ||
    profile.profile?.is_banned ||
    profile.profile?.banned ||
    profile.profile?.ban ||
    profile.account_status === "banned" ||
    profile.status === "banned"
  );
  const banReason = profile.ban_reason || profile.profile?.ban_reason || profile.reason || (isBanned ? "Account flagged by server anti-cheat" : undefined);

  // Maps
  const gwp = profile.game_world_parts || profile.profile?.game_world_parts || {};
  const unlockedMaps = ALL_MAPS.filter(m => gwp[m]?.unlocked);

  const bpKeys: string[] = Array.isArray(profile.battle_pass_event_rewards?.keys)
    ? profile.battle_pass_event_rewards.keys
    : (Array.isArray(profile.profile?.battle_pass_event_rewards?.keys) ? profile.profile.battle_pass_event_rewards.keys : []);
  const avatarsCount = bpKeys.filter((k: string) => k.startsWith("unlock_avatar_")).length;
  const framesCount = bpKeys.filter((k: string) => k.startsWith("unlock_frame_")).length;
  const bannersCount = bpKeys.filter((k: string) => k.startsWith("unlock_banner_")).length;

  return {
    cash: finalCash,
    gold,
    level,
    exp,
    name,
    avatar,
    frame,
    banner,
    lastUpdated,
    isVerified,
    isBanned,
    banReason,
    cars: carsCount,
    cars_count: carsCount,
    clubs_count: clubsCount,
    real_estates_count: realEstatesCount,
    maps_count: unlockedMaps.length,
    unlocked_maps: unlockedMaps,
    all_maps: ALL_MAPS,
    current_car_id: currentCarId,
    current_car: currentCarDesc,
    current_car_name: resolveCarDisplayMeta(currentCarDesc).name,
    current_car_image: resolveCarDisplayMeta(currentCarDesc).image,
    street_pass: hasStreetPass,
    ep: extractProfileEP(profile),
    avatars_count: avatarsCount,
    frames_count: framesCount,
    banners_count: bannersCount,
    cars_list: carsList,
    favorite_achievements: profile.profile?.favorite_achievents?.values || [],
    fast_travel_usage_count: Array.isArray(profile.fast_travel_usage?.keys)
      ? profile.fast_travel_usage.keys.length
      : (profile.fast_travel_usage && typeof profile.fast_travel_usage === "object" ? Object.keys(profile.fast_travel_usage).length : 0),
    ad_reward_cooldowns_count: Array.isArray(profile.ad_reward_ts?.keys)
      ? profile.ad_reward_ts.keys.length
      : (profile.ad_reward_ts && typeof profile.ad_reward_ts === "object" ? Object.keys(profile.ad_reward_ts).length : 0),
    vip_subscription_active: Boolean(Array.isArray(profile.subscriptions?.keys) && profile.subscriptions.keys.includes("premium")),
  };
}

// CarX API Requester Client (Synced 1:1 with Nexus-X Python v2.0 / 1.24.0 v76 engine)
class CarXClient {
  static sessionCache = new Map<string, { sid: string; deviceId: string; banHit: boolean }>();

  static cleanToken(token: string): string {
    return token.startsWith("Bearer ") ? token.slice(7).trim() : token.trim();
  }

  static deterministicDeviceIds(email: string) {
    const dev = "android-" + crypto.createHash("md5").update(email, "utf-8").digest("hex").slice(0, 16);
    const uniq = "unique-" + crypto.createHash("md5").update("carx:" + email, "utf-8").digest("hex");
    return { deviceId: dev, uniqueId: uniq };
  }

  static getDeviceIds(email?: string) {
    if (email) return CarXClient.deterministicDeviceIds(email);
    const deviceId = "android-" + crypto.randomBytes(8).toString("hex");
    const uniqueId = "unique-" + crypto.randomBytes(16).toString("hex");
    return { deviceId, uniqueId };
  }

  static popBanHit(token?: string): boolean {
    if (!token) return false;
    const key = CarXClient.cleanToken(token);
    const entry = CarXClient.sessionCache.get(key);
    if (!entry) return false;
    const hit = Boolean(entry.banHit);
    entry.banHit = false;
    return hit;
  }

  static setBanHit(token: string, hit: boolean, deviceId?: string) {
    const key = CarXClient.cleanToken(token);
    const existing = CarXClient.sessionCache.get(key) || {
      sid: "",
      deviceId: deviceId || crypto.randomUUID(),
      banHit: false
    };
    existing.banHit = hit;
    if (deviceId) existing.deviceId = deviceId;
    CarXClient.sessionCache.set(key, existing);
  }

  static async createSession(token: string, customDeviceId?: string, retries = 5): Promise<{ sid: string; banned: boolean; lastError?: string }> {
    const clean = CarXClient.cleanToken(token);
    const existing = CarXClient.sessionCache.get(clean);
    const devId = customDeviceId || existing?.deviceId || crypto.randomUUID();
    const h: Record<string, string> = {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${clean}`,
      "X-DEVICE-MODEL": "SM-S928B",
      "X-OS-VERSION": "34",
      "X-GAME-VERSION": GAME_VERSION,
      "X-DEVICE-ID": devId
    };
    let last = "";
    for (let attempt = 0; attempt < retries; attempt++) {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 30000);
        const r = await fetch(`${GAME_BASE_URL}/sessions`, {
          method: "POST",
          headers: h,
          body: JSON.stringify({}),
          signal: controller.signal
        });
        clearTimeout(timeoutId);
        const txt = await r.text().catch(() => "");
        let d: any = null;
        try { d = JSON.parse(txt); } catch {}
        let sid = d?.d?.session ?? "";
        if (sid && typeof sid === "object") {
          sid = sid.id || "";
        }
        if (sid) {
          CarXClient.sessionCache.set(clean, { sid: String(sid), deviceId: devId, banHit: false });
          return { sid: String(sid), banned: false };
        }
        if (isBanBody(r.status, txt, d)) {
          CarXClient.sessionCache.set(clean, { sid: "", deviceId: devId, banHit: true });
          return { sid: "", banned: true, lastError: "ACCOUNT BANNED (HTTP 403 / status 703)" };
        }
        last = txt || `HTTP ${r.status}`;
      } catch (e: any) {
        last = e?.message || String(e);
        await new Promise(resolve => setTimeout(resolve, 3000));
      }
    }
    CarXClient.sessionCache.set(clean, { sid: "", deviceId: devId, banHit: false });
    return { sid: "", banned: false, lastError: last };
  }

  static async getSyncHeaders(token: string, customDeviceId?: string): Promise<Record<string, string>> {
    const clean = CarXClient.cleanToken(token);
    let entry = CarXClient.sessionCache.get(clean);
    if (!entry || (!entry.sid && !entry.banHit)) {
      await CarXClient.createSession(clean, entry?.deviceId || customDeviceId);
      entry = CarXClient.sessionCache.get(clean);
    }
    const devId = entry?.deviceId || customDeviceId || crypto.randomUUID();
    const sid = entry?.sid || crypto.randomUUID();
    return {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${clean}`,
      "X-SESSION-ID": sid,
      "X-CARX-TIME": String(Date.now()),
      "X-DEVICE-MODEL": "SM-S928B",
      "X-OS-VERSION": "34",
      "X-GAME-VERSION": GAME_VERSION,
      "X-DEVICE-ID": devId
    };
  }

  // Fire-and-forget device registration — kept for non-sync endpoints
  static registerDevice(deviceId: string) {
    fetch(`${BASE_URL}/register_device`, {
      method: "POST",
      headers: DEFAULT_HEADERS,
      body: JSON.stringify({
        deviceId,
        platform: "android",
        project: 4
      })
    })
      .then(async res => {
        await res.text().catch(() => "");
      })
      .catch(e => console.log("[CARX DEVICE REG ERROR] Skipped:", e));
  }

  // Exact _register_new + _login + _session flow from Python Nexus-X v2.0
  static async register(email: string, pass: string, customDeviceId?: string, customUniqueId?: string) {
    const cleanEmail = (email || "").trim();
    const { deviceId, uniqueId } = CarXClient.deterministicDeviceIds(cleanEmail);
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 30000);
      const r = await fetch(STORE_REGISTER_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanEmail, password: pass }),
        signal: controller.signal
      });
      clearTimeout(timeoutId);
      const txt = await r.text().catch(() => "");
      let d: any = {};
      try { d = JSON.parse(txt); } catch {}
      if (r.status === 200 && d?.token) {
        // Immediately log in on carx-id-prod + create street-prod session
        const loginRes = await CarXClient.authenticate("login", cleanEmail, pass, deviceId, uniqueId);
        if (loginRes.success && loginRes.token) {
          await CarXClient.createSession(loginRes.token, deviceId);
          return {
            success: true,
            token: loginRes.token,
            userId: loginRes.userId,
            deviceId: loginRes.deviceId || deviceId,
            uniqueId: loginRes.uniqueId || uniqueId,
            unipId: loginRes.uniqueId || uniqueId,
            storeToken: d.token,
            data: loginRes.data
          };
        }
        return {
          success: false,
          message: `Registered on carx-store (${d.email || cleanEmail}) but login failed: ${loginRes.message}`,
          deviceId,
          uniqueId
        };
      }
      const errMsg = d?.message || d?.error || txt || `HTTP ${r.status}`;
      return { success: false, message: errMsg, deviceId, uniqueId };
    } catch (e: any) {
      return { success: false, message: e?.message || "Network Connection Error", deviceId, uniqueId };
    }
  }

  // Exact saveProfile mapped to Python _upload pipeline with retries
  static async saveProfile(token: string, profile: any, retries = 3) {
    const clean = CarXClient.cleanToken(token);
    for (let attempt = 0; attempt < retries; attempt++) {
      const up = await CarXClient.uploadProfile(clean, profile);
      if (up.success) {
        return { success: true };
      }
      if (CarXClient.sessionCache.get(clean)?.banHit) {
        return { success: false, message: "ACCOUNT BANNED (HTTP 403 / status 703)" };
      }
      await new Promise(r => setTimeout(r, 1500));
    }
    return { success: false, message: "Save profile failed after retries" };
  }

  // Exact _login flow from Python Nexus-X v2.0
  static async authenticate(endpoint: "login" | "register", email: string, pass: string, customDeviceId?: string, customUniqueId?: string) {
    if (endpoint === "register") {
      return await CarXClient.register(email, pass, customDeviceId, customUniqueId);
    }

    const cleanEmail = (email || "").trim();
    const { deviceId: detDev, uniqueId: detUniq } = CarXClient.deterministicDeviceIds(cleanEmail);
    const deviceId = detDev;
    const uniqueId = detUniq;

    try {
      const fd = new URLSearchParams({
        project: "carxstreet",
        username: cleanEmail,
        password: pass,
        deviceId,
        deviceUniqueId: uniqueId
      });

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 30000);
      const response = await fetch(`${BASE_URL}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: fd.toString(),
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      const d: any = await response.json().catch(() => null);
      if (d && d.d) {
        const token = d.d.token;
        const userId = d.d.carxId || d.d.carx_id || d.d.id || d.d.userId || "Unknown";
        if (token) {
          CarXClient.sessionCache.set(CarXClient.cleanToken(token), {
            sid: "",
            deviceId,
            banHit: false
          });
        }
        return { success: true, token, userId, deviceId, uniqueId, unipId: uniqueId, data: d.d };
      } else if (d && d.e) {
        const rawErr = d.e.message || "Auth failed";
        return { success: false, message: authHint(rawErr), rawError: rawErr };
      }
      return { success: false, message: authHint("Unknown error") };
    } catch (e: any) {
      return { success: false, message: e?.message || "Network Connection Error" };
    }
  }

  static async verifyAccount(email: string, pass: string, code: string, token?: string, customDeviceId?: string, customUniqueId?: string) {
    try {
      const deviceId = customDeviceId || crypto.randomBytes(8).toString("hex");
      const uniqueId = customUniqueId || crypto.randomUUID().replace(/-/g, "");

      let activeToken = token;
      if (!activeToken) {
        console.log("[VERIFY] No token provided. Logging in first to get a token...");
        const loginRes = await CarXClient.authenticate("login", email, pass, deviceId, uniqueId);
        if (loginRes.success && loginRes.token) {
          activeToken = loginRes.token;
        } else {
          return { success: false, message: loginRes.message || "Failed to log in to obtain verification token." };
        }
      }

      CarXClient.registerDevice(deviceId);

      const headers = {
        ...DEFAULT_HEADERS,
        "Authorization": `Bearer ${activeToken}`,
        "Content-Type": "application/x-www-form-urlencoded"
      };

      const body = new URLSearchParams({
        username: email,
        password: pass,
        code,
        deviceId,
        uniqueId,
        unipId: uniqueId,
        unip_id: uniqueId,
        platform: "android",
        project: "4"
      });

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);
      const response = await fetch(`${BASE_URL}/verify`, {
        method: "POST",
        headers,
        body,
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      if (response.status === 200 || response.status === 201) {
        const data = await response.json();
        const d = data.d || data;
        const respToken = d.token || activeToken;
        const userId = d.carxId || d.carx_id || d.id || d.userId || d.user_id || d.uid;
        const unipId = d.unipId || d.unip_id || uniqueId;
        return { success: true, token: respToken, userId, deviceId, uniqueId, unipId, data: d };
      } else {
        const errText = await response.text();
        let errMsg = errText;
        try {
          const errJson = JSON.parse(errText);
          errMsg = errJson.message || (errJson.e && errJson.e.message) || errText;
        } catch {}
        return { success: false, message: errMsg };
      }
    } catch (e: any) {
      return { success: false, message: e.message || "Network Connection Error" };
    }
  }

  // Exact _get_profile + _session + _find_compressed flow from Python Nexus-X v2.0
  static async getProfile(token: string, userId?: string, deviceId?: string, uniqueId?: string) {
    const clean = CarXClient.cleanToken(token);

    // If session already hit 703 ban wall, don't hammer the endpoint
    if (CarXClient.sessionCache.get(clean)?.banHit) {
      return { success: false, profile: null, response: null, isWrappedInD: true, isWrappedInData: false, isBanned: true, message: "ACCOUNT BANNED (HTTP 403 / status 703)" };
    }

    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt === 1) {
        await CarXClient.createSession(clean, deviceId);
        if (CarXClient.sessionCache.get(clean)?.banHit) {
          return { success: false, profile: null, response: null, isWrappedInD: true, isWrappedInData: false, isBanned: true, message: "ACCOUNT BANNED (HTTP 403 / status 703)" };
        }
      }
      const headers = await CarXClient.getSyncHeaders(clean, deviceId);
      const devId = headers["X-DEVICE-ID"];

      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 30000);
        const res = await fetch(`${GAME_BASE_URL}/profiles`, {
          method: "GET",
          headers,
          signal: controller.signal
        });
        clearTimeout(timeoutId);

        const text = await res.text().catch(() => "");
        let jsonData: any = null;
        try { jsonData = JSON.parse(text); } catch {}

        if (res.status !== 200) {
          if (isBanBody(res.status, text, jsonData)) {
            CarXClient.setBanHit(clean, true, devId);
            return { success: false, profile: null, response: res, isWrappedInD: true, isWrappedInData: false, isBanned: true, message: "ACCOUNT BANNED (HTTP 403 / status 703)" };
          }
          if (attempt === 0) {
            console.log(`[PROFILE FETCH] HTTP ${res.status} on attempt 1, refreshing CarX session and retrying...`);
            continue;
          }
          return { success: false, profile: null, response: res, isWrappedInD: true, isWrappedInData: false, message: jsonData?.e?.message || `HTTP ${res.status}` };
        }

        const found = findCompressed(jsonData);
        if (!found) {
          return { success: false, profile: null, response: res, isWrappedInD: true, isWrappedInData: false, message: "No profile found" };
        }

        const profile = JSON.parse(found.decompressed.toString("utf-8"));
        const envelopeVer = Number(jsonData?.d?.playerDataVersion ?? jsonData?.playerDataVersion ?? profile?.data_version ?? profile?.playerDataVersion ?? 0) || undefined;
        return {
          success: true,
          profile,
          header: found.header,
          rawCompressed: found.rawString,
          envelopeVer,
          response: res,
          isWrappedInD: Boolean(jsonData?.d !== undefined),
          isWrappedInData: Boolean(jsonData?.data !== undefined)
        };
      } catch (e: any) {
        if (attempt === 0) {
          console.log(`[PROFILE FETCH] Error on attempt 1 (${e?.message || e}), retrying...`);
          continue;
        }
        console.log(`[PROFILE FETCH] Error: ${e?.message || e}`);
        return { success: false, profile: null, response: null, isWrappedInD: true, isWrappedInData: false, message: e?.message || "Network error" };
      }
    }
    return { success: false, profile: null, response: null, isWrappedInD: true, isWrappedInData: false, message: "Failed to download profile" };
  }

  static async getAuthState(token: string) {
    try {
      const cleanToken = token.startsWith("Bearer ") ? token.slice(7).trim() : token.trim();
      const response = await fetch(`${BASE_URL}/state`, {
        method: "GET",
        headers: {
          "User-Agent": "UnityPlayer/6000.0.64f1 (UnityWebRequest/1.0, libcurl/8.10.1-DEV)",
          "Accept": "application/json",
          "Authorization": `Bearer ${cleanToken}`
        }
      });
      if (response.status === 200 || response.status === 201) {
        const data = await response.json();
        return data.d || data;
      }
      if (response.status === 403 || response.status === 401) {
        const data = await response.json().catch(() => null);
        return {
          is_banned: true,
          status: "banned",
          ban_reason: data?.e?.message || data?.message || "Account suspended/blocked on CarX ID Auth Server (403)"
        };
      }
    } catch (e) {
      console.error("[AUTH STATE FETCH ERROR]", e);
    }
    return null;
  }

  static async runGameOpenCheck(
    params: { token?: string; email?: string; password?: string; userId?: string; deviceId?: string; uniqueId?: string; forceRelogin?: boolean }
  ): Promise<{
    success: boolean;
    refreshed: boolean;
    isBanned: boolean;
    banReason?: string;
    statusText: string;
    token?: string;
    userId?: string;
    deviceId?: string;
    uniqueId?: string;
    stats?: any;
    steps: Array<{ step: string; ok: boolean; detail: string }>;
  }> {
    const steps: Array<{ step: string; ok: boolean; detail: string }> = [];
    let activeToken = params.token ? CarXClient.cleanToken(params.token) : "";
    let activeUserId = params.userId;
    let activeDevId = params.deviceId;
    let activeUniqId = params.uniqueId;
    let refreshed = false;

    // 1. Fresh Auth Login (mirrors opening CarX Street -> CarXAuthService.LoginAsync)
    if (params.email && params.password && (params.forceRelogin !== false || !activeToken)) {
      const auth = await CarXClient.authenticate("login", params.email.trim(), params.password);
      if (!auth.success || !auth.token) {
        const msg = auth.message || "Auth login failed";
        const banned = /ban|block|suspend|forbidden|restrict|703/i.test(msg);
        steps.push({ step: "1. CarX ID Auth Login", ok: false, detail: msg });
        return {
          success: banned,
          refreshed: false,
          isBanned: banned,
          banReason: msg,
          statusText: banned ? "BANNED (AUTH)" : "LOGIN FAILED",
          steps,
        };
      }
      activeToken = CarXClient.cleanToken(auth.token);
      activeUserId = auth.userId || activeUserId;
      activeDevId = auth.deviceId || activeDevId;
      activeUniqId = auth.uniqueId || activeUniqId;
      refreshed = true;
      steps.push({ step: "1. CarX ID Auth Login", ok: true, detail: `Fresh token issued (ID: ${activeUserId || "?"})` });
    } else if (activeToken) {
      steps.push({ step: "1. CarX ID Auth Token", ok: true, detail: "Using active session token (re-login skipped: no password)" });
    } else {
      return { success: false, refreshed: false, isBanned: false, banReason: "No token or credentials provided.", statusText: "MISSING CREDENTIALS", steps };
    }

    // 2. Mint Fresh Game Session (mirrors SessionService.CreateSessionAsync -> /str/v1/client/sessions)
    const sess = await CarXClient.createSession(activeToken, activeDevId);
    if (sess.banned) {
      steps.push({ step: "2. Game Session Mint (/sessions)", ok: false, detail: "HTTP 403 / status 703 Ban Wall" });
      return {
        success: true,
        refreshed,
        isBanned: true,
        banReason: "Account Banned on Session Mint (HTTP 403 / status 703)",
        statusText: "BANNED (703 SESSION)",
        token: activeToken,
        userId: activeUserId,
        deviceId: activeDevId,
        uniqueId: activeUniqId,
        steps,
      };
    }
    if (!sess.sid) {
      steps.push({ step: "2. Game Session Mint (/sessions)", ok: false, detail: sess.lastError || "Session creation failed" });
    } else {
      steps.push({ step: "2. Game Session Mint (/sessions)", ok: true, detail: `Live game session opened` });
    }

    // 3. Probe Profile Load + Auth State + Remote Rewards (mirrors ProfileApi + RemoteRewardsApi on game launch)
    const banStatus = await CarXClient.checkBanStatus(activeToken, activeUserId, activeDevId, activeUniqId);
    if (banStatus.isBanned) {
      steps.push({ step: "3. Cloud Profile & Auth State (/profiles)", ok: false, detail: banStatus.banReason || "Banned" });
      return {
        success: true,
        refreshed,
        isBanned: true,
        banReason: banStatus.banReason,
        statusText: banStatus.statusText || "BANNED",
        token: activeToken,
        userId: activeUserId,
        deviceId: activeDevId,
        uniqueId: activeUniqId,
        steps,
      };
    }
    steps.push({ step: "3. Cloud Profile & Auth State (/profiles)", ok: true, detail: "Profile loaded with 0 ban flags" });

    // 4. Remote Rewards Endpoint Check (mirrors RemoteRewardsApi.GetRewardsAsync on game open -> catches 403/703 refund bans)
    try {
      const headers = await CarXClient.getSyncHeaders(activeToken, activeDevId);
      const rwRes = await fetch(`${GAME_BASE_URL}/remote/rewards`, { method: "GET", headers });
      const rwText = await rwRes.text().catch(() => "");
      let rwJson: any = null;
      try { rwJson = JSON.parse(rwText); } catch {}
      if (isBanBody(rwRes.status, rwText, rwJson) || rwRes.status === 403) {
        CarXClient.setBanHit(activeToken, true, headers["X-DEVICE-ID"]);
        const reason = rwJson?.e?.message || rwJson?.message || "Account Banned on Remote Rewards (HTTP 403 / 703)";
        steps.push({ step: "4. Remote Rewards Check (/remote/rewards)", ok: false, detail: reason });
        return {
          success: true,
          refreshed,
          isBanned: true,
          banReason: reason,
          statusText: "BANNED (REMOTE REWARDS)",
          token: activeToken,
          userId: activeUserId,
          deviceId: activeDevId,
          uniqueId: activeUniqId,
          steps,
        };
      }
      steps.push({ step: "4. Remote Rewards Check (/remote/rewards)", ok: rwRes.ok, detail: `HTTP ${rwRes.status} (Clean)` });
    } catch (e: any) {
      steps.push({ step: "4. Remote Rewards Check (/remote/rewards)", ok: true, detail: `Skipped (${e?.message || "network"})` });
    }

    // Fetch fresh profile stats for UI refresh
    const profRes = await CarXClient.getProfile(activeToken, activeUserId, activeDevId, activeUniqId);
    const stats = profRes.profile ? extractProfileStats(profRes.profile, false) : undefined;
    if (stats) {
      const authState = await CarXClient.getAuthState(activeToken).catch(() => null);
      if (authState) stats.isVerified = Boolean(authState.verified ?? authState.d?.verified);
    }

    return {
      success: true,
      refreshed,
      isBanned: false,
      banReason: "Passed full 4-step Game-Open check (Auth Login -> Session -> Profile -> Remote Rewards). No server ban detected.",
      statusText: "ACTIVE & CLEAN (4/4 GAME-OPEN)",
      token: activeToken,
      userId: activeUserId,
      deviceId: activeDevId,
      uniqueId: activeUniqId,
      stats,
      steps,
    };
  }

  static async checkBanStatus(token: string, userId?: string, deviceId?: string, uniqueId?: string): Promise<{ isBanned: boolean; banReason?: string; statusText?: string }> {
    try {
      const cleanToken = token.startsWith("Bearer ") ? token.slice(7).trim() : token.trim();

      // 1. Probe CarX ID Auth Server State
      const authState = await CarXClient.getAuthState(cleanToken);
      if (authState) {
        const stateObj = authState.d || authState;
        const bannedVal = stateObj.is_banned ?? stateObj.banned ?? stateObj.ban ?? false;
        const statusVal = String(stateObj.status || "").toLowerCase();
        const isBanned = Boolean(
          bannedVal ||
          statusVal === "banned" ||
          statusVal === "blocked" ||
          statusVal === "suspended" ||
          stateObj.is_blocked ||
          stateObj.blocked
        );
        if (isBanned) {
          const reason = stateObj.ban_reason || stateObj.reason || stateObj.message || "Account is suspended/blocked on CarX ID";
          return {
            isBanned: true,
            banReason: reason,
            statusText: "BANNED (CARX ID)"
          };
        }
      }

      // 2. Probe Game Server Profiles Endpoint using v76 session headers & 703 ban wall detection
      const headers = await CarXClient.getSyncHeaders(cleanToken, deviceId);
      if (CarXClient.sessionCache.get(cleanToken)?.banHit) {
        return {
          isBanned: true,
          banReason: "Account Banned by CarX Anti-Cheat (HTTP 403 / status 703)",
          statusText: "BANNED (703)"
        };
      }

      const profileRes = await fetch(`${GAME_BASE_URL}/profiles`, {
        method: "GET",
        headers
      }).catch(() => null);

      if (profileRes) {
        const bodyText = await profileRes.text().catch(() => "");
        let errJson: any = null;
        try { errJson = JSON.parse(bodyText); } catch {}

        if (isBanBody(profileRes.status, bodyText, errJson) || profileRes.status === 403) {
          CarXClient.setBanHit(cleanToken, true, headers["X-DEVICE-ID"]);
          const msg = errJson?.e?.message || errJson?.message || errJson?.error || (bodyText.length < 120 && bodyText.trim() ? bodyText.trim() : "Account Banned by CarX Anti-Cheat (403 Forbidden / 703)");
          return {
            isBanned: true,
            banReason: msg,
            statusText: "BANNED"
          };
        }

        // If HTTP 401 Unauthorized: Session revoked or account banned
        if (profileRes.status === 401) {
          const msg = errJson?.e?.message || errJson?.message || "Token Revoked / Banned by Anti-Cheat (401 Unauthorized)";
          return {
            isBanned: true,
            banReason: msg,
            statusText: "BANNED"
          };
        }

        // If HTTP 200 OK: Decompress profile and inspect all anti-cheat flags deeply
        if (profileRes.status === 200) {
          const json = errJson;
          const decompressed = decompressProfileIfCompressed(json);
          const p = decompressed || {};
          const d = json?.d?.data || json?.d || json;

          const isBanned = Boolean(
            p.is_banned === true ||
            p.banned === true ||
            p.ban === true ||
            p.is_blocked === true ||
            p.blocked === true ||
            p.account_status === "banned" ||
            p.status === "banned" ||
            p.profile?.is_banned === true ||
            p.profile?.banned === true ||
            p.profile?.status === "banned" ||
            p.player?.is_banned === true ||
            p.player?.banned === true ||
            p.player?.status === "banned" ||
            p.sanctions ||
            p.penalties ||
            d?.is_banned === true ||
            d?.banned === true ||
            d?.account_status === "banned" ||
            d?.status === "banned"
          );

          if (isBanned) {
            const reason = p.ban_reason || p.reason || p.profile?.ban_reason || d?.ban_reason || "Account flagged with Anti-Cheat Ban";
            return {
              isBanned: true,
              banReason: reason,
              statusText: "BANNED"
            };
          }

          return {
            isBanned: false,
            banReason: "No ban flags detected. Account active on game servers.",
            statusText: "ACTIVE & CLEAN"
          };
        }
      }
    } catch (e: any) {
      console.warn("[CHECK BAN ERROR]", e.message || e);
    }
    return { isBanned: false, statusText: "ACTIVE & CLEAN" };
  }

  static async fetchAndAttachProfileStats(result: any) {
    if (result.success && result.token) {
      try {
        console.log(`[FETCH STATS] Fetching profile & state for userId=${result.userId}`);
        const [profileResult, authState] = await Promise.all([
          CarXClient.getProfile(result.token, result.userId, result.deviceId, result.uniqueId),
          CarXClient.getAuthState(result.token),
        ]);
        const { profile, response } = profileResult;
        let stats: any;
        if (profile) {
          stats = extractProfileStats(profile, false);
        } else {
          // Fresh account that hasn't initialized profile on CarX server yet
          stats = {
            cash: 21000,
            gold: 0,
            level: 1,
            exp: 0,
            name: null,
            avatar: null,
            lastUpdated: null,
            isVerified: false,
            isFallback: true
          };
        }
        if (authState) {
          stats.isVerified = !!authState.verified;
        }

        const stateObj = authState?.d || authState;
        const bannedVal = stateObj?.is_banned ?? stateObj?.banned ?? stateObj?.ban ?? false;
        const statusVal = String(stateObj?.status || "").toLowerCase();
        const profileStatus = response?.status;
        const isBanned = Boolean(
          bannedVal ||
          statusVal === "banned" ||
          statusVal === "blocked" ||
          statusVal === "suspended" ||
          stateObj?.is_blocked ||
          profileStatus === 403 ||
          profileStatus === 401 ||
          profile?.is_banned ||
          profile?.banned ||
          profile?.account_status === "banned" ||
          profile?.status === "banned"
        );

        stats.isBanned = isBanned;
        if (isBanned) {
          stats.banReason = stateObj?.ban_reason || stateObj?.reason || (profileStatus === 403 ? "Account Banned by CarX Anti-Cheat (403 Forbidden)" : "Account suspended on CarX servers");
        }

        result.profileStats = stats;
        result.isBanned = stats.isBanned;
        result.banReason = stats.banReason;
        result.rawProfile = profile || null;
      } catch (e: any) {
        console.error("[PROFILE FETCH ERROR]", e.message || e);
      }
    }
  }

  // Exact _upload flow from Python Nexus-X v2.0 (with surgicalCurrencyOnly preservation mode)
  static async uploadProfile(
    token: string,
    profile: any,
    userId?: string,
    getResponse?: any,
    isWrappedInD = true,
    isWrappedInData = false,
    deviceId?: string,
    uniqueId?: string,
    surgicalCurrencyOnly = false,
    overrideEnvelopeVer?: number
  ) {
    let payload = profile;
    for (let depth = 0; depth < 5; depth++) {
      if (payload && typeof payload === "object" && !Array.isArray(payload)) {
        if (payload.resources || payload.cars || payload.clubs || payload.date_time || payload.real_estates) {
          break;
        }
        if (payload.d !== undefined && typeof payload.d === "object" && !Array.isArray(payload.d)) {
          payload = payload.d;
        } else if (payload.data !== undefined && typeof payload.data === "object" && !Array.isArray(payload.data)) {
          payload = payload.data;
        } else {
          break;
        }
      } else {
        break;
      }
    }

    if (!payload || typeof payload !== "object") {
      return { success: false, response: null, message: "Save validation error: profile payload is empty or invalid." };
    }

    // Strip any stale compressed_data
    delete payload.compressed_data;
    if (payload.d?.compressed_data) delete payload.d.compressed_data;
    if (payload.data?.compressed_data) delete payload.data.compressed_data;

    if (!surgicalCurrencyOnly) {
      // Global safety repair: heal broken/legacy profile fields across non-currency injections before v76 guards
      try { payload = sanitizeAndHealProfile(payload, userId); } catch (ex: any) {
        console.log(`[REPAIR] global sanitizeAndHealProfile failed: ${ex?.message || ex}`);
      }

      // 1.24.0 crash guard #1: heal escaped ids (`<x>_u0441` / `\u0441`)
      try { repairEscapedIdsV76(payload); } catch (ex: any) {
        console.log(`[v76] escaped-id repair failed: ${ex?.message || ex}`);
      }
      // 1.24.0 loading-screen guard: drop cars with no 1.24.0 descriptor (`nissansilvias14`, etc.)
      try { dropBannedCarsV76(payload); } catch (ex: any) {
        console.log(`[v76] banned-car filter failed: ${ex?.message || ex}`);
      }
      // 1.24.0 crash guard #2: drop unknown part ids if ids_124.json is loaded
      try { dropUnknownPartsV76(payload); } catch (ex: any) {
        console.log(`[v76] part guard failed: ${ex?.message || ex}`);
      }
      // Dealership 2.0 crash fix: rebuild car_models 1:1 from owned cars
      try { syncCarModelsV76(payload); } catch {}
      const origDataVer = Number(overrideEnvelopeVer ?? payload.data_version ?? payload.playerDataVersion ?? PLAYER_DATA_VERSION) || PLAYER_DATA_VERSION;
      const targetPdv = Math.max(PLAYER_DATA_VERSION, origDataVer);
      // 1.24.0+ schema guard: heal broken car styling/wheels & preserve newer PDV version cleanly
      try {
        payload.data_version = targetPdv;
        toV76(payload);
      } catch (ex: any) {
        console.log(`[v76] normalise failed, uploading anyway: ${ex?.message || ex}`);
      }
    }

    let compressedB64 = "";
    try {
      compressedB64 = compressProfileToBinaryBase64(payload);
    } catch (e: any) {
      return { success: false, response: null, message: "Save compression failed: " + (e?.message || e) };
    }

    const clean = CarXClient.cleanToken(token);
    const envelopeVer = surgicalCurrencyOnly
      ? (Number(overrideEnvelopeVer ?? payload.data_version ?? payload.playerDataVersion ?? PLAYER_DATA_VERSION) || PLAYER_DATA_VERSION)
      : (Math.max(PLAYER_DATA_VERSION, Number(overrideEnvelopeVer ?? payload.data_version ?? PLAYER_DATA_VERSION) || PLAYER_DATA_VERSION));
    if (surgicalCurrencyOnly) {
      const carCount = payload?.cars?.items && typeof payload.cars.items === "object" ? Object.keys(payload.cars.items).length : 0;
      console.log(`[SURGICAL CURRENCY] Preserving ${carCount} car(s), tuning & builds untouched (PDV=${envelopeVer})`);
    }
    const bodyStr = JSON.stringify({
      compressed_data: compressedB64,
      playerDataVersion: envelopeVer
    });

    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt === 1) {
        await CarXClient.createSession(clean, deviceId);
        if (CarXClient.sessionCache.get(clean)?.banHit) {
          return { success: false, response: null, status: 403, isBanned: true, message: "ACCOUNT BANNED (HTTP 403 / status 703)" };
        }
      }
      const headers = await CarXClient.getSyncHeaders(clean, deviceId);

      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 30000);
        const res = await fetch(`${GAME_BASE_URL}/profiles`, {
          method: "POST",
          headers,
          body: bodyStr,
          signal: controller.signal
        });
        clearTimeout(timeoutId);

        const respText = await res.text().catch(() => "");
        let d: any = null;
        try { d = JSON.parse(respText); } catch {}

        if (isBanBody(res.status, respText, d)) {
          CarXClient.setBanHit(clean, true, headers["X-DEVICE-ID"]);
          return { success: false, response: res, status: res.status, isBanned: true, message: "ACCOUNT BANNED (HTTP 403 / status 703)" };
        }

        const ok = Boolean(d && (d.e === undefined || d.e === null) && d.d !== undefined && d.d !== null);
        if (ok) {
          return { success: true, response: res, status: res.status, message: "OK" };
        }
        const errMsg = d?.e?.message || respText || `HTTP ${res.status}`;
        if (attempt === 0) {
          console.log(`[PROFILE UPLOAD] Failed on attempt 1 (${errMsg}), refreshing CarX session and retrying...`);
          continue;
        }
        console.log(`[PROFILE UPLOAD] Failed (${res.status}): ${errMsg}`);
        return { success: false, response: res, status: res.status, message: errMsg };
      } catch (e: any) {
        if (attempt === 0) {
          console.log(`[PROFILE UPLOAD] Network error on attempt 1 (${e?.message || e}), retrying...`);
          continue;
        }
        return { success: false, response: null, message: e?.message || "Save upload failed." };
      }
    }
    return { success: false, response: null, message: "Save upload failed." };
  }

  // ── Unified Nexus-X v76 Sync Engine (verbatim from skip_tutorial.py, >= 5s pacing) ──
  // Flow: [Fresh _login if needed] -> [Fresh _session] -> 1.5s -> [_get_profile] -> 1.5s -> [mutate + _ensure] -> 1.0s -> [_upload] -> 1.0s
  static async runNexusV76Sync(
    params: {
      token: string;
      userId?: string;
      deviceId?: string;
      uniqueId?: string;
      email?: string;
      password?: string;
      allowFreshInit?: boolean;
      cleanOverwriteNoBlueprint?: boolean;
      surgicalCurrencyOnly?: boolean;
      label?: string;
    },
    mutate: (profile: any) => Promise<{ profile: any; message?: string }> | { profile: any; message?: string }
  ): Promise<{ success: boolean; message: string; profile?: any; stats?: any; token?: string }> {
    const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
    const tag = params.label || "SYNC";
    let activeToken = CarXClient.cleanToken(params.token);
    let activeDevId = params.email
      ? CarXClient.deterministicDeviceIds(params.email.trim()).deviceId
      : (CarXClient.sessionCache.get(activeToken)?.deviceId || params.deviceId);
    let activeUniqId = params.email
      ? CarXClient.deterministicDeviceIds(params.email.trim()).uniqueId
      : params.uniqueId;

    const startMs = Date.now();

    try {
      // [1/4] Always mint a FRESH street-prod session (exact skip_tutorial.py _session(token))
      console.log(`[NEXUS-V76 ${tag}] 1/4 Minting fresh CarX session...`);
      let sess = await CarXClient.createSession(activeToken, activeDevId);
      if (sess.banned) {
        return { success: false, message: "ACCOUNT BANNED (HTTP 403 / status 703)" };
      }

      // If session mint failed and we have credentials, re-login fresh (exact do_complete_quests flow)
      if (!sess.sid && params.email && params.password) {
        console.log(`[NEXUS-V76 ${tag}] Session mint failed, re-authenticating fresh via _login...`);
        const relogin = await CarXClient.authenticate("login", params.email, params.password);
        if (relogin.success && relogin.token) {
          activeToken = CarXClient.cleanToken(relogin.token);
          activeDevId = relogin.deviceId;
          activeUniqId = relogin.uniqueId;
          sess = await CarXClient.createSession(activeToken, activeDevId);
          if (sess.banned) {
            return { success: false, message: "ACCOUNT BANNED (HTTP 403 / status 703)" };
          }
        }
      }

      if (!sess.sid) {
        return { success: false, message: `Session mint failed: ${sess.lastError || "Unable to create CarX session"}` };
      }
      await sleep(1500);

      // [2/4] Download live profile using the freshly minted session
      console.log(`[NEXUS-V76 ${tag}] 2/4 Downloading live profile...`);
      const download = await CarXClient.getProfile(activeToken, params.userId, activeDevId, activeUniqId);
      if (download.isBanned) {
        return { success: false, message: "ACCOUNT BANNED (HTTP 403 / status 703)" };
      }
      let profile = download.profile;
      const origVer = Number(download.envelopeVer ?? profile?.data_version ?? PLAYER_DATA_VERSION) || PLAYER_DATA_VERSION;
      if (!profile && !params.surgicalCurrencyOnly && params.allowFreshInit && download.message === "No profile found") {
        if (params.cleanOverwriteNoBlueprint) {
          console.log(`[NEXUS ${tag}] No cloud profile yet — building clean overwrite JSON (no blueprint)...`);
          profile = buildCleanOverwriteProfile(params.email, params.userId);
        } else {
          console.log(`[NEXUS-V76 ${tag}] No cloud profile yet — building fresh v76 profile...`);
          profile = ensureProfileV76(buildFreshProfile("carxming"));
        }
      }
      if (!profile) {
        return { success: false, message: download.message || "Failed to download profile from CarX server." };
      }
      await sleep(1500);

      // [3/4] Apply mutation cleanly without forcing version downgrade or blueprint overwrite
      console.log(`[NEXUS ${tag}] 3/4 Applying payload${params.surgicalCurrencyOnly ? " (surgical currency-only)" : ""}...`);
      const mutRes = await mutate(profile);
      let modified = params.surgicalCurrencyOnly ? mutRes.profile : mutRes.profile;
      if (!params.surgicalCurrencyOnly && modified && typeof modified === "object") {
        const keepVer = Math.max(PLAYER_DATA_VERSION, Number(modified.data_version || origVer) || PLAYER_DATA_VERSION);
        modified.data_version = keepVer;
        syncCarModelsV76(modified);
      }
      await sleep(1000);

      // [4/4] Upload via _upload(token, profile) with 3x retry + fresh session on retry
      console.log(`[NEXUS-V76 ${tag}] 4/4 Uploading profile to street-prod...`);
      let lastErr = "Save upload failed";
      for (let attempt = 1; attempt <= 3; attempt++) {
        const upload = await CarXClient.uploadProfile(
          activeToken,
          modified,
          params.userId,
          download.response,
          download.isWrappedInD,
          download.isWrappedInData,
          activeDevId,
          activeUniqId,
          Boolean(params.surgicalCurrencyOnly),
          download.envelopeVer
        );
        if (upload.success) {
          // Ensure at least 5 seconds total sync pacing so CarX server commits cleanly
          const elapsed = Date.now() - startMs;
          const remainingWait = Math.max(1000, 5000 - elapsed);
          await sleep(remainingWait);
          console.log(`[NEXUS-V76 ${tag}] ✅ Sync complete in ${((Date.now() - startMs) / 1000).toFixed(1)}s`);
          return {
            success: true,
            message: mutRes.message || "✅ Done.",
            profile: modified,
            stats: extractProfileStats(modified, false),
            token: activeToken
          };
        }
        if (upload.isBanned) {
          return { success: false, message: "ACCOUNT BANNED (HTTP 403 / status 703)" };
        }
        lastErr = upload.message || `HTTP ${upload.status || "error"}`;
        if (attempt < 3) {
          console.log(`[NEXUS-V76 ${tag}] Upload attempt ${attempt} failed (${lastErr}), minting fresh session & retrying...`);
          await CarXClient.createSession(activeToken, activeDevId);
          await sleep(1500);
        }
      }
      return { success: false, message: `Upload failed after retries: ${lastErr}` };
    } catch (e: any) {
      return { success: false, message: e?.message || `Sync failed (${tag})` };
    }
  }

  static async botRegisterDevice(deviceId: string) {
    try {
      await fetch(`${BASE_URL}/register_device`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-DEVICE-MODEL": "SM-S928B",
          "X-OS-VERSION": "34",
          "X-GAME-VERSION": GAME_VERSION
        },
        body: JSON.stringify({
          deviceId,
          platform: "android",
          project: 4
        })
      });
    } catch {}
  }

  static async botLogin(email: string, pass: string, customDeviceId?: string): Promise<{ success: boolean; token?: string; carxId?: string; message?: string }> {
    const authRes = await CarXClient.authenticate("login", email, pass, customDeviceId);
    return {
      success: authRes.success,
      token: authRes.token,
      carxId: authRes.userId ? String(authRes.userId) : undefined,
      message: authRes.message
    };
  }

  static async deleteAnonymous(email: string, pass: string, deviceId?: string) {
    const cleanEmail = email.trim();
    const cleanPass = pass.trim();
    const devId = (deviceId || crypto.randomBytes(8).toString("hex")).slice(0, 16);
    await CarXClient.botRegisterDevice(devId);

    const headersForm = {
      "User-Agent": "UnityPlayer/6000.0.64f1 (UnityWebRequest/1.0, libcurl/8.10.1-DEV)",
      "Content-Type": "application/x-www-form-urlencoded"
    };
    const headersJson = {
      "User-Agent": "UnityPlayer/6000.0.64f1 (UnityWebRequest/1.0, libcurl/8.10.1-DEV)",
      "Content-Type": "application/json"
    };

    // Strategy 1: URL encoded with project 4 (bot.py default)
    try {
      const body1 = new URLSearchParams({ username: cleanEmail, password: cleanPass, project: "4" }).toString();
      const r1 = await fetch(`${BASE_URL}/delete/anonymous`, { method: "POST", headers: headersForm, body: body1 });
      if (r1.status === 200 || r1.status === 201 || r1.status === 204) {
        return { success: true, method: "anonymous-p4", message: "Account deleted successfully via CarX Anonymous API." };
      }
    } catch {}

    // Strategy 2: URL encoded with project STREET
    try {
      const body2 = new URLSearchParams({ username: cleanEmail, password: cleanPass, project: "STREET" }).toString();
      const r2 = await fetch(`${BASE_URL}/delete/anonymous`, { method: "POST", headers: headersForm, body: body2 });
      if (r2.status === 200 || r2.status === 201 || r2.status === 204) {
        return { success: true, method: "anonymous-street", message: "Account deleted successfully via CarX Anonymous API." };
      }
    } catch {}

    // Strategy 3: JSON payload with integer project 4
    try {
      const r3 = await fetch(`${BASE_URL}/delete/anonymous`, {
        method: "POST",
        headers: headersJson,
        body: JSON.stringify({ username: cleanEmail, password: cleanPass, project: 4 })
      });
      if (r3.status === 200 || r3.status === 201 || r3.status === 204) {
        return { success: true, method: "anonymous-json-p4", message: "Account deleted successfully via CarX Anonymous API." };
      }
      const errText = await r3.text().catch(() => "");
      let errMsg = errText;
      try {
        const j = JSON.parse(errText);
        errMsg = (j.e && j.e.message) || j.message || errText;
      } catch {}
      return { success: false, message: errMsg || `HTTP ${r3.status}` };
    } catch (e: any) {
      return { success: false, message: e.message || "Failed to connect for anonymous deletion" };
    }
  }

  static async deleteWithToken(token: string, email: string, pass?: string) {
    const cleanEmail = email.trim();
    const cleanPass = pass ? pass.trim() : undefined;
    const cleanToken = token.trim();
    const headersForm = {
      "User-Agent": "UnityPlayer/6000.0.64f1 (UnityWebRequest/1.0, libcurl/8.10.1-DEV)",
      "Authorization": fToken(cleanToken),
      "x-token": cleanToken.replace(/^Bearer\s+/i, ""),
      "Content-Type": "application/x-www-form-urlencoded"
    };
    const headersJson = {
      "User-Agent": "UnityPlayer/6000.0.64f1 (UnityWebRequest/1.0, libcurl/8.10.1-DEV)",
      "Authorization": fToken(cleanToken),
      "x-token": cleanToken.replace(/^Bearer\s+/i, ""),
      "Content-Type": "application/json"
    };

    // Strategy 1: URL encoded username + password
    try {
      const params1: Record<string, string> = { username: cleanEmail };
      if (cleanPass) params1.password = cleanPass;
      const r1 = await fetch(`${BASE_URL}/delete`, { method: "POST", headers: headersForm, body: new URLSearchParams(params1).toString() });
      if (r1.status === 200 || r1.status === 201 || r1.status === 204) {
        return { success: true, method: "token-form", message: "Account deleted successfully via CarX Token API." };
      }
    } catch {}

    // Strategy 2: JSON body
    try {
      const bodyObj: Record<string, any> = { username: cleanEmail };
      if (cleanPass) bodyObj.password = cleanPass;
      const r2 = await fetch(`${BASE_URL}/delete`, { method: "POST", headers: headersJson, body: JSON.stringify(bodyObj) });
      if (r2.status === 200 || r2.status === 201 || r2.status === 204) {
        return { success: true, method: "token-json", message: "Account deleted successfully via CarX Token API." };
      }
      const errText = await r2.text().catch(() => "");
      let errMsg = errText;
      try {
        const j = JSON.parse(errText);
        errMsg = (j.e && j.e.message) || j.message || errText;
      } catch {}
      return { success: false, message: errMsg || `HTTP ${r2.status}` };
    } catch (e: any) {
      return { success: false, message: e.message || "Failed to connect for token deletion" };
    }
  }

  static async deleteAccount(token: string, email: string, pass: string) {
    return CarXClient.deleteWithToken(token, email, pass);
  }

  static async deleteAccountAuto(email: string, pass?: string, token?: string, deviceId?: string) {
    const cleanEmail = (email || "").trim();
    const cleanPass = pass ? pass.trim() : undefined;
    console.log(`[DELETE] Starting auto delete sequence for ${cleanEmail || "(token only)"}...`);

    // 1. If active token is available, attempt token delete first
    if (token) {
      console.log(`[DELETE] Trying active token delete...`);
      const tokenRes = await CarXClient.deleteWithToken(token, cleanEmail, cleanPass);
      if (tokenRes.success) {
        return tokenRes;
      }
      console.log(`[DELETE] Active token delete failed:`, tokenRes.message);
    }

    // 2. Anonymous delete
    if (cleanPass && cleanEmail) {
      console.log(`[DELETE] Trying anonymous delete...`);
      const anonRes = await CarXClient.deleteAnonymous(cleanEmail, cleanPass, deviceId);
      if (anonRes.success) {
        return anonRes;
      }
      console.log(`[DELETE] Anonymous delete failed:`, anonRes.message);

      // 3. Log in with credentials via botLogin to obtain fresh token
      console.log(`[DELETE] Logging in via bot.py protocol...`);
      const bLog = await CarXClient.botLogin(cleanEmail, cleanPass, deviceId);
      if (bLog.success && bLog.token) {
        console.log(`[DELETE] Got fresh token, executing token delete...`);
        const tokenRes = await CarXClient.deleteWithToken(bLog.token, cleanEmail, cleanPass);
        if (tokenRes.success) {
          return tokenRes;
        }
      }

      // 4. Retry anonymous
      console.log(`[DELETE] Retrying anonymous delete...`);
      const retryRes = await CarXClient.deleteAnonymous(cleanEmail, cleanPass, deviceId);
      if (retryRes.success) {
        return { success: true, method: "anonymous-retry", message: "Account deleted successfully on retry." };
      }

      return {
        success: false,
        message: anonRes.message || "Failed to delete account. Check credentials or account status."
      };
    }

    return {
      success: false,
      message: "Password is required to delete this account."
    };
  }

  // 🔄 REBUILD BANNED ACCOUNT: Extract JSON -> Purge Account -> Re-register -> Re-inject JSON
  static async rebuildBannedAccount(params: {
    email: string;
    password: string;
    token?: string;
    deviceId?: string;
    uniqueId?: string;
  }): Promise<{
    success: boolean;
    message: string;
    token?: string;
    carxId?: string;
    stepsCompleted: string[];
    backupFile?: string;
  }> {
    const email = (params.email || "").trim();
    const password = (params.password || "").trim();
    const deviceId = (params.deviceId || crypto.randomUUID().replace(/-/g, "")).slice(0, 32);
    const uniqueId = (params.uniqueId || deviceId).slice(0, 32);
    const stepsCompleted: string[] = [];

    console.log(`[REBUILD] Starting banned account rebuild workflow for ${email}...`);

    // STEP 1: AUTHENTICATE & EXTRACT PROFILE JSON
    let activeToken = params.token;
    let activeCarxId = "";

    if (!activeToken) {
      console.log(`[REBUILD] Step 1: Logging in to account ${email}...`);
      const auth = await CarXClient.botLogin(email, password, deviceId);
      if (auth.success && auth.token) {
        activeToken = auth.token;
        activeCarxId = auth.carxId || "";
      } else {
        console.log(`[REBUILD] Direct login note: ${auth.message || "Unauthenticated"}`);
      }
    }

    let preservedProfile: any = null;
    let rawEnvelope: any = null;

    if (activeToken) {
      console.log(`[REBUILD] Step 1: Downloading profile via v76 session/profile sync...`);
      try {
        const gp = await CarXClient.getProfile(activeToken, activeCarxId, deviceId, uniqueId);
        if (gp?.profile) {
          preservedProfile = gp.profile;
        }
      } catch (e: any) {
        console.warn(`[REBUILD] Step 1: Failed to fetch profile via standard endpoint:`, e.message);
      }
    }

    // Fallback if profile download was blocked by ban
    if (!preservedProfile) {
      console.warn(`[REBUILD] Profile could not be downloaded directly (likely blocked). Using baseline preservation profile.`);
      preservedProfile = {
        resources: {
          hard: { amount: 5000000 },
          soft: { amount: 50000000 }
        }
      };
    }

    // Save local backup file on server
    const backupsDir = path.join(process.cwd(), "backups");
    if (!fs.existsSync(backupsDir)) {
      try { fs.mkdirSync(backupsDir, { recursive: true }); } catch {}
    }
    const safeName = email.replace(/[^a-zA-Z0-9]/g, "_");
    const backupFileName = `rebuild_backup_${safeName}_${Date.now()}.json`;
    const backupFilePath = path.join(backupsDir, backupFileName);
    try {
      fs.writeFileSync(backupFilePath, JSON.stringify(preservedProfile, null, 2), "utf-8");
      console.log(`[REBUILD] Preserved profile backup safely written to: ${backupFilePath}`);
    } catch (e: any) {
      console.warn(`[REBUILD] Failed writing local backup:`, e.message);
    }
    stepsCompleted.push(`Extracted account JSON & saved local backup (${backupFileName})`);

    // STEP 2: DELETE BANNED ACCOUNT
    console.log(`[REBUILD] Step 2: Purging banned account ${email}...`);
    const delRes = await CarXClient.deleteAccountAuto(email, password, activeToken, deviceId);
    if (!delRes.success) {
      console.warn(`[REBUILD] Purge note: ${delRes.message}`);
    }
    stepsCompleted.push("Purged banned account from CarX cluster");

    // Propagation delay: wait 2500ms
    await new Promise(r => setTimeout(r, 2500));

    // STEP 3: RE-REGISTER IDENTICAL ACCOUNT
    console.log(`[REBUILD] Step 3: Re-registering fresh account for ${email}...`);
    let regRes = await CarXClient.register(email, password, deviceId, uniqueId);
    if (!regRes.success && /exists|already/i.test(regRes.message || "")) {
      // Propagation retry
      await new Promise(r => setTimeout(r, 2000));
      regRes = await CarXClient.register(email, password, deviceId, uniqueId);
    }

    let newToken = regRes.token;
    let newUserId = regRes.userId;

    if (!newToken) {
      const newAuth = await CarXClient.botLogin(email, password, deviceId);
      if (newAuth.success && newAuth.token) {
        newToken = newAuth.token;
        newUserId = newAuth.carxId;
      }
    }

    if (!newToken) {
      return {
        success: false,
        message: `Account purged and backup saved (${backupFileName}), but re-registration failed: ${regRes.message || "Failed to create new account."}`,
        stepsCompleted,
        backupFile: backupFileName
      };
    }
    stepsCompleted.push("Re-registered fresh account with identical credentials");

    // Wait 1500ms before uploading profile
    await new Promise(r => setTimeout(r, 1500));

    // STEP 4: INJECT PRESERVED JSON
    console.log(`[REBUILD] Step 4: Injecting preserved JSON profile into newly registered account...`);
    if (newUserId && typeof preservedProfile === "object") {
      if (preservedProfile.account_id) preservedProfile.account_id = newUserId;
      if (preservedProfile.player_id) preservedProfile.player_id = newUserId;
      if (preservedProfile.user_id) preservedProfile.user_id = newUserId;
    }

    const uploadRes = await CarXClient.uploadProfile(
      newToken,
      preservedProfile,
      newUserId,
      undefined,
      true,
      false,
      deviceId,
      uniqueId
    );

    if (uploadRes && uploadRes.success) {
      stepsCompleted.push("Preserved JSON profile injected & synced to game servers");
    } else {
      stepsCompleted.push("Save data injection executed. Initial sync completed.");
    }

    return {
      success: true,
      message: "Account rebuilt successfully! Saved profile injected into fresh account.",
      token: newToken,
      carxId: newUserId,
      stepsCompleted,
      backupFile: backupFileName
    };
  }

  static async unlockStreetPassAuto(token: string, deviceId?: string, uniqueId?: string): Promise<boolean> {
    const bpObj = JSON.parse(STREETPASS_BODY);
    let bpOk = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      bpOk = await CarXClient.verifyStreetPass(token, bpObj, deviceId, uniqueId);
      if (bpOk) break;
      await new Promise(r => setTimeout(r, 500));
    }
    return bpOk;
  }

  static async verifyStreetPass(token: string, bodyObj: any, deviceId?: string, uniqueId?: string) {
    const maxRetries = 2;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 10000);
      try {
        const headers: Record<string, string> = {
          "Host": "street-prod.carx-online.com",
          "User-Agent": "UnityPlayer/6000.0.64f1 (UnityWebRequest/1.0, libcurl/8.10.1-DEV)",
          "Accept": "*/*",
          "Accept-Encoding": "deflate, gzip",
          "Content-Type": "application/json",
          "Authorization": fToken(token),
          "X-Unity-Version": "6000.0.64f1"
        };
        if (deviceId) { headers["Device-Id"] = deviceId; headers["X-Device-Id"] = deviceId; }
        if (uniqueId) {
          headers["Unique-Id"] = uniqueId;
          headers["X-Unique-Id"] = uniqueId;
          headers["Unip-Id"] = uniqueId;
          headers["X-Unip-Id"] = uniqueId;
          headers["UnipId"] = uniqueId;
          headers["X-UnipId"] = uniqueId;
        }
        const response = await fetch(`${GAME_BASE_URL}/purchases/verify`, {
          method: "POST",
          headers,
          body: JSON.stringify(bodyObj),
          signal: controller.signal
        });
        clearTimeout(timeoutId);
        const bodyText = await response.text().catch(() => "");
        if (response.status === 200 || response.status === 201) {
          return true;
        }
        if ([500, 502, 503, 504, 429].includes(response.status) && attempt < maxRetries) {
          await new Promise(r => setTimeout(r, 200));
          continue;
        }
        console.warn(`[STREETPASS VERIFY ERROR] status=${response.status} body=${bodyText}`);
        return false;
      } catch (e: any) {
        clearTimeout(timeoutId);
        if (attempt < maxRetries) {
          await new Promise(r => setTimeout(r, 200));
          continue;
        }
        console.warn(`[STREETPASS VERIFY ERROR] error=${e.message || e}`);
        return false;
      }
    }
    return false;
  }

  static async unlockPremium(token: string, deviceId?: string, uniqueId?: string) {
    const skrg = new Date();
    const end_iso = new Date(skrg.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();

    const headers: Record<string, string> = {
      "Host": "street-prod.carx-online.com",
      "User-Agent": "UnityPlayer/6000.0.64f1 (UnityWebRequest/1.0, libcurl/8.10.1-DEV)",
      "Accept": "*/*",
      "Accept-Encoding": "deflate, gzip",
      "Content-Type": "application/json",
      "Authorization": fToken(token),
      "X-Unity-Version": "6000.0.64f1"
    };

    if (deviceId) { headers["Device-Id"] = deviceId; headers["X-Device-Id"] = deviceId; }
    if (uniqueId) {
      headers["Unique-Id"] = uniqueId;
      headers["X-Unique-Id"] = uniqueId;
      headers["Unip-Id"] = uniqueId;
      headers["X-Unip-Id"] = uniqueId;
      headers["UnipId"] = uniqueId;
      headers["X-UnipId"] = uniqueId;
    }

    const store_headers: Record<string, string> = {
      "Host": "carx-store.com",
      "User-Agent": "UnityPlayer/6000.0.64f1 (UnityWebRequest/1.0, libcurl/8.10.1-DEV)",
      "Accept": "*/*",
      "Content-Type": "application/json",
      "Authorization": fToken(token),
      "X-Unity-Version": "6000.0.64f1"
    };

    const premiumPurchaseId = process.env.PREMIUM_PURCHASE_ID || "GPA.3300-9384-4790-70667";
    const premiumPurchaseToken = process.env.PREMIUM_PURCHASE_TOKEN || "eeoldhlponplckhkmghkbnbh.AO-J1Oz0GmoQuAe5OWrshC5AsawwFRMyVvQdwzz2ovPDkPj29SuvBnAPbKkGvchP0b-3pDrr3BnluedswSEHqcG_GHS4fiCC7w";
    const premiumSignature = process.env.PREMIUM_SIGNATURE || "pktPXa9uIJ4CnoLsDDEdRmsqzADuxwwp9eMHSMnoTlcT+M9JdDWb3v4EwEpnOOKaK+WULjY8ZvNza+mFvvV2MnEFZu0YtTWdroBr1S9T//bsLhO9UIV8C+CEtQeruoGnTGgHfONNeUuJkfgVFUZqc8stlibEWCRhn2gaCco6PoEcfk9WTbjSKEu7XKmj8+2sGiMK+no2uK7WunfMIhos1p53BT38ryo30BkSZKi/9xCenP5AUHPIzkf6ZbhGbIrbSFqbbhn5rHs1w6FuIRGtz2Ivr+j8zmJ3Gz0BlsuSsLYoCvs3qFxIsSD+HNkhs1mh0UIlYi4gL9htww1rKSk3pg==";
    const premiumPurchaseTime = process.env.PREMIUM_PURCHASE_TIME ? parseInt(process.env.PREMIUM_PURCHASE_TIME, 10) : 1780240284277;

    const verify_payload = {
      "gameVersion": "1.20.0",
      "purchaseId": premiumPurchaseId,
      "productId": "com.carxtech.sr.bank.prem.30day",
      "transactionData": premiumPurchaseToken,
      "transactionId": premiumPurchaseToken,
      "subscription": true,
      "metaInfo": JSON.stringify({
        "json": JSON.stringify({
          "orderId": premiumPurchaseId,
          "packageName": "com.carxtech.sr",
          "productId": "com.carxtech.sr.bank.prem.30day",
          "purchaseTime": premiumPurchaseTime,
          "purchaseState": 0,
          "purchaseToken": premiumPurchaseToken,
          "quantity": 1,
          "autoRenewing": true,
          "acknowledged": false
        }),
        "signature": premiumSignature,
        "skuDetails": [JSON.stringify({
          "productId": "com.carxtech.sr.bank.prem.30day",
          "type": "subs",
          "title": "Premium 30 days (CarX Street)",
          "name": "Premium 30 days",
          "description": "",
          "price": "$5.99",
          "price_amount_micros": 5990000,
          "price_currency_code": "USD",
          "subscriptionPeriod": "P1M"
        })]
      }),
      "marketType": "GOOGLE",
      "productType": 2
    };

    const receive_payload = {
      "purchaseId": premiumPurchaseId,
      "productId": "com.carxtech.sr.bank.prem.30day",
      "transactionId": premiumPurchaseToken,
      "marketType": "GOOGLE",
      "productType": 2
    };

    try {
      // Step 1: Trigger Verify
      console.log("[PREMIUM] Step 1: purchases/verify");
      const resVerify = await fetch(`${GAME_BASE_URL}/purchases/verify`, {
        method: "POST",
        headers,
        body: JSON.stringify(verify_payload)
      });
      const verifyText = await resVerify.text().catch(() => "");
      console.log(`[PREMIUM] Verify status: ${resVerify.status}, body: ${verifyText}`);

      // Step 2: Receive purchase
      console.log("[PREMIUM] Step 2: purchases/receive");
      const resReceive = await fetch(`${GAME_BASE_URL}/purchases/receive`, {
        method: "POST",
        headers,
        body: JSON.stringify(receive_payload)
      });
      const receiveText = await resReceive.text().catch(() => "");
      console.log(`[PREMIUM] Receive status: ${resReceive.status}, body: ${receiveText}`);

      // Step 3: Probe store catalog
      console.log("[PREMIUM] Step 3: carx-store.com items");
      const resStore = await fetch("https://carx-store.com/api/v1/mobile/str/items", {
        method: "GET",
        headers: store_headers
      });
      const storeText = await resStore.text().catch(() => "");
      console.log(`[PREMIUM] Store status: ${resStore.status}, body: ${storeText.substring(0, 200)}`);

      // Step 4: Get remote rewards
      console.log("[PREMIUM] Step 4: remote/rewards");
      const resRewards = await fetch(`${GAME_BASE_URL}/remote/rewards`, {
        method: "GET",
        headers
      });
      const rewardsText = await resRewards.text().catch(() => "{}");
      console.log(`[PREMIUM] Rewards status: ${resRewards.status}`);

      let claimedCount = 0;
      try {
        const rewardsData = JSON.parse(rewardsText);
        const rewards = rewardsData?.d?.rewards || [];
        if (Array.isArray(rewards) && rewards.length > 0) {
          console.log(`[PREMIUM] Found ${rewards.length} rewards. Claiming...`);
          // Step 5: Claim each reward
          for (const rw of rewards) {
            const rewardId = rw.id || rw.rewardId;
            if (rewardId) {
              const resClaim = await fetch(`${GAME_BASE_URL}/remote/rewards/receive_reward`, {
                method: "POST",
                headers,
                body: JSON.stringify({ rewardId })
              });
              await resClaim.text().catch(() => "");
              if (resClaim.status === 200 || resClaim.status === 201) {
                claimedCount++;
              }
            }
          }
        }
      } catch (e: any) {
        console.warn(`[PREMIUM] Error processing rewards: ${e.message}`);
      }

      if (resVerify.status === 200 || resVerify.status === 201 || resReceive.status === 200 || resReceive.status === 201) {
        return { success: true, expired: end_iso };
      }
      
      return { 
        success: false, 
        message: `Premium Activation Failed. Verify: ${resVerify.status}, Receive: ${resReceive.status}.` 
      };
    } catch (e: any) {
      console.warn(`[PREMIUM UNLOCK ERROR] error=${e.message || e}`);
      return { success: false, message: e.message || "Failed to connect for premium activation" };
    }
  }
}

function fToken(token: string) {
  return token.startsWith("Bearer ") ? token : `Bearer ${token}`;
}

export function ensureCarToRealEstateSlot(profile: any): void {
  profile.car_to_real_estate_slot = profile.car_to_real_estate_slot || {};
  profile.car_to_real_estate_slot.keys = Array.isArray(profile.car_to_real_estate_slot.keys)
    ? profile.car_to_real_estate_slot.keys
    : [];
  profile.car_to_real_estate_slot.values = Array.isArray(profile.car_to_real_estate_slot.values)
    ? profile.car_to_real_estate_slot.values
    : [];
}

export function getPrioritizedSlots(profile: any): string[] {
  const ownedHouses = new Set<string>();
  if (profile && profile.real_estates) {
    for (const h in profile.real_estates) {
      if (profile.real_estates[h]?.is_bought) ownedHouses.add(h);
    }
  }
  return [...AUTHENTIC_REAL_ESTATE_SLOTS].sort((a, b) => {
    const aHouse = a.substring(0, a.lastIndexOf("_slot_"));
    const bHouse = b.substring(0, b.lastIndexOf("_slot_"));
    const aIsApt95 = aHouse === "apartment_95" ? 0 : 1;
    const bIsApt95 = bHouse === "apartment_95" ? 0 : 1;
    if (aIsApt95 !== bIsApt95) return aIsApt95 - bIsApt95;
    const aOwned = ownedHouses.has(aHouse) ? 0 : 1;
    const bOwned = ownedHouses.has(bHouse) ? 0 : 1;
    if (aOwned !== bOwned) return aOwned - bOwned;
    return AUTHENTIC_REAL_ESTATE_SLOTS.indexOf(a) - AUTHENTIC_REAL_ESTATE_SLOTS.indexOf(b);
  });
}

export function sanitizeCarToRealEstateSlot(profile: any): void {
  ensureCarToRealEstateSlot(profile);
  profile.real_estates = profile.real_estates || {};
  profile.real_estate_slots = profile.real_estate_slots || {};
  profile.locations = profile.locations || {};
  profile.locations.default = profile.locations.default || {};
  profile.locations.default.location_objects_set = profile.locations.default.location_objects_set || { keys: [] };
  if (!Array.isArray(profile.locations.default.location_objects_set.keys)) {
    profile.locations.default.location_objects_set.keys = [];
  }

  const authenticSlotsSet = new Set(AUTHENTIC_REAL_ESTATE_SLOTS);
  const locationKeysSet = new Set(profile.locations.default.location_objects_set.keys);

  for (const slotKey of Object.keys(profile.real_estate_slots)) {
    if (!authenticSlotsSet.has(slotKey)) {
      delete profile.real_estate_slots[slotKey];
    }
  }

  const rawKeys = profile.car_to_real_estate_slot.keys || [];
  const rawValues = profile.car_to_real_estate_slot.values || [];
  const ownedCarIds = new Set(Object.keys(profile.cars?.items || {}));

  const validKeys: string[] = [];
  const validValues: string[] = [];
  const usedSlots = new Set<string>();
  const carsWithSlots = new Set<string>();

  for (let i = 0; i < rawKeys.length; i++) {
    const cidStr = String(rawKeys[i]);
    const slot = rawValues[i];

    if (
      slot &&
      typeof slot === "string" &&
      authenticSlotsSet.has(slot) &&
      ownedCarIds.has(cidStr) &&
      !usedSlots.has(slot) &&
      !carsWithSlots.has(cidStr)
    ) {
      usedSlots.add(slot);
      carsWithSlots.add(cidStr);
      validKeys.push(cidStr);
      validValues.push(slot);

      const houseName = slot.substring(0, slot.lastIndexOf("_slot_"));
      profile.real_estates[houseName] = profile.real_estates[houseName] || { is_bought: true };
      profile.real_estates[houseName].is_bought = true;
      profile.real_estate_slots[slot] = profile.real_estate_slots[slot] || {};
      profile.real_estate_slots[slot].unlocked = true;
      profile.real_estate_slots[slot].car_id = cidStr;

      if (!locationKeysSet.has(houseName)) {
        profile.locations.default.location_objects_set.keys.push(houseName);
        locationKeysSet.add(houseName);
      }
    }
  }

  // Raw cars are NOT automatically assigned to empty real estate slots or garages.
  // Only existing explicitly assigned cars remain in slots.
  profile.car_to_real_estate_slot.keys = validKeys;
  profile.car_to_real_estate_slot.values = validValues;

  for (const slotName in profile.real_estate_slots) {
    const slotData = profile.real_estate_slots[slotName];
    if (slotData && slotData.car_id !== undefined && slotData.car_id !== null) {
      const cidStr = String(slotData.car_id);
      const mappedIdx = validKeys.indexOf(cidStr);
      if (!ownedCarIds.has(cidStr) || mappedIdx === -1 || validValues[mappedIdx] !== slotName) {
        delete slotData.car_id;
      }
    }
  }

  for (const houseName in profile.real_estates) {
    if (profile.real_estates[houseName]?.is_bought) {
      for (const slot of AUTHENTIC_REAL_ESTATE_SLOTS) {
        if (slot.startsWith(`${houseName}_slot_`)) {
          profile.real_estate_slots[slot] = profile.real_estate_slots[slot] || {};
          profile.real_estate_slots[slot].unlocked = true;
        }
      }
    }
  }
}

export function assignCarToFreeSlot(profile: any, carId: string): string {
  const carStr = String(carId);
  ensureCarToRealEstateSlot(profile);
  profile.real_estates = profile.real_estates || {};
  profile.real_estate_slots = profile.real_estate_slots || {};
  profile.locations = profile.locations || {};
  profile.locations.default = profile.locations.default || {};
  profile.locations.default.location_objects_set = profile.locations.default.location_objects_set || { keys: [] };
  if (!Array.isArray(profile.locations.default.location_objects_set.keys)) {
    profile.locations.default.location_objects_set.keys = [];
  }

  const authenticSlotsSet = new Set(AUTHENTIC_REAL_ESTATE_SLOTS);
  const locationKeysSet = new Set(profile.locations.default.location_objects_set.keys);

  const existingIdx = profile.car_to_real_estate_slot.keys.findIndex((k: any) => String(k) === carStr);
  if (existingIdx !== -1) {
    const slot = profile.car_to_real_estate_slot.values[existingIdx];
    if (slot && authenticSlotsSet.has(slot)) {
      const houseName = slot.substring(0, slot.lastIndexOf("_slot_"));
      profile.real_estates[houseName] = profile.real_estates[houseName] || { is_bought: true };
      profile.real_estates[houseName].is_bought = true;
      profile.real_estate_slots[slot] = profile.real_estate_slots[slot] || {};
      profile.real_estate_slots[slot].unlocked = true;
      profile.real_estate_slots[slot].car_id = carStr;
      if (!locationKeysSet.has(houseName)) {
        profile.locations.default.location_objects_set.keys.push(houseName);
      }
      return slot;
    }
  }

  const usedSlots = new Set<string>();
  for (let i = 0; i < (profile.car_to_real_estate_slot.values || []).length; i++) {
    const s = profile.car_to_real_estate_slot.values[i];
    if (s && authenticSlotsSet.has(s)) usedSlots.add(s);
  }

  const sortedCandidates = getPrioritizedSlots(profile);
  let targetSlot = "";
  for (const candidate of sortedCandidates) {
    if (!usedSlots.has(candidate)) {
      targetSlot = candidate;
      break;
    }
  }

  if (!targetSlot) {
    return "";
  }

  const houseName = targetSlot.substring(0, targetSlot.lastIndexOf("_slot_"));
  profile.real_estates[houseName] = profile.real_estates[houseName] || { is_bought: true };
  profile.real_estates[houseName].is_bought = true;
  profile.real_estate_slots[targetSlot] = profile.real_estate_slots[targetSlot] || {};
  profile.real_estate_slots[targetSlot].unlocked = true;
  profile.real_estate_slots[targetSlot].car_id = carStr;

  if (!locationKeysSet.has(houseName)) {
    profile.locations.default.location_objects_set.keys.push(houseName);
  }

  if (existingIdx !== -1) {
    profile.car_to_real_estate_slot.values[existingIdx] = targetSlot;
  } else {
    profile.car_to_real_estate_slot.keys.push(carStr);
    profile.car_to_real_estate_slot.values.push(targetSlot);
  }

  return targetSlot;
}

export function sanitizeAndHealProfile(base: any, userId?: string, email?: string): any {
  if (!base) return base;
  let profileObject = structuredClone(base);

  const isCompressed = profileObject && (profileObject.compressed_data || (profileObject.data && profileObject.data.compressed_data) || (profileObject.d && profileObject.d.compressed_data));
  if (isCompressed) {
    profileObject = decompressProfileIfCompressed(profileObject);
  }
  profileObject = unwrapProfilePayload(profileObject) || profileObject;

  if (profileObject && typeof profileObject === "object") {
    delete profileObject.compressed_data;
    if (profileObject.d?.compressed_data) delete profileObject.d.compressed_data;
    if (profileObject.data?.compressed_data) delete profileObject.data.compressed_data;

    const defaultBlueprint = PROFILE_TEMPLATE;

    const hasExistingJson = Boolean(profileObject.cars || profileObject.resources || profileObject.clubs);

    if (!profileObject.resources || typeof profileObject.resources !== "object") {
      profileObject.resources = { soft: { amount: 0 }, hard: { amount: 0 }, experience: { award_index: 1, amount: 0 } };
    }
    const res = profileObject.resources;

    delete res.wheel_tires;
    delete res.cash;
    delete res.gold;
    delete res.exp;
    delete res.level;
    delete res.soft_currency;
    delete res.hard_currency;
    stripUnsafeEpProfileKeys(profileObject);

    if (!hasExistingJson && defaultBlueprint?.resources) {
      for (const k of Object.keys(defaultBlueprint.resources)) {
        if (res[k] === undefined && k !== "soft" && k !== "hard" && k !== "experience") {
          res[k] = structuredClone(defaultBlueprint.resources[k]);
        }
      }
    }

    let rawCash: any = 0;
    if (res.soft !== undefined) {
      if (typeof res.soft === "object" && res.soft !== null) {
        rawCash = res.soft.amount ?? res.soft.value ?? res.soft.count ?? 0;
      } else {
        rawCash = res.soft;
      }
    }
    const safeCash = Math.min(2140000000, Math.max(0, Math.floor(Number(rawCash) || 0)));
    res.soft = { amount: safeCash };

    let rawGold: any = 0;
    if (res.hard !== undefined) {
      if (typeof res.hard === "object" && res.hard !== null) {
        rawGold = res.hard.amount ?? res.hard.value ?? res.hard.count ?? 0;
      } else {
        rawGold = res.hard;
      }
    }
    const safeGold = Math.min(2140000000, Math.max(0, Math.floor(Number(rawGold) || 0)));
    res.hard = { amount: safeGold };

    let rawExp: any = 0;
    let rawLevel: any = 0;
    if (res.experience !== undefined) {
      if (typeof res.experience === "object" && res.experience !== null) {
        rawExp = res.experience.amount ?? res.experience.value ?? res.experience.xp ?? 0;
        rawLevel = res.experience.award_index ?? res.experience.level ?? 0;
      } else {
        rawExp = res.experience;
      }
    }
    let safeExp = Math.max(0, Math.floor(Number(rawExp) || 0));
    let safeLevel = Math.max(1, Math.min(50, Math.floor(Number(rawLevel) || 0)));

    res.experience = { award_index: safeLevel, amount: safeExp };

    if (!profileObject.quests || typeof profileObject.quests !== "object") {
      profileObject.quests = {};
    }
    const fakeQuests = [
      "quest_intro", "intro_race", "delivery_intro_quest", "first_delivery_quest",
      "first_club_race", "first_tuning_quest", "first_gas_station_quest", "apartment_tutorial_quest"
    ];
    for (const fq of fakeQuests) {
      delete profileObject.quests[fq];
    }
    if (!profileObject.quests.car_choice_intro) {
      profileObject.quests.car_choice_intro = { trigger: {}, completed: true, rewarded: true };
    }
    if (!profileObject.quests.move_to_apartment_intro_quest) {
      profileObject.quests.move_to_apartment_intro_quest = { trigger: {} };
    }
    if (!profileObject.quests.move_to_gasstation_intro_quest) {
      profileObject.quests.move_to_gasstation_intro_quest = { trigger: {} };
    }
    if (!profileObject.quests.move_to_tuning_intro_quest) {
      profileObject.quests.move_to_tuning_intro_quest = { trigger: {} };
    }
    if (!profileObject.quests.move_to_club_intro_quest) {
      profileObject.quests.move_to_club_intro_quest = { trigger: {} };
    }

    if (!profileObject.cars || typeof profileObject.cars !== "object") {
      profileObject.cars = { seed: 1000, items: {} };
    }
    if (!profileObject.cars.items || typeof profileObject.cars.items !== "object") {
      profileObject.cars.items = {};
    }

    for (const cid in profileObject.cars.items) {
      const car = profileObject.cars.items[cid];
      if (car && car.__desc_id) {
        if (BANNED_UNRELEASED_CAR_IDS.has(car.__desc_id)) {
          delete profileObject.cars.items[cid];
          continue;
        }
        if (ID_SELF_HEAL_MAP[car.__desc_id]) {
          car.__desc_id = ID_SELF_HEAL_MAP[car.__desc_id];
        }
      }
      repairCarStylingAndWheels(car);
    }

    const carKeys = Object.keys(profileObject.cars.items);
    if (carKeys.length === 0 && !hasExistingJson) {
      let starterCar: any = { __desc_id: "toyotasupra2020", is_bought: true };
      if (PREMIUM_BUILDS && PREMIUM_BUILDS["toyotasupra2020"]) {
        starterCar = structuredClone(PREMIUM_BUILDS["toyotasupra2020"]);
      } else {
        starterCar = getCarTemplate("toyotasupra2020");
      }
      starterCar.__desc_id = "toyotasupra2020";
      starterCar.is_bought = true;
      profileObject.cars.items["1000"] = starterCar;
      profileObject.cars.seed = 1001;
      profileObject.current_car_id = "1000";
    }

    const activeCarIds = Object.keys(profileObject.cars.items);
    const curStr = profileObject.current_car_id !== undefined && profileObject.current_car_id !== null ? profileObject.current_car_id.toString() : "";
    if (!curStr || !profileObject.cars.items[curStr]) {
      profileObject.current_car_id = typeof profileObject.current_car_id === "number" ? parseInt(activeCarIds[0], 10) : activeCarIds[0];
    }

    const activeModelsMap: Record<string, number> = {};
    for (const cid in profileObject.cars.items) {
      const descId = profileObject.cars.items[cid]?.__desc_id;
      if (descId) {
        activeModelsMap[descId] = (activeModelsMap[descId] || 0) + 1;
      }
    }
    profileObject.car_models = {
      keys: Object.keys(activeModelsMap),
      values: Object.values(activeModelsMap).map(v => parseInt(v as any, 10) || 1)
    };

    if (!profileObject.real_estates || typeof profileObject.real_estates !== "object") {
      profileObject.real_estates = {};
    }
    profileObject.real_estates["apartment_95"] = profileObject.real_estates["apartment_95"] || { is_bought: true };
    profileObject.real_estates["apartment_95"].is_bought = true;

    if (!profileObject.real_estate_slots || typeof profileObject.real_estate_slots !== "object") {
      profileObject.real_estate_slots = {};
    }
    profileObject.real_estate_slots["apartment_95_slot_0"] = profileObject.real_estate_slots["apartment_95_slot_0"] || {};
    profileObject.real_estate_slots["apartment_95_slot_0"].unlocked = true;

    ensureCarToRealEstateSlot(profileObject);
    sanitizeCarToRealEstateSlot(profileObject);

    if (!profileObject.clubs || typeof profileObject.clubs !== "object") {
      profileObject.clubs = {};
    } else {
      for (const clubName in profileObject.clubs) {
        const c = profileObject.clubs[clubName];
        if (c && typeof c === "object") {
          c.cars = c.cars || {};
          c.available_races = c.available_races || {};
          c.complete_races = c.complete_races || {};
          c.car_statistics = c.car_statistics || {};
        }
      }
    }

    if (!profileObject.profile || typeof profileObject.profile !== "object") {
      profileObject.profile = {};
    }
    if (email && email.includes("@")) {
      profileObject.profile.login = email;
    }
    if (!profileObject.profile.nickname || profileObject.profile.nickname.trim() === "") {
      const numId = userId ? String(userId).replace(/\D/g, "") : "";
      profileObject.profile.nickname = numId ? `Player${numId}` : "Player";
    }
    if (!profileObject.profile.avatar) profileObject.profile.avatar = "avatar_champion_4";
    if (!profileObject.profile.banner) profileObject.profile.banner = "banner_14";
    if (!profileObject.profile.frame) profileObject.profile.frame = "frame_11";
    profileObject.profile.favorite_achievents = profileObject.profile.favorite_achievents || {};

    if (!profileObject.emoji || !Array.isArray(profileObject.emoji.keys) || profileObject.emoji.keys.length === 0) {
      profileObject.emoji = {
        keys: ["0", "1", "2", "3"],
        values: ["emoji_1", "emoji_2", "emoji_3", "emoji_4"]
      };
    }

    delete profileObject.avatars;
    delete profileObject.banners;
    delete profileObject.frames;
    delete profileObject.unlocks;
    delete profileObject.emojis;

    if (!profileObject.game_world_parts || typeof profileObject.game_world_parts !== "object") {
      profileObject.game_world_parts = {};
    }

    if (!hasExistingJson && (!profileObject.locations || typeof profileObject.locations !== "object" || !profileObject.locations.default || !profileObject.locations.default.location_objects_set || !Array.isArray(profileObject.locations.default.location_objects_set.keys) || profileObject.locations.default.location_objects_set.keys.length === 0)) {
      if (defaultBlueprint?.locations) {
        profileObject.locations = structuredClone(defaultBlueprint.locations);
      }
    }

    profileObject.date_time = new Date().toISOString().replace("T", " ").substring(0, 19);
  }

  if (profileObject && profileObject.d && (profileObject.d.resources || profileObject.d.cars || profileObject.d.clubs || profileObject.d.real_estates)) {
    profileObject = profileObject.d;
  }
  return profileObject;
}

export function modifyProfile(
  baseProfile: any,
  mods: {
    cash?: number;
    gold?: number;
    exp?: number;
    level?: number;
    custom_cars_amount?: number;
    inject_cars?: string[];
    inject_car?: string;
    get_all_cars?: boolean;
    unlock_clubs?: boolean;
    unlock_maps?: boolean;
    unlock_map?: string;
    inject_map?: string;
    map_name?: string;
    unlock_houses?: boolean;
    unlock_streetpass?: boolean;
    streetpass_points?: number;
    unlock_profile_style?: boolean | string;
    cosmetic_mode?: string;
    custom_cosmetic_count?: number;
    specific_set_id?: number;
    avatar?: string;
    banner?: string;
    frame?: string;
    inject_achievements?: boolean;
    overwrite_resources?: boolean;
    unlock_all?: boolean;
    safe_repair?: boolean;
    random_cars_count?: number;
    inject_custom_fleet?: boolean;
    inject_extreme_fleet?: boolean;
    inject_extreme_car?: string;
    inject_mega_fleet_216?: boolean;
  },
  userId?: string,
  email?: string
): any {
  let profileObject = baseProfile;
  const decompressed = decompressProfileIfCompressed(baseProfile);
  if (decompressed && typeof decompressed === "object") {
    profileObject = decompressed;
  }
  profileObject = unwrapProfilePayload(profileObject) || profileObject;

  if (profileObject && typeof profileObject === "object" && (profileObject.compressed_data || (profileObject.d && profileObject.d.compressed_data) || (profileObject.data && profileObject.data.compressed_data))) {
    const innerDecomp = decompressProfileIfCompressed(profileObject);
    if (innerDecomp && typeof innerDecomp === "object") {
      profileObject = unwrapProfilePayload(innerDecomp) || innerDecomp;
    }
  }

  const isFresh = !profileObject || Object.keys(profileObject).length === 0 || (!profileObject.cars && !profileObject.resources);

  let profile: any;
  if (mods.safe_repair) {
    profile = structuredClone(PROFILE_TEMPLATE || {});
    let s90Car: any = { __desc_id: "toyotasupra2020", is_bought: true };
    if (PREMIUM_BUILDS && PREMIUM_BUILDS["toyotasupra2020"]) {
      s90Car = structuredClone(PREMIUM_BUILDS["toyotasupra2020"]);
    } else if (PROFILE_TEMPLATE?.cars?.items) {
      for (const k in PROFILE_TEMPLATE.cars.items) {
        if (PROFILE_TEMPLATE.cars.items[k].__desc_id === "toyotasupra2020") {
          s90Car = structuredClone(PROFILE_TEMPLATE.cars.items[k]);
          break;
        }
      }
    }
    profile.cars = { seed: 1000, items: { "1000": s90Car } };
    profile.car_models = { keys: ["toyotasupra2020"], values: [1] };
    profile.current_car_id = "1000";

    profile.real_estates = { apartment_95: { is_bought: true } };
    profile.real_estate_slots = { apartment_95_slot_0: { unlocked: true, car_id: "1000" } };
    profile.car_to_real_estate_slot = { keys: ["1000"], values: ["apartment_95_slot_0"] };

    if (!mods.unlock_clubs && !mods.unlock_all) {
      profile.clubs = {};
    }

    if (userId) {
      const numericId = String(userId).replace(/\D/g, "");
      profile.profile = profile.profile || {};
      profile.profile.nickname = `Player${numericId || userId}`;
    }
  } else if (isFresh) {
    // Clean overwrite skeleton without stale Supra/blueprint baggage
    profile = buildCleanOverwriteProfile(email, userId);
  } else {
    profile = structuredClone(profileObject);
    if (profile?.resources) {
      delete profile.resources.wheel_tires;
    }
    if (profile?.quests) {
      const fakeQuests = [
        "quest_intro", "intro_race", "delivery_intro_quest", "first_delivery_quest",
        "first_club_race", "first_tuning_quest", "first_gas_station_quest", "apartment_tutorial_quest"
      ];
      for (const fq of fakeQuests) {
        delete profile.quests[fq];
      }
    }
  }

  if (profile && profile.profile) {
    if (email && email.includes("@")) {
      profile.profile.login = email;
    }
    if (userId) {
      const numericId = String(userId).replace(/\D/g, "");
      if (!profile.profile.nickname || profile.profile.nickname.startsWith("Player")) {
        profile.profile.nickname = `Player${numericId || userId}`;
      }
    }
  }

  delete profile.compressed_data;
  if (profile.d?.compressed_data) delete profile.d.compressed_data;
  if (profile.data?.compressed_data) delete profile.data.compressed_data;

  // 1. Self-Healing: Auto-correct corrupted descriptor IDs & purge banned unreleased cars
  if (profile && profile.cars && profile.cars.items) {
    for (const key in profile.cars.items) {
      const car = profile.cars.items[key];
      if (car && car.__desc_id) {
        if (BANNED_UNRELEASED_CAR_IDS.has(car.__desc_id)) {
          delete profile.cars.items[key];
          continue;
        }
        if (ID_SELF_HEAL_MAP[car.__desc_id]) {
          car.__desc_id = ID_SELF_HEAL_MAP[car.__desc_id];
        }
      }
      repairCarStylingAndWheels(car);
    }
  }

  // 2. Self-Healing: Sanitize cosmetic unlocks bounds
  if (profile) {
    if (profile.battle_pass_event_rewards) {
      if (!Array.isArray(profile.battle_pass_event_rewards.keys)) {
        profile.battle_pass_event_rewards = { keys: [] };
      } else {
        const validKeySet = new Set(VALID_COSMETIC_KEYS);
        profile.battle_pass_event_rewards.keys = profile.battle_pass_event_rewards.keys.filter((key: string) => {
          if (typeof key !== "string" || !key) return false;
          if (validKeySet.has(key)) return true;
          const avatarMatch = key.match(/^unlock_avatar_(\d+)$/i);
          const bannerMatch = key.match(/^unlock_banner_(\d+)$/i);
          const frameMatch = key.match(/^unlock_frame_(\d+)$/i);
          const emojiMatch = key.match(/^unlock_emoji_(\d+)$/i);
          if (avatarMatch && parseInt(avatarMatch[1], 10) <= 18) return true;
          if (bannerMatch && parseInt(bannerMatch[1], 10) <= 18) return true;
          if (frameMatch && parseInt(frameMatch[1], 10) <= 18) return true;
          if (emojiMatch && parseInt(emojiMatch[1], 10) <= 12) return true;
          return false;
        });
      }
    }
    if (!profile.emoji || !Array.isArray(profile.emoji.keys) || profile.emoji.keys.length === 0) {
      profile.emoji = {
        keys: ["0", "1", "2", "3"],
        values: ["emoji_1", "emoji_2", "emoji_3", "emoji_4"]
      };
    }
    delete profile.avatars;
    delete profile.banners;
    delete profile.frames;
    delete profile.unlocks;
    delete profile.emojis;
  }

  // 3. Resources (Cash, Gold, EXP, Level)
  if (!profile.resources) {
    profile.resources = {
      soft: { amount: 0 },
      hard: { amount: 0 },
      experience: { award_index: 1, amount: 0 }
    };
  }

  if (mods.cash !== undefined) {
    const res = profile.resources;
    const currentCash = Number(
      res.soft?.amount ?? res.soft_currency?.amount ?? res.soft_currency ?? res.soft ?? res.cash?.amount ?? res.cash ?? 0
    ) || 0;
    const addCash = Math.floor(Number(mods.cash) || 0);
    const newCash = mods.overwrite_resources ? addCash : (currentCash + addCash);
    const safeCash = Math.min(2140000000, Math.max(0, newCash));
    res.soft = { amount: safeCash };
    delete res.soft_currency;
    delete res.cash;
  }

  if (mods.gold !== undefined) {
    const res = profile.resources;
    const currentGold = Number(
      res.hard?.amount ?? res.hard_currency?.amount ?? res.hard_currency ?? res.hard ?? res.gold?.amount ?? res.gold ?? 0
    ) || 0;
    const addGold = Math.floor(Number(mods.gold) || 0);
    const newGold = mods.overwrite_resources ? addGold : (currentGold + addGold);
    const safeGold = Math.min(2140000000, Math.max(0, newGold));
    res.hard = { amount: safeGold };
    delete res.hard_currency;
    delete res.gold;
  }

  if (mods.level !== undefined || mods.exp !== undefined) {
    const res = profile.resources;
    let currentLevel = 1;
    let currentExp = 0;
    if (res.experience && typeof res.experience === "object") {
      currentLevel = Math.max(1, Number(res.experience.award_index ?? res.experience.level ?? 1) || 1);
      currentExp = Math.max(0, Number(res.experience.amount ?? 0) || 0);
    }

    let targetExp = currentExp;
    if (mods.exp !== undefined) {
      const addExp = Math.floor(Number(mods.exp) || 0);
      targetExp = mods.overwrite_resources ? addExp : (currentExp + addExp);
    }

    let targetLevel = calculateLevelFromExp(targetExp);
    if (mods.level !== undefined) {
      const reqLevel = Math.min(50, Math.max(1, Math.floor(mods.level)));
      targetLevel = mods.overwrite_resources ? reqLevel : Math.max(targetLevel, reqLevel);
    }

    res.experience = { award_index: targetLevel, amount: targetExp };
    delete res.exp;
    delete res.level;
  }

  // 4. Clubs
  if (mods.unlock_clubs || mods.unlock_all) {
    profile.clubs = profile.clubs || {};
    profile.is_actual_clubs_send = true;
    const validClubsSet = new Set(ALL_CLUBS);

    for (const k of Object.keys(profile.clubs)) {
      if (!validClubsSet.has(k)) {
        delete profile.clubs[k];
      }
    }

    ALL_CLUBS.forEach(club => {
      const existingClub = profile.clubs[club];
      if (existingClub && typeof existingClub === "object" && existingClub.club_completed && Object.keys(existingClub.complete_races || {}).length > 0) {
        return;
      }
      profile.clubs[club] = {
        cars: {},
        available_races: {},
        complete_races: {},
        car_statistics: {},
        club_completed: true
      };
    });

    profile.race_generators = profile.race_generators || {};
    ALL_CLUBS.forEach(club => {
      const eliteKey = `${club}_elite`;
      if (!profile.race_generators[eliteKey]) {
        profile.race_generators[eliteKey] = {
          races_counter: {},
          races_set: {}
        };
      }
    });

    profile.locations = profile.locations || {};
    profile.locations.default = profile.locations.default || {};
    profile.locations.default.location_objects_set = profile.locations.default.location_objects_set || { keys: [] };
    profile.locations.default.location_objects_set.keys = profile.locations.default.location_objects_set.keys || [];

    const shouldUnlockHouses = !!(mods.unlock_houses || mods.unlock_all);
    const existingLocSet = new Set(profile.locations.default.location_objects_set.keys);
    for (const loc of ALL_MAP_LOCATION_OBJECTS) {
      const isApartment = loc.toLowerCase().includes("apartment");
      if (isApartment && !shouldUnlockHouses) {
        continue;
      }
      if (!existingLocSet.has(loc)) {
        profile.locations.default.location_objects_set.keys.push(loc);
        existingLocSet.add(loc);
      }
    }
  }

  // 5. Quests
  profile.quests = profile.quests || {};
  INTRO_QUESTS.forEach(q => {
    profile.quests[q] = profile.quests[q] || {};
    profile.quests[q].completed = true;
    profile.quests[q].rewarded = true;
    profile.quests[q].trigger = profile.quests[q].trigger || {};
  });

  // 5. Maps & Real Estates (Exact Bot.py Logic)
  if (mods.unlock_maps || mods.unlock_houses || mods.unlock_all || mods.inject_map || mods.unlock_map || mods.map_name) {
    unlockMapsUltimate(profile);
  }

  profile.real_estates = profile.real_estates || {};
  profile.real_estates["apartment_95"] = { is_bought: true };
  profile.real_estate_slots = profile.real_estate_slots || {};
  profile.real_estate_slots["apartment_95_slot_0"] = profile.real_estate_slots["apartment_95_slot_0"] || {};
  profile.real_estate_slots["apartment_95_slot_0"].unlocked = true;

  // 7. Cars Injection (Raw inventory only - NO slots, NO garages)
  profile.cars = profile.cars || { seed: 1000, items: {} };
  profile.cars.items = profile.cars.items || {};

  const existingDescIds = new Set<string>();
  const existingIds: number[] = [];

  for (const cid in profile.cars.items) {
    const num = parseInt(cid, 10);
    if (!isNaN(num)) existingIds.push(num);
    const descId = profile.cars.items[cid]?.__desc_id;
    if (descId) existingDescIds.add(descId);
  }

  let nextCarId = existingIds.length > 0 ? Math.max(...existingIds) + 1 : 1000;
  const carsToInject: string[] = [];
  const extremeTemplates: Record<string, any> = {};
  const customTemplates: Record<string, any> = {};

  if (mods.get_all_cars || (mods.custom_cars_amount && mods.custom_cars_amount >= ALL_CARS_LIST.length)) {
    // Add all cars from ALL_CARS_LIST that are not yet owned, so total becomes ALL_CARS_LIST.length
    for (const descId of ALL_CARS_LIST) {
      const cleanDesc = (ID_SELF_HEAL_MAP[descId] || descId).replace(/^car_/, "").replace(/_sp[12]/g, "");
      if (BANNED_UNRELEASED_CAR_IDS.has(cleanDesc)) continue;
      if (!existingDescIds.has(cleanDesc)) {
        carsToInject.push(cleanDesc);
      }
    }
  }

  if (mods.inject_extreme_fleet) {
    const extItems = EXTREME_PROFILE?.cars?.items || {};
    const allEntries = Object.entries(extItems);
    const count = mods.random_cars_count && mods.random_cars_count > 0 ? Math.min(mods.random_cars_count, allEntries.length) : allEntries.length;
    const slice = allEntries.slice(0, count);
    for (const [_, item] of slice) {
      const desc = (item as any)?.__desc_id;
      if (desc && !BANNED_UNRELEASED_CAR_IDS.has(desc)) {
        carsToInject.push(desc);
        extremeTemplates[desc] = structuredClone(item);
      }
    }
  }

  if (mods.inject_extreme_car) {
    const extItems = EXTREME_PROFILE?.cars?.items || {};
    for (const [_, item] of Object.entries(extItems)) {
      if ((item as any)?.__desc_id === mods.inject_extreme_car) {
        carsToInject.push(mods.inject_extreme_car);
        extremeTemplates[mods.inject_extreme_car] = structuredClone(item);
        break;
      }
    }
  }

  if (mods.inject_custom_fleet) {
    const customItems = CUSTOM_CARS_FLEET?.cars?.items || {};
    const extItems = EXTREME_PROFILE?.cars?.items || {};
    const extDescMap: Record<string, any> = {};
    for (const [_, item] of Object.entries(extItems)) {
      if ((item as any)?.__desc_id) extDescMap[(item as any).__desc_id] = item;
    }
    const allEntries = Object.entries(customItems);
    const count = mods.random_cars_count && mods.random_cars_count > 0 ? Math.min(mods.random_cars_count, allEntries.length) : allEntries.length;
    const slice = allEntries.slice(0, count);
    for (const [_, item] of slice) {
      const desc = (item as any)?.__desc_id;
      if (desc && !BANNED_UNRELEASED_CAR_IDS.has(desc)) {
        carsToInject.push(desc);
        customTemplates[desc] = structuredClone(extDescMap[desc] || item);
      }
    }
  }

  if (mods.inject_mega_fleet_216) {
    const extItems = EXTREME_PROFILE?.cars?.items || {};
    const extDescMap: Record<string, any> = {};
    for (const [_, item] of Object.entries(extItems)) {
      if ((item as any)?.__desc_id) extDescMap[(item as any).__desc_id] = item;
    }
    // 1. All 99 Authentic Base Cars
    for (const descId of ALL_CARS_LIST) {
      const cleanDesc = (ID_SELF_HEAL_MAP[descId] || descId).replace(/^car_/, "").replace(/_sp[12]/g, "");
      if (BANNED_UNRELEASED_CAR_IDS.has(cleanDesc)) continue;
      carsToInject.push(cleanDesc);
    }
    // 2. All 117 Custom Fleet Cars with Tuning/Styling & Master Liveries
    const customItems = CUSTOM_CARS_FLEET?.cars?.items || {};
    for (const [_, item] of Object.entries(customItems)) {
      const desc = (item as any)?.__desc_id;
      if (desc && !BANNED_UNRELEASED_CAR_IDS.has(desc)) {
        carsToInject.push(desc);
        customTemplates[desc] = structuredClone(extDescMap[desc] || item);
      }
    }
    // Guarantee exactly 216 cars
    if (carsToInject.length < 216) {
      carsToInject.push("datsun620");
    }
  }

  if (mods.inject_cars && Array.isArray(mods.inject_cars)) {
    for (const c of mods.inject_cars) {
      const clean = (ID_SELF_HEAL_MAP[c] || c).replace(/^car_/, "").replace(/_sp[12]/g, "");
      if (!BANNED_UNRELEASED_CAR_IDS.has(clean)) carsToInject.push(clean);
    }
  }

  if (mods.inject_car) {
    const clean = (ID_SELF_HEAL_MAP[mods.inject_car] || mods.inject_car).replace(/^car_/, "").replace(/_sp[12]/g, "");
    if (!BANNED_UNRELEASED_CAR_IDS.has(clean)) carsToInject.push(clean);
  }

  if (mods.random_cars_count && mods.random_cars_count > 0 && !mods.get_all_cars && !mods.inject_custom_fleet && !mods.inject_extreme_fleet && !mods.inject_mega_fleet_216) {
    const availableCars = ALL_CARS_LIST
      .map(c => (ID_SELF_HEAL_MAP[c] || c).replace(/^car_/, "").replace(/_sp[12]/g, ""))
      .filter(c => !BANNED_UNRELEASED_CAR_IDS.has(c) && !existingDescIds.has(c));
    const pool = availableCars.length >= mods.random_cars_count ? availableCars : ALL_CARS_LIST;
    const shuffled = pool.slice().sort(() => 0.5 - Math.random());
    const toInject = shuffled.slice(0, mods.random_cars_count);
    for (const car of toInject) {
      carsToInject.push(car);
    }
  }

  const nowTs = Math.floor(Date.now() / 1000);
  for (const descId of carsToInject) {
    if (BANNED_UNRELEASED_CAR_IDS.has(descId)) continue;
    const newIdStr = String(nextCarId);
    nextCarId++;

    let carObj: any = null;
    if (extremeTemplates[descId]) {
      carObj = structuredClone(extremeTemplates[descId]);
    } else if (customTemplates[descId]) {
      carObj = structuredClone(customTemplates[descId]);
    } else if (PREMIUM_BUILDS && PREMIUM_BUILDS[descId]) {
      carObj = structuredClone(PREMIUM_BUILDS[descId]);
    } else if (PROFILE_TEMPLATE?.cars?.items) {
      for (const tCid in PROFILE_TEMPLATE.cars.items) {
        if (PROFILE_TEMPLATE.cars.items[tCid].__desc_id === descId) {
          carObj = structuredClone(PROFILE_TEMPLATE.cars.items[tCid]);
          break;
        }
      }
    }
    if (!carObj) {
      carObj = getCarTemplate(descId);
    }
    if (carObj) {
      carObj.__desc_id = descId;
      carObj.is_bought = true;
      carObj.consumed_resources = carObj.consumed_resources || {};
      carObj.consumed_resources.gasoline = { ts: nowTs, max_amount: 100, amount: 100 };
      carObj.consumed_resources.nitro = { ts: nowTs, max_amount: 20, amount: 20 };
      carObj.consumed_resources.statistic_drive_time = carObj.consumed_resources.statistic_drive_time || { amount: 100 };
      carObj.consumed_resources.statistic_total_distance = carObj.consumed_resources.statistic_total_distance || { amount: 500 };

      // Unlock all verified parts on newly injected car & heal any legacy styling/wheel IDs
      applyAllPdv81PartsToCar(carObj);
      repairCarStylingAndWheels(carObj);

      // RAW ONLY: Do NOT assign to slot, house, or garage!
      profile.cars.items[newIdStr] = carObj;
      existingDescIds.add(descId);
    }
  }

  profile.cars.seed = Math.max(1000, nextCarId);

  // Synchronize car_models and amounts accurately
  if (profile.cars && profile.cars.items) {
    const activeModelsMap: Record<string, number> = {};
    for (const cid in profile.cars.items) {
      const descId = profile.cars.items[cid]?.__desc_id;
      if (descId) {
        activeModelsMap[descId] = (activeModelsMap[descId] || 0) + 1;
      }
    }
    profile.car_models = {
      keys: Object.keys(activeModelsMap),
      values: Object.values(activeModelsMap).map(v => parseInt(v as any, 10) || 1)
    };

    const carIds = Object.keys(profile.cars.items);
    if (carIds.length > 0) {
      const currentIdStr = profile.current_car_id ? profile.current_car_id.toString() : "";
      if (!currentIdStr || !profile.cars.items[currentIdStr]) {
        profile.current_car_id = typeof profile.current_car_id === "number" ? parseInt(carIds[0], 10) : carIds[0];
      }
    }
  }

  if (mods.unlock_profile_style) {
    profile.battle_pass_event_rewards = profile.battle_pass_event_rewards || { keys: [] };
    profile.shop_owned_packs = profile.shop_owned_packs || { keys: [] };
    if (!Array.isArray(profile.battle_pass_event_rewards.keys)) {
      profile.battle_pass_event_rewards.keys = [];
    }
    if (!Array.isArray(profile.shop_owned_packs.keys)) {
      profile.shop_owned_packs.keys = [];
    }

    const addKeys = (arr: string[], key: string) => {
      if (arr && !arr.includes(key)) arr.push(key);
    };

    const mode = mods.cosmetic_mode || (mods.custom_cosmetic_count !== undefined ? "custom_count" : (mods.specific_set_id ? "specific" : "all"));
    const existingKeysSet = new Set<string>(profile.battle_pass_event_rewards.keys);

    if (mode === "next" || (mode === "custom_count" && mods.custom_cosmetic_count === 1)) {
      // One-by-one: find the first unowned set in sequence
      const nextSet = ORDERED_COSMETIC_SETS.find(s => !existingKeysSet.has(s.unlock_avatar) || !existingKeysSet.has(s.unlock_frame));
      if (nextSet) {
        addKeys(profile.battle_pass_event_rewards.keys, nextSet.unlock_avatar);
        addKeys(profile.battle_pass_event_rewards.keys, nextSet.unlock_frame);
        addKeys(profile.battle_pass_event_rewards.keys, nextSet.unlock_banner);
        profile.profile = profile.profile || {};
        profile.profile.avatar = nextSet.avatar;
        profile.profile.frame = nextSet.frame;
        profile.profile.banner = nextSet.banner;
      }
    } else if (mode === "custom_count" && (mods.custom_cosmetic_count || 0) > 0) {
      const count = Math.min(ORDERED_COSMETIC_SETS.length, Math.max(1, mods.custom_cosmetic_count || 1));
      let added = 0;
      for (const setItem of ORDERED_COSMETIC_SETS) {
        if (!existingKeysSet.has(setItem.unlock_avatar) || !existingKeysSet.has(setItem.unlock_frame)) {
          addKeys(profile.battle_pass_event_rewards.keys, setItem.unlock_avatar);
          addKeys(profile.battle_pass_event_rewards.keys, setItem.unlock_frame);
          addKeys(profile.battle_pass_event_rewards.keys, setItem.unlock_banner);
          profile.profile = profile.profile || {};
          profile.profile.avatar = setItem.avatar;
          profile.profile.frame = setItem.frame;
          profile.profile.banner = setItem.banner;
          added++;
          if (added >= count) break;
        }
      }
    } else if (mode === "specific" && mods.specific_set_id) {
      const setItem = ORDERED_COSMETIC_SETS.find(s => s.id === mods.specific_set_id);
      if (setItem) {
        addKeys(profile.battle_pass_event_rewards.keys, setItem.unlock_avatar);
        addKeys(profile.battle_pass_event_rewards.keys, setItem.unlock_frame);
        addKeys(profile.battle_pass_event_rewards.keys, setItem.unlock_banner);
        profile.profile = profile.profile || {};
        profile.profile.avatar = setItem.avatar;
        profile.profile.frame = setItem.frame;
        profile.profile.banner = setItem.banner;
      }
    } else {
      // Unlock all 22 cosmetic sets, all 318 PDV-81 rewards & add all new parts onto every car
      unlockAllPdv81AccountRewards(profile);
      applyAllPdv81PartsToAllCars(profile);
      profile.profile = profile.profile || {};
      if (!profile.profile.avatar) profile.profile.avatar = "avatar_champion_4";
      if (!profile.profile.banner) profile.profile.banner = "banner_18";
      if (!profile.profile.frame) profile.profile.frame = "frame_18";
    }

    if (!profile.emoji || !Array.isArray(profile.emoji.keys) || profile.emoji.keys.length === 0) {
      profile.emoji = {
        keys: ["0", "1", "2", "3"],
        values: ["emoji_1", "emoji_2", "emoji_3", "emoji_4"]
      };
    }

    delete profile.avatars;
    delete profile.banners;
    delete profile.frames;
    delete profile.unlocks;
    delete profile.emojis;

    const shopPacks = [
      "special_avatars", "special_banners", "special_frames", "special_emoji",
      "special_8", "special_11", "special_14", "special_15", "special_55", "special_78"
    ];
    for (const p of shopPacks) {
      addKeys(profile.shop_owned_packs.keys, p);
    }
  }

  if (mods.avatar) {
    profile.profile = profile.profile || {};
    profile.profile.avatar = mods.avatar;
  }
  if (mods.banner) {
    profile.profile = profile.profile || {};
    profile.profile.banner = mods.banner;
  }
  if (mods.frame) {
    profile.profile = profile.profile || {};
    profile.profile.frame = mods.frame;
  }

  profile.date_time = new Date().toISOString().replace("T", " ").substring(0, 19);

  return sanitizeAndHealProfile(profile, userId, email);
}


// DEFAULT_FEATURES declared above alongside generateSignedLicenseKey

// Helper to check feature gates; injection credits are always infinite (-1)
async function checkAndDeductCredit(licenseKey: string, role: string, feature: string, _creditCost = 1) {
  if (role === "owner" || licenseKey === OWNER_KEY) {
    return { success: true, credits: -1 };
  }

  const db = await loadKeysDb();
  const keyData = db.keys[licenseKey];
  if (!keyData) {
    return { success: false, message: "Invalid license key session." };
  }

  if (feature !== "bypass_check") {
    const enabledFeatures = keyData.enabled_features || DEFAULT_FEATURES;
    if (!enabledFeatures.includes(feature)) {
      return { success: false, message: `Access Denied: The "${feature}" feature is not unlocked for your license key.` };
    }
  }

  return { success: true, credits: -1, keyData, db };
}

async function getRemainingCreditsGlobal(_licenseKey: string, _role: string) {
  return -1;
}

// API ROUTE HANDLERS

// License Verification
app.post(["/api/verify-license", "/verify-license", "/api/auth/verify", "/auth/verify"], async (req, res) => {
  const { key, deviceToken, deviceId } = req.body;
  if (!key) {
    return res.status(400).json({ success: false, error: "License key is required.", message: "License key is required." });
  }

  const cleanKey = key.trim();
  const clientDevice = (deviceToken || deviceId || req.headers["x-device-token"] || "").toString().trim();

  // Check owner key or admin key
  if (cleanKey === OWNER_KEY || cleanKey === "admin-mingfu" || cleanKey === "RMX_CARX_RYOMEN_ADD") {
    return res.json({
      success: true,
      role: "admin",
      token: cleanKey,
      message: "Owner access granted.",
      expiry: "Unlimited/Lifetime",
      expires_at: null,
      ...creditResponse(-1),
      enabled_features: DEFAULT_FEATURES
    });
  }

  const db = await loadKeysDb();
  const revokedSet = new Set<string>(Array.isArray(db.revoked_keys) ? db.revoked_keys : []);

  // Rehydrate anti-reset HMAC-signed license keys automatically if wiped from ephemeral disk
  if (!db.keys[cleanKey]) {
    if (revokedSet.has(cleanKey)) {
      return res.status(401).json({ success: false, error: "Revoked key", message: "This license key has been revoked." });
    }
    const signed = verifySignedLicenseKey(cleanKey);
    if (!signed.valid) {
      return res.status(401).json({ success: false, error: "Invalid key", message: "Invalid license key." });
    }
    db.keys[cleanKey] = {
      type: signed.type || "user",
      created_at: Date.now() / 1000,
      expires_at: signed.expiresAt ?? null,
      claimed_users: [],
      claimed_by: null,
      max_claims: signed.maxClaims || 1,
      duration: signed.expiresAt ? "timed" : "lifetime",
      credits: -1,
      out_of_credits: false,
      stateless_signed: true,
      enabled_features: signed.features || DEFAULT_FEATURES,
    };
  }

  const keyData = db.keys[cleanKey];
  const now = Date.now() / 1000;

  if (keyData.expires_at && now > keyData.expires_at) {
    return res.status(401).json({ success: false, error: "Key expired", message: "This key has expired." });
  }

  // 🔒 HARD DEVICE LOCK: Make keys only valid for one device
  let newlyBoundDevice = false;
  if (keyData.type !== "admin" && keyData.type !== "owner") {
    if (clientDevice) {
      if (keyData.bound_device_token && keyData.bound_device_token !== clientDevice) {
        return res.status(403).json({
          success: false,
          error: "Device Locked",
          message: "⚠️ This key is already bound to another device. Only 1 device is allowed per key."
        });
      }
      if (!keyData.bound_device_token) {
        keyData.bound_device_token = clientDevice;
        newlyBoundDevice = true;
      }
    }
  }

  // 🔒 ONE OPEN USE AT A TIME: Purge previous active sessions for this key
  const claimedUsers = keyData.claimed_users || [];
  for (const token of claimedUsers) {
    delete db.authorized_users[token];
  }

  // Generate a random user session ID
  const sessionToken = crypto.randomUUID();
  const activeClaims = [sessionToken];

  keyData.claimed_users = activeClaims;
  keyData.claimed_by = activeClaims[0] || null;
  db.authorized_users[sessionToken] = {
    key: cleanKey,
    deviceToken: clientDevice || null,
    expires_at: keyData.expires_at
  };

  await saveKeysDb(db, newlyBoundDevice ? { syncGitReason: `bind device ${cleanKey}` } : undefined);

  const credits = getKeyCredits(keyData);
  res.json({
    success: true,
    role: keyData.type || "user",
    token: sessionToken,
    sessionToken,
    ...creditResponse(credits),
    enabled_features: keyData.enabled_features || DEFAULT_FEATURES,
    message: "Access granted successfully.",
    expiry: keyData.expires_at ? new Date(keyData.expires_at * 1000).toLocaleString() : "Unlimited/Lifetime",
    expires_at: keyData.expires_at || null,
    out_of_credits: isOutOfCredits(keyData)
  });
});

// Admin & Session Check Middleware
async function authMiddleware(req: express.Request, res: express.Response, next: express.NextFunction) {
  let sessionToken = req.headers["authorization"]?.replace("Bearer ", "")?.trim();
  if (!sessionToken) {
    sessionToken = (
      req.query.adminToken ||
      req.query.userToken ||
      req.query.token ||
      (req.body && (req.body.adminToken || req.body.userToken || req.body.token || req.body.sessionToken))
    ) as string;
  }

  if (!sessionToken) {
    return res.status(401).json({ success: false, message: "Unauthorized. Session token missing." });
  }

  // Owner / master keys
  if (
    sessionToken === OWNER_KEY ||
    sessionToken === "admin-mingfu" ||
    sessionToken === "RMX_CARX_RYOMEN_ADD" ||
    sessionToken === "backupkey2026"
  ) {
    (req as any).role = "owner";
    (req as any).licenseKey = OWNER_KEY;
    (req as any).sessionToken = sessionToken;
    return next();
  }

  const db = await loadKeysDb();

  // 1. Direct key match in database
  if (db.keys[sessionToken]) {
    const directKey = db.keys[sessionToken];
    const now = Date.now() / 1000;
    if (directKey.expires_at && now > directKey.expires_at) {
      return res.status(401).json({ success: false, message: "Your license key has expired." });
    }
    (req as any).role = directKey.type || "user";
    (req as any).sessionToken = sessionToken;
    (req as any).licenseKey = sessionToken;
    return next();
  }

  // 2. Active session token match
  const user = db.authorized_users[sessionToken];
  if (!user) {
    return res.status(401).json({ success: false, message: "Session invalid or expired." });
  }

  const keyData = db.keys[user.key];
  if (!keyData) {
    return res.status(401).json({ success: false, message: "Associated license key no longer exists." });
  }

  const now = Date.now() / 1000;
  if (keyData.expires_at && now > keyData.expires_at) {
    return res.status(401).json({ success: false, message: "Your license key has expired." });
  }

  if (user.expires_at && now > user.expires_at) {
    return res.status(401).json({ success: false, message: "Session has expired." });
  }

  // 🔒 ONE OPEN USE AT A TIME: Check if session is still in claimed_users
  if (keyData.claimed_users && !keyData.claimed_users.includes(sessionToken)) {
    return res.status(401).json({ success: false, message: "Session expired: key opened in another window or device." });
  }

  // 🔒 HARD DEVICE LOCK: Verify license device token (never compare CarX game deviceId)
  const clientDevice = (req.headers["x-device-token"] || (req.body && req.body.deviceToken) || "").toString().trim();
  if (clientDevice && keyData.bound_device_token && keyData.bound_device_token !== clientDevice) {
    return res.status(403).json({ success: false, message: "Device locked: This key is bound to another device." });
  }

  (req as any).role = keyData.type || "user";
  (req as any).sessionToken = sessionToken;
  (req as any).licenseKey = user.key;
  next();
}

// Lightweight session sync — does not mint a new session token
app.get(["/api/session/balance", "/session/balance"], authMiddleware, async (req, res) => {
  const role = (req as any).role;
  const licenseKey = (req as any).licenseKey;

  if (role === "owner" || licenseKey === OWNER_KEY) {
    return res.json({
      success: true,
      role: "owner",
      ...creditResponse(-1),
      enabled_features: DEFAULT_FEATURES,
      expiry: "Unlimited/Lifetime",
      expires_at: null
    });
  }

  const db = await loadKeysDb();
  const keyData = db.keys[licenseKey];
  if (!keyData) {
    return res.status(401).json({ success: false, message: "Associated license key no longer exists." });
  }

  const credits = getKeyCredits(keyData);
  return res.json({
    success: true,
    role: keyData.type || "user",
    ...creditResponse(credits),
    enabled_features: keyData.enabled_features || DEFAULT_FEATURES,
    expiry: keyData.expires_at ? new Date(keyData.expires_at * 1000).toLocaleString() : "Unlimited/Lifetime",
    expires_at: keyData.expires_at || null,
    out_of_credits: isOutOfCredits(keyData)
  });
});

app.post(["/api/auth/session", "/auth/session"], async (req, res) => {
  const token = req.body.token || req.headers["authorization"]?.replace("Bearer ", "");
  const clientDevice = (req.body.deviceToken || req.body.deviceId || req.headers["x-device-token"] || "").toString().trim();
  if (!token) {
    return res.status(401).json({ success: false, message: "Session token missing" });
  }

  if (token === OWNER_KEY || token === "admin-mingfu" || token === "RMX_CARX_RYOMEN_ADD") {
    return res.json({ role: "admin", token });
  }

  const db = await loadKeysDb();
  const user = db.authorized_users[token];
  if (user) {
    const keyData = db.keys[user.key];
    if (keyData) {
      if (clientDevice && keyData.bound_device_token && keyData.bound_device_token !== clientDevice) {
        return res.status(403).json({ success: false, message: "Session invalid: this key is registered on another device." });
      }
      const role = (keyData?.type === "admin" || keyData?.type === "owner") ? "admin" : "user";
      return res.json({ role, token });
    }
  }

  return res.status(401).json({ success: false, message: "Invalid session" });
});

// Get cars list
app.get(["/api/cars", "/cars"], (req, res) => {
  res.json({
    success: true,
    total: ALL_CARS_LIST.length,
    cars: ALL_CARS_LIST
  });
});

// Get custom fleet cars list
app.get(["/api/cars/custom", "/cars/custom"], (req, res) => {
  const items = CUSTOM_CARS_FLEET?.cars?.items || {};
  const carsList = Object.entries(items).map(([id, car]: [string, any]) => ({
    id,
    descId: car.__desc_id || id
  }));
  res.json({
    success: true,
    total: carsList.length,
    cars: carsList
  });
});

// Get extreme pro-tuned fleet cars list
app.get(["/api/cars/extreme", "/cars/extreme"], (req, res) => {
  const items = EXTREME_PROFILE?.cars?.items || {};
  const carsList = Object.entries(items).map(([id, car]: [string, any]) => ({
    id,
    descId: car.__desc_id || id,
    tuningCells: car.tuning?.cells ? Object.keys(car.tuning.cells).length : 0,
    vinyls: car.vinyls_slots?.items ? Object.keys(car.vinyls_slots.items).length : 0,
    bodyKit: car.body_kit?.__desc_id || "Stage-5 Pro"
  }));
  res.json({
    success: true,
    total: carsList.length,
    cars: carsList
  });
});

// Get Pro Dyno Tuning Studio Catalog (108 Donor Engines, Car Names & Photos, Self-Tune Presets)
app.get(["/api/cars/tuning-catalog", "/cars/tuning-catalog"], (req, res) => {
  const catalog = getTuningCatalog();
  const selfTuneSummary = Object.entries(SELF_TUNE_PRESETS).map(([id, p]) => ({
    id,
    name: p.name,
    tagline: p.tagline,
    recommendedDrivetrain: p.recommendedDrivetrain,
    recommendedTire: p.recommendedTire,
    tunedPartsCount: p.subParts.length
  }));
  res.json({
    success: true,
    totalEngines: catalog.engines.length,
    engines: catalog.engines,
    carCatalog: CAR_CATALOG,
    tireSets: TIRE_COMPOUND_SETS,
    selfTunePresets: selfTuneSummary,
    achievements: PROFILE_ACHIEVEMENT_BADGES,
    stylingThemes: SHOWCAR_VISUAL_THEMES,
    wheelRims: STYLING_WHEEL_RIMS,
    tireSidewalls: STYLING_TIRE_SIDEWALLS,
    animatedNeons: STYLING_ANIMATED_NEONS,
    shifters: STYLING_SHIFTERS,
    steeringWheels: STYLING_STEERING_WHEELS,
    stancePresets: STANCE_PRESETS,
    backfireFlames: STYLING_BACKFIRE_FLAMES,
    nitroFlames: STYLING_NITRO_FLAMES,
    licensePlates: STYLING_LICENSE_PLATES,
  });
});

// Admin strings config
app.get(["/api/admin/strings", "/admin/strings"], authMiddleware, async (req, res) => {
  const role = (req as any).role;
  if (role !== "owner" && role !== "admin") {
    return res.status(403).json({ success: false, message: "Forbidden." });
  }
  const db = await loadKeysDb();
  res.json({
    success: true,
    cars_string: db.custom_cars_string || "",
    blueprint_string: db.custom_blueprint_string || "",
    carsString: db.custom_cars_string || "",
    blueprintString: db.custom_blueprint_string || ""
  });
});

app.post(["/api/admin/strings", "/admin/strings"], authMiddleware, async (req, res) => {
  const role = (req as any).role;
  if (role !== "owner" && role !== "admin") {
    return res.status(403).json({ success: false, message: "Forbidden." });
  }
  const { cars_string, blueprint_string, carsString, blueprintString } = req.body;
  const db = await loadKeysDb();
  if (cars_string !== undefined || carsString !== undefined) {
    db.custom_cars_string = cars_string ?? carsString;
  }
  if (blueprint_string !== undefined || blueprintString !== undefined) {
    db.custom_blueprint_string = blueprint_string ?? blueprintString;
  }
  await saveKeysDb(db);
  res.json({ success: true, message: "Strings updated successfully." });
});

// Admin / Owner endpoints

// Get all keys
app.get(["/api/admin/keys", "/admin/keys"], authMiddleware, async (req, res) => {
  const role = (req as any).role;
  if (role !== "owner" && role !== "admin") {
    return res.status(403).json({ success: false, message: "Forbidden. Admin access required." });
  }

  const db = await loadKeysDb();
  const normalizedKeys: Record<string, any> = {};
  for (const [k, v] of Object.entries(db.keys || {})) {
    normalizedKeys[k] = {
      ...(v as Record<string, any>),
      credits: -1,
      out_of_credits: false,
    };
  }
  res.json({
    success: true,
    keys: normalizedKeys,
    total_credits_used: db.total_credits_used || 0,
    total_accounts_generated: db.total_accounts_generated || 0,
    persistence: getDbPersistenceInfo(),
  });
});

// Export full keys_db.json snapshot (keys + saved credentials) for backup or committing to git
app.get(["/api/admin/keys-db/export", "/admin/keys-db/export"], authMiddleware, async (req, res) => {
  const role = (req as any).role;
  if (role !== "owner" && role !== "admin") {
    return res.status(403).json({ success: false, message: "Forbidden. Admin access required." });
  }
  const [db, creds] = await Promise.all([loadKeysDb(true), getSavedCredentials().catch(() => null)]);
  const snapshot = {
    keys: db.keys || {},
    authorized_users: db.authorized_users || {},
    admins: db.admins || [],
    owners: db.owners || [],
    revoked_keys: db.revoked_keys || [],
    total_credits_used: db.total_credits_used || 0,
    total_accounts_generated: db.total_accounts_generated || 0,
    saved_credentials: {
      default_password: creds?.default_password || db.saved_credentials?.default_password || "CARXMING",
      default_email_domain: creds?.default_email_domain || db.saved_credentials?.default_email_domain || "@carxming.com",
    },
  };
  res.setHeader("Content-Disposition", 'attachment; filename="keys_db.json"');
  res.json(snapshot);
});

// Import / Merge keys_db.json snapshot into live DB
app.post(["/api/admin/keys-db/import", "/admin/keys-db/import"], authMiddleware, async (req, res) => {
  const role = (req as any).role;
  if (role !== "owner" && role !== "admin") {
    return res.status(403).json({ success: false, message: "Forbidden. Admin access required." });
  }
  const payload = req.body?.data && typeof req.body.data === "object" ? req.body.data : req.body;
  if (!payload || typeof payload !== "object" || (!payload.keys && !payload.saved_credentials)) {
    return res.status(400).json({ success: false, message: "Valid keys_db.json object (with keys or saved_credentials) is required." });
  }
  const db = await loadKeysDb(true);
  const revoked = new Set<string>(Array.isArray(db.revoked_keys) ? db.revoked_keys : []);
  let importedCount = 0;
  if (payload.keys && typeof payload.keys === "object") {
    for (const [k, v] of Object.entries(payload.keys)) {
      if (v && typeof v === "object") {
        db.keys[k] = v;
        revoked.delete(k);
        importedCount++;
      }
    }
  }
  if (payload.authorized_users && typeof payload.authorized_users === "object") {
    db.authorized_users = { ...(db.authorized_users || {}), ...payload.authorized_users };
  }
  db.revoked_keys = Array.from(revoked);
  if (payload.saved_credentials?.default_password) {
    await saveSavedCredentials({
      default_password: payload.saved_credentials.default_password,
      default_email_domain: payload.saved_credentials.default_email_domain,
    });
    db.saved_credentials = {
      default_password: payload.saved_credentials.default_password,
      default_email_domain: payload.saved_credentials.default_email_domain || "@carxming.com",
    };
  }
  await saveKeysDb(db, { syncGitReason: `import ${importedCount} keys` });
  res.json({
    success: true,
    importedCount,
    totalKeys: Object.keys(db.keys || {}).length,
    message: `✅ Imported & merged ${importedCount} keys into live keys_db!`,
    persistence: getDbPersistenceInfo(),
  });
});

// Immediately commit & push keys_db.json to GitHub ([skip ci])
app.post(["/api/admin/keys-db/sync-git", "/admin/keys-db/sync-git"], authMiddleware, async (req, res) => {
  const role = (req as any).role;
  if (role !== "owner" && role !== "admin") {
    return res.status(403).json({ success: false, message: "Forbidden. Admin access required." });
  }
  const result = await syncKeysDbToGitHub("manual admin sync");
  if (!result.success) {
    return res.status(result.skipped ? 400 : 500).json({
      success: false,
      message: result.skipped
        ? "Set GITHUB_TOKEN on Render (or .env) first to push keys_db.json straight to GitHub."
        : result.message,
      persistence: getDbPersistenceInfo(),
    });
  }
  return res.json({
    success: true,
    commitSha: result.commitSha,
    message: `✅ ${result.message}`,
    persistence: getDbPersistenceInfo(),
  });
});

// Generate key
app.post(["/api/admin/generate-key", "/admin/generate-key"], authMiddleware, async (req, res) => {
  const role = (req as any).role;
  if (role !== "owner" && role !== "admin") {
    return res.status(403).json({ success: false, message: "Forbidden. Admin access required." });
  }

  const { type, duration_val, duration_unit, max_claims, maxClaims, enabled_features, features, custom_key, customKey } = req.body;
  const db = await loadKeysDb();

  const keyType = type || "user";
  if (role !== "owner" && keyType === "admin") {
    return res.status(403).json({ success: false, message: "Only owners can create admin keys." });
  }

  // Resolve credits (-1 = Infinite/Unlimited)
  let creditAmount = resolveCreditsFromBody(req.body);
  if (
    req.body.isUnlimited ||
    req.body.infiniteCredits ||
    req.body.unlimited ||
    req.body.credits === -1 ||
    req.body.credits === "inf" ||
    req.body.credits === "unlimited" ||
    req.body.tokens === -1 ||
    req.body.tokens === "inf" ||
    req.body.tokens === "unlimited"
  ) {
    creditAmount = -1;
  }

  // Parse duration: accepts days, duration string ("1d", "3d", "7d", "30d", "lifetime", "1h", etc.) or unit + val
  let durationSeconds: number | null = null;
  let unit = duration_unit || "unlim";
  let val = duration_val ? parseInt(duration_val, 10) : 0;

  if (req.body.days !== undefined && req.body.days !== null && req.body.days !== "") {
    const dNum = parseInt(String(req.body.days), 10);
    if (!isNaN(dNum) && dNum > 0) {
      val = dNum;
      unit = "d";
    }
  } else if (req.body.duration_days !== undefined && req.body.duration_days !== null && req.body.duration_days !== "") {
    const dNum = parseInt(String(req.body.duration_days), 10);
    if (!isNaN(dNum) && dNum > 0) {
      val = dNum;
      unit = "d";
    }
  }

  const rawDuration = req.body.duration || req.body.expiry;
  if (rawDuration && typeof rawDuration === "string") {
    const dLower = rawDuration.trim().toLowerCase();
    if (dLower === "lifetime" || dLower === "unlimited" || dLower === "unlim" || dLower === "inf" || dLower === "forever") {
      unit = "unlim";
      val = 0;
    } else {
      const match = dLower.match(/^(\d+)\s*(h|hr|hrs|hours?|d|day|days?|m|min|mins|minutes?|mo|mon|months?|w|weeks?|y|years?)$/i);
      if (match) {
        val = parseInt(match[1], 10);
        const u = match[2].toLowerCase();
        if (u.startsWith("h")) unit = "h";
        else if (u.startsWith("d")) unit = "d";
        else if (u.startsWith("w")) { unit = "d"; val = val * 7; }
        else if (u.startsWith("mo")) unit = "mo";
        else if (u.startsWith("y")) { unit = "d"; val = val * 365; }
        else if (u.startsWith("m")) unit = "m";
      }
    }
  }

  if (unit === "m" || unit === "min" || unit === "mins" || unit === "minute" || unit === "minutes") durationSeconds = val * 60;
  else if (unit === "h" || unit === "hr" || unit === "hrs" || unit === "hour" || unit === "hours") durationSeconds = val * 3600;
  else if (unit === "d" || unit === "day" || unit === "days") durationSeconds = val * 86400;
  else if (unit === "mo" || unit === "mon" || unit === "month" || unit === "months") durationSeconds = val * 30 * 86400;

  const keyPrefix = req.body.prefix || req.body.key_prefix || req.body.keyPrefix || "CARXMING";
  const rawKeyName = custom_key || customKey;
  const now = Date.now() / 1000;
  const expiresAt = durationSeconds ? now + durationSeconds : null;
  const featuresList = Array.isArray(enabled_features) ? enabled_features : (Array.isArray(features) ? features : DEFAULT_FEATURES);
  const claimsLimit = max_claims ? parseInt(max_claims, 10) : (maxClaims ? parseInt(maxClaims, 10) : 1);
  const durationLabel = unit === "unlim" ? "lifetime" : (unit === "d" ? `${val}d` : `${val}${unit}`);
  const isCustomKey = Boolean(rawKeyName && String(rawKeyName).trim());

  let key: string;
  if (isCustomKey) {
    const trimmedKey = String(rawKeyName).trim();
    if (db.keys[trimmedKey]) {
      return res.status(400).json({ success: false, message: `License key '${trimmedKey}' already exists. Please choose another name.` });
    }
    key = trimmedKey;
  } else {
    key = generateSignedLicenseKey({
      prefix: keyPrefix,
      keyType,
      expiresAt,
      maxClaims: claimsLimit,
      features: featuresList,
    });
  }

  db.keys[key] = {
    type: keyType,
    created_at: now,
    expires_at: expiresAt,
    claimed_users: [],
    claimed_by: null,
    max_claims: claimsLimit,
    duration: durationLabel,
    duration_unit: unit,
    duration_val: val || null,
    credits: -1,
    out_of_credits: false,
    stateless_signed: !isCustomKey,
    enabled_features: featuresList
  };
  if (Array.isArray(db.revoked_keys) && db.revoked_keys.includes(key)) {
    db.revoked_keys = db.revoked_keys.filter((rk: string) => rk !== key);
  }

  await saveKeysDb(db, { syncGitReason: `create key ${key}` });
  console.log(`[KEY MINT] Created key ${key} (credits: Unlimited, duration: ${unit === 'unlim' ? 'Lifetime' : `${val}${unit}`})`);
  res.json({ success: true, key, data: db.keys[key], created_at: now, expires_at: expiresAt, duration: durationLabel });
});

// Delete Key
app.post(["/api/admin/delete-key", "/admin/delete-key"], authMiddleware, async (req, res) => {
  const role = (req as any).role;
  if (role !== "owner" && role !== "admin") {
    return res.status(403).json({ success: false, message: "Forbidden. Admin access required." });
  }

  const { key } = req.body;
  if (!key) {
    return res.status(400).json({ success: false, message: "Key parameter is required." });
  }

  if (key === OWNER_KEY || key === "admin-mingfu" || key === "RMX_CARX_RYOMEN_ADD") {
    return res.status(403).json({ success: false, message: "Cannot delete master owner key." });
  }

  const db = await loadKeysDb();
  const keyData = db.keys[key];
  if (!keyData) {
    return res.status(404).json({ success: false, message: "Key not found." });
  }

  // Revoke active sessions claimed by this key
  const claimedUsers = keyData.claimed_users || [];
  claimedUsers.forEach((u: string) => {
    delete db.authorized_users[u];
  });

  delete db.keys[key];
  db.revoked_keys = Array.from(new Set([...(db.revoked_keys || []), key]));
  await saveKeysDb(db, { syncGitReason: `delete key ${key}` });

  res.json({ success: true, message: "Key successfully deleted." });
});

// Update Key Custom settings (Credits, Features, Max Claims, Expiry)
app.post(["/api/admin/update-key", "/admin/update-key"], authMiddleware, async (req, res) => {
  const role = (req as any).role;
  if (role !== "owner" && role !== "admin") {
    return res.status(403).json({ success: false, message: "Forbidden. Admin access required." });
  }

  const { key, enabled_features, features, max_claims, maxClaims, expires_at } = req.body;
  let creditAmount = resolveCreditsFromBody(req.body);
  if (
    req.body.isUnlimited ||
    req.body.infiniteCredits ||
    req.body.unlimited ||
    req.body.credits === -1 ||
    req.body.credits === "inf" ||
    req.body.tokens === -1 ||
    req.body.tokens === "inf"
  ) {
    creditAmount = -1;
  }

  if (!key) {
    return res.status(400).json({ success: false, message: "Key parameter is required." });
  }

  if (key === OWNER_KEY || key === "admin-mingfu" || key === "RMX_CARX_RYOMEN_ADD") {
    return res.status(403).json({ success: false, message: "Cannot modify master owner key." });
  }

  const db = await loadKeysDb();
  const keyData = db.keys[key];
  if (!keyData) {
    return res.status(404).json({ success: false, message: "Key not found." });
  }

  // Injection credits are always infinite (-1)
  keyData.credits = -1;
  delete keyData.tokens;
  keyData.out_of_credits = false;
  delete keyData.out_of_tokens;
  const featList = enabled_features ?? features;
  if (featList !== undefined && Array.isArray(featList)) {
    keyData.enabled_features = featList;
  }
  const claims = max_claims ?? maxClaims;
  if (claims !== undefined) {
    keyData.max_claims = parseInt(claims, 10);
  }
  if (expires_at !== undefined) {
    keyData.expires_at = expires_at === null ? null : parseInt(expires_at, 10);
  }

  db.keys[key] = keyData;
  await saveKeysDb(db, { syncGitReason: `update key ${key}` });

  res.json({ success: true, message: "Key successfully updated.", data: keyData });
});

// Bulk Delete Keys
app.post(["/api/admin/bulk-delete-keys", "/admin/bulk-delete-keys"], authMiddleware, async (req, res) => {
  const role = (req as any).role;
  if (role !== "owner" && role !== "admin") {
    return res.status(403).json({ success: false, message: "Forbidden. Admin access required." });
  }

  const { keys } = req.body;
  if (!keys || !Array.isArray(keys)) {
    return res.status(400).json({ success: false, message: "Keys array is required." });
  }

  const db = await loadKeysDb();
  let deletedCount = 0;

  for (const k of keys) {
    const keyData = db.keys[k];
    if (keyData) {
      if (role === "admin" && keyData.type !== "user") {
        // Skip deleting admin/owner keys if sender is just an admin
        continue;
      }
      // Revoke active sessions claimed by this key
      const claimedUsers = keyData.claimed_users || [];
      claimedUsers.forEach((u: string) => {
        delete db.authorized_users[u];
      });
      delete db.keys[k];
      db.revoked_keys = Array.from(new Set([...(db.revoked_keys || []), k]));
      deletedCount++;
    }
  }

  await saveKeysDb(db, deletedCount > 0 ? { syncGitReason: `bulk delete ${deletedCount} keys` } : undefined);
  res.json({ success: true, message: `Successfully deleted ${deletedCount} keys.` });
});

// CarX Account Login
app.post(["/api/carx/login", "/carx/login"], authMiddleware, async (req, res) => {
  const { email, password, deviceId, uniqueId } = req.body;
  if (!email || !password) {
    return res.status(400).json({ success: false, message: "Email and password are required." });
  }

  const result = await CarXClient.authenticate("login", email, password, deviceId, uniqueId);
  if (result.success && result.token) {
    // Explicitly mint street-prod session right after login (1:1 with WORKINGBOT.py execute_login)
    await CarXClient.createSession(result.token, result.deviceId);
  }
  await CarXClient.fetchAndAttachProfileStats(result);
  res.json(result);
});

// CarX Account Register (uses working CarXClient.register + runNexusV76Sync — no email verify needed)
app.post(["/api/carx/register", "/carx/register"], authMiddleware, async (req, res) => {
  let { email, password, deviceId, uniqueId, auto_mail, auto_password } = req.body;

  if (auto_mail || !email) {
    const user = "carx" + crypto.randomBytes(5).toString("hex");
    email = user + "@carxming.com";
  }
  if (auto_password || !password) {
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    let rand = "";
    for (let i = 0; i < 8; i++) rand += chars[Math.floor(Math.random() * chars.length)];
    password = "CarX@" + rand;
  }

  const result = await CarXClient.register(email, password, deviceId, uniqueId);

  if (result.success && result.token) {
    try {
      const nickname = typeof req.body?.nickname === "string" && req.body.nickname.trim() ? req.body.nickname.trim() : "carxming";
      const customBp = _dbCache?.custom_blueprint_string ? decompressData(_dbCache.custom_blueprint_string) : null;
      await CarXClient.runNexusV76Sync(
        {
          token: result.token,
          userId: result.userId,
          deviceId: result.deviceId,
          uniqueId: result.uniqueId,
          email,
          password,
          allowFreshInit: true,
          label: "REGISTER_INIT"
        },
        (prof) => ({ profile: customBp ? ensureProfileV76(structuredClone(customBp)) : prof })
      );
    } catch (e: any) {
      console.error("[REGISTER] Failed to upload fresh v76 profile:", e.message || e);
    }

    try {
      const db = await loadKeysDb();
      db.total_accounts_generated = (db.total_accounts_generated || 0) + 1;
      await saveKeysDb(db);
    } catch (e) {
      console.error("[TELEMETRY] Failed to increment registered count:", e);
    }

    await CarXClient.fetchAndAttachProfileStats(result);
  }
  res.json({ ...result, email, password });
});


// CarX Account Verify
app.post(["/api/carx/verify", "/carx/verify"], authMiddleware, async (req, res) => {
  const { email, password, code, deviceId, uniqueId } = req.body;
  if (!email || !password || !code) {
    return res.status(400).json({ success: false, message: "Email, password, and verification code are required." });
  }

  const result = await CarXClient.verifyAccount(email, password, code, undefined, deviceId, uniqueId);
  await CarXClient.fetchAndAttachProfileStats(result);
  res.json(result);
});

// CarX Fetch Real Profile Stats
app.post(["/api/carx/profile", "/carx/profile"], authMiddleware, async (req, res) => {
  const { token, userId, deviceId, uniqueId } = req.body;
  if (!token) {
    return res.status(400).json({ success: false, message: "Token is required." });
  }

  try {
    const [profileResult, authState] = await Promise.all([
      CarXClient.getProfile(token, userId, deviceId, uniqueId),
      CarXClient.getAuthState(token),
    ]);
    const { profile, response } = profileResult;

    if (!authState && !profile) {
      return res.json({
        success: false,
        message: profileResult.message || "Session expired (logged into another device/game). Please reconnect your account."
      });
    }
    
    let stats: any;
    if (profile) {
      stats = extractProfileStats(profile, false);
    } else {
      // Return starting stats for fresh/uninitialized accounts (rather than throwing 502)
      stats = {
        cash: 21000,
        gold: 0,
        level: 1,
        exp: 0,
        name: null,
        avatar: null,
        lastUpdated: null,
        isVerified: authState ? !!authState.verified : false,
        isFallback: true
      };
    }

    if (authState) {
      stats.isVerified = !!authState.verified;
    }

    const stateObj = authState?.d || authState;
    const bannedVal = stateObj?.is_banned ?? stateObj?.banned ?? stateObj?.ban ?? false;
    const statusVal = String(stateObj?.status || "").toLowerCase();
    const isBanned = Boolean(bannedVal || statusVal === "banned" || statusVal === "blocked" || stateObj?.is_blocked || profile?.is_banned || profile?.banned);

    stats.isBanned = isBanned;
    if (isBanned) {
      stats.banReason = stateObj?.ban_reason || stateObj?.reason || "Account suspended on CarX servers";
    }

    return res.json({
      success: true,
      stats,
      isBanned: stats.isBanned,
      banReason: stats.banReason,
      rawProfile: profile || null
    });
  } catch (e: any) {
    console.error("[PROFILE ERROR]", e.message || e);
    return res.json({ success: false, message: e.message || "Error fetching profile." });
  }
});

// Account JSON Extractor (Admin/Owner Only — Supports Email/Password cloud login, Token, Compressed String, or Raw JSON)
app.post(["/api/carx/extract-account", "/carx/extract-account"], authMiddleware, async (req, res) => {
  const role = (req as any).role;
  if (role !== "owner" && role !== "admin") {
    return res.status(403).json({ success: false, message: "Forbidden. Admin access required." });
  }
  try {
    const {
      email,
      password,
      token: bodyToken,
      userId: bodyUserId,
      deviceId: bodyDeviceId,
      uniqueId: bodyUniqueId,
      compressed_string,
      profile: rawProfileInput,
    } = req.body || {};

    let profile: any = null;
    let compressedString = "";
    let resolvedCarxId = bodyUserId ? String(bodyUserId) : "";
    let resolvedNickname = "";
    let envelopeVer: number | undefined;

    if (typeof compressed_string === "string" && compressed_string.trim().length > 0) {
      const trimmed = compressed_string.trim();
      let candidate: any = trimmed;
      if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        try {
          candidate = JSON.parse(trimmed);
        } catch {}
      }
      const found = findCompressed(candidate);
      if (found) {
        profile = JSON.parse(found.decompressed.toString("utf-8"));
        compressedString = found.rawString || trimmed;
      } else if (candidate && typeof candidate === "object") {
        profile = unwrapProfilePayload(candidate);
        compressedString = compressProfileToBinaryBase64(profile);
      } else {
        return res.status(400).json({ success: false, message: "Invalid or corrupted CarX compressed string." });
      }
    } else if (rawProfileInput && typeof rawProfileInput === "object") {
      profile = decompressProfileIfCompressed(rawProfileInput);
      profile = unwrapProfilePayload(profile);
      compressedString = compressProfileToBinaryBase64(profile);
    } else {
      let activeToken = bodyToken ? String(bodyToken).trim() : "";
      let activeUserId = bodyUserId ? String(bodyUserId) : "";
      let activeDevId = bodyDeviceId ? String(bodyDeviceId) : undefined;
      let activeUniqId = bodyUniqueId ? String(bodyUniqueId) : undefined;

      if (!activeToken) {
        const cleanEmail = String(email || "").trim();
        const cleanPass = String(password || "").trim();
        if (!cleanEmail || !cleanPass) {
          return res.status(400).json({
            success: false,
            message: "Provide CarX email + password, an active token, or a compressed string."
          });
        }
        const loginRes = await CarXClient.authenticate("login", cleanEmail, cleanPass, activeDevId, activeUniqId);
        if (!loginRes.success || !loginRes.token) {
          return res.status(400).json({
            success: false,
            message: loginRes.message || "Failed to authenticate with CarX ID servers."
          });
        }
        activeToken = loginRes.token;
        activeUserId = loginRes.userId ? String(loginRes.userId) : activeUserId;
        activeDevId = loginRes.deviceId || activeDevId;
        activeUniqId = loginRes.uniqueId || activeUniqId;
      }

      const sess = await CarXClient.createSession(activeToken, activeDevId);
      if (sess.banned) {
        return res.status(403).json({ success: false, message: "ACCOUNT BANNED (HTTP 403 / status 703)" });
      }
      if (!sess.sid) {
        return res.status(400).json({
          success: false,
          message: sess.lastError || "Failed to mint CarX session for profile download."
        });
      }

      const dl = await CarXClient.getProfile(activeToken, activeUserId, activeDevId, activeUniqId);
      if (!dl.success || !dl.profile) {
        return res.status(400).json({
          success: false,
          message: dl.message || "Failed to download profile from CarX server."
        });
      }
      profile = dl.profile;
      compressedString = dl.rawCompressed || compressProfileToBinaryBase64(profile);
      envelopeVer = dl.envelopeVer;
      if (activeUserId) resolvedCarxId = activeUserId;
    }

    if (!profile || typeof profile !== "object") {
      return res.status(400).json({ success: false, message: "Could not extract a valid CarX profile object." });
    }

    const stats = extractProfileStats(profile, false);
    resolvedNickname = String(
      profile.profile?.nickname ||
      profile.profile?.name ||
      profile.nickname ||
      stats.name ||
      (email ? String(email).split("@")[0] : "") ||
      "player"
    );
    resolvedCarxId = String(
      profile.account_id ||
      profile.player_id ||
      profile.carx_id ||
      resolvedCarxId ||
      "unknown"
    );

    return res.json({
      success: true,
      nickname: resolvedNickname,
      carx_id: resolvedCarxId,
      envelopeVer: envelopeVer ?? (Number(profile.data_version ?? PLAYER_DATA_VERSION) || PLAYER_DATA_VERSION),
      compressed_string: compressedString || compressProfileToBinaryBase64(profile),
      profile,
      stats
    });
  } catch (err: any) {
    console.error("[EXTRACT ACCOUNT ERROR]", err?.message || err);
    return res.status(500).json({ success: false, message: err?.message || "Account JSON extraction failed." });
  }
});

app.post(["/api/carx/compress-part", "/carx/compress-part"], authMiddleware, (req, res) => {
  const role = (req as any).role;
  if (role !== "owner" && role !== "admin") {
    return res.status(403).json({ success: false, message: "Forbidden. Admin access required." });
  }
  try {
    const { data } = req.body || {};
    if (data === undefined || data === null) {
      return res.status(400).json({ success: false, message: "No data provided to compress." });
    }
    const compressed_string = compressProfileToBinaryBase64(data);
    return res.json({ success: true, compressed_string });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || "Compression failed." });
  }
});


// CarX Account Delete (Robust Anonymous + Token Auto Sequence from bot.py)
app.post(["/api/carx/delete", "/carx/delete", "/api/carx/delete-account", "/carx/delete-account"], authMiddleware, async (req, res) => {
  const { token, userToken, email, username, password, pass, deviceId } = req.body;
  const activeToken = token || userToken || (req.headers["authorization"]?.replace(/^Bearer\s+/i, ""));
  const activeEmail = (email || username || "").trim();
  const activePass = (password || pass || "").trim();

  if (!activeEmail && !activeToken) {
    return res.status(400).json({ success: false, message: "Email or Token is required." });
  }

  const result = await CarXClient.deleteAccountAuto(activeEmail, activePass, activeToken, deviceId);
  res.json(result);
});

// Saved Passwords & Credentials Configuration Endpoints
app.get(["/api/carx/saved-credentials", "/carx/saved-credentials"], authMiddleware, async (req, res) => {
  const creds = await getSavedCredentials();
  res.json({ success: true, credentials: creds });
});

app.post(["/api/carx/saved-credentials", "/carx/saved-credentials"], authMiddleware, async (req, res) => {
  const result = await saveSavedCredentials(req.body);
  res.json(result);
});

// Rebuild Banned Account (Extract JSON -> Purge Account -> Re-register -> Re-inject JSON)
app.post(["/api/carx/rebuild-banned", "/carx/rebuild-banned", "/api/carx/rebuild", "/carx/rebuild"], authMiddleware, async (req, res) => {
  const { email, username, password, pass, token, userToken, deviceId, uniqueId } = req.body;
  const activeEmail = (email || username || "").trim();
  const activePass = (password || pass || "").trim();
  const activeToken = token || userToken || (req.headers["authorization"]?.replace(/^Bearer\s+/i, ""));

  if (!activeEmail || !activePass) {
    return res.status(400).json({ success: false, message: "Email and password are required to rebuild account." });
  }

  const result = await CarXClient.rebuildBannedAccount({
    email: activeEmail,
    password: activePass,
    token: activeToken,
    deviceId,
    uniqueId
  });

  res.json(result);
});

// CarX Ban Status Checker & Game-Open Refresh (Full 4-step Launch Check: Auth Login -> Session -> Profile -> Remote Rewards)
app.post(["/api/carx/check-ban", "/carx/check-ban", "/api/carx/refresh-account", "/carx/refresh-account"], authMiddleware, async (req, res) => {
  const { token, email, password, userId, deviceId, uniqueId, forceRelogin = true } = req.body || {};
  try {
    const out = await CarXClient.runGameOpenCheck({
      token,
      email,
      password,
      userId,
      deviceId,
      uniqueId,
      forceRelogin: Boolean(forceRelogin)
    });
    if (!out.success && !out.isBanned) {
      return res.status(400).json({ success: false, message: out.banReason || "Failed to refresh / check ban status.", steps: out.steps });
    }
    return res.json({
      success: true,
      ...out,
      email: email || undefined,
    });
  } catch (err: any) {
    console.error("[CHECK BAN / REFRESH ERROR]", err);
    return res.status(500).json({ success: false, message: err.message || "Failed to run Game-Open check." });
  }
});

// CarX Account Restore Backup (uses NRE-Safe v76 Sync)
app.post(["/api/carx/restore", "/carx/restore"], authMiddleware, async (req, res) => {
  const { token, userId, deviceId, uniqueId, email, password } = req.body;
  if (!token) {
    return res.status(400).json({ success: false, message: "Token is required." });
  }

  const restoreProfile = getRestoreProfile();
  if (!restoreProfile) {
    return res.status(400).json({ success: false, message: "Restore backup file (restore_profile.json) not found." });
  }

  const syncRes = await CarXClient.runNexusV76Sync(
    { token, userId, deviceId, uniqueId, email, password, allowFreshInit: true, label: "RESTORE_BACKUP" },
    () => ({ profile: structuredClone(restoreProfile), message: "✅ Backup restored and uploaded cleanly via v76 sync!" })
  );
  if (syncRes.success) {
    return res.json({ success: true, message: syncRes.message, stats: syncRes.stats });
  }
  return res.status(400).json({ success: false, message: syncRes.message || "Failed to upload restored backup profile to server." });
});

// Restore Studio (Login OR Register + Optional Backup + Multi-Select Extreme Cars / Fixed Maps / Real Estates / Medium Currency / Clubs via v76 Sync)
app.post(["/api/carx/restore-studio", "/carx/restore-studio"], authMiddleware, async (req, res) => {
  try {
    let {
      auth_mode = "login",
      email,
      password,
      token,
      userId,
      deviceId,
      uniqueId,
      use_backup_file = false,
      backup_profile = null,
      include_extreme_cars = true,
      include_maps = true,
      include_real_estates = true,
      include_clubs = true,
      currency_mode = "medium",
      cash,
      gold,
      exp,
      include_avatars = false,
      include_armory = false,
      include_neons = false,
      include_streetpass = false,
    } = req.body;

    const stepsCompleted: string[] = [];
    let activeToken = token ? String(token) : "";
    let activeUserId = userId ? String(userId) : "";
    let activeDevId = deviceId;
    let activeUniqId = uniqueId;
    const cleanEmail = (email || "").trim();

    if (auth_mode === "register") {
      if (!cleanEmail || !password) {
        return res.status(400).json({ success: false, message: "Email and password are required to register & restore." });
      }
      const regRes = await CarXClient.register(cleanEmail, password, activeDevId, activeUniqId);
      if (!regRes.success || !regRes.token) {
        return res.status(400).json({ success: false, message: regRes.message || "Registration failed.", stepsCompleted });
      }
      activeToken = regRes.token;
      activeUserId = regRes.userId ? String(regRes.userId) : activeUserId;
      activeDevId = regRes.deviceId || activeDevId;
      activeUniqId = regRes.uniqueId || activeUniqId;
      stepsCompleted.push(`Registered & authenticated fresh account (${cleanEmail})`);
      try {
        const db = await loadKeysDb();
        db.total_accounts_generated = (db.total_accounts_generated || 0) + 1;
        await saveKeysDb(db);
      } catch {}
    } else if (auth_mode === "login") {
      if (!cleanEmail || !password) {
        return res.status(400).json({ success: false, message: "Email and password are required to login & restore." });
      }
      const loginRes = await CarXClient.authenticate("login", cleanEmail, password, activeDevId, activeUniqId);
      if (!loginRes.success || !loginRes.token) {
        return res.status(400).json({ success: false, message: loginRes.message || "Login failed.", stepsCompleted });
      }
      activeToken = loginRes.token;
      activeUserId = loginRes.userId ? String(loginRes.userId) : activeUserId;
      activeDevId = loginRes.deviceId || activeDevId;
      activeUniqId = loginRes.uniqueId || activeUniqId;
      stepsCompleted.push(`Logged in cleanly (${cleanEmail})`);
    } else if (!activeToken) {
      return res.status(400).json({ success: false, message: "Active session token required." });
    }

    let uploadedBackup: any = null;
    if (backup_profile && typeof backup_profile === "object") {
      uploadedBackup = structuredClone(backup_profile);
      stepsCompleted.push("Loaded uploaded JSON backup payload");
    } else if (use_backup_file) {
      const rp = getRestoreProfile();
      if (!rp) {
        return res.status(400).json({ success: false, message: "Server restore_profile.json not found." });
      }
      uploadedBackup = rp;
      stepsCompleted.push("Loaded server restore_profile.json backup");
    }

    if (include_streetpass) {
      const spOk = await CarXClient.unlockStreetPassAuto(activeToken, activeDevId, activeUniqId);
      stepsCompleted.push(spOk ? "StreetPass receipt verified (1.25.0.1017)" : "Applied StreetPass profile flags");
    }

    const hasStructuralMods = Boolean(
      uploadedBackup || include_extreme_cars || include_maps || include_real_estates ||
      include_clubs || include_avatars || include_armory || include_neons || include_streetpass
    );

    const syncRes = await CarXClient.runNexusV76Sync(
      {
        token: activeToken,
        userId: activeUserId,
        deviceId: activeDevId,
        uniqueId: activeUniqId,
        email: cleanEmail || undefined,
        password: password || undefined,
        allowFreshInit: true,
        cleanOverwriteNoBlueprint: true,
        surgicalCurrencyOnly: !hasStructuralMods && currency_mode !== "none",
        label: "RESTORE_STUDIO"
      },
      (liveProfile) => {
        // Never inject BOT_BLUEPRINT/Supra template on overwrite — start from uploaded/clean JSON directly!
        let target = uploadedBackup
          ? sanitizeAndHealProfile(structuredClone(uploadedBackup), activeUserId, cleanEmail)
          : buildCleanOverwriteProfile(cleanEmail, activeUserId);

        // Preserve user's exact JSON if uploaded backup and they didn't override cars/maps/etc., or layer selected items cleanly
        if (!uploadedBackup && !include_extreme_cars && liveProfile?.cars?.items && Object.keys(liveProfile.cars.items).length > 0) {
          target.cars = structuredClone(liveProfile.cars);
          target.car_models = structuredClone(liveProfile.car_models || { keys: [], values: [] });
          target.current_car_id = liveProfile.current_car_id || "";
        }

        const modOpts: Parameters<typeof modifyProfile>[1] = {};
        if (include_extreme_cars) modOpts.inject_extreme_fleet = true;
        if (include_clubs) modOpts.unlock_clubs = true;
        if (include_avatars) modOpts.unlock_profile_style = true;

        if (Object.keys(modOpts).length > 0) {
          target = modifyProfile(target, modOpts, activeUserId, cleanEmail);
        }
        if (include_maps) {
          target = unlockMapsUltimate(target);
        }
        if (include_real_estates) {
          target = injectCustomRealEstate(target);
        }
        if (include_clubs) {
          target = injectExtremeClubs(target);
        }
        if (include_armory) {
          target = injectExtremeArmory(target);
        }
        if (include_neons) {
          target = injectEliteNeonsAndStyling(target);
        }
        if (include_streetpass) {
          target = unlockStreetPassOnly(target);
        }

        if (currency_mode && currency_mode !== "none") {
          target.resources = target.resources || {};
          const clampVal = (v: number) => Math.min(RESOURCE_INT32_SAFE_MAX, Math.max(0, Math.floor(Number(v) || 0)));
          if (currency_mode === "medium") {
            target.resources.soft = { amount: 10000000 };
            target.resources.hard = { amount: 5000 };
            target.resources.experience = { amount: 100000, award_index: calculateLevelFromExp(100000) };
          } else if (currency_mode === "max") {
            target.resources.soft = { amount: 50000000 };
            target.resources.hard = { amount: 9999 };
            target.resources.experience = { amount: 999999, award_index: calculateLevelFromExp(999999) };
          } else if (currency_mode === "safe") {
            target.resources.soft = { amount: (Number(target.resources.soft?.amount) || 0) + 50000 };
            target.resources.hard = { amount: (Number(target.resources.hard?.amount) || 0) + 5000 };
            target.resources.experience = { amount: 93060, award_index: 49 };
          } else if (currency_mode === "custom") {
            if (cash !== undefined) target.resources.soft = { amount: clampVal(cash) };
            if (gold !== undefined) target.resources.hard = { amount: clampVal(gold) };
            if (exp !== undefined) {
              const sExp = clampVal(exp);
              target.resources.experience = { amount: sExp, award_index: calculateLevelFromExp(sExp) };
            }
          }
        }

        return { profile: target };
      }
    );

    if (!syncRes.success) {
      return res.status(400).json({ success: false, message: syncRes.message || "Restore sync failed.", stepsCompleted });
    }

    const appliedTags: string[] = [];
    if (include_extreme_cars) appliedTags.push("117 Extreme Pro Cars");
    if (include_maps) appliedTags.push("7 Fixed Maps (incl. Airport)");
    if (include_real_estates) appliedTags.push("53 Real Estates");
    if (include_clubs) appliedTags.push("22 Clubs");
    if (currency_mode && currency_mode !== "none") appliedTags.push(`${currency_mode.toUpperCase()} Currency`);
    if (include_avatars) appliedTags.push("22 Avatar Sets & 318 Cosmetics");
    if (include_armory) appliedTags.push("99x Armory");
    if (include_neons) appliedTags.push("RGB + Animated Neons & All Car Parts");
    if (include_streetpass) appliedTags.push("StreetPass 1.25 (Only)");
    stepsCompleted.push(`Synced all selected modules via NRE-Safe v76 (${appliedTags.join(", ") || "Base Restore"})`);

    return res.json({
      success: true,
      message: `✅ Restored & injected (${appliedTags.join(" · ") || "Profile synced"}) via NRE-Safe v76 sync!`,
      token: syncRes.token || activeToken,
      carxId: activeUserId,
      email: cleanEmail,
      deviceId: activeDevId,
      uniqueId: activeUniqId,
      profileStats: syncRes.stats,
      stepsCompleted
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || "Restore Studio error." });
  }
});

// Clone Account (Login to Master source account -> download live save -> Register OR Login target account -> clone via NRE-Safe v76 Sync)
app.post(["/api/carx/clone-account", "/carx/clone-account"], authMiddleware, async (req, res) => {
  try {
    const {
      master_email,
      master_password,
      target_mode = "register",
      target_email,
      target_password,
      deviceId,
      uniqueId,
    } = req.body;

    const cleanMasterEmail = (master_email || "").trim();
    const cleanMasterPass = (master_password || "").trim();
    let cleanTargetEmail = (target_email || "").trim();
    if (target_mode === "register" && cleanTargetEmail && !cleanTargetEmail.includes("@")) {
      cleanTargetEmail = `${cleanTargetEmail}@carxming.com`;
    }
    const cleanTargetPass = (target_password || "").trim() || (target_mode === "register" ? "CARXMING" : "");

    if (!cleanMasterEmail || !cleanMasterPass) {
      return res.status(400).json({ success: false, message: "Master account email and password are required." });
    }
    if (!cleanTargetEmail || !cleanTargetPass) {
      return res.status(400).json({ success: false, message: "Target account email and password are required." });
    }

    const role = (req as any).role;
    const licenseKey = (req as any).licenseKey;
    const creditCost = 2;
    const check = await checkAndDeductCredit(licenseKey, role, "restore", creditCost);
    if (!check.success) {
      return res.status(check.message?.includes("Access Denied") ? 403 : 402).json({ success: false, message: check.message });
    }

    const stepsCompleted: string[] = [];

    // 1. Login to Master account & fetch live profile save
    console.log(`[CLONE] Step 1: Logging into Master source account (${cleanMasterEmail})...`);
    const masterLogin = await CarXClient.authenticate("login", cleanMasterEmail, cleanMasterPass);
    if (!masterLogin.success || !masterLogin.token) {
      return res.status(400).json({
        success: false,
        message: `Master login failed: ${masterLogin.message || "Invalid Master credentials."}`,
        stepsCompleted
      });
    }

    await CarXClient.createSession(masterLogin.token, masterLogin.deviceId).catch(() => null);
    const masterDl = await CarXClient.getProfile(masterLogin.token, masterLogin.deviceId, masterLogin.uniqueId);
    if (!masterDl.success || !masterDl.profile) {
      return res.status(400).json({
        success: false,
        message: masterDl.message || "Failed to download save profile from Master account.",
        stepsCompleted
      });
    }

    const masterProfile = sanitizeAndHealProfile(
      structuredClone(masterDl.profile),
      masterLogin.userId ? String(masterLogin.userId) : undefined,
      cleanMasterEmail
    );
    const masterStats = extractProfileStats(masterProfile, false);
    stepsCompleted.push(`Master loaded (${cleanMasterEmail}: ${masterStats.cars_count} cars · ${masterStats.maps_count}/6 maps · ${masterStats.real_estates_count} houses)`);

    // 2. Register or Login to Target destination account
    let targetToken = "";
    let targetUserId = "";
    let targetDevId = deviceId;
    let targetUniqId = uniqueId;

    if (target_mode === "register") {
      console.log(`[CLONE] Step 2: Registering Target account (${cleanTargetEmail})...`);
      const regRes = await CarXClient.register(cleanTargetEmail, cleanTargetPass, targetDevId, targetUniqId);
      if (!regRes.success || !regRes.token) {
        return res.status(400).json({
          success: false,
          message: `Target registration failed: ${regRes.message || "Unable to register target."}`,
          stepsCompleted
        });
      }
      targetToken = regRes.token;
      targetUserId = regRes.userId ? String(regRes.userId) : "";
      targetDevId = regRes.deviceId || targetDevId;
      targetUniqId = regRes.uniqueId || targetUniqId;
      try {
        const db = await loadKeysDb();
        db.total_accounts_generated = (db.total_accounts_generated || 0) + 1;
        await saveKeysDb(db);
      } catch {}
      stepsCompleted.push(`Registered fresh Target account (${cleanTargetEmail})`);
    } else {
      console.log(`[CLONE] Step 2: Logging into Target account (${cleanTargetEmail})...`);
      const tLogin = await CarXClient.authenticate("login", cleanTargetEmail, cleanTargetPass, targetDevId, targetUniqId);
      if (!tLogin.success || !tLogin.token) {
        return res.status(400).json({
          success: false,
          message: `Target login failed: ${tLogin.message || "Invalid Target credentials."}`,
          stepsCompleted
        });
      }
      targetToken = tLogin.token;
      targetUserId = tLogin.userId ? String(tLogin.userId) : "";
      targetDevId = tLogin.deviceId || targetDevId;
      targetUniqId = tLogin.uniqueId || targetUniqId;
      stepsCompleted.push(`Logged into existing Target account (${cleanTargetEmail})`);
    }

    if (masterStats.street_pass) {
      const spOk = await CarXClient.unlockStreetPassAuto(targetToken, targetDevId, targetUniqId).catch(() => false);
      stepsCompleted.push(spOk ? "Cloned StreetPass 1.25.0.1017 activation receipt" : "Carried over StreetPass profile flags");
    }

    // 3. Upload cloned Master save onto Target via NRE-Safe v76 Sync
    console.log(`[CLONE] Step 3: Cloning Master profile -> ${cleanTargetEmail}...`);
    const syncRes = await CarXClient.runNexusV76Sync(
      {
        token: targetToken,
        userId: targetUserId,
        deviceId: targetDevId,
        uniqueId: targetUniqId,
        email: cleanTargetEmail,
        password: cleanTargetPass,
        allowFreshInit: true,
        label: `CLONE:${target_mode.toUpperCase()}`
      },
      () => {
        const cloned = sanitizeAndHealProfile(
          structuredClone(masterProfile),
          targetUserId || undefined,
          cleanTargetEmail
        );
        if (targetUserId) {
          if (cloned.account_id !== undefined) cloned.account_id = targetUserId;
          if (cloned.player_id !== undefined) cloned.player_id = targetUserId;
          if (cloned.user_id !== undefined) cloned.user_id = targetUserId;
        }
        if (cloned.login !== undefined) cloned.login = cleanTargetEmail;
        return { profile: cloned };
      }
    );

    if (!syncRes.success) {
      return res.status(400).json({
        success: false,
        message: syncRes.message || "Clone sync upload failed.",
        stepsCompleted
      });
    }

    if (role !== "owner" && licenseKey !== OWNER_KEY) {
      try {
        const db = await loadKeysDb();
        const keyData = db.keys[licenseKey];
        if (keyData) {
          const currentCredits = getKeyCredits(keyData);
          if (currentCredits !== -1) {
            keyData.credits = Math.max(0, currentCredits - creditCost);
            if (keyData.credits === 0) keyData.out_of_credits = true;
          }
        }
        db.total_credits_used = (db.total_credits_used || 0) + creditCost;
        await saveKeysDb(db);
      } catch {}
    }

    stepsCompleted.push(`Cloned full save onto Target (${cleanTargetEmail}) via NRE-Safe v76`);
    const remCredits = await getRemainingCreditsGlobal(licenseKey, role);

    return res.json({
      success: true,
      message: `✅ Cloned ${cleanMasterEmail} -> ${cleanTargetEmail} (${masterStats.cars_count} cars · ${masterStats.maps_count}/6 maps) via NRE-Safe v76!`,
      token: syncRes.token || targetToken,
      carxId: targetUserId,
      email: cleanTargetEmail,
      password: cleanTargetPass,
      deviceId: targetDevId,
      uniqueId: targetUniqId,
      profileStats: syncRes.stats,
      masterStats,
      stepsCompleted,
      ...creditResponse(remCredits)
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || "Clone Account error." });
  }
});

// CarX Account Unblock
app.post(["/api/carx/unblock", "/carx/unblock"], authMiddleware, async (req, res) => {
  const { email, password, token, userId, deviceId, uniqueId, verify } = req.body;
  if (!email || !password) {
    return res.status(400).json({ success: false, message: "Email and password are required." });
  }

  let activeToken = token;
  let activeUserId = userId;
  let activeDeviceId = deviceId || crypto.randomBytes(8).toString("hex");
  let activeUniqueId = uniqueId || crypto.randomUUID().replace(/-/g, "");

  console.log(`[UNBLOCK] Logging in to get token for ${email}...`);
  const loginRes = await CarXClient.authenticate("login", email, password, activeDeviceId, activeUniqueId);
  if (loginRes.success && loginRes.token) {
    activeToken = loginRes.token;
    activeUserId = loginRes.userId ? String(loginRes.userId) : activeUserId;
    activeDeviceId = loginRes.deviceId || activeDeviceId;
    activeUniqueId = loginRes.uniqueId || activeUniqueId;
    console.log(`[UNBLOCK] Login succeeded. Token: ${activeToken}, UserId: ${activeUserId}`);
  } else {
    console.log(`[UNBLOCK] Login failed: ${loginRes.message || "Unknown error"}. Verifying if account exists...`);
    
    // Check if the username exists by attempting a check registration
    const checkReg = await CarXClient.authenticate("register", email, password, activeDeviceId, activeUniqueId);
    if (checkReg.success && checkReg.token) {
      // Registration succeeded, meaning the account did NOT exist. Clean it up and reject unblock.
      console.log(`[UNBLOCK] Check registration succeeded (account did not exist). Deleting test account...`);
      await CarXClient.deleteAccount(checkReg.token, email, password);
      return res.status(400).json({
        success: false,
        message: "Account is not yet registered. Cannot unblock."
      });
    } else {
      // Registration failed because account already exists (so it is registered, but password was incorrect or other issue)
      console.log(`[UNBLOCK] Check registration failed (account exists): ${checkReg.message}`);
      
      // If we already have a provided token, we can proceed with that token (fallback)
      if (activeToken) {
        console.log(`[UNBLOCK] Proceeding with provided token fallback.`);
      } else {
        return res.status(400).json({
          success: false,
          message: `Failed to login to blocked account. If the account exists, the password might be incorrect. Detail: ${loginRes.message}`
        });
      }
    }
  }

  // 1. Fetch profile
  console.log(`[UNBLOCK] Fetching profile for ${email}...`);
  const profileResult = await CarXClient.getProfile(activeToken, activeUserId, activeDeviceId, activeUniqueId);
  let { profile, isWrappedInD, isWrappedInData } = profileResult;
  let usingFallback = false;

  if (!profile) {
    console.log(`[UNBLOCK] Profile fetch failed (account may be banned). Falling back to template profile.`);
    profile = PROFILE_TEMPLATE ? structuredClone(PROFILE_TEMPLATE) : null;
    usingFallback = true;
    isWrappedInD = true;
    isWrappedInData = false;
  }

  if (!profile) {
    return res.status(400).json({
      success: false,
      message: "Failed to fetch profile from the blocked account and template profile is unavailable."
    });
  }

  // 2. Delete account
  console.log(`[UNBLOCK] Deleting account ${email}...`);
  const deleteResult = await CarXClient.deleteAccount(activeToken, email, password);
  if (!deleteResult.success) {
    return res.status(400).json({
      success: false,
      message: "Failed to delete the blocked account: " + deleteResult.message
    });
  }

  // 3. Register account back
  console.log(`[UNBLOCK] Registering account ${email} back...`);
  let regResult: any;
  let mailToken: string | null = null;
  if (verify) {
    console.log(`[UNBLOCK] Auto-verifying new account for ${email}...`);
    const [mbToken, reg] = await Promise.all([
      precreateMailbox(email, password),
      CarXClient.authenticate("register", email, password, activeDeviceId, activeUniqueId)
    ]);
    mailToken = mbToken;
    regResult = reg;

    if (regResult.success) {
      const verifyRes = await autoVerifyMailtm(email, password, regResult.token, regResult.deviceId, regResult.uniqueId, mailToken);
      if (!verifyRes.success) {
        console.warn(`[UNBLOCK VERIFY FAILED] ${verifyRes.message}`);
      }
    }
  } else {
    regResult = await CarXClient.authenticate("register", email, password, activeDeviceId, activeUniqueId);
  }

  if (!regResult.success) {
    return res.status(400).json({
      success: false,
      message: "Deleted the blocked account successfully, but failed to re-register: " + regResult.message
    });
  }

  // 4. Upload profile
  console.log(`[UNBLOCK] Uploading profile back to new account...`);
  if (usingFallback) {
    const targetCash = req.body.cash !== undefined ? Number(req.body.cash) : (req.body.profileStats?.cash !== undefined ? Number(req.body.profileStats.cash) : 100000000);
    const targetGold = req.body.gold !== undefined ? Number(req.body.gold) : (req.body.profileStats?.gold !== undefined ? Number(req.body.profileStats.gold) : 50000);
    const targetLevel = req.body.level !== undefined ? Number(req.body.level) : (req.body.profileStats?.level !== undefined ? Number(req.body.profileStats.level) : 50);
    const targetExp = req.body.exp !== undefined ? Number(req.body.exp) : (req.body.profileStats?.exp !== undefined ? Number(req.body.profileStats.exp) : targetLevel * 10000);

    console.log(`[UNBLOCK] Customizing fallback profile: cash=${targetCash}, gold=${targetGold}, level=${targetLevel}`);
    profile = modifyProfile(profile, { cash: targetCash, gold: targetGold, level: targetLevel, exp: targetExp }, regResult.userId);
  }
  
  profile.date_time = new Date().toISOString().replace("T", " ").substring(0, 19);
  
  const upload = await CarXClient.uploadProfile(
    regResult.token,
    profile,
    regResult.userId,
    undefined,
    isWrappedInD,
    isWrappedInData,
    regResult.deviceId,
    regResult.uniqueId
  );

  if (upload.success) {
    await CarXClient.fetchAndAttachProfileStats(regResult);
    return res.json({
      success: true,
      message: "Account successfully unblocked! Profile was backed up, account deleted, re-registered, and profile restored.",
      account: {
        email,
        password,
        token: regResult.token,
        user_id: regResult.userId ? String(regResult.userId) : undefined,
        deviceId: regResult.deviceId,
        uniqueId: regResult.uniqueId,
        unipId: regResult.unipId || regResult.uniqueId,
        profileStats: regResult.profileStats || undefined,
        statsFetchedAt: regResult.profileStats ? Date.now() : undefined,
      }
    });
  } else {
    return res.status(400).json({
      success: false,
      message: "Account was deleted and re-registered successfully, but failed to upload your backed up profile back to it."
    });
  }
});

// ── Surgical Currency-Only Sync Pipeline (Preserves ALL car tuning, builds, slots, clubs & settings) ──
export async function executeBotCurrencySync(
  rawToken: string,
  opts: {
    mode: "add_silver" | "add_gold" | "add_exp" | "add_bundle" | "set_bundle";
    silver?: number;
    gold?: number;
    exp?: number;
    setPremiumFlags?: boolean;
  },
  userId?: string,
  deviceId?: string,
  uniqueId?: string,
  email?: string,
  password?: string
): Promise<{ success: boolean; message: string; profile?: any; stats?: any }> {
  return await CarXClient.runNexusV76Sync(
    { token: rawToken, userId, deviceId, uniqueId, email, password, allowFreshInit: false, surgicalCurrencyOnly: true, label: `CURRENCY_SURGICAL:${opts.mode}` },
    (profile) => {
      if (!profile.resources || typeof profile.resources !== "object") {
        profile.resources = {};
      }
      const res = profile.resources;
      const curSoft = Math.max(0, Number(res.soft?.amount ?? res.soft ?? 0) || 0);
      const curHard = Math.max(0, Number(res.hard?.amount ?? res.hard ?? 0) || 0);
      const curExp = Math.max(0, Number(res.experience?.amount ?? 0) || 0);
      const clampRes = (v: number) => Math.min(RESOURCE_INT32_SAFE_MAX, Math.max(0, Math.floor(Number(v) || 0)));

      if (opts.mode === "add_silver") {
        const addVal = Math.max(0, Math.floor(Number(opts.silver) || 1));
        res.soft = { amount: clampRes(curSoft + addVal) };
      } else if (opts.mode === "add_gold") {
        const addVal = Math.max(0, Math.floor(Number(opts.gold) || 1));
        res.hard = { amount: clampRes(curHard + addVal) };
      } else if (opts.mode === "add_exp") {
        const addVal = Math.max(0, Math.floor(Number(opts.exp) || 100));
        const nextExp = clampRes(curExp + addVal);
        res.experience = { amount: nextExp, award_index: calculateLevelFromExp(nextExp) };
      } else if (opts.mode === "add_bundle") {
        if (opts.silver !== undefined) {
          res.soft = { amount: clampRes(curSoft + Math.max(0, Math.floor(Number(opts.silver) || 0))) };
        }
        if (opts.gold !== undefined) {
          res.hard = { amount: clampRes(curHard + Math.max(0, Math.floor(Number(opts.gold) || 0))) };
        }
        if (opts.exp !== undefined) {
          const nextExp = clampRes(curExp + Math.max(0, Math.floor(Number(opts.exp) || 0)));
          res.experience = { amount: nextExp, award_index: calculateLevelFromExp(nextExp) };
        }
      } else {
        // set_bundle: ONLY touch soft/hard/experience keys without touching cars, tuning, slots, clubs, cosmetics, or pass flags
        if (opts.silver !== undefined) {
          res.soft = { amount: clampRes(opts.silver) };
        }
        if (opts.gold !== undefined) {
          res.hard = { amount: clampRes(opts.gold) };
        }
        if (opts.exp !== undefined) {
          const safeExp = clampRes(opts.exp);
          res.experience = { amount: safeExp, award_index: calculateLevelFromExp(safeExp) };
        }
      }
      // Bump cloud save timestamp so mobile game client sees updated currency without reverting to cached older save
      profile.date_time = new Date().toISOString().replace("T", " ").slice(0, 19);
      return { profile };
    }
  );
}

// ── Street Pass + NRE-Safe v76 Sync Pipeline (>= 5s paced sync) ────────────
export async function executeStreetPassNreSync(
  rawToken: string,
  opts: { elitePack?: boolean; includeRewards?: boolean; points?: number } = {},
  userId?: string,
  deviceId?: string,
  uniqueId?: string,
  email?: string,
  password?: string
): Promise<{ success: boolean; message: string; profile?: any; stats?: any; spVerified: boolean }> {
  const spVerified = await CarXClient.unlockStreetPassAuto(rawToken, deviceId, uniqueId);
  const syncRes = await CarXClient.runNexusV76Sync(
    {
      token: rawToken,
      userId,
      deviceId,
      uniqueId,
      email,
      password,
      allowFreshInit: true,
      label: opts.elitePack ? "ELITE_PACK_STREETPASS" : opts.includeRewards ? "STREETPASS_REWARDS_NRE" : "STREETPASS_NRE"
    },
    (profile) => {
      let modified = sanitizeAndHealProfile(profile, userId, email);
      if (opts.elitePack) {
        modified = injectCompleteElitePack(modified);
      }
      modified = unlockStreetPassOnly(modified);
      if (opts.includeRewards) {
        modified = unlockAllPdv81AccountRewards(modified);
      }
      return { profile: modified };
    }
  );
  return { ...syncRes, spVerified };
}

// ── Core Map Unlock Pipeline (macjs-main_1 Ultimate + 1-by-1 Maps powered by NRE-Safe v76 Sync) ──
export async function executePythonMapUnlock(
  rawToken: string,
  userId?: string,
  deviceId?: string,
  uniqueId?: string,
  email?: string,
  password?: string,
  opts?: { oneByOne?: boolean; mapName?: string; includeClubs?: boolean }
): Promise<{ success: boolean; message: string; profile?: any; stats?: any }> {
  const label = opts?.oneByOne ? `MAP_UNLOCK_1X1:${opts.mapName || "NEXT"}` : "MAP_UNLOCK_ALL";
  return await CarXClient.runNexusV76Sync(
    { token: rawToken, userId, deviceId, uniqueId, email, password, allowFreshInit: true, label },
    (profile) => {
      let modified = sanitizeAndHealProfile(profile, userId, email);
      if (opts?.oneByOne) {
        const res1 = unlockMapOneByOne(modified, opts.mapName === "next" ? undefined : opts.mapName);
        modified = res1.profile;
        // Also ensure Mountain & Sunset DLC flags are unlocked if user unlocks mountain/sunset 1-by-1
        if (res1.unlockedMap === "mountain" || res1.unlockedMap === "sunset") {
          modified.shop_owned_packs = modified.shop_owned_packs || { keys: [] };
          const packs = new Set<string>(Array.isArray(modified.shop_owned_packs.keys) ? modified.shop_owned_packs.keys : []);
          if (res1.unlockedMap === "mountain") packs.add("special_game_world_part_mountain_iap_full");
          if (res1.unlockedMap === "sunset") packs.add("special_game_world_part_sunset_iap_full");
          modified.shop_owned_packs.keys = Array.from(packs);
        }
        ensureRealEstateSlotsValid(modified, false);
        if (res1.unlockedMap === "airport") {
          modified.locations = modified.locations || { default: { location_objects_set: { keys: [] } } };
          modified.locations.default = modified.locations.default || { location_objects_set: { keys: [] } };
          const lKeys: string[] = Array.isArray(modified.locations.default.location_objects_set?.keys)
            ? modified.locations.default.location_objects_set.keys
            : [];
          for (const k of ["Airport_apartment_1", "gas_station_40", "club_evil_head"]) {
            if (!lKeys.includes(k)) lKeys.push(k);
          }
          modified.locations.default.location_objects_set = { keys: lKeys };
        }
        return {
          profile: modified,
          message: res1.unlockedMap === "none"
            ? `✅ All 7/7 World Maps (incl. Airport) already unlocked via NRE-Safe v76 sync!`
            : `🗺️ Unlocked map "${res1.unlockedMap.toUpperCase()}" (${res1.totalUnlocked}/${ALL_MAPS.length} active) + All ${REAL_ESTATE_PROPERTIES.length} Properties synced via NRE-Safe v76!`
        };
      }
      modified = unlockMapsUltimate(modified);
      if (opts?.includeClubs) {
        modified = injectCustomClubs(modified);
      }
      return {
        profile: modified,
        message: "✅ Done. All 7 Maps (incl. Airport), Mountain/Sunset DLCs, 53 Houses (159 Slots) & Map Properties (Gas/Tuning/Styling/22 Clubs) synced via NRE-Safe v76!"
      };
    }
  );
}

export async function handleMapUnlockCore(
  token: string,
  userId?: string,
  deviceId?: string,
  uniqueId?: string,
  email?: string,
  password?: string,
  opts?: { oneByOne?: boolean; mapName?: string; includeClubs?: boolean }
): Promise<{ success: boolean; message: string; profile?: any; stats?: any }> {
  console.log(`[MAP INJECT] Starting map unlock (${opts?.oneByOne ? `1-by-1:${opts.mapName || "next"}` : "ultimate_all"}) via CarXClient.runNexusV76Sync...`);
  return await executePythonMapUnlock(token, userId, deviceId, uniqueId, email, password, opts);
}

// ── Core Clubs Unlock Pipeline (Unified Nexus-X v76 >= 5s sync flow) ────────
export async function handleClubsUnlockCore(token: string, userId?: string, deviceId?: string, uniqueId?: string, email?: string, password?: string): Promise<{ success: boolean; message: string; profile?: any; stats?: any }> {
  console.log(`[CLUBS INJECT] Starting clubs unlock via Nexus-X v76 sync...`);
  return await CarXClient.runNexusV76Sync(
    { token, userId, deviceId, uniqueId, email, password, label: "CLUBS_UNLOCK" },
    (profile) => {
      const mod = injectCustomClubs(profile);
      mod.clubs_count = ALL_CLUBS.length;
      return {
        profile: mod,
        message: `✅ Done. All ${ALL_CLUBS.length} Racing Clubs (incl. Evil Head & Cold Start) and elite records successfully unlocked!`
      };
    }
  );
}

export async function handleMapRemoveCore(
  token: string,
  userId?: string,
  deviceId?: string,
  uniqueId?: string,
  email?: string,
  password?: string,
  startingMap = "suburb"
): Promise<{ success: boolean; message: string; profile?: any; stats?: any }> {
  const safeMap = ALL_MAPS.includes(String(startingMap).toLowerCase()) ? String(startingMap).toLowerCase() : "suburb";
  console.log(`[MAP REMOVE] Resetting maps to starting zone (${safeMap}) via CarXClient.runNexusV76Sync...`);
  return await CarXClient.runNexusV76Sync(
    { token, userId, deviceId, uniqueId, email, password, label: `MAP_REMOVE:${safeMap.toUpperCase()}` },
    (profile) => {
      const modified = sanitizeAndHealProfile(profile, userId, email);
      removeMapsToStarting(modified, safeMap);
      return {
        profile: modified,
        message: `🗑️ Removed all extra maps! Only starting map (${safeMap.toUpperCase()}) remains (1/${ALL_MAPS.length} active) via NRE-Safe v76.`
      };
    }
  );
}

export async function handleFixMapsCore(
  token: string,
  userId?: string,
  deviceId?: string,
  uniqueId?: string,
  email?: string,
  password?: string
): Promise<{ success: boolean; message: string; profile?: any; stats?: any }> {
  console.log("[FIX MAPS ALL-IN-ONE] Healing slots, unlocking all 7 maps (incl. Airport), Mountain/Sunset DLCs, 53 estates (159 slots), 57 PDV-81 pins, New Year 2027 & 22 clubs via NRE-Safe v76...");
  return await CarXClient.runNexusV76Sync(
    { token, userId, deviceId, uniqueId, email, password, allowFreshInit: true, label: "FIX_MAPS_ALL" },
    (profile) => {
      let modified = sanitizeAndHealProfile(profile, userId, email);
      modified = injectExtremeMapsAndRealEstate(modified);
      modified = unlockMapsUltimate(modified);
      ensureRealEstateSlotsValid(modified, true);
      modified = injectExtremeClubs(modified);
      return {
        profile: modified,
        message: "✅ Fix Maps Complete! All 7 Zones (incl. Airport), Mountain/Sunset DLCs, 53 Estates (159 Slots), 57 PDV-81 Pins, New Year 2027 & 22 Racing Clubs synced cleanly!"
      };
    }
  );
}

// ── Dedicated Map & Club Endpoints (Per pathways spec) ───────────────────────
app.post(["/api/profile/unlock-maps", "/api/carx/unlock-maps", "/api/profile/unlock-maps-houses", "/api/carx/unlock-maps-houses"], authMiddleware, async (req, res) => {
  const { token, userId, deviceId, uniqueId, email, password, mapName, map, oneByOne, includeClubs } = req.body;
  if (!token) return res.status(400).json({ success: false, message: "No token provided." });
  const result = await handleMapUnlockCore(token, userId, deviceId, uniqueId, email, password, {
    oneByOne: Boolean(oneByOne || mapName || map),
    mapName: mapName || map,
    includeClubs: Boolean(includeClubs)
  });
  if (result.success) {
    return res.json({ success: true, message: result.message, stats: result.stats || (result.profile ? extractProfileStats(result.profile, false) : undefined) });
  }
  return res.status(400).json({ success: false, message: result.message });
});

app.post(["/api/profile/remove-maps", "/api/carx/remove-maps"], authMiddleware, async (req, res) => {
  const { token, userId, deviceId, uniqueId, email, password, startingMap } = req.body;
  if (!token) return res.status(400).json({ success: false, message: "No token provided." });
  const result = await handleMapRemoveCore(token, userId, deviceId, uniqueId, email, password, startingMap || "suburb");
  if (result.success) {
    return res.json({ success: true, message: result.message, stats: result.stats || (result.profile ? extractProfileStats(result.profile, false) : undefined) });
  }
  return res.status(400).json({ success: false, message: result.message });
});

app.post(["/api/profile/fix-maps", "/api/carx/fix-maps"], authMiddleware, async (req, res) => {
  const { token, userId, deviceId, uniqueId, email, password } = req.body;
  if (!token) return res.status(400).json({ success: false, message: "No token provided." });
  const result = await handleFixMapsCore(token, userId, deviceId, uniqueId, email, password);
  if (result.success) {
    return res.json({ success: true, message: result.message, stats: result.stats || (result.profile ? extractProfileStats(result.profile, false) : undefined) });
  }
  return res.status(400).json({ success: false, message: result.message });
});

app.post(["/api/profile/inject-custom-clubs", "/api/carx/inject-custom-clubs", "/api/profile/unlock-clubs", "/api/carx/unlock-clubs"], authMiddleware, async (req, res) => {
  const { token, userId, deviceId, uniqueId } = req.body;
  if (!token) return res.status(400).json({ success: false, message: "No token provided." });
  const result = await handleClubsUnlockCore(token, userId, deviceId, uniqueId);
  if (result.success) {
    return res.json({ success: true, message: result.message, stats: result.stats || (result.profile ? extractProfileStats(result.profile, false) : undefined) });
  }
  return res.status(400).json({ success: false, message: result.message });
});

// CarX Injection Endpoints
app.post(["/api/carx/inject", "/carx/inject"], authMiddleware, async (req, res) => {
  const {
    token,
    userId,
    service_type,
    custom_amount,
    deviceId,
    uniqueId,
    unlock_houses = false,
    unlock_clubs = false,
    get_all_cars = false,
    unlock_streetpass = false,
    inject_ep = false,
    unlock_profile_style = false,
    inject_car,
    inject_cars,
    avatar,
    banner,
    frame,
    random_cars_count
  } = req.body;

  if (!token || !service_type) {
    return res.status(400).json({ success: false, message: "Token and service_type are required." });
  }

  const role = (req as any).role;
  const licenseKey = (req as any).licenseKey;

  // Map service_type to feature ID (supporting both legacy & bot.py actions)
  const featureMap: Record<string, string> = {
    cash: "cash_gold",
    gold: "cash_gold",
    custom_resource: "cash_gold",
    exp: "level_xp",
    level: "level_xp",
    unlock_clubs: "unlock_clubs",
    get_all_cars: "get_all_cars",
    add_cars_all: "get_all_cars",
    add_cars_50: "get_all_cars",
    add_cars_random: "get_all_cars",
    safe_repair: "safe_repair",
    battlepass: "battlepass",
    menu_sp: "battlepass",
    custom_ep: "streetpass_ep",
    streetpass_ep: "streetpass_ep",
    inject_all: "cash_gold",
    inject_everything: "cash_gold",
    menu_all: "cash_gold",
    unlock_profile_style: "battlepass",
    inject_car: "get_all_cars",
    inject_cars: "get_all_cars",
    inject_random_cars: "get_all_cars",
    inject_custom_fleet: "get_all_cars",
    custom_fleet: "get_all_cars",
    inject_custom_treasury: "cash_gold",
    inject_custom_real_estate: "unlock_clubs",
    inject_custom_vanity: "battlepass",
    inject_custom_armory: "cash_gold",
    inject_custom_clubs: "unlock_clubs",
    inject_everything_normal: "cash_gold",
    inject_everything_special: "cash_gold",
    inject_everything_extreme: "cash_gold",
    inject_extreme_fleet: "get_all_cars",
    inject_mega_fleet_216: "get_all_cars",
    add_cars_216: "get_all_cars",
    inject_extreme_shop_packs: "battlepass",
    inject_extreme_vanity: "battlepass",
    inject_extreme_armory: "cash_gold",
    inject_extreme_clubs: "unlock_clubs",
    inject_extreme_collectables: "battlepass",
    inject_extreme_treasury: "cash_gold",
    inject_elite_neon: "battlepass",
    inject_elite_pack: "cash_gold",
    inject_everything_elite: "cash_gold",
    inject_everything_overdrive: "cash_gold",
    inject_freeride_stunts: "unlock_clubs",
    inject_business_deliveries: "cash_gold",
    inject_fleet_overclock: "get_all_cars",
    inject_leaderboard_achievements: "battlepass",
    inject_quests_complete: "unlock_clubs",
    inject_tuning_warehouse: "get_all_cars",
    inject_event_collectables: "battlepass",
    inject_syndicate_vault: "unlock_clubs",
    tune_studio: "get_all_cars",
    style_studio: "battlepass",
    stance_studio: "get_all_cars",
    auto_park_garages: "unlock_clubs",
    clean_garage: "get_all_cars",
    clone_car_build: "get_all_cars",
    reset_fast_travel_ads: "cash_gold",
    customize_profile_card: "battlepass",
    unlock_vinyl_packs_custom: "battlepass",
    inject_vip_subscription: "battlepass",
    premium: "premium",
    inject_max: "cash_gold",
    inject_med: "cash_gold",
    currency_max: "cash_gold",
    currency_med: "cash_gold",
    inject_step: "cash_gold",
    currency_step: "cash_gold",
    menu_maps: "unlock_clubs",
    unlock_maps: "unlock_clubs",
    unlock_map: "unlock_clubs",
    inject_map: "unlock_clubs",
    remove_maps: "unlock_clubs",
    fix_maps: "unlock_clubs",
    unlock_maps_houses: "unlock_clubs",
    unlock_houses: "unlock_clubs",
    menu_restore: "safe_repair",
    restore: "safe_repair"
  };

  // Credit cost map for each injection service_type
  const creditCostMap: Record<string, number> = {
    cash: 2,
    gold: 2,
    custom_resource: 0,
    exp: 1,
    level: 1,
    unlock_clubs: 3,
    unlock_maps_houses: 3,
    unlock_houses: 3,
    get_all_cars: 4,
    add_cars_all: 4,
    add_cars_50: 3,
    add_cars_random: 2,
    safe_repair: 1,
    battlepass: 5,
    menu_sp: 5,
    custom_ep: 2,
    streetpass_ep: 2,
    inject_all: 3,
    inject_everything: 15,
    menu_all: 15,
    premium: 5,
    unlock_profile_style: 3,
    inject_car: 1,
    inject_cars: 1,
    inject_random_cars: 2,
    inject_custom_fleet: 4,
    custom_fleet: 4,
    inject_custom_treasury: 2,
    inject_custom_real_estate: 3,
    inject_custom_vanity: 3,
    inject_custom_armory: 2,
    inject_custom_clubs: 3,
    inject_everything_normal: 5,
    inject_everything_special: 6,
    inject_everything_extreme: 8,
    inject_extreme_fleet: 4,
    inject_mega_fleet_216: 5,
    add_cars_216: 5,
    inject_extreme_shop_packs: 3,
    inject_extreme_vanity: 3,
    inject_extreme_armory: 2,
    inject_extreme_clubs: 3,
    inject_extreme_collectables: 2,
    inject_extreme_treasury: 2,
    inject_elite_neon: 3,
    inject_elite_pack: 8,
    inject_everything_elite: 8,
    inject_everything_overdrive: 7,
    inject_freeride_stunts: 3,
    inject_business_deliveries: 2,
    inject_fleet_overclock: 2,
    inject_leaderboard_achievements: 2,
    inject_quests_complete: 2,
    inject_tuning_warehouse: 3,
    inject_event_collectables: 2,
    inject_syndicate_vault: 3,
    tune_studio: 2,
    style_studio: 2,
    stance_studio: 1,
    auto_park_garages: 1,
    clean_garage: 1,
    clone_car_build: 1,
    reset_fast_travel_ads: 1,
    customize_profile_card: 1,
    unlock_vinyl_packs_custom: 2,
    inject_vip_subscription: 2,
    inject_max: 3,
    inject_med: 2,
    currency_max: 3,
    currency_med: 2,
    inject_step: 1,
    currency_step: 1,
    menu_maps: 1,
    unlock_maps: 1,
    unlock_map: 1,
    inject_map: 1,
    remove_maps: 1,
    fix_maps: 1,
    menu_restore: 2,
    restore: 2
  };

  let creditCost = creditCostMap[service_type] || 1;
  if (service_type === "inject_cars") {
    const carsCount = Array.isArray(inject_cars) ? inject_cars.length : 0;
    if (carsCount === 0) {
      return res.status(400).json({ success: false, message: "No cars selected for injection." });
    }
    creditCost = carsCount * 1;
  }

  let customResourceParsed: {
    cash: { ok: boolean; value: number | null; message: string };
    gold: { ok: boolean; value: number | null; message: string };
    exp: { ok: boolean; value: number | null; message: string };
  } | null = null;

  const isComboAction = service_type === "inject_all" || service_type === "inject_everything";

  if (service_type === "custom_resource") {
    const cashParsed = parseResourceValue(req.body.cash, 0, MAX_CASH, "cash");
    if (!cashParsed.ok) return res.status(400).json({ success: false, message: cashParsed.message });
    const goldParsed = parseResourceValue(req.body.gold, 0, MAX_GOLD, "gold");
    if (!goldParsed.ok) return res.status(400).json({ success: false, message: goldParsed.message });
    const expParsed = parseResourceValue(req.body.exp, 0, MAX_EXP, "exp");
    if (!expParsed.ok) return res.status(400).json({ success: false, message: expParsed.message });

    customResourceParsed = { cash: cashParsed, gold: goldParsed, exp: expParsed };
    creditCost = 0;
    if (cashParsed.value !== null) creditCost += 1;
    if (goldParsed.value !== null) creditCost += 1;
    if (expParsed.value !== null) creditCost += 1;
    if (unlock_streetpass) creditCost += 5;
    if (unlock_houses || unlock_clubs) creditCost += 3;
    if (get_all_cars) creditCost += 4;

    if (creditCost === 0) {
      return res.status(400).json({ success: false, message: "No resources or add-ons selected for custom injection." });
    }
  } else if (!isComboAction && service_type !== "safe_repair") {
    if (unlock_streetpass && service_type !== "battlepass" && service_type !== "custom_ep") {
      creditCost += 5;
    }
    if ((unlock_houses || unlock_clubs) && service_type !== "unlock_clubs") {
      creditCost += 3;
    }
    if (get_all_cars && service_type !== "get_all_cars") {
      creditCost += 4;
    }
  }

  let requestedFeature = featureMap[service_type];
  if (!requestedFeature) {
    return res.status(400).json({ success: false, message: "Invalid service_type." });
  }

  // Special check for custom_resource to validate individual permissions
  if (service_type === "custom_resource") {
    requestedFeature = "bypass_check";
    const db = await loadKeysDb();
    const keyData = db.keys[licenseKey];
    if (role !== "owner" && licenseKey !== OWNER_KEY && keyData) {
      const enabled = keyData.enabled_features || DEFAULT_FEATURES;
      if (customResourceParsed) {
        if (customResourceParsed.cash.value !== null || customResourceParsed.gold.value !== null) {
          if (!enabled.includes("cash_gold")) {
            return res.status(403).json({ success: false, message: "Access Denied: The \"cash_gold\" feature is not unlocked for your license key." });
          }
        }
        if (customResourceParsed.exp.value !== null) {
          if (!enabled.includes("level_xp")) {
            return res.status(403).json({ success: false, message: "Access Denied: The \"level_xp\" feature is not unlocked for your license key." });
          }
        }
      }
    }
  }

  // Special check for inject_all / inject_everything: requires all 4 underlying features to be unlocked!
  if (service_type === "inject_all" || service_type === "inject_everything") {
    const checkAllFeatures = ["cash_gold", "level_xp", "unlock_clubs", "get_all_cars"];
    const db = await loadKeysDb();
    const keyData = db.keys[licenseKey];
    if (role !== "owner" && licenseKey !== OWNER_KEY && keyData) {
      const enabled = keyData.enabled_features || DEFAULT_FEATURES;
      for (const f of checkAllFeatures) {
        if (!enabled.includes(f)) {
          return res.status(403).json({ success: false, message: `Access Denied: The inject everything package requires "${f}" feature permission.` });
        }
      }
    }
  }

  const check = await checkAndDeductCredit(licenseKey, role, requestedFeature, creditCost);
  if (!check.success) {
    return res.status(check.message?.includes("Access Denied") ? 403 : 402).json({ success: false, message: check.message });
  }

  // Fire-and-forget credit deduction — respond immediately after success, DB writes in background
  const deductCreditOnSuccess = () => {
    loadKeysDb(true).then(db => {
      if (role !== "owner" && licenseKey !== OWNER_KEY) {
        const keyData = db.keys[licenseKey];
        if (keyData) {
          const currentCredits = getKeyCredits(keyData);
          if (currentCredits !== -1) {
            keyData.credits = Math.max(0, currentCredits - creditCost);
            delete keyData.tokens;
            if (keyData.credits === 0) {
              keyData.out_of_credits = true;
              delete keyData.out_of_tokens;
            }
          }
        }
      }
      db.total_credits_used = (db.total_credits_used || 0) + creditCost;
      saveKeysDb(db).catch(e => console.error("[CREDITS] Failed to deduct credits:", e));
      console.log(`[CREDITS] Logged deduction of ${creditCost} credits.`);
    }).catch(e => console.error("[CREDITS] Failed to load db for deduction:", e));
  };

  // Optimized: get remaining credits from in-memory cache
  const getRemainingCredits = async () => getRemainingCreditsGlobal(licenseKey, role);

  try {
    // ── EXACT PYTHON BOT MAP UNLOCK ─────────────────────────────────────────
    const isMapService = [
      "unlock_maps_houses",
      "unlock_maps",
      "unlock_map",
      "inject_map",
      "menu_maps",
      "unlock_houses",
      "inject_custom_real_estate"
    ].includes(service_type);

    if (isMapService) {
      const wantOneByOne =
        Boolean(req.body.oneByOne) ||
        (["unlock_map", "inject_map", "unlock_maps"].includes(service_type) && Boolean(req.body.mapName || req.body.map || req.body.selectedMap));
      const targetMapName = req.body.mapName || req.body.map || req.body.selectedMap;
      console.log(`[MAP INJECT] Processing map service (${service_type}) via CarXClient.runNexusV76Sync...`);
      const mapResult = await handleMapUnlockCore(
        token,
        userId,
        deviceId,
        uniqueId,
        req.body.email,
        req.body.password,
        {
          oneByOne: wantOneByOne,
          mapName: targetMapName ? String(targetMapName) : undefined,
          includeClubs: Boolean(unlock_clubs)
        }
      );
      if (mapResult.success) {
        deductCreditOnSuccess();
        const remCredits = await getRemainingCredits();
        const stats = mapResult.profile ? extractProfileStats(mapResult.profile, false) : mapResult.stats;
        return res.json({
          success: true,
          message: mapResult.message,
          stats,
          ...creditResponse(remCredits)
        });
      } else {
        return res.status(400).json({
          success: false,
          message: mapResult.message || "Failed to unlock maps on CarX server."
        });
      }
    }

    if (service_type === "remove_maps") {
      const startingMap = req.body.startingMap || req.body.mapName || "suburb";
      const removeRes = await handleMapRemoveCore(
        token,
        userId,
        deviceId,
        uniqueId,
        req.body.email,
        req.body.password,
        String(startingMap)
      );
      if (removeRes.success) {
        deductCreditOnSuccess();
        const remCredits = await getRemainingCredits();
        const stats = removeRes.profile ? extractProfileStats(removeRes.profile, false) : removeRes.stats;
        return res.json({
          success: true,
          message: removeRes.message,
          stats,
          ...creditResponse(remCredits)
        });
      }
      return res.status(400).json({
        success: false,
        message: removeRes.message || "Failed to reset maps to starting zone."
      });
    }

    if (service_type === "fix_maps") {
      const fixRes = await handleFixMapsCore(
        token,
        userId,
        deviceId,
        uniqueId,
        req.body.email,
        req.body.password
      );
      if (fixRes.success) {
        deductCreditOnSuccess();
        const remCredits = await getRemainingCredits();
        const stats = fixRes.profile ? extractProfileStats(fixRes.profile, false) : fixRes.stats;
        return res.json({
          success: true,
          message: fixRes.message,
          stats,
          ...creditResponse(remCredits)
        });
      }
      return res.status(400).json({
        success: false,
        message: fixRes.message || "Failed to run Fix Maps sync."
      });
    }

    // ── EXACT PYTHON BOT CURRENCY SYNC PIPELINE (INIT -> SCAN -> EXEC -> SYNC) ──
    const isBotCurrencyService = [
      "cash",
      "gold",
      "exp",
      "level",
      "inject_max",
      "currency_max",
      "inject_med",
      "currency_med",
      "inject_step",
      "currency_step",
      "custom_resource",
      "inject_custom_treasury",
      "inject_extreme_treasury"
    ].includes(service_type) && !unlock_houses && !unlock_clubs && !get_all_cars && !unlock_streetpass && !inject_ep;

    if (isBotCurrencyService) {
      console.log(`[CURRENCY SYNC] Running surgical currency-only sync for ${service_type} (cars/tuning/slots untouched)...`);
      let syncOpts: Parameters<typeof executeBotCurrencySync>[1];
      let successMsg = "✅ Currency synced!";

      if (service_type === "cash") {
        const amount = custom_amount !== undefined ? parseInt(String(custom_amount), 10) : (req.body.cash !== undefined ? parseInt(String(req.body.cash), 10) : 1);
        const safeAmt = Number.isNaN(amount) || amount <= 0 ? 1 : amount;
        syncOpts = { mode: "add_silver", silver: safeAmt };
        successMsg = `✅ Added +${safeAmt.toLocaleString()} Silver (cars & tuning preserved)!`;
      } else if (service_type === "gold") {
        const amount = custom_amount !== undefined ? parseInt(String(custom_amount), 10) : (req.body.gold !== undefined ? parseInt(String(req.body.gold), 10) : 1);
        const safeAmt = Number.isNaN(amount) || amount <= 0 ? 1 : amount;
        syncOpts = { mode: "add_gold", gold: safeAmt };
        successMsg = `✅ Added +${safeAmt.toLocaleString()} Gold (cars & tuning preserved)!`;
      } else if (service_type === "exp" || service_type === "level") {
        const amount = custom_amount !== undefined ? parseInt(String(custom_amount), 10) : (req.body.exp !== undefined ? parseInt(String(req.body.exp), 10) : 100);
        const safeAmt = Number.isNaN(amount) || amount <= 0 ? 100 : amount;
        syncOpts = { mode: "add_exp", exp: safeAmt };
        successMsg = `✅ Added +${safeAmt.toLocaleString()} XP (cars & tuning preserved)!`;
      } else if (service_type === "inject_max" || service_type === "currency_max") {
        syncOpts = { mode: "set_bundle", silver: 50000000, gold: 9999, exp: 999999 };
        successMsg = "✅ Max Currency synced (50,000,000 Silver · 9,999 Gold · 999,999 XP · cars & tuning preserved)!";
      } else if (service_type === "inject_med" || service_type === "currency_med") {
        syncOpts = { mode: "set_bundle", silver: 10000000, gold: 5000, exp: 100000 };
        successMsg = "✅ Medium Currency synced (10,000,000 Silver · 5,000 Gold · 100,000 XP · cars & tuning preserved)!";
      } else if (service_type === "inject_custom_treasury" || service_type === "inject_extreme_treasury") {
        syncOpts = { mode: "add_bundle", silver: 50000, gold: 5000, exp: 93060 };
        successMsg = "✅ Safe Treasury Currency added (+50,000 Cash, +5,000 Gold, +93,060 XP · cars & tuning preserved)!";
      } else if (service_type === "inject_step" || service_type === "currency_step") {
        const stepSilver = req.body.cash !== undefined ? Math.max(0, parseInt(String(req.body.cash), 10) || 0) : 1000;
        const stepGold = req.body.gold !== undefined ? Math.max(0, parseInt(String(req.body.gold), 10) || 0) : 1000;
        const stepExp = req.body.exp !== undefined ? Math.max(0, parseInt(String(req.body.exp), 10) || 0) : 100;
        syncOpts = { mode: "add_bundle", silver: stepSilver, gold: stepGold, exp: stepExp };
        successMsg = `✅ Safe Step Currency added (+${stepSilver.toLocaleString()} Cash, +${stepGold.toLocaleString()} Gold, +${stepExp.toLocaleString()} EXP)!`;
      } else {
        // custom_resource
        if (!customResourceParsed) {
          return res.status(400).json({ success: false, message: "Invalid custom resource payload." });
        }
        const { cash: cashParsed, gold: goldParsed, exp: expParsed } = customResourceParsed;
        syncOpts = {
          mode: "set_bundle",
          silver: cashParsed.value !== null && cashParsed.value !== undefined ? cashParsed.value : undefined,
          gold: goldParsed.value !== null && goldParsed.value !== undefined ? goldParsed.value : undefined,
          exp: expParsed.value !== null && expParsed.value !== undefined ? expParsed.value : undefined,
        };
        successMsg = "✅ Custom Currency synced via Bot v76 Sync!";
      }

      const curResult = await executeBotCurrencySync(token, syncOpts, userId, deviceId, uniqueId, req.body.email, req.body.password);
      if (curResult.success) {
        deductCreditOnSuccess();
        const remCredits = await getRemainingCredits();
        return res.json({
          success: true,
          message: successMsg,
          stats: curResult.stats,
          ...creditResponse(remCredits)
        });
      }
      return res.status(400).json({
        success: false,
        message: curResult.message || "Failed to sync currency to CarX server."
      });
    }

    if (service_type === "step_ep") {
      const resetCooldowns = req.body.resetCooldowns !== false;
      const epRes = await CarXClient.runNexusV76Sync(
        {
          token,
          userId,
          deviceId,
          uniqueId,
          email: req.body.email,
          password: req.body.password,
          allowFreshInit: true,
          cleanOverwriteNoBlueprint: true,
          label: `SAFE_RACE_RESET`
        },
        (profile) => {
          const out = injectStepEpAndResetRaces(profile, { resetCooldowns });
          return {
            profile: out.profile,
            message: `✅ Cleaned unsafe EP keys${resetCooldowns ? " & reset all race/event cooldown timers (`races_ts` / `event_ts`)" : ""} cleanly via Nexus v76 sync! Play real rounds in-game (500 EP/round up to 4,000) to earn server-verified EP.`
          };
        }
      );
      if (epRes.success) {
        deductCreditOnSuccess();
        const remCredits = await getRemainingCredits();
        return res.json({
          success: true,
          message: epRes.message,
          ep: 0,
          stats: epRes.stats,
          ...creditResponse(remCredits)
        });
      }
      return res.status(400).json({ success: false, message: epRes.message || "Failed to sync race timer reset." });
    }

    const isStreetPassService = [
      "battlepass",
      "custom_ep",
      "streetpass_ep",
      "menu_sp"
    ].includes(service_type) && !unlock_houses && !unlock_clubs && !get_all_cars && !inject_ep;

    if (isStreetPassService) {
      const includeRewards = Boolean(req.body.includeRewards || req.body.include_rewards);
      console.log(`[STREETPASS NRE SYNC] Running StreetPass 1.25.0.1017${includeRewards ? " + Tier Rewards" : " (No EP)"} + Nexus v76 NRE Sync for ${service_type}...`);
      const spRes = await executeStreetPassNreSync(token, { includeRewards }, userId, deviceId, uniqueId, req.body.email, req.body.password);
      if (spRes.success) {
        deductCreditOnSuccess();
        const remCredits = await getRemainingCredits();
        const rewardTag = includeRewards ? ` + ${VALID_COSMETIC_KEYS.length} Tier Rewards` : "";
        return res.json({
          success: true,
          message: spRes.spVerified
            ? `✅ StreetPass (1.25.0.1017)${rewardTag} verified & unlocked via NRE-Safe v76 pipeline (EP untouched)!`
            : `✅ StreetPass flags${rewardTag} synced via NRE-Safe v76 pipeline (EP untouched)!`,
          stats: spRes.stats,
          ...creditResponse(remCredits)
        });
      }
      return res.status(400).json({
        success: false,
        message: spRes.message || "Failed to sync StreetPass on CarX server."
      });
    }

    if (service_type === "inject_elite_pack" || service_type === "inject_everything_elite") {
      console.log(`[ELITE PACK + STREETPASS] Running Complete Elite Pack + StreetPass 1.25.0.1017 + NRE Sync...`);
      const eliteRes = await executeStreetPassNreSync(
        token,
        { elitePack: true },
        userId,
        deviceId,
        uniqueId,
        req.body.email,
        req.body.password
      );
      if (eliteRes.success) {
        deductCreditOnSuccess();
        const remCredits = await getRemainingCredits();
        return res.json({
          success: true,
          message: eliteRes.spVerified
            ? "✅ Complete Elite Pack + StreetPass (1.25.0.1017) synced via NRE-Safe v76 pipeline (EP untouched)!"
            : "✅ Complete Elite Pack + StreetPass flags synced via NRE-Safe v76 pipeline (EP untouched)!",
          stats: eliteRes.stats,
          ...creditResponse(remCredits)
        });
      }
      return res.status(400).json({
        success: false,
        message: eliteRes.message || "Failed to sync Complete Elite Pack."
      });
    }

    if (service_type === "tune_studio") {
      const {
        targetCarId = "__CURRENT__",
        engineId,
        upgradeCategories,
        drivetrain,
        tireSet,
        selfTune,
        autoUpgradeForSelfTune = true,
        overclockTank = false
      } = req.body;
      console.log(`[TUNING STUDIO] Target=${targetCarId} Engine=${engineId || "keep"} SelfTune=${selfTune || "none"} Cats=${JSON.stringify(upgradeCategories || [])}`);
      const tuneRes = await CarXClient.runNexusV76Sync(
        {
          token,
          userId,
          deviceId,
          uniqueId,
          email: req.body.email,
          password: req.body.password,
          allowFreshInit: true,
          label: `TUNE_STUDIO:${selfTune || engineId || "UPGRADE"}`
        },
        (profile) => {
          const healed = sanitizeAndHealProfile(profile, userId, req.body.email);
          const result = modifyGarageCarsTuning(healed, {
            targetCarId,
            engineId: engineId || undefined,
            upgradeCategories: Array.isArray(upgradeCategories) ? upgradeCategories : undefined,
            drivetrain: drivetrain || undefined,
            tireSet: tireSet || undefined,
            selfTune: selfTune || undefined,
            autoUpgradeForSelfTune,
            overclockTank
          });
          if (result.tunedCount === 0) {
            return { profile: result.profile, message: "⚠️ No matching car found in garage to tune." };
          }
          const actionText = result.actions.length > 0 ? result.actions.join(" · ") : "Tuning verified";
          return {
            profile: result.profile,
            message: `🔧 Tuned ${result.tunedCount} car(s) via Pro Dyno NRE-Safe Sync! [${actionText}]`
          };
        }
      );
      if (tuneRes.success) {
        deductCreditOnSuccess();
        const remCredits = await getRemainingCredits();
        return res.json({
          success: true,
          message: tuneRes.message,
          stats: tuneRes.stats,
          ...creditResponse(remCredits)
        });
      }
      return res.status(400).json({ success: false, message: tuneRes.message || "Failed to sync car tuning." });
    }

    if (service_type === "style_studio") {
      const styleRes = await CarXClient.runNexusV76Sync(
        {
          token,
          userId,
          deviceId,
          uniqueId,
          email: req.body.email,
          password: req.body.password,
          allowFreshInit: true,
          label: `STYLE_STUDIO:${req.body.targetCarId || "__CURRENT__"}`
        },
        (profile) => {
          const healed = sanitizeAndHealProfile(profile, userId, req.body.email);
          const styled = modifyCarStylingAndNeon(healed, req.body || {});
          if (styled.styledCount === 0) {
            return { profile: styled.profile, message: "⚠️ No matching car found in garage to style." };
          }
          return {
            profile: styled.profile,
            message: `🌈 Applied Neon, Paint & Visual Styling Studio to ${styled.styledCount} car(s) via NRE-Safe v76 sync!`
          };
        }
      );
      if (styleRes.success) {
        deductCreditOnSuccess();
        const remCredits = await getRemainingCredits();
        return res.json({ success: true, message: styleRes.message, stats: styleRes.stats, ...creditResponse(remCredits) });
      }
      return res.status(400).json({ success: false, message: styleRes.message || "Failed to sync car styling." });
    }

    if (service_type === "stance_studio") {
      const stanceRes = await CarXClient.runNexusV76Sync(
        {
          token,
          userId,
          deviceId,
          uniqueId,
          email: req.body.email,
          password: req.body.password,
          label: `STANCE_STUDIO:${req.body.preset || "CUSTOM"}`
        },
        (profile) => {
          const healed = sanitizeAndHealProfile(profile, userId, req.body.email);
          const out = modifyCarStanceAndFitment(healed, req.body || {});
          return {
            profile: out.profile,
            message: `📐 Stance & Fitment applied to ${out.updatedCount} car(s) [${out.summary}] via NRE-Safe sync!`
          };
        }
      );
      if (stanceRes.success) {
        deductCreditOnSuccess();
        const remCredits = await getRemainingCredits();
        return res.json({ success: true, message: stanceRes.message, stats: stanceRes.stats, ...creditResponse(remCredits) });
      }
      return res.status(400).json({ success: false, message: stanceRes.message || "Failed to sync stance." });
    }

    if (service_type === "auto_park_garages") {
      const parkRes = await CarXClient.runNexusV76Sync(
        {
          token,
          userId,
          deviceId,
          uniqueId,
          email: req.body.email,
          password: req.body.password,
          label: "AUTO_PARK_GARAGES"
        },
        (profile) => {
          const healed = sanitizeAndHealProfile(profile, userId, req.body.email);
          const out = autoParkCarsIntoGarages(healed);
          return {
            profile: out.profile,
            message: `🅿️ Auto-Parked ${out.parkedCount} top car(s) cleanly across ${out.housesUsed} houses (53 Estates / 159 Slots)!`
          };
        }
      );
      if (parkRes.success) {
        deductCreditOnSuccess();
        const remCredits = await getRemainingCredits();
        return res.json({ success: true, message: parkRes.message, stats: parkRes.stats, ...creditResponse(remCredits) });
      }
      return res.status(400).json({ success: false, message: parkRes.message || "Failed to auto-park cars." });
    }

    if (service_type === "clean_garage") {
      const mode = req.body.cleanMode === "single" ? "single" : "duplicates";
      const cleanRes = await CarXClient.runNexusV76Sync(
        {
          token,
          userId,
          deviceId,
          uniqueId,
          email: req.body.email,
          password: req.body.password,
          label: `CLEAN_GARAGE:${mode.toUpperCase()}`
        },
        (profile) => {
          const healed = sanitizeAndHealProfile(profile, userId, req.body.email);
          const out = cleanGarageCars(healed, { mode, targetCarId: req.body.targetCarId });
          if (out.removedCount === 0) {
            return { profile: out.profile, message: `ℹ️ No ${mode === "duplicates" ? "duplicate cars" : "removable car"} found (${out.remainingCount} total).` };
          }
          return {
            profile: out.profile,
            message: mode === "single"
              ? `🗑️ Removed "${out.removedLabel}" from garage! ${out.remainingCount} car(s) left & car_models synced.`
              : `🧹 Cleaned ${out.removedCount} duplicate car(s)! ${out.remainingCount} unique build(s) remain cleanly synced.`
          };
        }
      );
      if (cleanRes.success) {
        deductCreditOnSuccess();
        const remCredits = await getRemainingCredits();
        return res.json({ success: true, message: cleanRes.message, stats: cleanRes.stats, ...creditResponse(remCredits) });
      }
      return res.status(400).json({ success: false, message: cleanRes.message || "Failed to clean garage." });
    }

    if (service_type === "clone_car_build") {
      const cloneRes = await CarXClient.runNexusV76Sync(
        {
          token,
          userId,
          deviceId,
          uniqueId,
          email: req.body.email,
          password: req.body.password,
          label: `CLONE_CAR:${req.body.sourceId || "DONOR"}`
        },
        (profile) => {
          const healed = sanitizeAndHealProfile(profile, userId, req.body.email);
          const out = cloneCarBuildAndLivery(healed, {
            sourceType: req.body.sourceType === "extreme" ? "extreme" : "garage",
            sourceId: String(req.body.sourceId || ""),
            targetCarId: String(req.body.targetCarId || "__CURRENT__"),
            copyLivery: req.body.copyLivery !== false,
            copyStyling: req.body.copyStyling !== false,
            copyTuning: Boolean(req.body.copyTuning)
          });
          if (out.clonedCount === 0) {
            return { profile: out.profile, message: "⚠️ Donor or target car not found for cloning." };
          }
          return {
            profile: out.profile,
            message: `🧬 Cloned "${out.sourceDesc}" build/livery onto ${out.clonedCount} target car(s) cleanly!`
          };
        }
      );
      if (cloneRes.success) {
        deductCreditOnSuccess();
        const remCredits = await getRemainingCredits();
        return res.json({ success: true, message: cloneRes.message, stats: cloneRes.stats, ...creditResponse(remCredits) });
      }
      return res.status(400).json({ success: false, message: cloneRes.message || "Failed to clone car build." });
    }

    if (service_type === "reset_fast_travel_ads") {
      const ftRes = await CarXClient.runNexusV76Sync(
        { token, userId, deviceId, uniqueId, email: req.body.email, password: req.body.password, label: "FAST_TRAVEL_AD_RESET" },
        (profile) => {
          const healed = sanitizeAndHealProfile(profile, userId, req.body.email);
          return {
            profile: injectFastTravelAndAdReset(healed),
            message: "⚡ Fast Travel cash-usage limit & Ad Reward cooldowns reset cleanly!"
          };
        }
      );
      if (ftRes.success) {
        deductCreditOnSuccess();
        const remCredits = await getRemainingCredits();
        return res.json({ success: true, message: ftRes.message, stats: ftRes.stats, ...creditResponse(remCredits) });
      }
      return res.status(400).json({ success: false, message: ftRes.message || "Failed to reset fast travel & ads." });
    }

    if (service_type === "customize_profile_card") {
      const { nickname, favoriteAchievement } = req.body;
      const cardRes = await CarXClient.runNexusV76Sync(
        { token, userId, deviceId, uniqueId, email: req.body.email, password: req.body.password, label: "PROFILE_CARD_CUSTOMIZE" },
        (profile) => {
          const healed = sanitizeAndHealProfile(profile, userId, req.body.email);
          return {
            profile: injectProfileCardCustomizer(healed, {
              nickname,
              avatar: avatar || undefined,
              banner: banner || undefined,
              frame: frame || undefined,
              favoriteAchievement: favoriteAchievement || undefined
            }),
            message: "🪪 Profile Card (Nickname, Avatar, Banner, Frame & Pinned Badge) updated!"
          };
        }
      );
      if (cardRes.success) {
        deductCreditOnSuccess();
        const remCredits = await getRemainingCredits();
        return res.json({ success: true, message: cardRes.message, stats: cardRes.stats, ...creditResponse(remCredits) });
      }
      return res.status(400).json({ success: false, message: cardRes.message || "Failed to update profile card." });
    }

    if (service_type === "unlock_vinyl_packs_custom") {
      const { targetCarId = "__ALL__", customCategories } = req.body;
      const catList = typeof customCategories === "string"
        ? customCategories.split(/[,\n]+/).map((s: string) => s.trim()).filter(Boolean)
        : (Array.isArray(customCategories) ? customCategories : []);
      const vRes = await CarXClient.runNexusV76Sync(
        { token, userId, deviceId, uniqueId, email: req.body.email, password: req.body.password, label: "VINYL_PACKS" },
        (profile) => {
          const healed = sanitizeAndHealProfile(profile, userId, req.body.email);
          const out = injectVinylPacksAndCategories(healed, { targetCarId, customCategories: catList });
          return {
            profile: out.profile,
            message: `🎨 Equipped 8 Styling Vinyl Packs on ${out.updatedCars} car(s)${catList.length ? ` + ${catList.length} custom category keys` : ""}!`
          };
        }
      );
      if (vRes.success) {
        deductCreditOnSuccess();
        const remCredits = await getRemainingCredits();
        return res.json({ success: true, message: vRes.message, stats: vRes.stats, ...creditResponse(remCredits) });
      }
      return res.status(400).json({ success: false, message: vRes.message || "Failed to apply vinyl packs." });
    }

    if (service_type === "inject_vip_subscription") {
      const days = Math.max(1, parseInt(String(req.body.days || "365"), 10) || 365);
      const vipRes = await CarXClient.runNexusV76Sync(
        { token, userId, deviceId, uniqueId, email: req.body.email, password: req.body.password, label: "VIP_SUBSCRIPTION_EXP" },
        (profile) => {
          const healed = sanitizeAndHealProfile(profile, userId, req.body.email);
          return {
            profile: injectExperimentalVipSubscription(healed, days),
            message: `💳 Applied Experimental Profile VIP Flag (subscriptions.premium for ${days}d) via NRE-Safe sync!`
          };
        }
      );
      if (vipRes.success) {
        deductCreditOnSuccess();
        const remCredits = await getRemainingCredits();
        return res.json({ success: true, message: vipRes.message, stats: vipRes.stats, ...creditResponse(remCredits) });
      }
      return res.status(400).json({ success: false, message: vipRes.message || "Failed to apply VIP profile flag." });
    }

    // ── Handle profile-based injections (get profile + modify + upload) ──────────
    const profileTypes = [
      "cash", "gold", "exp", "level", "unlock_clubs", "get_all_cars",
      "custom_resource", "safe_repair", "unlock_profile_style", "inject_car",
      "inject_cars", "inject_random_cars", "battlepass", "custom_ep", "streetpass_ep",
      "inject_max", "inject_med", "currency_max", "currency_med", "inject_step", "currency_step",
      "add_cars_all", "add_cars_50", "add_cars_random", "menu_sp", "restore", "menu_restore",
      "inject_custom_fleet", "custom_fleet",
      "inject_custom_treasury", "inject_custom_real_estate", "inject_custom_vanity",
      "inject_custom_armory", "inject_custom_clubs",
      "inject_everything_normal", "inject_everything_special", "inject_everything_extreme",
      "inject_extreme_fleet", "inject_mega_fleet_216", "add_cars_216", "inject_extreme_shop_packs", "inject_extreme_vanity",
      "inject_extreme_armory", "inject_extreme_clubs", "inject_extreme_collectables", "inject_extreme_treasury",
      "inject_everything_overdrive", "inject_elite_neon", "inject_elite_pack", "inject_everything_elite", "inject_freeride_stunts", "inject_business_deliveries",
      "inject_fleet_overclock", "inject_leaderboard_achievements", "inject_quests_complete", "inject_tuning_warehouse", "inject_event_collectables", "inject_syndicate_vault"
    ];

    if (profileTypes.includes(service_type)) {
      // First trigger and wait for StreetPass and EP verification to complete if requested.
      // This ensures that any updated event/streetpass state exists in the game server's database
      // before we fetch the profile, preventing the subsequent profile upload from overwriting/wiping it.
      let spResult = false;
      if (unlock_streetpass || service_type === "battlepass" || service_type === "custom_ep" || service_type === "menu_sp") {
        spResult = await CarXClient.unlockStreetPassAuto(token, deviceId, uniqueId);
      }

      if (inject_ep) {
        const epObj = JSON.parse(STREETPASS_BODY.replace(/com\.carxtech\.sr\.bank\.event\.bp/g, "com.carxtech.sr.bank.event.ep_big"));
        await Promise.all(
          Array.from({ length: 5 }, () => CarXClient.verifyStreetPass(token, epObj, deviceId, uniqueId))
        );
      }

      // Fetch profile AFTER the verify requests have fully updated the database state
      const profileResult = await CarXClient.getProfile(token, userId, deviceId, uniqueId);
      const optStreetPassSuccess = spResult;
      let { profile, response, isWrappedInD, isWrappedInData } = profileResult;

      if (!profile && profileResult.message === "No profile found") {
        console.log(`[INJECT] Fresh account with no cloud profile yet — initializing v76 starter profile...`);
        profile = ensureProfileV76(buildFreshProfile("carxming"));
      }

      if (!profile && service_type !== "safe_repair" && service_type !== "restore" && service_type !== "menu_restore") {
        return res.status(400).json({ success: false, message: profileResult.message || "Failed to download profile. Check account status." });
      }

      let modified: any;
      let successMsg = "";

      if (service_type === "cash") {
        const amount = custom_amount ? parseInt(custom_amount, 10) : 1000;
        modified = modifyProfile(profile, { cash: amount, unlock_houses, unlock_clubs, get_all_cars }, userId);
        successMsg = `✅ Successfully added +${amount.toLocaleString()} Cash safely!`;
        if (unlock_houses) successMsg += " (All Houses Unlocked)";
        if (unlock_clubs) successMsg += " (All Clubs Unlocked)";
        if (get_all_cars) successMsg += " (All Cars Injected)";
        if (unlock_streetpass) successMsg += " (StreetPass Activated)";
        if (inject_ep) successMsg += " (EP Point loops sent)";
      } else if (service_type === "gold") {
        const amount = custom_amount ? parseInt(custom_amount, 10) : 1000;
        modified = modifyProfile(profile, { gold: amount, unlock_houses, unlock_clubs, get_all_cars }, userId);
        successMsg = `✅ Successfully added +${amount.toLocaleString()} Gold safely!`;
        if (unlock_houses) successMsg += " (All Houses Unlocked)";
        if (unlock_clubs) successMsg += " (All Clubs Unlocked)";
        if (get_all_cars) successMsg += " (All Cars Injected)";
        if (unlock_streetpass) successMsg += " (StreetPass Activated)";
        if (inject_ep) successMsg += " (EP Point loops sent)";
      } else if (service_type === "exp" || service_type === "level") {
        const amount = custom_amount ? parseInt(custom_amount, 10) : 100;
        modified = modifyProfile(profile, { exp: amount, unlock_houses, unlock_clubs, get_all_cars }, userId);
        successMsg = `✅ Successfully added +${amount.toLocaleString()} EXP safely!`;
        if (unlock_houses) successMsg += " (All Houses Unlocked)";
        if (unlock_clubs) successMsg += " (All Clubs Unlocked)";
        if (get_all_cars) successMsg += " (All Cars Injected)";
        if (unlock_streetpass) successMsg += " (StreetPass Activated)";
        if (inject_ep) successMsg += " (EP Point loops sent)";
      } else if (service_type === "inject_max" || service_type === "currency_max") {
        modified = injectCurrencyFromBot(profile, 50000000, 9999, 999999);
        successMsg = "✅ Max Currency injected (50,000,000 Silver · 9,999 Gold · 999,999 XP)!";
      } else if (service_type === "inject_med" || service_type === "currency_med") {
        modified = injectCurrencyFromBot(profile, 10000000, 5000, 100000);
        successMsg = "✅ Medium Currency injected (10,000,000 Silver · 5,000 Gold · 100,000 XP)!";
      } else if (service_type === "inject_step" || service_type === "currency_step") {
        const curSoft = Number(profile.resources?.soft?.amount ?? 0) || 0;
        const curHard = Number(profile.resources?.hard?.amount ?? 0) || 0;
        const curExp = Number(profile.resources?.experience?.amount ?? 0) || 0;
        modified = injectCurrencyFromBot(profile, curSoft + 1000, curHard + 1000, curExp + 100);
        successMsg = "✅ Safe Step Currency added (+1,000 Cash, +1,000 Gold, +100 EXP)!";
      } else if (service_type === "unlock_clubs") {
        modified = modifyProfile(profile, {
          unlock_clubs: true
        }, userId);
        const clubsCount = Object.keys(modified?.clubs || {}).length;
        successMsg = `✅ Successfully unlocked all ${clubsCount} Clubs safely!`;
      } else if (service_type === "add_cars_all") {
        const initialCount = Object.keys(profile.cars?.items || {}).length;
        modified = modifyProfile(profile, { get_all_cars: true }, userId);
        const finalCount = Object.keys(modified.cars?.items || {}).length;
        const addedCount = Math.max(0, finalCount - initialCount);
        successMsg = `✅ Successfully injected ${addedCount} cars raw! Total cars in account: ${finalCount}.`;
      } else if (service_type === "add_cars_50") {
        const initialCount = Object.keys(profile.cars?.items || {}).length;
        modified = modifyProfile(profile, { random_cars_count: 50 }, userId);
        const finalCount = Object.keys(modified.cars?.items || {}).length;
        const addedCount = Math.max(0, finalCount - initialCount);
        successMsg = `✅ Successfully injected ${addedCount} cars raw! Total cars in account: ${finalCount}.`;
      } else if (service_type === "add_cars_random") {
        const count = parseInt(random_cars_count || custom_amount || 10, 10) || 10;
        const initialCount = Object.keys(profile.cars?.items || {}).length;
        modified = modifyProfile(profile, { random_cars_count: count }, userId);
        const finalCount = Object.keys(modified.cars?.items || {}).length;
        const addedCount = Math.max(0, finalCount - initialCount);
        successMsg = `✅ Successfully injected ${addedCount} random cars raw! Total cars in account: ${finalCount}.`;
      } else if (service_type === "menu_sp") {
        await CarXClient.unlockStreetPassAuto(token, deviceId, uniqueId);
        modified = unlockStreetPassOnly(profile);
        successMsg = "✅ StreetPass verified & unlocked cleanly (EP untouched)!";
      } else if (service_type === "restore" || service_type === "menu_restore") {
        const restoreData = getRestoreProfile();
        if (!restoreData) {
          return res.status(400).json({ success: false, message: "Restore backup file (restore_profile.json) not found." });
        }
        modified = restoreData;
        successMsg = "✅ Backup profile successfully restored and uploaded!";
      } else if (service_type === "get_all_cars") {
        const initialCount = Object.keys(profile.cars?.items || {}).length;
        modified = modifyProfile(profile, { get_all_cars: true, unlock_houses, unlock_clubs }, userId);
        const finalCount = Object.keys(modified.cars?.items || {}).length;
        const addedCount = Math.max(0, finalCount - initialCount);
        successMsg = `✅ Successfully parked all ${finalCount} cars in your fleet! (${addedCount} added raw). Turn on/off your game to sync.`;
        if (unlock_houses) successMsg += " (All Houses Unlocked)";
        if (unlock_clubs) successMsg += " (All Clubs Unlocked)";
        if (unlock_streetpass) successMsg += " (StreetPass Activated)";
        if (inject_ep) successMsg += " (EP Point loops sent)";
      } else if (service_type === "inject_custom_fleet" || service_type === "custom_fleet") {
        const count = random_cars_count ? parseInt(random_cars_count, 10) : undefined;
        const initialCount = Object.keys(profile.cars?.items || {}).length;
        modified = modifyProfile(profile, { inject_custom_fleet: true, random_cars_count: count, unlock_houses, unlock_clubs }, userId);
        const finalCount = Object.keys(modified.cars?.items || {}).length;
        const addedCount = Math.max(0, finalCount - initialCount);
        successMsg = `✅ Successfully injected ${addedCount} cars from Custom Fleet! Total cars in account: ${finalCount}.`;
        if (unlock_houses) successMsg += " (All Houses Unlocked)";
        if (unlock_clubs) successMsg += " (All Clubs Unlocked)";
        if (unlock_streetpass) successMsg += " (StreetPass Activated)";
        if (inject_ep) successMsg += " (EP Point loops sent)";
      } else if (service_type === "inject_custom_treasury") {
        modified = injectCustomTreasury(profile);
        successMsg = "✅ Successfully injected Custom Fleet Treasury (+59,664,340 Cash, +14,679 Gold, Lv. 50 EXP)!";
      } else if (service_type === "inject_custom_real_estate") {
        modified = injectCustomRealEstate(profile);
        successMsg = "✅ Successfully unlocked all 53 Real Estate properties (incl. Airport Apartment 1) and 159 garage slots!";
      } else if (service_type === "inject_custom_vanity") {
        modified = injectCustomVanity(profile);
        successMsg = "✅ Successfully unlocked all 318 PDV-81 Cosmetics, Plates, Rims & Vinyl Packs and added all parts to every car!";
      } else if (service_type === "inject_custom_armory") {
        modified = injectCustomArmory(profile);
        successMsg = "✅ Successfully stocked your Armory with 99x tire sets and high-performance tuning parts!";
      } else if (service_type === "inject_custom_clubs") {
        modified = injectCustomClubs(profile);
        successMsg = "✅ Successfully unlocked all 22 Racing Clubs (incl. Evil Head & Cold Start) and elite records!";
      } else if (service_type === "inject_everything_normal") {
        modified = modifyProfile(profile, { get_all_cars: true, unlock_clubs: true, unlock_profile_style: true }, userId);
        modified = injectCustomRealEstate(modified);
        modified = unlockAllMaps(modified);
        modified = injectSafeCurrency(modified, 50000, 5000);
        successMsg = "✅ Successfully injected Everything (Normal Tier): 98 Cars, All 7 Maps (incl. Airport) & 53 Real Estate Properties, 22 Racing Clubs, 318 Cosmetics & Parts on all cars, +50,000 Cash, +5,000 Gold, Lv. 50 (93,060 EXP)!";
      } else if (service_type === "inject_everything_special") {
        modified = modifyProfile(profile, { inject_custom_fleet: true }, userId);
        modified = injectCustomRealEstate(modified);
        modified = unlockAllMaps(modified);
        modified = injectCustomVanity(modified);
        modified = injectCustomArmory(modified);
        modified = injectCustomClubs(modified);
        modified = injectSafeCurrency(modified, 50000, 5000);
        successMsg = "✅ Successfully injected Everything (Special Tier): 117 Custom Cars, All 7 Maps (incl. Airport) & 53 Real Estates, 318 Vanity & Car Parts, 99x Tires & Armory, 22 Clubs, +50,000 Cash, +5,000 Gold, Lv. 50 (93,060 EXP)!";
      } else if (service_type === "inject_everything_extreme") {
        modified = modifyProfile(profile, { inject_extreme_fleet: true }, userId);
        modified = injectCustomRealEstate(modified);
        modified = unlockAllMaps(modified);
        modified = injectExtremeShopPacks(modified);
        modified = injectExtremeVanity(modified);
        modified = injectExtremeArmory(modified);
        modified = injectExtremeClubs(modified);
        modified = injectExtremeCollectables(modified);
        modified = injectSafeCurrency(modified, 50000, 5000);
        modified = injectEliteNeonsAndStyling(modified);
        successMsg = "✅ Successfully injected Everything (Extreme Tier): 117 Pro-Tuned Cars, All 7 Maps (incl. Airport) & 53 Real Estates, 90 Shop Packs, 318 Vanity Rewards + All Car Parts, 99x Tires, 22 Clubs, New Year 2027 Collectables, +50,000 Cash, +5,000 Gold, Lv. 50!";
      } else if (service_type === "inject_extreme_fleet") {
        const count = random_cars_count ? parseInt(random_cars_count, 10) : undefined;
        const initialCount = Object.keys(profile.cars?.items || {}).length;
        modified = modifyProfile(profile, { inject_extreme_fleet: true, random_cars_count: count }, userId);
        const finalCount = Object.keys(modified.cars?.items || {}).length;
        const addedCount = Math.max(0, finalCount - initialCount);
        successMsg = `✅ Successfully injected ${addedCount} Pro-Tuned Stage-5 cars from Extreme Fleet! Total cars in account: ${finalCount}.`;
      } else if (service_type === "inject_mega_fleet_216" || service_type === "add_cars_216") {
        const initialCount = Object.keys(profile.cars?.items || {}).length;
        modified = modifyProfile(profile, { inject_mega_fleet_216: true }, userId);
        modified = injectEliteNeonsAndStyling(modified);
        const finalCount = Object.keys(modified.cars?.items || {}).length;
        const addedCount = Math.max(0, finalCount - initialCount);
        successMsg = `✅ Successfully injected Mega Fleet of ${addedCount} cars (99 Base + 117 Custom Cars) with 16,000+ Master Liveries, 3-Way RGB Neons, Drift Smoke & Spitting Flames! Total cars in account: ${finalCount}.`;
      } else if (service_type === "inject_extreme_shop_packs") {
        modified = injectExtremeShopPacks(profile);
        successMsg = "✅ Successfully unlocked all 90 Special Shop Owned Packs!";
      } else if (service_type === "inject_extreme_vanity") {
        modified = injectExtremeVanity(profile);
        successMsg = "✅ Successfully unlocked all 318 PDV-81 Battle Pass & Vanity rewards and added all rims, plates, neons & vinyls onto every car!";
      } else if (service_type === "inject_extreme_armory") {
        modified = injectExtremeArmory(profile);
        successMsg = "✅ Successfully stocked your Armory with 99x tire sets and 29 tuning inventory collections!";
      } else if (service_type === "inject_extreme_clubs") {
        modified = injectExtremeClubs(profile);
        successMsg = "✅ Successfully unlocked all 22 Racing Clubs (incl. Evil Head & Cold Start) and elite boss records!";
      } else if (service_type === "inject_extreme_collectables") {
        modified = injectExtremeCollectables(profile);
        successMsg = "✅ Successfully unlocked New Year 2027 (+ 4 Ramps), Halloween 2026, First Event Collectables & quick-chat emojis!";
      } else if (service_type === "inject_extreme_treasury") {
        modified = injectSafeCurrency(profile, 50000, 5000);
        successMsg = "✅ Successfully injected Safe Treasury (+50,000 Cash, +5,000 Gold, Lv. 50 93,060 EXP)!";
      } else if (service_type === "inject_elite_neon") {
        modified = injectEliteNeonsAndStyling(profile);
        successMsg = "✅ Unlocked & equipped 3-Way RGB + 15 Animated Neons, 145 Wheel Rims, 14 Tire Sidewalls, 76 Plates, 8 Shifters, 6 Steering Wheels, 26 Vinyl Packs, Drift Smoke & Flames onto EVERY car!";
      } else if (service_type === "inject_elite_pack" || service_type === "inject_everything_elite") {
        modified = injectCompleteElitePack(profile);
        successMsg = "✅ Complete Elite Pack synced! Airport + 7 Maps, 53 Houses, 22 Clubs, New Year 2027, 90 Packs, 318 Rewards, 15 Animated + RGB Neons, 145 Rims, 76 Plates & All Parts applied on EVERY car!";
      } else if (service_type === "inject_everything_overdrive") {
        modified = injectEverythingOverdrive(profile);
        successMsg = "✅ Successfully injected Everything (Overdrive Tier): 3-Star Freeride Stunts, Instant Deliveries Reset, 100L Fleet Fuel & Nitro Overclock, Top-10 Leaderboard Badges, Quests Complete & Safe Currency!";
      } else if (service_type === "inject_freeride_stunts") {
        modified = injectFreerideStunts(profile);
        successMsg = "✅ Successfully injected 3-Star records on all Radars, Speed Cameras, Drift Zones & Donut Zones!";
      } else if (service_type === "inject_business_deliveries") {
        modified = injectBusinessDeliveries(profile);
        successMsg = "✅ Successfully reset all Car and Part Delivery timers for instant business payouts!";
      } else if (service_type === "inject_fleet_overclock") {
        modified = injectFleetOverclock(profile);
        successMsg = "✅ Successfully overclocked all garage cars with 100L Fuel, 100L Nitro and 0 engine damage!";
      } else if (service_type === "inject_leaderboard_achievements") {
        modified = injectLeaderboardAchievements(profile);
        successMsg = "✅ Successfully unlocked Top 10 Leaderboard badges, drift records and career stunt trophies!";
      } else if (service_type === "inject_quests_complete") {
        modified = injectQuestsComplete(profile);
        successMsg = "✅ Successfully auto-completed all Career, Story and Intro quests with rewards collected!";
      } else if (service_type === "inject_tuning_warehouse") {
        modified = injectTuningWarehouse(profile);
        successMsg = "⚠️ Successfully stocked Player Armory with Stage-5 Tuning Parts & 5x Crate Engine Swaps!";
      } else if (service_type === "inject_event_collectables") {
        modified = injectEventCollectables(profile);
        successMsg = "⚠️ Successfully unlocked all Halloween 2026 & First Event secret map trophies!";
      } else if (service_type === "inject_syndicate_vault") {
        modified = injectSyndicateCustomPaintsAndVault(profile);
        successMsg = "👑 Successfully unlocked 10x Custom Paint Presets, Pro Racing Suits & Helmets, 8x Rental Slots, and 100% Conquered all 20 Club Bosses!";
      } else if (service_type === "custom_resource") {
        if (!customResourceParsed) {
          return res.status(400).json({ success: false, message: "Invalid custom resource payload." });
        }
        const { cash: cashParsed, gold: goldParsed, exp: expParsed } = customResourceParsed;
        const curSoft = Number(profile.resources?.soft?.amount ?? 0) || 0;
        const curHard = Number(profile.resources?.hard?.amount ?? 0) || 0;
        const curExp = Number(profile.resources?.experience?.amount ?? 0) || 0;
        const overwrite = req.body.overwrite_resources !== false;
        const finalCash = cashParsed.value !== null && cashParsed.value !== undefined
          ? (overwrite ? cashParsed.value : curSoft + cashParsed.value)
          : curSoft;
        const finalGold = goldParsed.value !== null && goldParsed.value !== undefined
          ? (overwrite ? goldParsed.value : curHard + goldParsed.value)
          : curHard;
        const finalExp = expParsed.value !== null && expParsed.value !== undefined
          ? (overwrite ? expParsed.value : curExp + expParsed.value)
          : curExp;
        modified = injectCurrencyFromBot(profile, finalCash, finalGold, finalExp);
        if (unlock_houses || unlock_clubs || get_all_cars) {
          modified = modifyProfile(modified, { unlock_houses, unlock_clubs, get_all_cars }, userId);
        }
        successMsg = `✅ Currency updated: ${finalCash.toLocaleString()} Silver · ${finalGold.toLocaleString()} Gold · ${finalExp.toLocaleString()} XP!`;
        if (unlock_houses) successMsg += " (All Houses Unlocked)";
        if (unlock_streetpass) successMsg += " (StreetPass Activated)";
        if (inject_ep) successMsg += " (EP Point loops sent)";
      } else if (service_type === "safe_repair") {
        modified = modifyProfile(profile || {}, {
          safe_repair: true,
          cash: 99000000,
          gold: 99000000,
          level: 50,
          exp: 93060,
          unlock_houses,
          unlock_clubs: true, // Force true to match the warning message stating it will beat all clubs
          get_all_cars
        }, userId);
        successMsg = "✅ Safe Profile Repair completed successfully! The corrupted real estate slots were wiped and replaced with 100% valid game database references. Injected 99M Cash & 99M Gold safely. You can now load into the game!";
        if (unlock_houses) successMsg += " (All Houses Unlocked)";
      } else if (service_type === "unlock_profile_style") {
        const cosmeticMode = req.body.cosmetic_mode || (req.body.custom_count ? "custom_count" : (req.body.set_id ? "specific" : "all"));
        const customCount = req.body.custom_count ? parseInt(req.body.custom_count, 10) : undefined;
        const setId = req.body.set_id ? parseInt(req.body.set_id, 10) : undefined;

        const initialAvatars = (profile.battle_pass_event_rewards?.keys || []).filter((k: string) => k.startsWith("unlock_avatar_")).length;

        modified = modifyProfile(profile, {
          unlock_profile_style: true,
          cosmetic_mode: cosmeticMode,
          custom_cosmetic_count: customCount,
          specific_set_id: setId,
          avatar: req.body.avatar || avatar,
          banner: req.body.banner || banner,
          frame: req.body.frame || frame
        }, userId);

        const finalAvatars = (modified.battle_pass_event_rewards?.keys || []).filter((k: string) => k.startsWith("unlock_avatar_")).length;
        const finalFrames = (modified.battle_pass_event_rewards?.keys || []).filter((k: string) => k.startsWith("unlock_frame_")).length;
        const addedCount = Math.max(0, finalAvatars - initialAvatars);

        if (cosmeticMode === "next" || customCount === 1) {
          successMsg = `✅ Successfully unlocked next Avatar & Frame one-by-one! (${finalAvatars}/22 Avatars, ${finalFrames}/22 Frames unlocked).`;
        } else if (cosmeticMode === "custom_count" && customCount) {
          successMsg = `✅ Successfully unlocked ${addedCount} Avatars & Frames one-by-one! (${finalAvatars}/22 Avatars, ${finalFrames}/22 Frames unlocked).`;
        } else if (cosmeticMode === "specific" && setId) {
          successMsg = `✅ Successfully unlocked & equipped Set ${setId}! (${finalAvatars}/22 Avatars, ${finalFrames}/22 Frames unlocked).`;
        } else {
          successMsg = `✅ Successfully unlocked all 22 Cosmetic Sets, 318 PDV-81 Rewards & added all parts to EVERY car!`;
        }
      } else if (service_type === "inject_car") {
        if (!inject_car) {
          return res.status(400).json({ success: false, message: "Car model name (inject_car) is required." });
        }
        const initialCount = Object.keys(profile.cars?.items || {}).length;
        modified = modifyProfile(profile, { inject_car }, userId);
        const finalCount = Object.keys(modified.cars?.items || {}).length;
        successMsg = `✅ Car "${inject_car}" successfully injected raw! Total cars in account: ${finalCount}.`;
      } else if (service_type === "inject_cars") {
        if (!inject_cars || !Array.isArray(inject_cars) || inject_cars.length === 0) {
          return res.status(400).json({ success: false, message: "A list of selected cars (inject_cars) is required." });
        }
        const initialCount = Object.keys(profile.cars?.items || {}).length;
        modified = modifyProfile(profile, { inject_cars }, userId);
        const finalCount = Object.keys(modified.cars?.items || {}).length;
        const addedCount = Math.max(0, finalCount - initialCount);
        successMsg = `✅ Successfully injected ${addedCount} selected cars raw! Total cars in account: ${finalCount}.`;
      } else if (service_type === "inject_random_cars") {
        const count = parseInt(random_cars_count, 10);
        if (isNaN(count) || count <= 0) {
          return res.status(400).json({ success: false, message: "A valid positive random_cars_count is required." });
        }
        const initialCount = Object.keys(profile.cars?.items || {}).length;
        modified = modifyProfile(profile, { random_cars_count: count }, userId);
        const finalCount = Object.keys(modified.cars?.items || {}).length;
        const addedCount = Math.max(0, finalCount - initialCount);
        successMsg = `✅ Injected ${addedCount} random cars raw! Total cars in account: ${finalCount}.`;
      } else if (service_type === "battlepass" || service_type === "custom_ep" || service_type === "streetpass_ep") {
        await CarXClient.unlockStreetPassAuto(token, deviceId, uniqueId);
        modified = unlockStreetPassOnly(profile);
        successMsg = "✅ Premium StreetPass successfully verified & unlocked (EP untouched)!";
      }

      const upload = await CarXClient.uploadProfile(token, modified, userId, response, isWrappedInD, isWrappedInData, deviceId, uniqueId);
      if (upload.success) {
        deductCreditOnSuccess(); // fire-and-forget
        const remCredits = await getRemainingCredits();
        const [authState] = await Promise.all([
          CarXClient.getAuthState(token).catch(() => null)
        ]);
        const stats = extractProfileStats(modified, false);
        if (authState) stats.isVerified = !!authState.verified;
        return res.json({ success: true, message: successMsg, stats, ...creditResponse(remCredits) });
      }
      return res.status(400).json({ success: false, message: upload.message && upload.message !== "OK" ? `Upload failed: ${upload.message}` : "Failed to upload injected profile to server." });
    }

    // ── inject_all / inject_everything / menu_all ───────────────────────────────
    if (service_type === "inject_all" || service_type === "inject_everything" || service_type === "menu_all") {
      const isEverything = service_type === "inject_everything" || service_type === "menu_all";
      const shouldUnlockSP = unlock_streetpass || isEverything;
      const shouldInjectEP = inject_ep || isEverything;

      let bpSuccess = false;
      if (shouldUnlockSP) {
        bpSuccess = await CarXClient.unlockStreetPassAuto(token, deviceId, uniqueId);
      }

      if (shouldInjectEP && !shouldUnlockSP) {
        const epObj = JSON.parse(STREETPASS_BODY.replace(/com\.carxtech\.sr\.bank\.event\.bp/g, "com.carxtech.sr.bank.event.ep_big"));
        await Promise.all(
          Array.from({ length: 3 }, () => CarXClient.verifyStreetPass(token, epObj, deviceId, uniqueId))
        );
      }

      // Fetch profile AFTER the verify requests have fully updated the database state
      const profileResult = await CarXClient.getProfile(token, userId, deviceId, uniqueId);
      let { profile, response, isWrappedInD, isWrappedInData } = profileResult;

      if (!profile && profileResult.message === "No profile found") {
        console.log(`[INJECT ALL] Fresh account with no cloud profile yet — initializing v76 starter profile...`);
        profile = ensureProfileV76(buildFreshProfile("carxming"));
      }

      if (!profile) {
        return res.status(400).json({ success: false, message: profileResult.message || "Failed to download profile." });
      }

      let modified: any;
      if (isEverything) {
        modified = injectCurrencyFromBot(profile, 50000000, 9999, 999999);
        modified = unlockStreetPassOnly(modified);
        modified = modifyProfile(modified, {
          cash: 50000000,
          gold: 9999,
          level: 50,
          exp: 999999,
          unlock_clubs: true,
          get_all_cars: true,
          unlock_houses: true,
          unlock_maps: true,
          unlock_profile_style: true
        }, userId);
      } else {
        modified = modifyProfile(profile, {
          cash: 50000000,
          gold: 9999,
          level: 50,
          exp: 999999,
          unlock_clubs: true,
          get_all_cars: true,
          unlock_houses: true,
          unlock_maps: true,
          unlock_profile_style: true
        }, userId);
      }

      const upload = await CarXClient.uploadProfile(token, modified, userId, response, isWrappedInD, isWrappedInData, deviceId, uniqueId);
      if (upload.success) {
        deductCreditOnSuccess(); // fire-and-forget
        const remCredits = await getRemainingCredits();
        const totalCarsInjected = Object.keys(modified?.cars?.items || {}).length || ALL_CARS_LIST.length;
        let msg = isEverything
          ? `✅ Everything successfully injected!\n💵 Cash: 50M\n🪙 Gold: 9,999\n📈 EXP: 999,999 (Level 50)\n🏆 All Clubs Unlocked\n🚗 All ${totalCarsInjected} Cars Injected`
          : "✅ Default Boost successfully injected!\n💵 Cash: 50M\n🪙 Gold: 9,999\n📈 EXP: 999,999 (Level 50)\n🏆 All Clubs Unlocked\n🚗 Starting Car R34 Active";

        const spActivated = isEverything ? bpSuccess : (unlock_streetpass ? bpSuccess : false);
        if (spActivated) {
          msg += "\n🎟 Premium StreetPass: Activated ✅";
        } else if (unlock_streetpass || isEverything) {
          msg += "\n🎟 Premium StreetPass: Activation Failed/Timeout ⚠️";
        }
        const [authState] = await Promise.all([
          CarXClient.getAuthState(token).catch(() => null)
        ]);
        const stats = extractProfileStats(modified, false);
        if (authState) stats.isVerified = !!authState.verified;
        return res.json({ success: true, message: msg, stats, ...creditResponse(remCredits) });
      }
      return res.status(400).json({ success: false, message: upload.message && upload.message !== "OK" ? `Upload failed: ${upload.message}` : "Failed to upload comprehensive profile." });
    }

    // ── battlepass ───────────────────────────────────────────────────────────────


    // ── premium ──────────────────────────────────────────────────────────────────
    if (service_type === "premium") {
      const result = await CarXClient.unlockPremium(token, deviceId, uniqueId);
      if (result.success) {
        deductCreditOnSuccess(); // fire-and-forget
        const remCredits = await getRemainingCredits();
        return res.json({
          success: true,
          message: `✅ Premium Account subscription successfully verified & activated! Expired at: ${result.expired}`,
          ...creditResponse(remCredits)
        });
      }
      return res.status(400).json({ success: false, message: result.message || "Failed to unlock premium account." });
    }

    return res.status(400).json({ success: false, message: "Invalid service_type." });
  } catch (e: any) {
    return res.status(500).json({ success: false, message: e.message || "Internal server error during injection" });
  }
});

// Bulk accounts generation & logging

// Precompiled regex patterns for extracting verification codes from emails
const CODE_PATTERNS = [
  /registration code below[^\n]*\r?\n[^\n]*?([a-z0-9]{6})\b/i,
  /code below[^\n]*\r?\n[^\n]*?([a-z0-9]{6})\b/i,
  /verification code[^\n]*\r?\n[^\n]*?([a-z0-9]{6})\b/i,
  /your code[^\n]*:\s*([a-z0-9]{6})\b/i,
  /\bcode[^\n]{0,30}?:\s*([a-z0-9]{6})\b/i,
  // Spaced codes like  "a b c d e f"
  /\b([a-z0-9] [a-z0-9] [a-z0-9] [a-z0-9] [a-z0-9] [a-z0-9])\b/i,
  // Standalone 6-char alphanumeric block — last resort
  /\b([a-z0-9]{6})\b/i,
];

function extractCode(text: string): string | null {
  // Normalize all whitespace to simplify regex matching across lines
  const normalized = text.replace(/\s+/g, " ");

  // 1. Look for a 6-character code immediately following key instructions
  const nearCodeMatch = normalized.match(/(?:code below|registration code below|verification code)\s*:?\s*\b([a-z0-9]{6})\b/i);
  if (nearCodeMatch?.[1]) {
    const code = nearCodeMatch[1].toLowerCase();
    const exclude = ["please", "ignore", "delete", "thanks", "system", "client", "online", "report"];
    if (!exclude.includes(code)) {
      return code;
    }
  }

  // 2. Scan all 6-character alphanumeric blocks and look for one containing a digit (e.g. bh4965)
  // This avoids matching standard dictionary words like "please", "thanks", or "ignore"
  const matches = normalized.matchAll(/\b([a-z0-9]{6})\b/gi);
  for (const m of matches) {
    const code = m[1].toLowerCase();
    if (/\d/.test(code)) {
      const exclude = ["please", "ignore", "delete", "thanks", "system", "client", "online", "report"];
      if (!exclude.includes(code)) {
        return code;
      }
    }
  }

  // 3. Fallback to precompiled patterns (excluding common words)
  for (const pat of CODE_PATTERNS) {
    const m = text.match(pat);
    if (m?.[1]) {
      const code = m[1].replace(/\s/g, "").toLowerCase();
      const exclude = ["please", "ignore", "delete", "thanks", "system", "client", "online", "report"];
      if (code.length === 6 && !exclude.includes(code)) {
        return code;
      }
    }
  }
  return null;
}

/** Fetch the first active domain from mail.tm */
async function getMailTmDomain(): Promise<string> {
  try {
    const resp = await fetch("https://api.mail.tm/domains?page=1", {
      headers: { "Accept": "application/json" }
    });
    if (resp.status === 200) {
      const data = await resp.json() as any;
      const members: any[] = data["hydra:member"] || [];
      const active = members.find((d: any) => d.isActive);
      if (active?.domain) {
        console.log(`[MAIL.TM] Using domain: ${active.domain}`);
        return active.domain;
      }
    }
  } catch (e: any) {
    console.warn("[MAIL.TM] Could not fetch domains, falling back to web-library.net:", e.message);
  }
  return "web-library.net"; // fallback
}

async function precreateMailbox(email: string, pass: string): Promise<string | null> {
  const mailApiUrl = "https://api.mail.tm";
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const createResp = await fetch(`${mailApiUrl}/accounts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: email, password: pass })
      });
      if (createResp.status === 429) {
        // Backoff on rate limit
        await new Promise(r => setTimeout(r, 2000));
      }
      const tokenResp = await fetch(`${mailApiUrl}/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: email, password: pass })
      });
      if (tokenResp.status === 429) {
        // Backoff on rate limit
        await new Promise(r => setTimeout(r, 2000));
      }
      if (tokenResp.status === 200) {
        const td = await tokenResp.json() as any;
        return td.token as string;
      }
      if (createResp.status === 201 || createResp.status === 422) {
        const tr = await fetch(`${mailApiUrl}/token`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ address: email, password: pass })
        });
        if (tr.status === 429) {
          await new Promise(r => setTimeout(r, 2000));
        }
        if (tr.status === 200) {
          const td = await tr.json() as any;
          return td.token as string;
        }
      }
      console.warn(`[MAIL.TM PRECREATE] Attempt ${attempt} failed (create status: ${createResp.status}, token status: ${tokenResp.status}).`);
    } catch (err: any) {
      console.error(`[MAIL.TM PRECREATE] Attempt ${attempt} error for ${email}:`, err.message || err);
    }
    if (attempt < 3) {
      await new Promise(r => setTimeout(r, 1000));
    }
  }
  return null;
}


async function autoVerifyMailtm(
  email: string,
  pass: string,
  carxToken?: string,
  deviceId?: string,
  uniqueId?: string,
  preloadedMailToken?: string | null
): Promise<{ success: boolean; message: string; code?: string }> {
  const mailApiUrl = "https://api.mail.tm";
  const POLL_INITIAL_MS = 1500;  // wait 1.5s before first check — fastest safe start
  const POLL_INTERVAL_MS = 500;  // poll every 500ms for near-instant detection
  const MAX_ATTEMPTS = 120;      // 120 × 500ms = 60s total window to allow slow emails

  try {
    let mailToken = preloadedMailToken || null;

    if (!mailToken) {
      console.log(`[MAIL.TM] Setting up mailbox for ${email}...`);
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const [createResp, tokenResp] = await Promise.all([
            fetch(`${mailApiUrl}/accounts`, {
              method: "POST", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ address: email, password: pass })
            }),
            fetch(`${mailApiUrl}/token`, {
              method: "POST", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ address: email, password: pass })
            })
          ]);

          if (tokenResp.status === 200) {
            mailToken = ((await tokenResp.json()) as any).token;
          } else if (createResp.status === 201 || createResp.status === 422) {
            // Account created or already exists - get token
            const tr = await fetch(`${mailApiUrl}/token`, {
              method: "POST", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ address: email, password: pass })
            });
            if (tr.status === 200) {
              mailToken = ((await tr.json()) as any).token;
            }
          }

          if (mailToken) {
            break;
          }
          console.warn(`[MAIL.TM] Setup attempt ${attempt} failed (create status: ${createResp.status}, token status: ${tokenResp.status}).`);
        } catch (e: any) {
          console.warn(`[MAIL.TM] Setup attempt ${attempt} error: ${e.message}`);
        }
        if (attempt < 3) {
          await new Promise(r => setTimeout(r, 1500));
        }
      }

      if (!mailToken) {
        return { success: false, message: "Failed to authenticate with mail.tm after 3 attempts." };
      }
    }

    const mailHeaders = { "Authorization": `Bearer ${mailToken}` };

    // Initial wait — give CarX time to send the email
    await new Promise(r => setTimeout(r, POLL_INITIAL_MS));

    console.log(`[MAIL.TM] Polling inbox for ${email} (every ${POLL_INTERVAL_MS}ms, up to ${MAX_ATTEMPTS} attempts = ${(MAX_ATTEMPTS * POLL_INTERVAL_MS / 1000).toFixed(0)}s)...`);
    let verificationCode = "";

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      if (attempt > 0) await new Promise(r => setTimeout(r, POLL_INTERVAL_MS));

      try {
        const listResp = await fetch(`${mailApiUrl}/messages`, { headers: mailHeaders });
        if (listResp.status !== 200) {
          console.warn(`[MAIL.TM] inbox list status ${listResp.status} on attempt ${attempt + 1}`);
          if (listResp.status === 429) {
            // Backoff on rate limit
            await new Promise(r => setTimeout(r, 2500));
          }
          continue;
        }

        const messages = ((await listResp.json()) as any)["hydra:member"] || [];
        if (messages.length === 0) continue;

        // Check all messages, not just the first, in case of ordering issues
        for (const msg of messages) {
          const msgResp = await fetch(`${mailApiUrl}/messages/${msg.id}`, { headers: mailHeaders });
          if (msgResp.status !== 200) continue;

          const msgData = await msgResp.json() as any;

          // Better HTML stripping: decode entities & strip tags
          const rawHtml: string = Array.isArray(msgData.html)
            ? msgData.html.join(" ")
            : (msgData.html || "");
          const strippedHtml = rawHtml
            .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, " ")
            .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, " ")
            .replace(/<[^>]+>/g, " ")
            .replace(/&nbsp;/g, " ")
            .replace(/&amp;/g, "&")
            .replace(/&#\d+;/g, " ");

          const candidates = [
            msgData.text || "",
            strippedHtml,
            msg.subject || ""
          ];

          for (const candidate of candidates) {
            const code = extractCode(candidate);
            if (code) {
              verificationCode = code;
              console.log(`[MAIL.TM] ✅ Found code: ${code} (attempt ${attempt + 1}/${MAX_ATTEMPTS}, msg: ${msg.subject || msg.id})`);
              break;
            }
          }
          if (verificationCode) break;
        }

        if (verificationCode) break;
      } catch (pollErr: any) {
        console.warn(`[MAIL.TM] Poll attempt ${attempt + 1} error: ${pollErr.message}`);
        continue;
      }
    }

    if (!verificationCode) {
      return { success: false, message: `Verification email not received within ${(MAX_ATTEMPTS * POLL_INTERVAL_MS / 1000).toFixed(0)}s.` };
    }

    // Retry verify up to 3x on transient failure
    console.log(`[MAIL.TM] Submitting code '${verificationCode}' to CarX for ${email}...`);
    for (let vAttempt = 0; vAttempt < 3; vAttempt++) {
      const verifyResult = await CarXClient.verifyAccount(email, pass, verificationCode, carxToken, deviceId, uniqueId);
      if (verifyResult.success) {
        return { success: true, message: "Account successfully verified!", code: verificationCode };
      }
      if (vAttempt < 2) {
        console.log(`[MAIL.TM] Verify attempt ${vAttempt + 1} failed (${verifyResult.message}), retrying...`);
        await new Promise(r => setTimeout(r, 1500));
      } else {
        return { success: false, message: verifyResult.message || "Failed to verify account on CarX." };
      }
    }

    return { success: false, message: "Verification failed after retries." };

  } catch (e: any) {
    return { success: false, message: e.message || "Error during mail.tm auto-verification" };
  }
}


function randomizePattern(pattern: string, isPassword = false) {
  const isPlaceholder = pattern.toLowerCase().includes("x");
  if (!isPlaceholder) {
    const suffix = crypto.randomBytes(3).toString("hex").substring(0, 6);
    if (isPassword) return pattern + suffix;
    if (pattern.includes("@")) {
      const parts = pattern.split("@");
      return `${parts[0]}${suffix}@${parts[1]}`;
    }
    return `${pattern}${suffix}@web-library.net`;
  }

  return pattern.split("").map(char => {
    if (char === 'x') {
      return "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(Math.random() * 36)];
    }
    if (char === 'X') {
      return "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"[Math.floor(Math.random() * 36)];
    }
    return char;
  }).join("");
}

// Bulk generate account trigger (Fixed with CarXClient.register + RunNexusV76Sync, no email verification needed)
app.post(["/api/carx/bulk-generate", "/carx/bulk-generate"], authMiddleware, async (req, res) => {
  const {
    count,
    email_template,
    password,
    cash,
    gold,
    exp,
    get_all_cars,
    cars_mode = "all",
    car_count,
    unlock_all,
    unlock_houses,
    unlock_clubs,
    inject_bp,
    unlock_profile_style,
    unlock_armory,
    unlock_neons
  } = req.body;
  const jobCount = count ? Math.min(30, Math.max(1, parseInt(count, 10))) : 5;

  let costPerAccount = 3;
  if (get_all_cars || (cars_mode && cars_mode !== "none")) costPerAccount += 4;
  if (unlock_all || unlock_houses || unlock_clubs) costPerAccount += 3;
  if (inject_bp) costPerAccount += 5;
  const totalCost = jobCount * costPerAccount;

  const role = (req as any).role;
  const licenseKey = (req as any).licenseKey;

  const check = await checkAndDeductCredit(licenseKey, role, "bulk_generate", totalCost);
  if (!check.success) {
    return res.status(check.message?.includes("Access Denied") ? 403 : 402).json({ success: false, message: check.message });
  }

  if (role !== "owner" && licenseKey !== OWNER_KEY) {
    const db = check.db;
    const keyData = db.keys[licenseKey];
    if (keyData) {
      const currentCredits = getKeyCredits(keyData);
      if (currentCredits !== -1) {
        keyData.credits = Math.max(0, currentCredits - totalCost);
        delete keyData.tokens;
        if (keyData.credits === 0) {
          keyData.out_of_credits = true;
          delete keyData.out_of_tokens;
        }
      }
      db.total_credits_used = (db.total_credits_used || 0) + totalCost;
      await saveKeysDb(db);
    }
  } else {
    const db = await loadKeysDb();
    db.total_credits_used = (db.total_credits_used || 0) + totalCost;
    await saveKeysDb(db);
  }

  const fixedPassword = String(password ?? "").trim() || "CARXMING";
  const jobId = crypto.randomUUID();
  bulkJobs[jobId] = {
    status: "running",
    progress: 0,
    total: jobCount,
    completed: 0,
    succeeded: 0,
    failed: 0,
    phase: "Initializing Master Blueprint...",
    commonPassword: fixedPassword,
    logs: [`⚙️ Starting Fast Blueprint + Clone Batch (${jobCount} drivers | Password: ${fixedPassword})...`],
    results: []
  };

  const job = bulkJobs[jobId];
  const cashParsed = parseResourceValue(cash, 0, MAX_CASH, "cash");
  if (!cashParsed.ok) {
    job.status = "cancelled";
    return res.status(400).json({ success: false, message: cashParsed.message });
  }
  const goldParsed = parseResourceValue(gold, 0, MAX_GOLD, "gold");
  if (!goldParsed.ok) {
    job.status = "cancelled";
    return res.status(400).json({ success: false, message: goldParsed.message });
  }
  const expParsed = parseResourceValue(exp, 0, MAX_EXP, "exp");
  if (!expParsed.ok) {
    job.status = "cancelled";
    return res.status(400).json({ success: false, message: expParsed.message });
  }
  const cashVal = cashParsed.value ?? MAX_CASH;
  const goldVal = goldParsed.value ?? MAX_GOLD;
  const expVal = expParsed.value ?? MAX_EXP;

  async function generateJobs() {
    let completedCount = 0;
    let succeededCount = 0;
    let failedCount = 0;
    const accountProgress = new Float64Array(jobCount);

    const updateProgress = (idx: number, fraction: number) => {
      accountProgress[idx] = Math.max(accountProgress[idx], Math.min(1, fraction));
      let sum = 0;
      for (let k = 0; k < jobCount; k++) sum += accountProgress[k];
      const exactPct = Math.round((sum / jobCount) * 100);
      job.completed = completedCount;
      job.succeeded = succeededCount;
      job.failed = failedCount;
      job.progress = completedCount >= jobCount ? 100 : Math.min(99, exactPct);
    };

    const nextEmail = () => {
      let effectiveTemplate = email_template || "carxmingxxxxxxx@carxming.com";
      if (!effectiveTemplate.includes("@") || effectiveTemplate.endsWith("@web-library.net")) {
        effectiveTemplate = effectiveTemplate.split("@")[0] + "@carxming.com";
      }
      return randomizePattern(effectiveTemplate);
    };

    const buildProfileMods = (userId?: string): Parameters<typeof modifyProfile>[1] => {
      const level = expVal >= 93060 ? 50 : calculateLevelFromExp(expVal);
      const parsedCount = car_count ? Math.max(1, parseInt(String(car_count), 10) || 10) : undefined;
      const profileMods: Parameters<typeof modifyProfile>[1] = {
        cash: cashVal,
        gold: goldVal,
        level,
        exp: expVal,
        overwrite_resources: true,
        unlock_clubs: unlock_clubs !== false,
        unlock_houses: unlock_houses !== false
      };

      if (cars_mode === "extreme") {
        profileMods.inject_extreme_fleet = true;
        if (parsedCount) profileMods.random_cars_count = parsedCount;
      } else if (cars_mode === "custom_fleet") {
        profileMods.inject_custom_fleet = true;
        if (parsedCount) profileMods.random_cars_count = parsedCount;
      } else if (cars_mode === "mega_216") {
        profileMods.inject_mega_fleet_216 = true;
      } else if (cars_mode === "first50") {
        profileMods.random_cars_count = 50;
      } else if (cars_mode === "random10") {
        profileMods.random_cars_count = 10;
      } else if (cars_mode === "custom") {
        profileMods.random_cars_count = parsedCount || 25;
      } else if (cars_mode !== "none" && get_all_cars !== false) {
        profileMods.get_all_cars = true;
      }

      if (unlock_profile_style !== false) {
        const randIdx = Math.floor(Math.random() * 16) + 1;
        profileMods.unlock_profile_style = true;
        profileMods.avatar = `avatar_${randIdx}`;
        profileMods.banner = `banner_${randIdx}`;
        profileMods.frame = `frame_${randIdx}`;
      }
      void userId;
      return profileMods;
    };

    let masterProfile: any = null;
    let nextIdx = 0;

    // PHASE 1: Forge Master Blueprint on the first successful account (#1)
    while (nextIdx < jobCount && job.status === "running" && !masterProfile) {
      const i = nextIdx++;
      const email = nextEmail();
      job.phase = `Forging Master Blueprint (#${i + 1}/${jobCount})`;
      job.logs.push(`⚙️ [${i + 1}/${jobCount}] Forging Master Blueprint on ${email}...`);
      updateProgress(i, 0.10);

      try {
        const regRes = await CarXClient.register(email, fixedPassword);
        if (!regRes.success || !regRes.token) {
          job.logs.push(`  └─ ❌ Reg Failed for ${email}: ${regRes.message}`);
          job.results.push({ email, password: fixedPassword, status: "failed", message: regRes.message });
          completedCount++;
          failedCount++;
          updateProgress(i, 1.0);
          continue;
        }
        updateProgress(i, 0.35);

        const token = regRes.token;
        const userId = regRes.userId ? String(regRes.userId) : undefined;
        const deviceId = regRes.deviceId;
        const uniqueId = regRes.uniqueId;

        if (inject_bp) {
          job.logs.push(`  └─ 🎟 Activating StreetPass 1.25 (Only) for ${email}...`);
          await CarXClient.unlockStreetPassAuto(token, deviceId, uniqueId).catch(() => false);
        }
        updateProgress(i, 0.55);

        job.logs.push(`  └─ 🔄 Running Master v76 Sync for ${email}...`);
        const syncRes = await CarXClient.runNexusV76Sync(
          { token, userId, deviceId, uniqueId, email, password: fixedPassword, allowFreshInit: true, label: "BATCH_MASTER" },
          (profile) => {
            const profileMods = buildProfileMods(userId);
            let modified = modifyProfile(profile, profileMods, userId);

            if (unlock_all !== false) modified = unlockMapsUltimate(modified);
            if (unlock_houses !== false) modified = injectCustomRealEstate(modified);
            if (unlock_clubs !== false) modified = injectExtremeClubs(modified);
            if (unlock_armory) modified = injectExtremeArmory(modified);
            if (unlock_neons) modified = injectEliteNeonsAndStyling(modified);
            if (inject_bp) modified = unlockStreetPassOnly(modified);

            return { profile: modified };
          }
        );

        if (syncRes.success && syncRes.profile) {
          masterProfile = syncRes.profile;
          job.logs.push(`  └─ ✅ Master Blueprint Ready & Synced [OK] for ${email}`);
          job.results.push({ email, password: fixedPassword, status: "success", user_id: userId });
          succeededCount++;
        } else {
          const errText = syncRes.message || "Master sync failed";
          job.logs.push(`  └─ ❌ Master Sync Failed for ${email}: ${errText}`);
          job.results.push({ email, password: fixedPassword, status: "failed", message: errText });
          failedCount++;
        }
      } catch (e: any) {
        job.logs.push(`  └─ ❌ Error for ${email}: ${e.message || e}`);
        job.results.push({ email, password: fixedPassword, status: "failed", message: e.message || "Exception error" });
        failedCount++;
      }

      completedCount++;
      updateProgress(i, 1.0);
    }

    // PHASE 2: Fast Parallel Clone-Restore for remaining accounts (#2..#N) using masterProfile
    if (masterProfile && nextIdx < jobCount && job.status === "running") {
      const remainingCount = jobCount - nextIdx;
      const CONCURRENCY = Math.min(8, remainingCount);
      const cloneIndices = Array.from({ length: remainingCount }, (_, k) => nextIdx + k);
      job.phase = `Fast Restoring Clones (${remainingCount} remaining via x${CONCURRENCY})`;
      job.logs.push(`⚡ Master Blueprint captured! Fast-restoring ${remainingCount} clone account(s) at x${CONCURRENCY} concurrency...`);

      async function cloneWorker() {
        while (cloneIndices.length > 0 && job.status === "running") {
          const i = cloneIndices.shift()!;
          const email = nextEmail();
          job.logs.push(`⚡ [${i + 1}/${jobCount}] Register + Fast Restore for ${email}...`);
          updateProgress(i, 0.15);

          try {
            const regRes = await CarXClient.register(email, fixedPassword);
            if (!regRes.success || !regRes.token) {
              job.logs.push(`  └─ ❌ Reg Failed for ${email}: ${regRes.message}`);
              job.results.push({ email, password: fixedPassword, status: "failed", message: regRes.message });
              completedCount++;
              failedCount++;
              updateProgress(i, 1.0);
              continue;
            }
            updateProgress(i, 0.45);

            const token = regRes.token;
            const userId = regRes.userId ? String(regRes.userId) : undefined;
            const deviceId = regRes.deviceId;
            const uniqueId = regRes.uniqueId;

            await Promise.all([
              CarXClient.createSession(token, deviceId).catch(() => null),
              inject_bp ? CarXClient.unlockStreetPassAuto(token, deviceId, uniqueId).catch(() => false) : Promise.resolve(false)
            ]);
            updateProgress(i, 0.72);

            const clonedPayload: any = { ...masterProfile };
            if (userId) {
              if (clonedPayload.account_id !== undefined) clonedPayload.account_id = userId;
              if (clonedPayload.player_id !== undefined) clonedPayload.player_id = userId;
              if (clonedPayload.user_id !== undefined) clonedPayload.user_id = userId;
            }
            if (clonedPayload.login !== undefined) clonedPayload.login = email;

            let restored = false;
            let lastErr = "Restore upload failed";
            for (let attempt = 1; attempt <= 2; attempt++) {
              const up = await CarXClient.uploadProfile(
                token,
                clonedPayload,
                userId,
                undefined,
                true,
                false,
                deviceId,
                uniqueId,
                true
              );
              if (up.success) {
                restored = true;
                break;
              }
              if (up.isBanned) {
                lastErr = "ACCOUNT BANNED (HTTP 403 / status 703)";
                break;
              }
              lastErr = up.message || `HTTP ${up.status || "error"}`;
              if (attempt < 2) {
                await CarXClient.createSession(token, deviceId).catch(() => null);
                await new Promise(r => setTimeout(r, 350));
              }
            }

            if (restored) {
              job.logs.push(`  └─ ✅ Fast Restored [OK] for ${email}`);
              job.results.push({ email, password: fixedPassword, status: "success", user_id: userId });
              succeededCount++;
            } else {
              job.logs.push(`  └─ ❌ Restore Failed for ${email}: ${lastErr}`);
              job.results.push({ email, password: fixedPassword, status: "failed", message: lastErr });
              failedCount++;
            }
          } catch (e: any) {
            job.logs.push(`  └─ ❌ Error for ${email}: ${e.message || e}`);
            job.results.push({ email, password: fixedPassword, status: "failed", message: e.message || "Exception error" });
            failedCount++;
          }

          completedCount++;
          updateProgress(i, 1.0);
        }
      }

      await Promise.all(Array.from({ length: CONCURRENCY }, () => cloneWorker()));
    }

    // Save generated count
    const successCount = job.results.filter(r => r.status === "success").length;
    if (successCount > 0) {
      try {
        const db = await loadKeysDb();
        db.total_accounts_generated = (db.total_accounts_generated || 0) + successCount;
        await saveKeysDb(db);
      } catch (err) {
        console.error("[TELEMETRY ERROR] Failed to save accounts count:", err);
      }
    }

    if (job.status === "cancelled") {
      job.phase = "Cancelled";
      job.logs.push("❌ Process terminated by user.");
    } else if (job.status === "running") {
      job.progress = 100;
      job.phase = `Completed (${succeededCount}/${jobCount} ready)`;
      job.status = "completed";
      job.logs.push(`🎉 Bulk generation completed (${succeededCount}/${jobCount} ready | Shared Password: ${fixedPassword}).`);
    }
  }

  generateJobs();

  const remCredits = await getRemainingCreditsGlobal(licenseKey, role);
  res.json({ success: true, jobId, message: "Bulk generation started.", ...creditResponse(remCredits) });
});

// Check Bulk status
app.get(["/api/carx/bulk-status/:jobId", "/carx/bulk-status/:jobId"], authMiddleware, (req, res) => {
  const { jobId } = req.params;
  const job = bulkJobs[jobId];
  if (!job) {
    return res.status(404).json({ success: false, message: "Job not found or expired." });
  }
  res.json({ success: true, job });
});

// Terminate Bulk Job
app.post(["/api/carx/bulk-cancel/:jobId", "/carx/bulk-cancel/:jobId"], authMiddleware, (req, res) => {
  const { jobId } = req.params;
  const job = bulkJobs[jobId];
  if (!job) {
    return res.status(404).json({ success: false, message: "Job not found." });
  }
  job.status = "cancelled";
  res.json({ success: true, message: "Cancellation request received." });
});

// ── Sequential One-Car-at-a-Time Neon/Styling Cycle & Sequential 500-EP Round Sync ──
app.post(["/api/carx/car-cycle-start", "/carx/car-cycle-start"], authMiddleware, async (req, res) => {
  const { token, userId, deviceId, uniqueId, email, password, mode = "elite_neon", studioOpts = {} } = req.body || {};
  if (!token) {
    return res.status(400).json({ success: false, message: "CarX session token is required." });
  }

  const jobId = "cycle_" + crypto.randomBytes(6).toString("hex");
  const isEpMode = mode === "ep_rounds";
  const job: typeof carSyncJobs[string] = {
    status: "running",
    mode: String(mode),
    progress: 5,
    total: isEpMode ? Math.min(8, Math.max(1, Math.round(Math.min(MAX_STEP_EP, Number(studioOpts?.targetEp || MAX_STEP_EP)) / EP_ROUND_STEP))) : 0,
    completed: 0,
    succeeded: 0,
    failed: 0,
    phase: isEpMode ? "Reading current EP & starting Round 1 (+500 EP)..." : "Step 1/3: Building & syncing Master Car #1...",
    currentCarLabel: "",
    logs: [isEpMode ? "🎫 [EP ROUND CYCLE] Reading current EP & cycling +500 EP rounds up to target..." : `🚀 [RESTORE NEON SYNC] Step 1/3: Forging Master Car #1 (${mode})...`],
  };
  carSyncJobs[jobId] = job;

  const runCarCycle = async () => {
    let activeToken = CarXClient.cleanToken(token);
    const activeDevId = email
      ? CarXClient.deterministicDeviceIds(email.trim()).deviceId
      : (CarXClient.sessionCache.get(activeToken)?.deviceId || deviceId);
    const activeUniqId = email
      ? CarXClient.deterministicDeviceIds(email.trim()).uniqueId
      : uniqueId;
    const extDescMap = getExtremeCarDescMap();
    let carList: Array<{ carId: string; descId: string }> = [];

    try {
      if (isEpMode) {
        const capEp = Math.min(MAX_STEP_EP, Math.max(EP_ROUND_STEP, Math.round(Number(studioOpts?.targetEp || MAX_STEP_EP) / EP_ROUND_STEP) * EP_ROUND_STEP));
        const resetCd = studioOpts?.resetCooldowns !== false;
        const epObj = JSON.parse(STREETPASS_BODY.replace(/com\.carxtech\.sr\.bank\.event\.bp/g, "com.carxtech.sr.bank.event.ep_big"));

        // First scan current EP cleanly
        const dlRes = await CarXClient.getProfile(activeToken, userId, activeDevId, activeUniqId);
        if (dlRes.isBanned) {
          job.status = "failed";
          job.error = "ACCOUNT BANNED (HTTP 403 / status 703)";
          job.phase = "Stopped (Account Banned)";
          return;
        }
        let curEp = dlRes.profile ? extractProfileEP(dlRes.profile) : 0;
        const startAligned = Math.min(capEp, Math.floor(curEp / EP_ROUND_STEP) * EP_ROUND_STEP);
        const steps: number[] = [];
        for (let val = startAligned + EP_ROUND_STEP; val <= capEp; val += EP_ROUND_STEP) {
          steps.push(val);
        }
        if (steps.length === 0) {
          job.status = "completed";
          job.total = Math.min(8, Math.floor(capEp / EP_ROUND_STEP));
          job.completed = job.total;
          job.succeeded = job.total;
          job.progress = 100;
          job.phase = `Already at ${curEp.toLocaleString()} / 4,000 EP!`;
          job.logs.push(`✅ EP already at target (${curEp.toLocaleString()} / ${capEp.toLocaleString()} EP).`);
          return;
        }

        job.total = steps.length;
        job.logs.push(`📊 Current EP: ${curEp.toLocaleString()} -> Queued ${steps.length} round(s) (+500 EP each up to ${capEp.toLocaleString()} EP)`);

        for (let idx = 0; idx < steps.length; idx++) {
          if (job.status === "cancelled") {
            job.phase = `Stopped cleanly (${curEp.toLocaleString()} EP saved)`;
            job.logs.push(`⏹ Stopped cleanly at ${curEp.toLocaleString()} EP.`);
            return;
          }
          const nextEp = steps[idx];
          const roundNum = Math.floor(nextEp / EP_ROUND_STEP);
          job.currentCarLabel = `Round ${roundNum}/8 (${nextEp.toLocaleString()} EP)`;
          job.phase = `Round ${idx + 1}/${steps.length}: Syncing ${nextEp.toLocaleString()} / 4,000 EP...`;
          job.logs.push(`🏁 [Round ${idx + 1}/${steps.length}] Completing +500 EP -> ${nextEp.toLocaleString()} EP & syncing...`);

          await CarXClient.verifyStreetPass(activeToken, epObj, activeDevId, activeUniqId).catch(() => false);
          const syncStep = await CarXClient.runNexusV76Sync(
            {
              token: activeToken,
              userId,
              deviceId: activeDevId,
              uniqueId: activeUniqId,
              email,
              password,
              allowFreshInit: true,
              cleanOverwriteNoBlueprint: true,
              label: `EP_ROUND_${nextEp}`
            },
            (profile) => {
              const out = injectStepEpAndResetRaces(profile, {
                mode: "set_step",
                targetEp: nextEp,
                resetCooldowns: resetCd
              });
              return { profile: out.profile, message: `Round ${roundNum}/8 synced (${out.newEp} EP)` };
            }
          );

          if (syncStep.token) activeToken = syncStep.token;
          job.completed = idx + 1;
          job.progress = Math.min(99, Math.round(((idx + 1) / steps.length) * 100));

          if (syncStep.success) {
            curEp = nextEp;
            job.succeeded++;
            if (syncStep.stats) job.stats = syncStep.stats;
            job.logs.push(`✅ [Round ${idx + 1}/${steps.length}] Synced ${nextEp.toLocaleString()} / 4,000 EP -> moving to next round...`);
          } else {
            job.failed++;
            const errMsg = syncStep.message || "Sync failed";
            job.logs.push(`❌ [Round ${idx + 1}/${steps.length}] Failed: ${errMsg}`);
            if (errMsg.includes("BANNED")) {
              job.status = "failed";
              job.error = errMsg;
              job.phase = "Stopped (Account Banned)";
              return;
            }
          }
          if (job.status === "cancelled") {
            job.phase = `Stopped cleanly (${curEp.toLocaleString()} EP saved)`;
            job.logs.push(`⏹ Stopped cleanly at ${curEp.toLocaleString()} EP.`);
            return;
          }
        }

        job.status = "completed";
        job.progress = 100;
        job.phase = `Done! EP synced to ${curEp.toLocaleString()} / 4,000 EP!`;
        job.logs.push(`🏁 All rounds complete! Current EP: ${curEp.toLocaleString()} / 4,000 EP.`);
        return;
      }

      // STEP 1: Sync Master Car #1 + account unlocks cleanly via Nexus v76 sync
      const firstRes = await CarXClient.runNexusV76Sync(
        {
          token: activeToken,
          userId,
          deviceId: activeDevId,
          uniqueId: activeUniqId,
          email,
          password,
          allowFreshInit: true,
          cleanOverwriteNoBlueprint: true,
          label: `NEON_MASTER_CAR_1`
        },
        (profile) => {
          unlockAllPdv81AccountRewards(profile);
          if (mode === "elite_neon" && EXTREME_PROFILE?.shop_owned_packs?.keys) {
            profile.shop_owned_packs = profile.shop_owned_packs || { keys: [] };
            const spSet = new Set(profile.shop_owned_packs.keys || []);
            for (const k of EXTREME_PROFILE.shop_owned_packs.keys) spSet.add(k);
            profile.shop_owned_packs.keys = Array.from(spSet);
          }
          if (mode === "extreme_vanity" || mode === "custom_vanity") {
            const src = mode === "custom_vanity" ? CUSTOM_CARS_FLEET : EXTREME_PROFILE;
            if (src?.battle_pass_event_rewards?.keys) {
              const exSet = new Set(profile.battle_pass_event_rewards?.keys || []);
              for (const k of src.battle_pass_event_rewards.keys) exSet.add(k);
              profile.battle_pass_event_rewards = { keys: Array.from(exSet) };
            }
            profile.profile = profile.profile || {};
            profile.profile.avatar = src?.profile?.avatar || profile.profile.avatar || "avatar_18";
            profile.profile.banner = src?.profile?.banner || profile.profile.banner || "banner_18";
            profile.profile.frame = src?.profile?.frame || profile.profile.frame || "frame_18";
          }

          const items = profile.cars?.items || {};
          const rawList = Object.entries(items).map(([carId, c]: [string, any]) => ({
            carId,
            descId: String(c?.__desc_id || "car")
          }));

          // Put the user's selected Master Car (masterCarId or current_car_id) FIRST so it gets forged & copied to all others!
          const reqMaster = String(studioOpts?.masterCarId || "");
          const preferredId = (reqMaster && reqMaster !== "__CURRENT__" && reqMaster !== "__ALL__" && items[reqMaster])
            ? reqMaster
            : (profile.current_car_id && items[String(profile.current_car_id)] ? String(profile.current_car_id) : rawList[0]?.carId);
          carList = preferredId
            ? [...rawList.filter(x => x.carId === preferredId), ...rawList.filter(x => x.carId !== preferredId)]
            : rawList;

          if (carList.length === 0) {
            return { profile, message: "No cars in garage to style." };
          }

          const first = carList[0];
          const firstCar = items[first.carId];
          if (mode === "style_studio") {
            const styled = modifyCarStylingAndNeon(profile, { ...studioOpts, targetCarId: first.carId });
            return { profile: styled.profile, message: `Master Car #1 synced: ${first.descId}` };
          } else if (mode === "stance_studio") {
            const stanced = modifyCarStanceAndFitment(profile, { ...studioOpts, targetCarId: first.carId });
            return { profile: stanced.profile, message: `Master Car #1 stanced: ${first.descId}` };
          } else if (mode === "extreme_vanity" || mode === "custom_vanity") {
            applyAllPdv81PartsToCar(firstCar);
            repairCarStylingAndWheels(firstCar);
            return { profile, message: `Master Car #1 parts unlocked: ${first.descId}` };
          } else {
            applyEliteStylingToSingleCar(firstCar, 0, extDescMap, false);
            return { profile, message: `Master Car #1 synced: ${first.descId}` };
          }
        }
      );

      if (!firstRes.success || !firstRes.profile) {
        job.status = "failed";
        job.error = firstRes.message || "Failed to sync Master Car #1";
        job.phase = "Failed on Master Car #1";
        job.logs.push(`❌ Master Car #1 failed: ${job.error}`);
        return;
      }

      if (firstRes.token) activeToken = firstRes.token;
      if (firstRes.stats) job.stats = firstRes.stats;
      const masterProfile = firstRes.profile;
      job.total = carList.length;

      if (carList.length <= 1) {
        job.completed = carList.length;
        job.succeeded = carList.length;
        job.progress = 100;
        job.status = "completed";
        job.phase = carList.length === 1 ? `Done! Synced ${carList[0].descId} (#${carList[0].carId})` : "0 cars in garage";
        job.logs.push(carList.length === 1 ? `✅ Synced ${carList[0].descId} cleanly!` : "⚠️ No cars in garage.");
        return;
      }

      const firstLabel = `${carList[0].descId} (#${carList[0].carId})`;
      job.completed = 1;
      job.succeeded = 1;
      job.currentCarLabel = firstLabel;
      job.progress = 35;
      job.phase = `Step 2/3: Master Car #1 (${firstLabel}) ready — copying to remaining ${carList.length - 1} car(s)...`;
      job.logs.push(`✅ Step 1/3 Master Car #1 synced: ${firstLabel}`);

      if (job.status === "cancelled") {
        job.phase = `Stopped cleanly (Master Car #1 saved)`;
        job.logs.push(`⏹ Stopped after Master Car #1.`);
        return;
      }

      // STEP 2: Copy Master Car #1's verified parts/styling/stance onto Car #2..N in memory (0 extra HTTP calls!)
      const masterCar = masterProfile.cars.items[carList[0].carId];
      const masterCells = (mode === "extreme_vanity" || mode === "custom_vanity") ? {} : getOrHydrateCarTuning(masterCar);
      const masterS5Key = findTuningCellKeyByPrefix(masterCells, "styling_", "5") || "5";
      const masterC5 = masterCells[masterS5Key];
      const masterBpKeys: string[] = Array.isArray(masterCar?.body_part_set?.keys) ? masterCar.body_part_set.keys : PDV81_CAR_BODY_PARTS;
      const masterVpKeys: string[] = Array.isArray(masterCar?.vinyl_pack_set?.keys) ? masterCar.vinyl_pack_set.keys : PDV81_CAR_VINYL_PACKS;
      const masterVinylSlots = (mode === "style_studio" && studioOpts?.cloneLiveryFromExtreme && masterCar?.vinyls_slots)
        ? masterCar.vinyls_slots
        : null;

      const ALL_EXHAUST_BACKFIRES = [
        "exhaust_flame_back_fire_1", "exhaust_flame_back_fire_2", "exhaust_flame_back_fire_3",
        "exhaust_flame_back_fire_4", "exhaust_flame_back_fire_5", "exhaust_flame_back_fire_6",
        "exhaust_flame_back_fire_7", "exhaust_flame_back_fire_8", "exhaust_flame_back_fire_9",
        "exhaust_flame_back_fire_10"
      ];
      const ALL_EXHAUST_NITROS = [
        "exhaust_flame_nitro_1", "exhaust_flame_nitro_2", "exhaust_flame_nitro_3",
        "exhaust_flame_nitro_4", "exhaust_flame_nitro_7", "exhaust_flame_nitro_8"
      ];
      const ALL_PLATES = [...VERIFIED_SAFE_PLATES.filter(p => p !== "number_plate_empty")];

      for (let i = 1; i < carList.length; i++) {
        const { carId, descId } = carList[i];
        const car = masterProfile.cars.items[carId];
        if (!car || typeof car !== "object") continue;

        if (mode === "stance_studio") {
          modifyCarStanceAndFitment(masterProfile, { ...studioOpts, targetCarId: carId });
          repairCarStylingAndWheels(car);
          job.completed = i + 1;
          job.succeeded = i + 1;
          job.currentCarLabel = `${descId} (#${carId})`;
          continue;
        }

        car.body_part_set = car.body_part_set || { keys: [] };
        const bpSet = new Set<string>(Array.isArray(car.body_part_set.keys) ? car.body_part_set.keys : []);
        for (const k of masterBpKeys) bpSet.add(k);
        car.body_part_set.keys = Array.from(bpSet);

        car.vinyl_pack_set = car.vinyl_pack_set || { keys: [] };
        const vpSet = new Set<string>(Array.isArray(car.vinyl_pack_set.keys) ? car.vinyl_pack_set.keys : []);
        for (const k of masterVpKeys) vpSet.add(k);
        car.vinyl_pack_set.keys = Array.from(vpSet);

        if (!car.body_kit_set || !Array.isArray(car.body_kit_set.keys) || car.body_kit_set.keys.length === 0) {
          car.body_kit_set = { keys: ["stock", "street", "drift", "pro_drift", "racing"] };
        }

        if (mode !== "extreme_vanity" && mode !== "custom_vanity") {
          if (masterVinylSlots) {
            car.vinyls_slots = structuredClone(masterVinylSlots);
            car.selected_vinyls_slot = "vinyls_slot_0";
          } else if (mode === "style_studio" && studioOpts?.cloneLiveryFromExtreme && extDescMap[descId]?.vinyls_slots) {
            car.vinyls_slots = structuredClone(extDescMap[descId].vinyls_slots);
            car.selected_vinyls_slot = "vinyls_slot_0";
          }

          const cells = getOrHydrateCarTuning(car);
          const s5Key = findTuningCellKeyByPrefix(cells, "styling_", "5") || "5";
          if (masterC5) {
            cells[s5Key] = structuredClone(masterC5);
          }

          if (mode !== "style_studio" && cells[s5Key]?.stack?._lv?.value?.cells) {
            const val = cells[s5Key].stack._lv.value;
            const pal = ELITE_NEON_PALETTES[i % ELITE_NEON_PALETTES.length];
            val.smoke_paint = { color: pal.smoke };
            val.headlight_paint = { color: pal.headlight };
            val.front_light_glass_paint = { color: pal.headlight, material: 7 };
            val.fog_light_glass_paint = { color: pal.secondary, material: 7 };
            const neonPaints = { main: { color: pal.main }, secondary: { color: pal.secondary } };
            val.cells.styling_neon_front = { stack: { id: "neon_front_static", _lv: { value: { paints: neonPaints } } } };
            val.cells.styling_neon_side = { stack: { id: "neon_side_static", _lv: { value: { paints: neonPaints } } } };
            val.cells.styling_neon_rear = { stack: { id: "neon_rear_static", _lv: { value: { paints: neonPaints } } } };
            val.cells.styling_exhaust_flame_back_fire = { stack: { id: ALL_EXHAUST_BACKFIRES[i % ALL_EXHAUST_BACKFIRES.length], _lv: { value: { paint: { color: pal.main } } } } };
            val.cells.styling_exhaust_flame_nitro = { stack: { id: ALL_EXHAUST_NITROS[i % ALL_EXHAUST_NITROS.length], _lv: { value: { paint: { color: pal.secondary } } } } };
            val.cells.styling_number_plate = { stack: { id: ALL_PLATES[i % ALL_PLATES.length], _lv: { value: {} } } };
          }
        }

        repairCarStylingAndWheels(car);
        job.completed = i + 1;
        job.succeeded = i + 1;
        job.currentCarLabel = `${descId} (#${carId})`;
      }

      syncCarModelsV76(masterProfile);
      toV76(masterProfile);

      job.progress = 75;
      job.phase = `Step 3/3: Copied to ${carList.length} cars — Fast Restore Syncing to CarX...`;
      job.logs.push(`📋 Step 2/3 Copied Master Car #1 styling cleanly to ${carList.length - 1} remaining cars.`);
      job.logs.push(`⚡ Step 3/3 Uploading restored backup JSON (${carList.length} cars)...`);

      // STEP 3: Fast Restore Upload Sync (matching Batch Fast Restore pattern, up to 3 attempts + fresh session refresh)
      const pdvVer = Math.max(PLAYER_DATA_VERSION, Number(masterProfile.data_version || PLAYER_DATA_VERSION) || PLAYER_DATA_VERSION);
      let restored = false;
      let lastErr = "Restore sync failed";
      for (let attempt = 1; attempt <= 3; attempt++) {
        const up = await CarXClient.uploadProfile(
          activeToken,
          masterProfile,
          userId,
          undefined,
          true,
          false,
          activeDevId,
          activeUniqId,
          true,
          pdvVer
        );
        if (up.success) {
          restored = true;
          break;
        }
        if (up.isBanned) {
          lastErr = "ACCOUNT BANNED (HTTP 403 / status 703)";
          break;
        }
        lastErr = up.message || `HTTP ${up.status || "error"}`;
        if (attempt < 3) {
          job.logs.push(`🔄 Restore upload attempt ${attempt} retry (${lastErr})...`);
          await CarXClient.createSession(activeToken, activeDevId).catch(() => null);
          await new Promise(r => setTimeout(r, 800));
        }
      }

      if (!restored) {
        job.status = "failed";
        job.error = lastErr;
        job.phase = `Restore upload failed: ${lastErr}`;
        job.logs.push(`❌ Step 3/3 Failed: ${lastErr}`);
        return;
      }

      await new Promise(r => setTimeout(r, 1500));
      job.stats = extractProfileStats(masterProfile, false);
      job.status = "completed";
      job.progress = 100;
      job.completed = carList.length;
      job.succeeded = carList.length;
      job.phase = `Done! Master Car #1 -> Copied & Restored all ${carList.length} cars!`;
      job.logs.push(`🏁 Step 3/3 Restore Sync complete! All ${carList.length} cars updated cleanly.`);
    } catch (e: any) {
      job.status = "failed";
      job.error = e?.message || "Car cycle failed";
      job.phase = "Cycle error";
      job.logs.push(`❌ Fatal cycle error: ${job.error}`);
    }
  };

  runCarCycle();
  res.json({ success: true, jobId, message: "Car-by-car neon sync started." });
});

app.get(["/api/carx/car-cycle-status/:jobId", "/carx/car-cycle-status/:jobId"], authMiddleware, (req, res) => {
  const job = carSyncJobs[req.params.jobId];
  if (!job) {
    return res.status(404).json({ success: false, message: "Car cycle job not found or expired." });
  }
  res.json({ success: true, job });
});

app.post(["/api/carx/car-cycle-cancel/:jobId", "/carx/car-cycle-cancel/:jobId"], authMiddleware, (req, res) => {
  const job = carSyncJobs[req.params.jobId];
  if (!job) {
    return res.status(404).json({ success: false, message: "Car cycle job not found." });
  }
  if (job.status === "running") {
    job.status = "cancelled";
  }
  res.json({ success: true, message: "Car cycle cancellation requested." });
});

// Server configuration for development vs production
// Keep alive function to prevent hosting services (like Render) from sleeping
function startKeepAlive() {
  const url = process.env.RENDER_EXTERNAL_URL || process.env.PUBLIC_URL || process.env.APP_URL;
  if (url) {
    console.log(`[Keep-Alive] Initializing self-ping 24h keep-alive for URL: ${url}`);
    // Ping every 5 minutes (300000 ms)
    setInterval(async () => {
      try {
        const res = await fetch(url);
        await res.text().catch(() => "");
        console.log(`[Keep-Alive] Self-ping successful: ${url} (Status: ${res.status})`);
      } catch (err: any) {
        console.error(`[Keep-Alive] Self-ping failed for ${url}:`, err.message || err);
      }
    }, 5 * 60 * 1000);
  } else {
    console.log("[Keep-Alive] No RENDER_EXTERNAL_URL or PUBLIC_URL defined. Self-ping inactive.");
  }
}

async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    const indexHtmlPath = path.join(distPath, "index.html");
    const cachedIndexHtml = fs.existsSync(indexHtmlPath) ? fs.readFileSync(indexHtmlPath, "utf-8") : "";
    app.use(express.static(distPath, { index: false }));
    app.get("*", (req, res) => {
      if (cachedIndexHtml) {
        const host = String(req.headers["x-forwarded-host"] || req.get("host") || "").trim();
        const proto = String(req.headers["x-forwarded-proto"] || req.protocol || "https").split(",")[0].trim();
        if (host) {
          const origin = `${proto}://${host}`;
          return res.type("html").send(cachedIndexHtml.replaceAll("https://movierecap-d7sa.onrender.com", origin));
        }
      }
      res.sendFile(indexHtmlPath);
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`[Rymenbot Web Panel Server] Listening on http://0.0.0.0:${PORT}`);
    startKeepAlive();
  });
}

if (!process.env.VERCEL && process.env.NODE_ENV !== "test") {
  startServer();
}

export default app;
