import { METHODS } from 'node:http';
import express from 'express';

/**
 * Records every route as it is registered so tests and tooling can reason about the real route table
 * (which routes are public, which permissions guard each one) instead of a hand-maintained list.
 * Import this module BEFORE any router module so the patch is in place when routes are declared.
 */
type Fn = (...a: unknown[]) => unknown;
interface UseEntry { kind: 'use'; path: string; handlers: Fn[] }
interface RouteEntry { kind: 'route'; path: string; methods: Record<string, Fn[]> }
type Entry = UseEntry | RouteEntry;

const registry = new WeakMap<object, Entry[]>();
const entriesOf = (r: object) => { let e = registry.get(r); if (!e) { e = []; registry.set(r, e); } return e; };
const flat = (a: unknown[]): Fn[] => a.flat(Infinity).filter((x): x is Fn => typeof x === 'function');

// Router instances inherit their methods through a prototype chain; patch the object that owns `use`.
let holder: object | null = express.Router();
while (holder && !Object.prototype.hasOwnProperty.call(holder, 'use')) holder = Object.getPrototypeOf(holder);
const proto = holder as Record<string, (...a: unknown[]) => unknown>;
if (!(proto as { __registryInstalled?: boolean }).__registryInstalled) {
  (proto as { __registryInstalled?: boolean }).__registryInstalled = true;
  const origUse = proto.use!, origRoute = proto.route!;
  proto.use = function (this: object, ...args: unknown[]) {
    const rest = [...args]; const path = typeof rest[0] === 'string' ? (rest.shift() as string) : '/';
    entriesOf(this).push({ kind: 'use', path, handlers: flat(rest) });
    return origUse.apply(this, args);
  };
  proto.route = function (this: object, path: unknown) {
    const route = origRoute.call(this, path) as Record<string, (...a: unknown[]) => unknown>;
    const entry: RouteEntry = { kind: 'route', path: String(path), methods: {} };
    entriesOf(this).push(entry);
    for (const m of METHODS.map((x) => x.toLowerCase())) {
      const orig = route[m]; if (typeof orig !== 'function') continue;
      route[m] = function (this: unknown, ...h: unknown[]) { (entry.methods[m] ??= []).push(...flat(h)); return orig.apply(this, h); };
    }
    return route;
  };
}

export interface RouteInfo { method: string; path: string; public: boolean; authenticated: boolean; permissions: string[] }
type Tagged = Fn & { permissions?: string[]; isAuthenticate?: boolean };
const join = (a: string, b: string) => (`${a}/${b}`.replace(/\/+/g, '/').replace(/(.)\/$/, '$1') || '/');

export function enumerateRoutes(app: { router: object }, isPublic: (method: string, path: string) => boolean): RouteInfo[] {
  const out: RouteInfo[] = [];
  const walk = (router: object, prefix: string, inherited: Fn[]) => {
    let acc = [...inherited];
    for (const e of entriesOf(router)) {
      if (e.kind === 'use') {
        const before: Fn[] = [];
        for (const h of e.handlers) { if (registry.has(h)) walk(h, join(prefix, e.path), [...acc, ...before]); else before.push(h); }
        if (e.path === '/') acc = [...acc, ...before];
      } else {
        for (const [method, handlers] of Object.entries(e.methods)) {
          const chain = [...acc, ...handlers] as Tagged[]; const path = join(prefix, e.path);
          out.push({ method: method.toUpperCase(), path, public: isPublic(method.toUpperCase(), path), authenticated: chain.some((h) => h.isAuthenticate), permissions: chain.flatMap((h) => h.permissions ?? []) });
        }
      }
    }
  };
  walk(app.router, '', []);
  return out;
}
