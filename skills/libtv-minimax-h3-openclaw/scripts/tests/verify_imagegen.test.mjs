import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const verifier = path.resolve(testDir, "../verify_imagegen.mjs");

const mockSource = String.raw`#!/usr/bin/env node
import fs from "node:fs";
import { deflateSync } from "node:zlib";

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuffer = Buffer.from(type, "ascii");
  const output = Buffer.alloc(12 + data.length);
  output.writeUInt32BE(data.length, 0);
  typeBuffer.copy(output, 4);
  data.copy(output, 8);
  output.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 8 + data.length);
  return output;
}

function createPng(width, height) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const rowBytes = width * 4;
  const raw = Buffer.alloc(height * (rowBytes + 1));
  for (let row = 0; row < height; row += 1) raw[row * (rowBytes + 1)] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--version") {
  process.stdout.write("OpenClaw mock-1.0.0\n");
  process.exit(0);
}
if (args.at(-1) === "--help") {
  const options = ["--model", "--prompt", "--aspect-ratio", "--count", "--output-format", "--timeout-ms", "--json"];
  if (process.env.MOCK_MODE !== "bad-help") options.push("--output");
  process.stdout.write(options.join(" ") + "\n");
  process.exit(0);
}
if (args.slice(0, 3).join(" ") !== "infer image generate") {
  process.stderr.write("unexpected mock command\n");
  process.exit(4);
}
if (process.env.MOCK_GENERATE_MARKER) fs.writeFileSync(process.env.MOCK_GENERATE_MARKER, "called\n");

function option(name) {
  const index = args.indexOf(name);
  if (index < 0 || args[index + 1] === undefined) throw new Error("missing " + name);
  return args[index + 1];
}

if (!args.includes("--json")) throw new Error("missing --json");
if (option("--aspect-ratio") !== "9:16") throw new Error("wrong aspect ratio");
if (option("--count") !== "1") throw new Error("wrong count");
if (option("--output-format") !== "png") throw new Error("wrong output format");
const output = option("--output");
const modelRef = option("--model");
const slash = modelRef.indexOf("/");
const provider = modelRef.slice(0, slash);
const model = modelRef.slice(slash + 1);
const image = createPng(576, 1024);
fs.writeFileSync(output, image);

const result = {
  ok: true,
  capability: "image.generate",
  transport: "local",
  provider,
  model,
  attempts: [],
  outputs: [{ path: output, mimeType: "image/png", size: image.length, width: 576, height: 1024 }],
  ignoredOverrides: [],
};
if (process.env.MOCK_MODE === "missing-provider") delete result.provider;
if (process.env.MOCK_MODE === "wrong-model") result.model = "other-image-model";
process.stdout.write(JSON.stringify(result) + "\n");
`;

async function makeFixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "libtv-imagegen-test-"));
  const project = path.join(root, "project");
  const mock = path.join(root, "mock-openclaw.mjs");
  await fs.mkdir(project);
  await fs.writeFile(mock, mockSource, { encoding: "utf8", mode: 0o700 });
  return { root, project, mock };
}

function runVerifier(args, { env = {} } = {}) {
  return spawnSync(process.execPath, [verifier, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
    windowsHide: true,
    timeout: 30_000,
  });
}

function smokeArgs(fixture) {
  return [
    "smoke-test",
    "--project-root",
    fixture.project,
    "--model",
    "mock-provider/mock-image",
    "--timeout-ms",
    "10000",
    "--openclaw-bin",
    process.execPath,
    "--openclaw-bin-arg",
    fixture.mock,
  ];
}

test("smoke receipt stays blocked until the explicit visual check is recorded", async (t) => {
  const fixture = await makeFixture();
  t.after(() => fs.rm(fixture.root, { recursive: true, force: true }));
  const smoke = runVerifier(smokeArgs(fixture));
  assert.equal(smoke.status, 0, smoke.stderr);
  const smokeResult = JSON.parse(smoke.stdout);
  assert.equal(smokeResult.ok, true);
  assert.equal(smokeResult.model, "mock-provider/mock-image");
  assert.equal(smokeResult.width, 576);
  assert.equal(smokeResult.height, 1024);

  const receiptPath = path.join(fixture.project, ".libtv-minimax-h3", "imagegen-verification.json");
  const receipt = JSON.parse(await fs.readFile(receiptPath, "utf8"));
  assert.equal(receipt.schema_version, 2);
  assert.equal(receipt.actual.provider, "mock-provider");
  assert.equal(receipt.actual.model_ref, "mock-provider/mock-image");
  assert.equal(receipt.actual.applied_settings.width, 576);
  assert.equal(receipt.normalization.requested_aspect_ratio, "9:16");
  assert.equal(receipt.tool.openclaw_version, "OpenClaw mock-1.0.0");
  assert.match(receipt.cli_evidence.version_sha256, /^[a-f0-9]{64}$/u);
  assert.match(receipt.cli_evidence.stdout_sha256, /^[a-f0-9]{64}$/u);
  assert.equal(receipt.visual_check.status, "pending");

  const blockedCheck = runVerifier([
    "check-receipt",
    "--project-root",
    fixture.project,
    "--expected-model",
    "mock-provider/mock-image",
  ]);
  assert.equal(blockedCheck.status, 2);
  assert.match(blockedCheck.stderr, /visual check is still pending/u);

  const visual = runVerifier([
    "record-visual-check",
    "--project-root",
    fixture.project,
    "--expected-model",
    "mock-provider/mock-image",
    "--confirm",
    "one-cup,one-green-mandarin,no-text,no-logo,no-people",
  ]);
  assert.equal(visual.status, 0, visual.stderr);
  assert.equal(JSON.parse(visual.stdout).visual_check, "confirmed");

  const check = runVerifier([
    "check-receipt",
    "--project-root",
    fixture.project,
    "--expected-model",
    "mock-provider/mock-image",
  ]);
  assert.equal(check.status, 0, check.stderr);
  assert.equal(JSON.parse(check.stdout).visual_check, "confirmed");

  const backups = (await fs.readdir(path.dirname(receiptPath))).filter((name) =>
    name.startsWith("imagegen-verification.previous-"),
  );
  assert.equal(backups.length, 1, "recording the visual check must preserve the pending receipt");
});

test("missing required provider in CLI JSON fails closed and writes no receipt", async (t) => {
  const fixture = await makeFixture();
  t.after(() => fs.rm(fixture.root, { recursive: true, force: true }));
  const result = runVerifier(smokeArgs(fixture), { env: { MOCK_MODE: "missing-provider" } });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /missing required field: provider/u);
  await assert.rejects(
    fs.access(path.join(fixture.project, ".libtv-minimax-h3", "imagegen-verification.json")),
    { code: "ENOENT" },
  );
});

test("incompatible CLI help fails before the paid generation command", async (t) => {
  const fixture = await makeFixture();
  t.after(() => fs.rm(fixture.root, { recursive: true, force: true }));
  const marker = path.join(fixture.root, "generate-called.txt");
  const result = runVerifier(smokeArgs(fixture), {
    env: { MOCK_MODE: "bad-help", MOCK_GENERATE_MARKER: marker },
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /lacks required fail-closed options: --output/u);
  await assert.rejects(fs.access(marker), { code: "ENOENT" });
});

test("NaN and Infinity parameters are rejected before any CLI call", async (t) => {
  const fixture = await makeFixture();
  t.after(() => fs.rm(fixture.root, { recursive: true, force: true }));
  const marker = path.join(fixture.root, "generate-called.txt");
  const nanArgs = smokeArgs(fixture);
  nanArgs[nanArgs.indexOf("--timeout-ms") + 1] = "NaN";
  const nanResult = runVerifier(nanArgs, { env: { MOCK_GENERATE_MARKER: marker } });
  assert.equal(nanResult.status, 2);
  assert.match(nanResult.stderr, /must be a finite number/u);
  await assert.rejects(fs.access(marker), { code: "ENOENT" });

  const infinityResult = runVerifier([
    "check-receipt",
    "--project-root",
    fixture.project,
    "--expected-model",
    "mock-provider/mock-image",
    "--max-age-hours",
    "Infinity",
  ]);
  assert.equal(infinityResult.status, 2);
  assert.match(infinityResult.stderr, /must be a finite number/u);
});
