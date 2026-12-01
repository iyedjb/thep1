import { spawn, ChildProcess, execSync } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");

let pnpmCmd = "pnpm";
let pnpmArgs: string[] = [];

try {
  execSync("pnpm --version", { stdio: "ignore", shell: true });
} catch {
  pnpmCmd = "npx";
  pnpmArgs = ["pnpm"];
}

interface Service {
  name: string;
  cwd: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  color: string;
}

// The Docker image sets NODE_ENV=production; local `pnpm start` leaves it unset. Read it here,
// before any per-service env override, so production never inherits the local dev setup.
const isProduction = process.env.NODE_ENV === "production";

const devServices: Service[] = [
  {
    name: "API",
    cwd: path.join(rootDir, "artifacts/api-server"),
    command: pnpmCmd,
    args: [...pnpmArgs, "run", "dev"],
    env: { PORT: "3002", NODE_ENV: "development", DATABASE_MODE: "sqlite" },
    color: "\x1b[36m", // Cyan
  },
  {
    name: "Sandbox",
    cwd: path.join(rootDir, "artifacts/mockup-sandbox"),
    command: pnpmCmd,
    args: [...pnpmArgs, "run", "dev"],
    env: { PORT: "3000", BASE_PATH: "/" },
    color: "\x1b[35m", // Magenta
  },
  {
    name: "Ads",
    cwd: path.join(rootDir, "artifacts/ads-intelligence"),
    command: pnpmCmd,
    args: [...pnpmArgs, "run", "dev"],
    env: { PORT: process.env.ADS_PORT || "3001" },
    color: "\x1b[32m", // Green
  },
];

// Production: compiled API (node dist) on the real database, and the prebuilt frontend served by
// `vite preview` (keeps the campaign-page proxy plugin from vite.config.ts). No NODE_ENV or
// DATABASE_MODE override here — those used to force the local dev setup (SQLite inside the
// container, wiped on every deploy) onto production. With NODE_ENV=production and DATABASE_URL
// set, initDb() picks Postgres.
const productionServices: Service[] = [
  {
    name: "API",
    cwd: path.join(rootDir, "artifacts/api-server"),
    command: pnpmCmd,
    args: [...pnpmArgs, "run", "start"],
    env: { PORT: "3002" },
    color: "\x1b[36m",
  },
  {
    name: "Ads",
    cwd: path.join(rootDir, "artifacts/ads-intelligence"),
    command: pnpmCmd,
    args: [...pnpmArgs, "run", "serve"],
    env: { PORT: process.env.ADS_PORT || "3001" },
    color: "\x1b[32m",
  },
];

const services = isProduction ? productionServices : devServices;

const activeProcesses: ChildProcess[] = [];

function log(serviceName: string, color: string, data: string) {
  const lines = data.split("\n");
  for (const line of lines) {
    if (line.trim()) {
      console.log(`${color}[${serviceName}]\x1b[0m ${line}`);
    }
  }
}

function startService(service: Service): ChildProcess {
  const isWindows = process.platform === "win32";
  const proc = spawn(service.command, service.args, {
    cwd: service.cwd,
    env: { ...process.env, ...service.env },
    shell: isWindows,
  });

  activeProcesses.push(proc);

  proc.stdout?.on("data", (data) => {
    log(service.name, service.color, data.toString());
  });

  proc.stderr?.on("data", (data) => {
    log(service.name, service.color, data.toString());
  });

  proc.on("close", (code) => {
    if (code !== null) {
      console.log(`\x1b[31m[System] ${service.name} service stopped with code ${code}\x1b[0m`);
    }
  });

  return proc;
}

async function waitForApi(proc: ChildProcess, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (proc.exitCode !== null) {
      throw new Error(`API service stopped before becoming ready (code ${proc.exitCode})`);
    }

    try {
      // Any HTTP response means Express is accepting requests. This endpoint
      // intentionally returns 401 without a token, which is still "ready".
      await fetch("http://127.0.0.1:3002/api/auth/me");
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  throw new Error("API service did not become ready within 60 seconds");
}

async function runCommand(
  cwd: string,
  command: string,
  args: string[],
  env: Record<string, string>
): Promise<void> {
  return new Promise((resolve, reject) => {
    const isWindows = process.platform === "win32";
    const proc = spawn(command, args, {
      cwd,
      env: { ...process.env, ...env },
      shell: isWindows,
    });

    proc.stdout?.on("data", (data) => {
      process.stdout.write(data);
    });

    proc.stderr?.on("data", (data) => {
      process.stderr.write(data);
    });

    proc.on("close", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`Command ${command} ${args.join(" ")} failed with code ${code}`));
      }
    });
  });
}

// vite.config.ts bakes "__CLICQLAB_GOOGLE_CLIENT_ID__" into the bundle when the Google client id
// isn't available at build time (the Docker image build). Swap it for the runtime value here.
function injectRuntimeFrontendConfig(distDir: string) {
  const placeholder = "__CLICQLAB_GOOGLE_CLIENT_ID__";
  const clientId = process.env.VITE_GOOGLE_CLIENT_ID || process.env.GOOGLE_CLIENT_ID || "";
  const assetsDir = path.join(distDir, "assets");
  // Pristine copies (still containing the placeholder) live outside assets/ so they aren't served;
  // patching always starts from them, so a plain container restart with a changed env still works.
  const originalsDir = path.join(distDir, ".runtime-originals");
  let patched = 0;
  if (fs.existsSync(assetsDir)) {
    for (const file of fs.readdirSync(assetsDir)) {
      if (!file.endsWith(".js")) continue;
      const filePath = path.join(assetsDir, file);
      const originalPath = path.join(originalsDir, file);
      if (!fs.existsSync(originalPath)) {
        const current = fs.readFileSync(filePath, "utf8");
        if (!current.includes(placeholder)) continue;
        fs.mkdirSync(originalsDir, { recursive: true });
        fs.writeFileSync(originalPath, current);
      }
      fs.writeFileSync(filePath, fs.readFileSync(originalPath, "utf8").split(placeholder).join(clientId));
      patched++;
    }
  }
  console.log(`\x1b[1m\x1b[34m[System] Runtime frontend config applied (${patched} file(s); Google client id ${clientId ? "set" : "MISSING"}).\x1b[0m`);
}

async function start() {
  console.log(`\x1b[1m\x1b[34m[System] Mode: ${isProduction ? "production" : "development"}\x1b[0m`);
  try {
    if (isProduction) {
      // Rebuild the API bundle (fast esbuild step, a few seconds) so startup never depends on a
      // stale or missing dist/.
      console.log("\x1b[1m\x1b[34m[System] Building API server...\x1b[0m");
      await runCommand(path.join(rootDir, "artifacts/api-server"), pnpmCmd, [...pnpmArgs, "run", "build"], {});
      // The frontend is already built into the image (Dockerfile `pnpm run build`). Building it again
      // here is slow and memory-heavy on the VPS, so only fall back to that if dist/ is missing.
      const frontendDir = path.join(rootDir, "artifacts/ads-intelligence");
      if (!fs.existsSync(path.join(frontendDir, "dist", "index.html"))) {
        console.log("\x1b[1m\x1b[34m[System] Frontend build not found in the image, building it now...\x1b[0m");
        await runCommand(frontendDir, pnpmCmd, [...pnpmArgs, "run", "build"], {});
      }
      injectRuntimeFrontendConfig(path.join(frontendDir, "dist"));
    } else {
      console.log("\x1b[1m\x1b[34m[System] Building API server...\x1b[0m");
      await runCommand(
        path.join(rootDir, "artifacts/api-server"),
        pnpmCmd,
        [...pnpmArgs, "run", "build"],
        { PORT: "3002", NODE_ENV: "development", DATABASE_MODE: "sqlite" }
      );
      console.log("\x1b[1m\x1b[34m[System] API server built successfully.\x1b[0m");
    }
  } catch (error: any) {
    console.error("\x1b[31m[System] Build failed:\x1b[0m", error.message);
    process.exit(1);
  }

  console.log("\x1b[1m\x1b[34m[System] Starting all services...\x1b[0m");

  // The Vite app proxies account requests to the API. Starting it first made
  // the sign-up page look usable while every submission failed with
  // ECONNREFUSED. Gate the user-facing services on actual API readiness.
  const [apiService, ...dependentServices] = services;
  if (!apiService) {
    throw new Error("API service configuration is missing");
  }
  const apiProcess = startService(apiService);
  await waitForApi(apiProcess);
  console.log("\x1b[1m\x1b[34m[System] API server is ready. Starting web apps...\x1b[0m");

  for (const service of dependentServices) {
    startService(service);
  }
}

function cleanup() {
  console.log("\x1b[1m\x1b[34m[System] Stopping all active services...\x1b[0m");
  for (const proc of activeProcesses) {
    if (proc.pid && !proc.killed) {
      if (process.platform === "win32") {
        try {
          spawn("taskkill", ["/pid", String(proc.pid), "/f", "/t"]);
        } catch {
          proc.kill();
        }
      } else {
        proc.kill();
      }
    }
  }
}

process.on("SIGINT", () => {
  console.log("\n\x1b[1m\x1b[34m[System] Received SIGINT (Ctrl+C). Cleaning up...\x1b[0m");
  cleanup();
  setTimeout(() => process.exit(0), 500);
});

process.on("SIGTERM", () => {
  console.log("\n\x1b[1m\x1b[34m[System] Received SIGTERM. Cleaning up...\x1b[0m");
  cleanup();
  setTimeout(() => process.exit(0), 500);
});

start().catch((err) => {
  console.error("\x1b[31m[System] Error starting services:\x1b[0m", err);
  cleanup();
  process.exit(1);
});
