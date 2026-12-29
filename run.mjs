// node run.mjs --kind partner --seed 1 --seconds 120 --out results/x.json [--quick]
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : process.argv[i + 1]; };
const seed = Number(arg("seed", 1)), seconds = Number(arg("seconds", 120)), out = arg("out", "results/local.json"), quick = process.argv.includes("--quick"), only = arg("kind");
const IMAGE = process.env.IMAGE;
const sh = (c, ...a) => execFileSync(c, a, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
let s = seed; const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

// The measured side gets 2 CPUs on 2 different physical cores. The other side gets the rest.
const topo = sh("lscpu", "-p=CPU,CORE").split("\n").filter((l) => !l.startsWith("#")).map((l) => l.split(",").map(Number));
const a = topo[0], b = topo.find(([, k]) => k !== a[1]);
const mine = `${a[0]},${b[0]}`, rest = topo.map(([c]) => c).filter((c) => c !== a[0] && c !== b[0]).join(",");

const LEVELS = { "cpu-fixed": [1, 5, 10, 20, 40, 80, 160, 320], "cpu-varied": [1, 5, 10, 20, 40, 80, 160, 320], partner: [1, 2, 5, 10, 20, 40, 80, 160], postgres: [1, 2, 4, 8, 16, 32, 100] };
const AGAIN = { "cpu-fixed": 20, "cpu-varied": 20, partner: 10, postgres: 2 };
const points = Object.entries(LEVELS).filter(([kind]) => !only || kind === only).flatMap(([kind, ls]) => [...(quick ? ls.filter((_, i) => i % 3 === 0) : ls).map((l) => ({ kind, limit: l })), { kind, limit: AGAIN[kind], again: true }]);

const server = spawn("taskset", ["-c", rest, "./bench", "server"], { stdio: "inherit" });
const loops = [1, 2, 3, 4, 5].map(() => Number(sh("taskset", "-c", mine, "./bench", "calibrate"))).sort((x, y) => x - y)[2];

// PostgreSQL: one query that adds up 40,000 rows held in memory
sh("docker", "run", "-d", "--name", "db", "--network", "host", "--cpuset-cpus", mine, "--shm-size", "2g", "-e", "POSTGRES_HOST_AUTH_METHOD=trust", IMAGE, "-c", "max_connections=200", "-c", "shared_buffers=1GB", "-c", "max_parallel_workers_per_gather=0", "-c", "jit=off", "-c", "autovacuum=off", "-c", "listen_addresses=127.0.0.1");
sh("docker", "run", "-d", "--name", "load", "--network", "host", "--cpuset-cpus", rest, "--entrypoint", "sleep", IMAGE, "infinity");
const load = (...c) => sh("docker", "exec", "load", ...c);
for (let i = 0; ; i++) { try { load("psql", "-h", "127.0.0.1", "-U", "postgres", "-qc", "select 1"); break; } catch (e) { if (i > 30) throw e; await new Promise((r) => setTimeout(r, 1000)); } }
load("pgbench", "-h", "127.0.0.1", "-U", "postgres", "-i", "-s", "10", "-q", "postgres");
load("psql", "-h", "127.0.0.1", "-U", "postgres", "-qc", "vacuum analyze pgbench_accounts");
load("sh", "-c", "printf '%s\\n' '\\set a random(1, 960000)' 'select sum(abalance) from pgbench_accounts where aid between :a and :a + 39999;' > /tmp/q.sql");
const dbCpu = () => Number(/usage_usec (\d+)/.exec(sh("docker", "exec", "db", "cat", "/sys/fs/cgroup/cpu.stat"))[1]) / 1000;
const pg = (limit, sec) => load("pgbench", "-h", "127.0.0.1", "-U", "postgres", "-n", "-M", "prepared", "-f", "/tmp/q.sql", "-c", String(limit), "-j", "2", "-T", String(sec), "-L", "1000", "postgres");
pg(2, 10);
const postgres = (limit) => {
  const c0 = dbCpu(), t0 = Date.now(), text = pg(limit, seconds), wall = (Date.now() - t0) / 1000;
  const g = (re) => Number(re.exec(text)?.[1]);
  return { perSecond: g(/tps = ([\d.]+)/), mean: g(/latency average = ([\d.]+)/), over1s: g(/above the [\d.]+ ms latency limit: (\d+)/), cpuMsPerSecond: (dbCpu() - c0) / wall, text };
};

const rows = [];
for (const p of shuffle(points)) {
  const r = p.kind === "postgres" ? postgres(p.limit) : JSON.parse(sh("taskset", "-c", mine, "./bench", "run", p.kind, String(p.limit), String(seconds), String(loops)));
  rows.push({ ...p, ...r });
  console.log(p.kind, p.limit, p.again ? "again" : "", r.perSecond.toFixed(1), r.mean.toFixed(1));
}
server.kill();
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({ seed, seconds, quick, loops, topo, mine, rest, image: IMAGE, cpu: sh("lscpu"), kernel: sh("uname", "-r"), go: sh("go", "version"), postgres: sh("docker", "exec", "db", "postgres", "--version"), rows }, null, 1));
sh("docker", "rm", "-f", "db", "load");
