#!/usr/bin/env node

import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import * as fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { inflateSync } from "node:zlib";

const SCHEMA_VERSION = 2;
const GATE_DIR_NAME = ".libtv-minimax-h3";
const RECEIPT_NAME = "imagegen-verification.json";
const REQUESTED_ASPECT = "9:16";
const TARGET_RATIO = 9 / 16;
const RATIO_TOLERANCE = 0.04;
const MIN_SHORT_EDGE = 512;
const MAX_IMAGE_BYTES = 50 * 1024 * 1024;
const MAX_DECODED_BYTES = 128 * 1024 * 1024;
const MAX_DIMENSION = 8192;
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 600_000;
const DEFAULT_MAX_AGE_HOURS = 24;
const VISUAL_CONFIRMATION = "one-cup,one-green-mandarin,no-text,no-logo,no-people";
const SMOKE_PROMPT =
  "Photorealistic premium tea-ad test frame, exactly one matte white ceramic cup centered on a dark green stone table, exactly one whole green mandarin on the right, soft morning rim light, no text, no logo, no people";
const REQUIRED_HELP_OPTIONS = [
  "--model",
  "--prompt",
  "--aspect-ratio",
  "--count",
  "--output-format",
  "--output",
  "--timeout-ms",
  "--json",
];

class VerificationError extends Error {}

function fail(message) {
  throw new VerificationError(message);
}

function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasOwn(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function requireString(value, label, { maxLength = 1024 } = {}) {
  if (typeof value !== "string" || value.trim() === "" || value.length > maxLength) {
    fail(`${label} must be a non-empty string no longer than ${maxLength} characters`);
  }
  return value;
}

function parseFiniteNumber(value, label, { min, max, integer = false } = {}) {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) {
    fail(`${label} must be a finite number`);
  }
  if (integer && !Number.isInteger(parsed)) {
    fail(`${label} must be an integer`);
  }
  if (min !== undefined && parsed < min) {
    fail(`${label} must be at least ${min}`);
  }
  if (max !== undefined && parsed > max) {
    fail(`${label} must be at most ${max}`);
  }
  return parsed;
}

function assertFiniteJson(value, label = "JSON", depth = 0) {
  if (depth > 50) {
    fail(`${label} is nested too deeply`);
  }
  if (typeof value === "number" && !Number.isFinite(value)) {
    fail(`${label} contains NaN or Infinity`);
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertFiniteJson(entry, `${label}[${index}]`, depth + 1));
    return;
  }
  if (isPlainObject(value)) {
    for (const [key, entry] of Object.entries(value)) {
      assertFiniteJson(entry, `${label}.${key}`, depth + 1);
    }
  }
}

function parseCommandLine(argv) {
  const [command, ...rest] = argv;
  if (!command || command === "help" || command === "--help" || command === "-h") {
    return { command: "help", options: new Map() };
  }
  if (!new Set(["smoke-test", "record-visual-check", "check-receipt"]).has(command)) {
    fail(`unknown command: ${command}`);
  }

  let allowed;
  if (command === "smoke-test") {
    allowed = new Set(["project-root", "model", "openclaw-bin", "openclaw-bin-arg", "timeout-ms"]);
  } else if (command === "record-visual-check") {
    allowed = new Set(["project-root", "expected-model", "confirm"]);
  } else {
    allowed = new Set(["project-root", "expected-model", "max-age-hours"]);
  }
  const repeatable = new Set(["openclaw-bin-arg"]);
  const options = new Map();

  for (let index = 0; index < rest.length; index += 2) {
    const token = rest[index];
    const value = rest[index + 1];
    if (!token?.startsWith("--") || token.length < 3) {
      fail(`invalid option token: ${token ?? "<missing>"}`);
    }
    if (value === undefined) {
      fail(`${token} requires a value`);
    }
    const name = token.slice(2);
    if (!allowed.has(name)) {
      fail(`unsupported option for ${command}: ${token}`);
    }
    if (options.has(name) && !repeatable.has(name)) {
      fail(`duplicate option: ${token}`);
    }
    if (repeatable.has(name)) {
      const values = options.get(name) ?? [];
      values.push(value);
      options.set(name, values);
    } else {
      options.set(name, value);
    }
  }
  return { command, options };
}

function requiredOption(options, name) {
  if (!options.has(name)) {
    fail(`--${name} is required`);
  }
  return requireString(options.get(name), `--${name}`);
}

function parseModelRef(value, label = "model") {
  const modelRef = requireString(value, label, { maxLength: 512 });
  if (/\s|[\u0000-\u001f\u007f]/u.test(modelRef)) {
    fail(`${label} must not contain whitespace or control characters`);
  }
  const separator = modelRef.indexOf("/");
  if (separator <= 0 || separator === modelRef.length - 1) {
    fail(`${label} must use the provider/model form`);
  }
  return {
    ref: modelRef,
    provider: modelRef.slice(0, separator),
    model: modelRef.slice(separator + 1),
  };
}

function samePath(left, right) {
  const normalize = (value) => {
    const resolved = path.resolve(value);
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  };
  return normalize(left) === normalize(right);
}

function isPathInside(parent, candidate, { allowEqual = false } = {}) {
  const relative = path.relative(path.resolve(parent), path.resolve(candidate));
  if (relative === "") {
    return allowEqual;
  }
  return !relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative);
}

async function assertNoSymlinks(target, { mustExist = true } = {}) {
  const absolute = path.resolve(target);
  const parsed = path.parse(absolute);
  const pieces = absolute.slice(parsed.root.length).split(path.sep).filter(Boolean);
  let current = parsed.root;

  for (const piece of pieces) {
    current = path.join(current, piece);
    let info;
    try {
      info = await fs.lstat(current);
    } catch (error) {
      if (error?.code === "ENOENT" && !mustExist) {
        return;
      }
      throw error;
    }
    if (info.isSymbolicLink()) {
      fail(`symbolic links are not allowed in verification paths: ${current}`);
    }
  }

  if (mustExist) {
    const real = await fs.realpath(absolute);
    if (!samePath(real, absolute)) {
      fail(`project or verification path resolves through a link: ${absolute}`);
    }
  }
}

async function resolveProjectRoot(value) {
  const projectRoot = path.resolve(requireString(value, "--project-root", { maxLength: 4096 }));
  await assertNoSymlinks(projectRoot);
  const info = await fs.stat(projectRoot);
  if (!info.isDirectory()) {
    fail(`--project-root is not a directory: ${projectRoot}`);
  }
  return projectRoot;
}

async function ensureGateDirectory(projectRoot) {
  const gateDir = path.join(projectRoot, GATE_DIR_NAME);
  try {
    const info = await fs.lstat(gateDir);
    if (info.isSymbolicLink() || !info.isDirectory()) {
      fail(`${gateDir} must be a real directory, not a link or file`);
    }
  } catch (error) {
    if (error?.code !== "ENOENT") {
      throw error;
    }
    await fs.mkdir(gateDir, { mode: 0o700 });
  }
  await assertNoSymlinks(gateDir);
  return gateDir;
}

async function assertRegularFile(target, label) {
  await assertNoSymlinks(target);
  const info = await fs.lstat(target);
  if (info.isSymbolicLink() || !info.isFile()) {
    fail(`${label} must be a regular file and must not be a symbolic link`);
  }
  return info;
}

function redactDiagnostic(value) {
  return String(value)
    .replace(/https?:\/\/\S+/giu, "[url-redacted]")
    .replace(/\b(?:sk|key|token)-[A-Za-z0-9._-]+\b/giu, "[secret-redacted]")
    .replace(/\b(api[_-]?key|authorization|cookie|token|secret)\s*[:=]\s*\S+/giu, "$1=[redacted]")
    .replace(/[\r\n]+/gu, " ")
    .slice(0, 500);
}

function runProcess(executable, args, { cwd, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      cwd,
      env: process.env,
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdout = [];
    const stderr = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;

    const finishReject = (error) => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    };
    const timer = setTimeout(() => {
      child.kill();
      finishReject(new VerificationError(`OpenClaw command exceeded ${timeoutMs} ms`));
    }, timeoutMs);

    child.on("error", (error) => {
      clearTimeout(timer);
      finishReject(new VerificationError(`unable to start OpenClaw CLI: ${redactDiagnostic(error.message)}`));
    });
    child.stdout.on("data", (chunk) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > MAX_JSON_BYTES) {
        child.kill();
        finishReject(new VerificationError("OpenClaw stdout exceeded the 2 MiB safety limit"));
        return;
      }
      stdout.push(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderrBytes += chunk.length;
      if (stderrBytes > MAX_JSON_BYTES) {
        child.kill();
        finishReject(new VerificationError("OpenClaw stderr exceeded the 2 MiB safety limit"));
        return;
      }
      stderr.push(chunk);
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      resolve({
        code,
        signal,
        stdout: Buffer.concat(stdout),
        stderr: Buffer.concat(stderr),
      });
    });
  });
}

function helpHasOption(help, option) {
  const escaped = option.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp(`(?:^|\\s)${escaped}(?=$|[\\s,=<])`, "mu").test(help);
}

function parseStrictJson(buffer, label) {
  if (buffer.length === 0 || buffer.length > MAX_JSON_BYTES) {
    fail(`${label} is empty or exceeds the 2 MiB safety limit`);
  }
  const text = buffer.toString("utf8").replace(/^\uFEFF/u, "").trim();
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    fail(`${label} is not a single valid JSON document (sha256=${sha256(buffer)})`);
  }
  assertFiniteJson(value, label);
  return value;
}

function sanitizeEvidence(value, depth = 0) {
  if (depth > 8) return "[depth-redacted]";
  if (Array.isArray(value)) {
    return value.slice(0, 25).map((entry) => sanitizeEvidence(entry, depth + 1));
  }
  if (!isPlainObject(value)) return value;
  const clean = {};
  for (const [key, entry] of Object.entries(value)) {
    if (/(?:api.?key|authorization|cookie|credential|secret|token|prompt|url|path)/iu.test(key)) {
      clean[key] = "[redacted]";
    } else {
      clean[key] = sanitizeEvidence(entry, depth + 1);
    }
  }
  return clean;
}

function validateCliEnvelope(envelope, requestedModel, expectedOutputPath) {
  if (!isPlainObject(envelope)) {
    fail("OpenClaw JSON result must be an object");
  }
  for (const field of ["ok", "capability", "transport", "provider", "model", "attempts", "outputs"]) {
    if (!hasOwn(envelope, field)) {
      fail(`OpenClaw JSON result is missing required field: ${field}`);
    }
  }
  if (envelope.ok !== true) {
    fail("OpenClaw JSON result did not report ok=true");
  }
  if (envelope.capability !== "image.generate") {
    fail(`unexpected OpenClaw capability: ${String(envelope.capability)}`);
  }
  const transport = requireString(envelope.transport, "OpenClaw transport", { maxLength: 128 });
  const provider = requireString(envelope.provider, "actual provider", { maxLength: 256 });
  const model = requireString(envelope.model, "actual model", { maxLength: 512 });
  if (provider !== requestedModel.provider) {
    fail(`actual provider ${provider} does not match requested provider ${requestedModel.provider}`);
  }
  if (model !== requestedModel.model && model !== requestedModel.ref) {
    fail(`actual model ${model} does not match requested model ${requestedModel.ref}`);
  }
  if (!Array.isArray(envelope.attempts)) {
    fail("OpenClaw attempts must be an array");
  }
  for (const attempt of envelope.attempts) {
    if (isPlainObject(attempt) && hasOwn(attempt, "error") && attempt.error != null && attempt.error !== "") {
      fail("OpenClaw reported a failed provider attempt; explicit-model smoke tests must not fall back");
    }
  }
  if (!Array.isArray(envelope.outputs) || envelope.outputs.length !== 1) {
    fail("OpenClaw JSON must report exactly one generated output");
  }
  if (hasOwn(envelope, "error") && envelope.error != null && envelope.error !== "") {
    fail("OpenClaw JSON contains an error despite ok=true");
  }

  const output = envelope.outputs[0];
  if (!isPlainObject(output)) {
    fail("OpenClaw output entry must be an object");
  }
  for (const field of ["path", "mimeType", "size"]) {
    if (!hasOwn(output, field)) {
      fail(`OpenClaw output is missing required field: ${field}`);
    }
  }
  const reportedPath = path.resolve(requireString(output.path, "OpenClaw output.path", { maxLength: 4096 }));
  if (!samePath(reportedPath, expectedOutputPath)) {
    fail("OpenClaw reported an output path different from the fixed smoke-test path");
  }
  if (output.mimeType !== "image/png") {
    fail(`OpenClaw output mimeType must be image/png, received ${String(output.mimeType)}`);
  }
  return { transport, provider, model, output };
}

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
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

async function inspectPng(filePath) {
  const info = await assertRegularFile(filePath, "generated image");
  if (info.size <= 0 || info.size > MAX_IMAGE_BYTES) {
    fail(`generated image must be between 1 byte and ${MAX_IMAGE_BYTES} bytes`);
  }
  const buffer = await fs.readFile(filePath);
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buffer.length < 33 || !buffer.subarray(0, 8).equals(signature)) {
    fail("generated output is not a valid PNG signature");
  }

  let offset = 8;
  let chunkIndex = 0;
  let width;
  let height;
  let bitDepth;
  let colorType;
  let interlace;
  let sawIend = false;
  const idat = [];

  while (offset < buffer.length) {
    if (offset + 12 > buffer.length) fail("PNG contains a truncated chunk header");
    const length = buffer.readUInt32BE(offset);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    const crcOffset = dataEnd;
    if (dataEnd + 4 > buffer.length) fail("PNG contains a truncated chunk payload");
    const typeBuffer = buffer.subarray(offset + 4, offset + 8);
    const type = typeBuffer.toString("ascii");
    if (!/^[A-Za-z]{4}$/u.test(type)) fail("PNG contains an invalid chunk type");
    const data = buffer.subarray(dataStart, dataEnd);
    const expectedCrc = buffer.readUInt32BE(crcOffset);
    const actualCrc = crc32(Buffer.concat([typeBuffer, data]));
    if (actualCrc !== expectedCrc) fail(`PNG chunk ${type} failed CRC validation`);

    if (chunkIndex === 0) {
      if (type !== "IHDR" || length !== 13) fail("PNG must begin with a 13-byte IHDR chunk");
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      if (data[10] !== 0 || data[11] !== 0) fail("PNG uses unsupported compression or filtering");
      interlace = data[12];
      if (interlace !== 0) fail("interlaced PNG output is not accepted by this smoke gate");
    } else if (type === "IHDR") {
      fail("PNG contains more than one IHDR chunk");
    }
    if (type === "IDAT") idat.push(data);
    if (type === "IEND") {
      if (length !== 0) fail("PNG IEND chunk must be empty");
      sawIend = true;
      offset = dataEnd + 4;
      break;
    }
    offset = dataEnd + 4;
    chunkIndex += 1;
  }

  if (!sawIend || offset !== buffer.length) fail("PNG must end exactly at a valid IEND chunk");
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    fail("PNG dimensions are invalid");
  }
  if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
    fail(`PNG dimensions exceed the ${MAX_DIMENSION}px safety limit`);
  }
  if (Math.min(width, height) < MIN_SHORT_EDGE) {
    fail(`PNG shortest edge must be at least ${MIN_SHORT_EDGE}px`);
  }
  const legalBitDepths = new Map([
    [0, new Set([1, 2, 4, 8, 16])],
    [2, new Set([8, 16])],
    [3, new Set([1, 2, 4, 8])],
    [4, new Set([8, 16])],
    [6, new Set([8, 16])],
  ]);
  if (!legalBitDepths.get(colorType)?.has(bitDepth)) {
    fail("PNG color type and bit depth combination is invalid");
  }
  if (idat.length === 0) fail("PNG does not contain image data");

  const channels = new Map([
    [0, 1],
    [2, 3],
    [3, 1],
    [4, 2],
    [6, 4],
  ]).get(colorType);
  const rowBytes = Math.ceil((width * channels * bitDepth) / 8);
  const expectedDecodedBytes = height * (rowBytes + 1);
  if (!Number.isSafeInteger(expectedDecodedBytes) || expectedDecodedBytes > MAX_DECODED_BYTES) {
    fail("decoded PNG would exceed the 128 MiB safety limit");
  }
  let decoded;
  try {
    decoded = inflateSync(Buffer.concat(idat), { maxOutputLength: expectedDecodedBytes });
  } catch {
    fail("PNG image data could not be decompressed safely");
  }
  if (decoded.length !== expectedDecodedBytes) fail("PNG decoded byte count does not match IHDR geometry");
  for (let row = 0; row < height; row += 1) {
    const filter = decoded[row * (rowBytes + 1)];
    if (filter > 4) fail("PNG contains an invalid scanline filter");
  }

  const relativeError = Math.abs(width / height - TARGET_RATIO) / TARGET_RATIO;
  if (!Number.isFinite(relativeError) || relativeError > RATIO_TOLERANCE) {
    fail(`PNG aspect ratio is outside the ${RATIO_TOLERANCE * 100}% tolerance for ${REQUESTED_ASPECT}`);
  }
  return {
    bytes: buffer.length,
    width,
    height,
    format: "png",
    mimeType: "image/png",
    sha256: sha256(buffer),
    relativeError,
  };
}

function validateCliOutputMetadata(output, image) {
  const size = output.size;
  if (typeof size === "number") {
    const bytes = parseFiniteNumber(size, "OpenClaw output.size", { min: 1, integer: true });
    if (bytes !== image.bytes) fail("OpenClaw output.size does not match the generated file byte count");
  } else if (typeof size === "string" && /^(\d+)x(\d+)$/u.test(size)) {
    const [, width, height] = size.match(/^(\d+)x(\d+)$/u);
    if (Number(width) !== image.width || Number(height) !== image.height) {
      fail("OpenClaw output.size does not match decoded PNG dimensions");
    }
  } else if (isPlainObject(size)) {
    const width = parseFiniteNumber(size.width, "OpenClaw output.size.width", { min: 1, integer: true });
    const height = parseFiniteNumber(size.height, "OpenClaw output.size.height", { min: 1, integer: true });
    if (width !== image.width || height !== image.height) {
      fail("OpenClaw output.size object does not match decoded PNG dimensions");
    }
  } else {
    fail("OpenClaw output.size must be bytes, WIDTHxHEIGHT, or a width/height object");
  }

  const width = output.width ?? output.dimensions?.width;
  const height = output.height ?? output.dimensions?.height;
  if ((width === undefined) !== (height === undefined)) {
    fail("OpenClaw output dimensions must include both width and height");
  }
  if (width !== undefined) {
    if (
      parseFiniteNumber(width, "OpenClaw output width", { min: 1, integer: true }) !== image.width ||
      parseFiniteNumber(height, "OpenClaw output height", { min: 1, integer: true }) !== image.height
    ) {
      fail("OpenClaw output dimensions do not match decoded PNG dimensions");
    }
  }
}

function relativeReceiptPath(projectRoot, filePath) {
  const relative = path.relative(projectRoot, filePath);
  if (!isPathInside(projectRoot, filePath)) fail("generated output escaped the explicit project root");
  return relative.split(path.sep).join("/");
}

async function writeReceipt(receiptPath, receipt) {
  const parent = path.dirname(receiptPath);
  await assertNoSymlinks(parent);
  let hasExistingReceipt = false;
  try {
    const existing = await fs.lstat(receiptPath);
    if (existing.isSymbolicLink() || !existing.isFile()) {
      fail("existing verification receipt is not a regular file");
    }
    hasExistingReceipt = true;
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }

  const temporary = path.join(parent, `.receipt-${randomUUID()}.tmp`);
  await fs.writeFile(temporary, `${JSON.stringify(receipt, null, 2)}\n`, {
    encoding: "utf8",
    flag: "wx",
    mode: 0o600,
  });
  let backup;
  if (hasExistingReceipt) {
    backup = path.join(
      parent,
      `imagegen-verification.previous-${new Date().toISOString().replace(/[:.]/gu, "-")}-${randomUUID()}.json`,
    );
    await fs.rename(receiptPath, backup);
  }
  try {
    await fs.rename(temporary, receiptPath);
  } catch (replacementError) {
    if (backup) {
      await fs.rename(backup, receiptPath).catch(() => {});
    }
    throw replacementError;
  }
}

function canonicalActualModel(provider, model) {
  return model.startsWith(`${provider}/`) ? model : `${provider}/${model}`;
}

async function smokeTest(options) {
  const projectRoot = await resolveProjectRoot(requiredOption(options, "project-root"));
  const requestedModel = parseModelRef(requiredOption(options, "model"), "--model");
  const openclawBin = options.get("openclaw-bin") ?? "openclaw";
  requireString(openclawBin, "--openclaw-bin", { maxLength: 4096 });
  const openclawBinArgs = options.get("openclaw-bin-arg") ?? [];
  for (const arg of openclawBinArgs) requireString(arg, "--openclaw-bin-arg", { maxLength: 4096 });
  const timeoutMs = parseFiniteNumber(options.get("timeout-ms") ?? DEFAULT_TIMEOUT_MS, "--timeout-ms", {
    min: 1_000,
    max: 600_000,
    integer: true,
  });
  const gateDir = await ensureGateDirectory(projectRoot);
  const receiptPath = path.join(gateDir, RECEIPT_NAME);

  const versionArgs = [...openclawBinArgs, "--version"];
  const versionResult = await runProcess(openclawBin, versionArgs, {
    cwd: projectRoot,
    timeoutMs: Math.min(timeoutMs, 60_000),
  });
  if (versionResult.code !== 0) {
    fail(`OpenClaw version check failed before any paid call: ${redactDiagnostic(versionResult.stderr)}`);
  }
  const versionRaw = Buffer.concat([versionResult.stdout, versionResult.stderr]);
  const versionText = versionRaw.toString("utf8").trim();
  if (versionText === "" || versionText.length > 1024 || /\u0000/u.test(versionText)) {
    fail("OpenClaw --version must return a non-empty version string no longer than 1024 characters");
  }

  const helpArgs = [...openclawBinArgs, "infer", "image", "generate", "--help"];
  const helpResult = await runProcess(openclawBin, helpArgs, {
    cwd: projectRoot,
    timeoutMs: Math.min(timeoutMs, 60_000),
  });
  if (helpResult.code !== 0) {
    fail(`OpenClaw image-generate help failed before any paid call: ${redactDiagnostic(helpResult.stderr)}`);
  }
  const help = Buffer.concat([helpResult.stdout, helpResult.stderr]).toString("utf8");
  const missingHelpOptions = REQUIRED_HELP_OPTIONS.filter((option) => !helpHasOption(help, option));
  if (missingHelpOptions.length > 0) {
    fail(`OpenClaw CLI help lacks required fail-closed options: ${missingHelpOptions.join(", ")}`);
  }

  const outputPath = path.join(gateDir, `imagegen-smoke-${Date.now()}-${randomUUID()}.png`);
  await assertNoSymlinks(outputPath, { mustExist: false });
  const generateArgs = [
    ...openclawBinArgs,
    "infer",
    "image",
    "generate",
    "--model",
    requestedModel.ref,
    "--prompt",
    SMOKE_PROMPT,
    "--aspect-ratio",
    REQUESTED_ASPECT,
    "--count",
    "1",
    "--output-format",
    "png",
    "--timeout-ms",
    String(timeoutMs),
    "--output",
    outputPath,
    "--json",
  ];
  const generationStartedAt = new Date().toISOString();
  const result = await runProcess(openclawBin, generateArgs, {
    cwd: projectRoot,
    timeoutMs: timeoutMs + 30_000,
  });
  if (result.code !== 0) {
    fail(`OpenClaw image generation failed: ${redactDiagnostic(result.stderr)}`);
  }
  const envelope = parseStrictJson(result.stdout, "OpenClaw CLI stdout");
  const actual = validateCliEnvelope(envelope, requestedModel, outputPath);
  if (!isPathInside(gateDir, outputPath)) fail("fixed output path escaped the verification directory");
  const image = await inspectPng(outputPath);
  validateCliOutputMetadata(actual.output, image);

  const ignoredOverridesPresent = hasOwn(envelope, "ignoredOverrides");
  const ignoredOverrides = ignoredOverridesPresent ? sanitizeEvidence(envelope.ignoredOverrides) : [];
  const actualModelRef = canonicalActualModel(actual.provider, actual.model);
  const receipt = {
    schema_version: SCHEMA_VERSION,
    gate: "libtv-minimax-h3-openclaw-imagegen",
    verified_at_utc: new Date().toISOString(),
    generation_started_at_utc: generationStartedAt,
    tool: {
      command: "openclaw infer image generate",
      required_flags: ["--json", "--output"],
      openclaw_version: redactDiagnostic(versionText),
      executable_entry: {
        basename: path.basename(openclawBin),
        explicit_override: options.has("openclaw-bin"),
        prefix_arg_count: openclawBinArgs.length,
        entry_sha256: sha256(Buffer.from(JSON.stringify([openclawBin, ...openclawBinArgs]), "utf8")),
      },
    },
    requested: {
      model: requestedModel.ref,
      aspect_ratio: REQUESTED_ASPECT,
      count: 1,
      output_format: "png",
      prompt_sha256: sha256(Buffer.from(SMOKE_PROMPT, "utf8")),
    },
    actual: {
      provider: actual.provider,
      model: actual.model,
      model_ref: actualModelRef,
      applied_settings: {
        count: 1,
        output_format: image.format,
        mime_type: image.mimeType,
        width: image.width,
        height: image.height,
      },
      output: {
        relative_path: relativeReceiptPath(projectRoot, outputPath),
        bytes: image.bytes,
        width: image.width,
        height: image.height,
        format: image.format,
        mime_type: image.mimeType,
        sha256: image.sha256,
      },
    },
    normalization: {
      requested_aspect_ratio: REQUESTED_ASPECT,
      applied_width: image.width,
      applied_height: image.height,
      applied_ratio: image.width / image.height,
      relative_error: image.relativeError,
      tolerance: RATIO_TOLERANCE,
      cli_ignored_overrides_reported: ignoredOverridesPresent,
      cli_ignored_overrides: ignoredOverrides,
      evidence_source: "OpenClaw outputs metadata plus decoded PNG",
    },
    cli_evidence: {
      ok: true,
      capability: envelope.capability,
      transport: actual.transport,
      stdout_sha256: sha256(result.stdout),
      stdout_bytes: result.stdout.length,
      version_sha256: sha256(versionRaw),
      help_sha256: sha256(Buffer.from(help, "utf8")),
      top_level_keys: Object.keys(envelope).sort(),
      output_keys: Object.keys(actual.output).sort(),
      output_count: envelope.outputs.length,
      attempts_count: envelope.attempts.length,
      attempts_summary: envelope.attempts.map((attempt) => {
        if (!isPlainObject(attempt)) return { shape: typeof attempt };
        return {
          provider: typeof attempt.provider === "string" ? attempt.provider : null,
          model: typeof attempt.model === "string" ? attempt.model : null,
          had_error: hasOwn(attempt, "error") && attempt.error != null && attempt.error !== "",
        };
      }),
    },
    limits: {
      max_image_bytes: MAX_IMAGE_BYTES,
      max_dimension: MAX_DIMENSION,
      min_short_edge: MIN_SHORT_EDGE,
      ratio_tolerance: RATIO_TOLERANCE,
    },
    visual_check: {
      status: "pending",
      image_sha256: image.sha256,
      required_confirmation: VISUAL_CONFIRMATION,
    },
  };
  assertFiniteJson(receipt, "receipt");
  await writeReceipt(receiptPath, receipt);
  process.stdout.write(
    `${JSON.stringify({
      ok: true,
      provider: actual.provider,
      model: actualModelRef,
      width: image.width,
      height: image.height,
      output: outputPath,
      receipt: receiptPath,
    })}\n`,
  );
}

function requireReceiptObject(value, label) {
  if (!isPlainObject(value)) fail(`${label} must be an object`);
  return value;
}

function requireReceiptNumber(value, label) {
  return parseFiniteNumber(value, label, { min: 0 });
}

async function readReceipt(receiptPath) {
  const info = await assertRegularFile(receiptPath, "verification receipt");
  if (info.size <= 0 || info.size > 1024 * 1024) fail("verification receipt size is invalid");
  return parseStrictJson(await fs.readFile(receiptPath), "verification receipt");
}

function receiptOutputPath(projectRoot, relativePath) {
  const value = requireString(relativePath, "receipt output relative_path", { maxLength: 4096 });
  if (path.isAbsolute(value) || value.includes("\\")) {
    fail("receipt output path must be a portable project-relative path");
  }
  const normalized = path.posix.normalize(value);
  if (normalized !== value || normalized.startsWith("../") || normalized === "..") {
    fail("receipt output path is not normalized inside the project");
  }
  if (!normalized.startsWith(`${GATE_DIR_NAME}/`)) {
    fail("receipt output path must stay under the fixed verification directory");
  }
  const resolved = path.resolve(projectRoot, ...normalized.split("/"));
  if (!isPathInside(path.join(projectRoot, GATE_DIR_NAME), resolved)) {
    fail("receipt output path escaped the fixed verification directory");
  }
  return resolved;
}

async function checkReceipt(options, { requireVisual = true, printResult = true } = {}) {
  const projectRoot = await resolveProjectRoot(requiredOption(options, "project-root"));
  const expectedModel = parseModelRef(requiredOption(options, "expected-model"), "--expected-model");
  const maxAgeHours = parseFiniteNumber(options.get("max-age-hours") ?? DEFAULT_MAX_AGE_HOURS, "--max-age-hours", {
    min: 1 / 60,
    max: 8760,
  });
  const gateDir = path.join(projectRoot, GATE_DIR_NAME);
  await assertNoSymlinks(gateDir);
  const receiptPath = path.join(gateDir, RECEIPT_NAME);
  const receipt = await readReceipt(receiptPath);
  assertFiniteJson(receipt, "verification receipt");
  if (receipt.schema_version !== SCHEMA_VERSION) fail("verification receipt schema version is unsupported");
  if (receipt.gate !== "libtv-minimax-h3-openclaw-imagegen") fail("verification receipt gate id is invalid");

  const tool = requireReceiptObject(receipt.tool, "receipt.tool");
  if (tool.command !== "openclaw infer image generate") fail("receipt tool provenance is invalid");
  if (!Array.isArray(tool.required_flags) || !tool.required_flags.includes("--json") || !tool.required_flags.includes("--output")) {
    fail("receipt is missing required CLI provenance flags");
  }
  requireString(tool.openclaw_version, "receipt OpenClaw version", { maxLength: 500 });
  const executableEntry = requireReceiptObject(tool.executable_entry, "receipt tool.executable_entry");
  requireString(executableEntry.basename, "receipt executable basename", { maxLength: 512 });
  if (typeof executableEntry.explicit_override !== "boolean") fail("receipt executable override marker is invalid");
  parseFiniteNumber(executableEntry.prefix_arg_count, "receipt executable prefix_arg_count", {
    min: 0,
    max: 100,
    integer: true,
  });
  if (!/^[a-f0-9]{64}$/u.test(String(executableEntry.entry_sha256))) fail("receipt executable entry hash is invalid");
  const requested = requireReceiptObject(receipt.requested, "receipt.requested");
  if (requested.model !== expectedModel.ref) fail("receipt requested model does not match --expected-model");
  if (requested.aspect_ratio !== REQUESTED_ASPECT || requested.count !== 1 || requested.output_format !== "png") {
    fail("receipt requested settings do not match the fixed smoke gate");
  }
  if (!/^[a-f0-9]{64}$/u.test(String(requested.prompt_sha256))) fail("receipt prompt hash is invalid");

  const actual = requireReceiptObject(receipt.actual, "receipt.actual");
  if (actual.provider !== expectedModel.provider) fail("receipt actual provider does not match --expected-model");
  if (actual.model !== expectedModel.model && actual.model !== expectedModel.ref) {
    fail("receipt actual model does not match --expected-model");
  }
  if (actual.model_ref !== expectedModel.ref) fail("receipt canonical actual model does not match --expected-model");
  const applied = requireReceiptObject(actual.applied_settings, "receipt actual.applied_settings");
  const output = requireReceiptObject(actual.output, "receipt actual.output");
  const outputPath = receiptOutputPath(projectRoot, output.relative_path);
  const image = await inspectPng(outputPath);
  if (output.bytes !== image.bytes || output.width !== image.width || output.height !== image.height) {
    fail("receipt output size or dimensions no longer match the generated image");
  }
  if (output.format !== "png" || output.mime_type !== "image/png") fail("receipt output format is invalid");
  if (output.sha256 !== image.sha256) fail("generated image hash no longer matches the receipt");
  if (
    applied.count !== 1 ||
    applied.output_format !== "png" ||
    applied.mime_type !== "image/png" ||
    applied.width !== image.width ||
    applied.height !== image.height
  ) {
    fail("receipt applied settings no longer match the generated image");
  }

  const normalization = requireReceiptObject(receipt.normalization, "receipt.normalization");
  if (normalization.requested_aspect_ratio !== REQUESTED_ASPECT) fail("receipt normalization aspect is invalid");
  if (normalization.applied_width !== image.width || normalization.applied_height !== image.height) {
    fail("receipt normalization geometry no longer matches the generated image");
  }
  const appliedRatio = requireReceiptNumber(normalization.applied_ratio, "receipt normalization applied_ratio");
  const relativeError = requireReceiptNumber(normalization.relative_error, "receipt normalization relative_error");
  if (Math.abs(appliedRatio - image.width / image.height) > Number.EPSILON * 8) {
    fail("receipt normalization applied ratio is inconsistent");
  }
  if (Math.abs(relativeError - image.relativeError) > Number.EPSILON * 8) {
    fail("receipt normalization relative error is inconsistent");
  }
  if (normalization.tolerance !== RATIO_TOLERANCE || relativeError > RATIO_TOLERANCE) {
    fail("receipt normalization tolerance is invalid");
  }
  if (typeof normalization.cli_ignored_overrides_reported !== "boolean") {
    fail("receipt normalization must state whether CLI ignoredOverrides was present");
  }
  if (!hasOwn(normalization, "cli_ignored_overrides")) fail("receipt normalization evidence is missing");

  const evidence = requireReceiptObject(receipt.cli_evidence, "receipt.cli_evidence");
  if (evidence.ok !== true || evidence.capability !== "image.generate") fail("receipt CLI evidence is invalid");
  requireString(evidence.transport, "receipt CLI transport", { maxLength: 128 });
  for (const hashField of ["stdout_sha256", "version_sha256", "help_sha256"]) {
    if (!/^[a-f0-9]{64}$/u.test(String(evidence[hashField]))) fail(`receipt ${hashField} is invalid`);
  }
  parseFiniteNumber(evidence.stdout_bytes, "receipt stdout_bytes", { min: 2, max: MAX_JSON_BYTES, integer: true });
  if (!Array.isArray(evidence.top_level_keys) || !Array.isArray(evidence.output_keys)) {
    fail("receipt CLI key summaries are invalid");
  }
  if (evidence.output_count !== 1 || !Number.isInteger(evidence.attempts_count) || evidence.attempts_count < 0) {
    fail("receipt CLI output or attempt counts are invalid");
  }

  const limits = requireReceiptObject(receipt.limits, "receipt.limits");
  if (
    limits.max_image_bytes !== MAX_IMAGE_BYTES ||
    limits.max_dimension !== MAX_DIMENSION ||
    limits.min_short_edge !== MIN_SHORT_EDGE ||
    limits.ratio_tolerance !== RATIO_TOLERANCE
  ) {
    fail("receipt verification limits were weakened or changed");
  }

  const verifiedAt = requireString(receipt.verified_at_utc, "receipt verified_at_utc", { maxLength: 64 });
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(verifiedAt)) {
    fail("receipt verification time must be an exact UTC ISO timestamp");
  }
  const verifiedMs = Date.parse(verifiedAt);
  if (!Number.isFinite(verifiedMs)) fail("receipt verification time is invalid");
  const ageMs = Date.now() - verifiedMs;
  if (!Number.isFinite(ageMs) || ageMs < -5 * 60 * 1000) fail("receipt verification time is implausibly in the future");
  if (ageMs > maxAgeHours * 60 * 60 * 1000) fail(`verification receipt is older than ${maxAgeHours} hours`);

  const visualCheck = requireReceiptObject(receipt.visual_check, "receipt.visual_check");
  if (visualCheck.image_sha256 !== image.sha256) fail("visual-check image hash does not match the generated image");
  if (visualCheck.status === "pending") {
    if (visualCheck.required_confirmation !== VISUAL_CONFIRMATION) {
      fail("pending visual-check criteria are invalid");
    }
    if (requireVisual) fail("visual check is still pending; inspect the image and run record-visual-check");
  } else if (visualCheck.status === "confirmed") {
    const criteria = requireReceiptObject(visualCheck.criteria, "receipt.visual_check.criteria");
    for (const field of ["exactly_one_cup", "exactly_one_green_mandarin", "no_text", "no_logo", "no_people"]) {
      if (criteria[field] !== true) fail(`visual-check criterion is not confirmed: ${field}`);
    }
    if (visualCheck.confirmation_sha256 !== sha256(Buffer.from(VISUAL_CONFIRMATION, "utf8"))) {
      fail("visual-check confirmation hash is invalid");
    }
    const confirmedAt = requireString(visualCheck.confirmed_at_utc, "visual-check confirmed_at_utc", { maxLength: 64 });
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(confirmedAt)) {
      fail("visual-check confirmation time must be an exact UTC ISO timestamp");
    }
    const confirmedMs = Date.parse(confirmedAt);
    if (!Number.isFinite(confirmedMs) || confirmedMs < verifiedMs || confirmedMs > Date.now() + 5 * 60 * 1000) {
      fail("visual-check confirmation time is inconsistent with the receipt");
    }
  } else {
    fail("visual-check status must be pending or confirmed");
  }

  const summary = {
    ok: true,
    provider: actual.provider,
    model: actual.model_ref,
    width: image.width,
    height: image.height,
    age_hours: ageMs / 3_600_000,
    visual_check: visualCheck.status,
    output: outputPath,
    receipt: receiptPath,
  };
  if (printResult) process.stdout.write(`${JSON.stringify(summary)}\n`);
  return { receipt, receiptPath, image, summary };
}

async function recordVisualCheck(options) {
  const confirmation = requiredOption(options, "confirm");
  if (confirmation !== VISUAL_CONFIRMATION) {
    fail(`--confirm must exactly equal: ${VISUAL_CONFIRMATION}`);
  }
  const state = await checkReceipt(options, { requireVisual: false, printResult: false });
  state.receipt.visual_check = {
    status: "confirmed",
    confirmed_at_utc: new Date().toISOString(),
    image_sha256: state.image.sha256,
    confirmation_sha256: sha256(Buffer.from(VISUAL_CONFIRMATION, "utf8")),
    criteria: {
      exactly_one_cup: true,
      exactly_one_green_mandarin: true,
      no_text: true,
      no_logo: true,
      no_people: true,
    },
  };
  assertFiniteJson(state.receipt, "receipt");
  await writeReceipt(state.receiptPath, state.receipt);
  process.stdout.write(
    `${JSON.stringify({
      ok: true,
      visual_check: "confirmed",
      image_sha256: state.image.sha256,
      receipt: state.receiptPath,
    })}\n`,
  );
}

function printHelp() {
  process.stdout.write(`Usage:
  node verify_imagegen.mjs smoke-test --project-root <absolute-project-dir> --model <provider/model> [--timeout-ms 600000] [--openclaw-bin openclaw]
  node verify_imagegen.mjs record-visual-check --project-root <absolute-project-dir> --expected-model <provider/model> --confirm "${VISUAL_CONFIRMATION}"
  node verify_imagegen.mjs check-receipt --project-root <absolute-project-dir> --expected-model <provider/model> [--max-age-hours 24]

smoke-test first checks the same executable's --version and image-generate --help
without billing, then invokes the official command with --json and a fixed --output.
--openclaw-bin and --openclaw-bin-arg are advanced runtime/test adapters; production
normally uses the default openclaw entry. record-visual-check and check-receipt never
call a provider.
`);
}

async function main() {
  const { command, options } = parseCommandLine(process.argv.slice(2));
  if (command === "help") {
    printHelp();
    return;
  }
  if (command === "smoke-test") {
    await smokeTest(options);
    return;
  }
  if (command === "record-visual-check") {
    await recordVisualCheck(options);
    return;
  }
  await checkReceipt(options);
}

main().catch((error) => {
  if (error instanceof VerificationError) {
    process.stderr.write(`verification failed: ${error.message}\n`);
    process.exitCode = 2;
    return;
  }
  process.stderr.write(`verification failed unexpectedly: ${redactDiagnostic(error?.message ?? error)}\n`);
  process.exitCode = 1;
});
