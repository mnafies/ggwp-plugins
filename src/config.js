import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export class ConfigError extends Error {}

const ROLES = ['analyst', 'developer', 'test-writer', 'reviewer'];
const LIMITS = { parallel: 3, retries: 3, timeout_minutes: 30 };
const COMMANDS = ['base_branch', 'install', 'build', 'lint', 'test'];

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function readJson(projectDir, name) {
  let value;
  try {
    value = JSON.parse(readFileSync(join(projectDir, '.ggwp', name), 'utf8'));
  } catch (err) {
    throw new ConfigError(`.ggwp/${name}: ${err.message}`);
  }
  if (!isObject(value)) throw new ConfigError(`.ggwp/${name}: must be a JSON object`);
  return value;
}

export function loadAgents(projectDir) {
  const raw = readJson(projectDir, 'agents.json');
  const fail = (msg) => { throw new ConfigError(`.ggwp/agents.json: ${msg}`); };

  for (const role of ROLES) {
    const entry = raw[role];
    if (!isObject(entry)) fail(`${role}: missing`);
    if (entry.agent !== 'claude') fail(`${role}: agent "${entry.agent}" not supported, only "claude" in v1`);
    if (typeof entry.model !== 'string' || !entry.model) fail(`${role}: model is required`);
  }

  if (raw.limits !== undefined && !isObject(raw.limits)) fail('limits must be an object');
  const limits = { ...LIMITS, ...raw.limits };
  for (const key of ['parallel', 'retries']) {
    if (!Number.isInteger(limits[key]) || limits[key] < 1) fail(`limits.${key} must be a positive integer`);
  }
  if (!Number.isFinite(limits.timeout_minutes) || limits.timeout_minutes <= 0) {
    fail('limits.timeout_minutes must be a number above 0');
  }

  const risk_paths = raw.risk_paths ?? [];
  if (!Array.isArray(risk_paths) || !risk_paths.every((p) => typeof p === 'string')) {
    fail('risk_paths must be a list of globs');
  }

  return { ...raw, limits, risk_paths };
}

export function loadProject(projectDir) {
  const raw = readJson(projectDir, 'project.json');
  return Object.fromEntries(COMMANDS.map((key) => {
    const value = raw[key] ?? '';
    if (typeof value !== 'string') throw new ConfigError(`.ggwp/project.json: ${key} must be a string`);
    return [key, value];
  }));
}
