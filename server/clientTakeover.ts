import fs from "fs";
import os from "os";
import path from "path";

export interface TakeoverStatus {
  codex_active: boolean;
  claude_active: boolean;
  codex_config_path: string;
  claude_config_path: string;
  gateway_url: string | null;
}

interface BackupManifest {
  codex?: {
    active: boolean;
    targetPath: string;
    existedBefore: boolean;
    backupPath: string;
    gatewayUrl: string;
  };
  claude?: {
    active: boolean;
    targetPath: string;
    existedBefore: boolean;
    backupPath: string;
    gatewayUrl: string;
  };
}

const BEGIN_MARKER = "# === BEGIN MODELGATE MANAGED CONFIG ===";
const END_MARKER = "# === END MODELGATE MANAGED CONFIG ===";

function resolveHomeDir(): string {
  return process.env.MODELGATE_HOME_DIR || os.homedir();
}

function resolveBackupDir(): string {
  const base =
    process.env.MODELGATE_DATA_DIR || path.join(resolveHomeDir(), ".modelgate");
  const dir = path.join(base, "backups");
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function manifestPath(): string {
  return path.join(resolveBackupDir(), "takeover-manifest.json");
}

function readManifest(): BackupManifest {
  const p = manifestPath();
  if (!fs.existsSync(p)) return {};
  try {
    return JSON.parse(fs.readFileSync(p, "utf-8"));
  } catch {
    return {};
  }
}

function writeManifest(m: BackupManifest): void {
  fs.writeFileSync(manifestPath(), JSON.stringify(m, null, 2), "utf-8");
}

export function getTakeoverStatus(): TakeoverStatus {
  const home = resolveHomeDir();
  const codexPath = path.join(home, ".codex", "config.toml");
  const claudePath = path.join(home, ".claude", "settings.json");
  const m = readManifest();
  return {
    codex_active: Boolean(m.codex?.active),
    claude_active: Boolean(m.claude?.active),
    codex_config_path: codexPath,
    claude_config_path: claudePath,
    gateway_url: m.codex?.gatewayUrl || m.claude?.gatewayUrl || null
  };
}

/**
 * Atomically backs up `~/.codex/config.toml` and injects ModelGate provider + direct
 * Authorization header so Codex works immediately without manual shell exports.
 */
export function enableCodexTakeover(
  gatewayUrl: string,
  virtualKey: string,
  defaultModel = "gpt-5-codex"
): void {
  const home = resolveHomeDir();
  const codexDir = path.join(home, ".codex");
  const codexPath = path.join(codexDir, "config.toml");
  const backupPath = path.join(resolveBackupDir(), "codex.config.toml.bak");
  const m = readManifest();

  // Only capture pristine backup when not already actively taken over!
  if (!m.codex?.active) {
    const existed = fs.existsSync(codexPath);
    if (existed) {
      fs.copyFileSync(codexPath, backupPath);
    } else if (fs.existsSync(backupPath)) {
      fs.unlinkSync(backupPath);
    }
    m.codex = {
      active: true,
      targetPath: codexPath,
      existedBefore: existed,
      backupPath,
      gatewayUrl
    };
  } else {
    m.codex.gatewayUrl = gatewayUrl;
  }

  if (!fs.existsSync(codexDir)) {
    fs.mkdirSync(codexDir, { recursive: true });
  }

  let baseOriginal = "";
  if (m.codex.existedBefore && fs.existsSync(backupPath)) {
    baseOriginal = fs.readFileSync(backupPath, "utf-8");
  }

  // Comment out any existing top-level model_provider / model lines in original so TOML doesn't collide
  const commentedOriginal = baseOriginal
    .replace(new RegExp(`${BEGIN_MARKER}[\\s\\S]*?${END_MARKER}\\n?`, "g"), "")
    .split("\n")
    .map((line) => {
      if (/^\s*(model_provider|model)\s*=/.test(line)) {
        return `# [ModelGate Backed Up] ${line}`;
      }
      return line;
    })
    .join("\n");

  const cleanUrl = gatewayUrl.replace(/\/+$/, "");
  const managedBlock = [
    BEGIN_MARKER,
    `model_provider = "modelgate"`,
    `model = "${defaultModel}"`,
    ``,
    `[model_providers.modelgate]`,
    `name = "ModelGate Local"`,
    `base_url = "${cleanUrl}/v1"`,
    `wire_api = "responses"`,
    `supports_websockets = false`,
    `http_headers = { "Authorization" = "Bearer ${virtualKey}" }`,
    END_MARKER,
    ""
  ].join("\n");

  fs.writeFileSync(
    codexPath,
    managedBlock + (commentedOriginal.trim() ? "\n" + commentedOriginal : ""),
    "utf-8"
  );
  writeManifest(m);
}

export function restoreCodexTakeover(): void {
  const m = readManifest();
  if (!m.codex?.active) return;

  const { targetPath, existedBefore, backupPath } = m.codex;
  if (existedBefore && fs.existsSync(backupPath)) {
    fs.copyFileSync(backupPath, targetPath);
  } else if (!existedBefore && fs.existsSync(targetPath)) {
    fs.unlinkSync(targetPath);
  }
  m.codex.active = false;
  writeManifest(m);
}

/**
 * Atomically backs up `~/.claude/settings.json` and merges ANTHROPIC_BASE_URL & ANTHROPIC_AUTH_TOKEN.
 */
export function enableClaudeTakeover(
  gatewayUrl: string,
  virtualKey: string
): void {
  const home = resolveHomeDir();
  const claudeDir = path.join(home, ".claude");
  const claudePath = path.join(claudeDir, "settings.json");
  const backupPath = path.join(resolveBackupDir(), "claude.settings.json.bak");
  const m = readManifest();

  if (!m.claude?.active) {
    const existed = fs.existsSync(claudePath);
    if (existed) {
      fs.copyFileSync(claudePath, backupPath);
    } else if (fs.existsSync(backupPath)) {
      fs.unlinkSync(backupPath);
    }
    m.claude = {
      active: true,
      targetPath: claudePath,
      existedBefore: existed,
      backupPath,
      gatewayUrl
    };
  } else {
    m.claude.gatewayUrl = gatewayUrl;
  }

  if (!fs.existsSync(claudeDir)) {
    fs.mkdirSync(claudeDir, { recursive: true });
  }

  let parsed: Record<string, any> = {};
  if (m.claude.existedBefore && fs.existsSync(backupPath)) {
    try {
      parsed = JSON.parse(fs.readFileSync(backupPath, "utf-8"));
    } catch {
      parsed = {};
    }
  }

  parsed.env = {
    ...(parsed.env || {}),
    ANTHROPIC_BASE_URL: gatewayUrl.replace(/\/+$/, ""),
    ANTHROPIC_AUTH_TOKEN: virtualKey
  };

  fs.writeFileSync(claudePath, JSON.stringify(parsed, null, 2) + "\n", "utf-8");
  writeManifest(m);
}

export function restoreClaudeTakeover(): void {
  const m = readManifest();
  if (!m.claude?.active) return;

  const { targetPath, existedBefore, backupPath } = m.claude;
  if (existedBefore && fs.existsSync(backupPath)) {
    fs.copyFileSync(backupPath, targetPath);
  } else if (!existedBefore && fs.existsSync(targetPath)) {
    fs.unlinkSync(targetPath);
  }
  m.claude.active = false;
  writeManifest(m);
}

/**
 * Restores all taken-over local client configs byte-for-byte on gateway shutdown.
 */
export function restoreAllClientTakeovers(): void {
  try {
    restoreCodexTakeover();
  } catch (e) {
    console.error("[ModelGate] Failed to restore Codex config:", e);
  }
  try {
    restoreClaudeTakeover();
  } catch (e) {
    console.error("[ModelGate] Failed to restore Claude config:", e);
  }
}
