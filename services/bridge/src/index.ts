import { BridgeAuth } from "./auth.js";
import { configFromEnv, loadDefaultEnv } from "./config.js";
import { createLiveGithubClient } from "./github.js";
import { MockGithub, MockOrrery } from "./mock.js";
import { MockMoot } from "./moot-mock.js";
import { createLiveMootClient } from "./moot.js";
import { createLiveOrreryClient } from "./orrery.js";
import { startBridge } from "./server.js";

loadDefaultEnv();
const config = configFromEnv();
const secrets = [config.bridgeKey, config.orreryToken, config.githubToken, config.mootToken].filter((value): value is string => Boolean(value));

const orrery = config.orreryMock
  ? new MockOrrery()
  : createLiveOrreryClient(config.orreryUrl, config.orreryToken ?? "", secrets);
const github = config.githubMock ? new MockGithub() : createLiveGithubClient(config.githubApi, config.githubToken ?? "", secrets);
const moot =
  config.mootMode === "live"
    ? createLiveMootClient(config.mootUrl ?? "", config.mootToken ?? "", secrets)
    : config.mootMode === "mock"
      ? new MockMoot()
      : undefined;

const bridge = await startBridge({
  host: config.host,
  port: config.port,
  auth: new BridgeAuth(config.bridgeKey),
  orrery,
  github,
  pollMs: config.pollMs,
  secrets,
  orreryMode: config.orreryMock ? "mock" : "live",
  githubMode: config.githubMock ? "mock" : "live",
  moot,
  mootMode: config.mootMode,
});

console.log(`Orrery Vision bridge listening on ${bridge.url}`);
console.log(`Orrery: ${config.orreryMock ? "mock" : config.orreryUrl}`);
console.log(`GitHub: ${config.githubMock ? "mock" : "live"}`);
console.log(`Moot: ${config.mootMode === "live" ? config.mootUrl : config.mootMode}`);
console.log(config.bridgeKey ? "Bridge key: configured" : "Bridge key: pairing required (pnpm pair CODE)");

const shutdown = () => {
  void bridge.close().then(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
