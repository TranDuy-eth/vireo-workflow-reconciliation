import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const inputPath = path.join(__dirname, "input-sample.json");
const csvPath = path.join(__dirname, "expected-output.csv");

const EPSILON = 1e-6;

function assert(condition, message) {
  if (!condition) {
    console.error(`FAIL: ${message}`);
    process.exit(1);
  }
}

function approxEqual(a, b, eps = EPSILON) {
  return Math.abs(a - b) <= eps;
}

function parseCsv(content) {
  const lines = content
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  assert(lines.length >= 2, "CSV must contain header and at least one data row");
  const headers = lines[0].split(",");
  const expectedHeaders = [
    "chain",
    "tx_id",
    "status",
    "asset",
    "gross_amount",
    "gross_usd",
    "gas_usd",
    "net_usd",
  ];
  assert(
    JSON.stringify(headers) === JSON.stringify(expectedHeaders),
    `Header mismatch: got ${headers.join(",")}`
  );
  return lines.slice(1).map((line) => {
    const cols = line.split(",");
    assert(cols.length === expectedHeaders.length, `Column count mismatch on row: ${line}`);
    return {
      chain: cols[0],
      tx_id: cols[1],
      status: cols[2],
      asset: cols[3],
      gross_amount: Number(cols[4]),
      gross_usd: Number(cols[5]),
      gas_usd: Number(cols[6]),
      net_usd: Number(cols[7]),
    };
  });
}

function scaleRaw(rawStr, decimals) {
  return Number(BigInt(rawStr)) / 10 ** decimals;
}

function reconcile(input) {
  const { fx_usd: fx, records } = input;
  const deduped = new Map();

  for (const rec of records) {
    const key = `${rec.chain}:${rec.txHash}`;
    if (deduped.has(key)) continue;

    const isReverted = rec.status === "reverted";
    const grossAmount = isReverted ? 0 : scaleRaw(rec.value_raw, rec.asset_decimals);
    const grossUsd = grossAmount * fx[rec.asset];

    const gasRaw =
      rec.fee_raw !== undefined
        ? BigInt(rec.fee_raw)
        : BigInt(rec.gas_used) * BigInt(rec.gas_price_raw);
    const gasAmount = Number(gasRaw) / 10 ** rec.gas_decimals;
    const gasUsd = gasAmount * fx[rec.gas_asset];
    const netUsd = grossUsd - gasUsd;

    deduped.set(key, {
      chain: rec.chain,
      tx_id: rec.txHash,
      status: rec.status,
      asset: rec.asset,
      gross_amount: grossAmount,
      gross_usd: grossUsd,
      gas_usd: gasUsd,
      net_usd: netUsd,
    });
  }

  return Array.from(deduped.values()).sort((a, b) =>
    a.chain !== b.chain ? a.chain.localeCompare(b.chain) : a.tx_id.localeCompare(b.tx_id)
  );
}

const inputData = JSON.parse(fs.readFileSync(inputPath, "utf8"));
const csvRows = parseCsv(fs.readFileSync(csvPath, "utf8"));
const computedRows = reconcile(inputData);

// Invariant 1: Row count after deduplication == 5
assert(
  computedRows.length === 5 && csvRows.length === 5,
  `Expected 5 deduplicated rows; computed=${computedRows.length}, csv=${csvRows.length}`
);

// Invariant 2: No duplicate (chain, tx_id) keys and sorted by (chain, tx_id)
const seenKeys = new Set();
for (let i = 0; i < csvRows.length; i++) {
  const row = csvRows[i];
  const key = `${row.chain}:${row.tx_id}`;
  assert(!seenKeys.has(key), `Duplicate (chain, tx_id) in CSV: ${key}`);
  seenKeys.add(key);
  if (i > 0) {
    const prev = csvRows[i - 1];
    const cmp =
      prev.chain !== row.chain
        ? prev.chain.localeCompare(row.chain)
        : prev.tx_id.localeCompare(row.tx_id);
    assert(cmp < 0, `CSV not strictly sorted by (chain, tx_id) at index ${i}`);
  }
}

// Invariant 3: Reverted tx has gross_usd === 0 and gas_usd > 0
const revertedRows = csvRows.filter((r) => r.status === "reverted");
assert(revertedRows.length === 1, `Expected 1 reverted row, found ${revertedRows.length}`);
assert(
  revertedRows[0].gross_amount === 0 &&
    revertedRows[0].gross_usd === 0 &&
    revertedRows[0].gas_usd > 0 &&
    approxEqual(revertedRows[0].net_usd, -revertedRows[0].gas_usd),
  `Reverted tx invariant failed: ${JSON.stringify(revertedRows[0])}`
);

// Invariant 4: Exact decimal scaling & FX math matches every row to 1e-6
for (let i = 0; i < computedRows.length; i++) {
  const exp = computedRows[i];
  const act = csvRows[i];
  assert(
    exp.chain === act.chain &&
      exp.tx_id === act.tx_id &&
      exp.status === act.status &&
      exp.asset === act.asset,
    `Identity mismatch at row ${i}: expected ${JSON.stringify(exp)}, got ${JSON.stringify(act)}`
  );
  assert(
    approxEqual(exp.gross_amount, act.gross_amount) &&
      approxEqual(exp.gross_usd, act.gross_usd) &&
      approxEqual(exp.gas_usd, act.gas_usd) &&
      approxEqual(exp.net_usd, act.net_usd),
    `Numeric mismatch at row ${i}: expected ${JSON.stringify(exp)}, got ${JSON.stringify(act)}`
  );
}

// Invariant 5: Total net_usd equals exact sum (and gross_usd - gas_usd)
const totalGrossUsd = csvRows.reduce((s, r) => s + r.gross_usd, 0);
const totalGasUsd = csvRows.reduce((s, r) => s + r.gas_usd, 0);
const totalNetUsd = csvRows.reduce((s, r) => s + r.net_usd, 0);
const computedTotalNetUsd = computedRows.reduce((s, r) => s + r.net_usd, 0);
assert(
  approxEqual(totalNetUsd, computedTotalNetUsd) &&
    approxEqual(totalNetUsd, totalGrossUsd - totalGasUsd) &&
    approxEqual(totalNetUsd, 444.585),
  `Total net_usd mismatch: csv=${totalNetUsd}, computed=${computedTotalNetUsd}, gross-gas=${totalGrossUsd - totalGasUsd}`
);

console.log(
  `PASS: 5/5 invariants verified | rows=5 (deduped from ${inputData.records.length}) | gross_usd=${totalGrossUsd.toFixed(4)} | gas_usd=${totalGasUsd.toFixed(4)} | net_usd=${totalNetUsd.toFixed(4)}`
);
process.exit(0);
